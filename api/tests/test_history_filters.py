"""History filters (TM11-87, REQ037). Offline: the repository and database are faked.

AC-01 is "filter by date range and query text". Re-running a past query (AC-02)
goes through POST /api/recommend, which already uses the current library and
saves a new history entry; its tests live with recommend. Here:

  - the route passes `q`, `from` and `to` to the repository, validated
  - the SQL filters text any-case with LIKE wildcards taken literally, and a
    created_at range [from, to), inside the same subquery as TM11-85's cursor
  - filtered results still page with the cursor
"""

from __future__ import annotations

from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from api.db import repositories
from api.main import create_app
from api.models import HistoryEntry

T0 = datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc)


class Recorder:
    """A fake repository that applies the filters the way the SQL does."""

    def __init__(self, entries: list[HistoryEntry]) -> None:
        self.entries = entries
        self.calls: list[dict] = []

    async def __call__(
        self, user_id, *, limit, before=None, query_text=None, since=None, until=None,
    ):
        self.calls.append({"limit": limit, "before": before, "query_text": query_text,
                           "since": since, "until": until})
        rows = sorted(self.entries, key=lambda e: (e.created_at, e.query_id), reverse=True)
        if before is not None:
            rows = [e for e in rows if (e.created_at, e.query_id) < before]
        if query_text:
            rows = [e for e in rows if query_text.lower() in e.query.lower()]
        if since:
            rows = [e for e in rows if e.created_at >= since]
        if until:
            rows = [e for e in rows if e.created_at < until]
        return rows[:limit]


def entry(query: str, minutes_ago: int) -> HistoryEntry:
    return HistoryEntry(
        query_id=uuid4(), query=query, created_at=T0 - timedelta(minutes=minutes_ago),
    )


@pytest.fixture
def repo(monkeypatch):
    def install(entries: list[HistoryEntry]) -> Recorder:
        r = Recorder(entries)
        monkeypatch.setattr(repositories, "list_query_history", r)
        return r

    return install


def get(**params):
    return TestClient(create_app()).get("/api/history", params=params)


# ── the route ────────────────────────────────────────────────────────────────


def test_query_text_is_trimmed_and_passed_through(repo):
    r = repo([])
    get(q="  Cozy  ")
    assert r.calls[-1]["query_text"] == "Cozy"


def test_a_blank_query_text_means_no_filter(repo):
    r = repo([])
    get(q="   ")
    assert r.calls[-1]["query_text"] is None


def test_from_and_to_are_passed_as_times(repo):
    r = repo([])
    get(**{"from": "2026-11-01T00:00:00Z", "to": "2026-12-01T00:00:00Z"})
    call = r.calls[-1]
    assert call["since"] == datetime(2026, 11, 1, tzinfo=timezone.utc)
    assert call["until"] == datetime(2026, 12, 1, tzinfo=timezone.utc)


def test_a_time_sent_without_a_zone_is_read_as_utc(repo):
    r = repo([])
    get(**{"from": "2026-11-01T00:00:00"})
    assert r.calls[-1]["since"] == datetime(2026, 11, 1, tzinfo=timezone.utc)


@pytest.mark.parametrize("start, end", [
    ("2026-12-01T00:00:00Z", "2026-11-01T00:00:00Z"),  # backwards
    ("2026-12-01T00:00:00Z", "2026-12-01T00:00:00Z"),  # empty
])
def test_a_range_that_is_not_forwards_is_a_422(repo, start, end):
    r = repo([])
    resp = get(**{"from": start, "to": end})
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "invalid_range"
    assert r.calls == []


def test_query_text_over_200_characters_is_a_422(repo):
    r = repo([])
    assert get(q="x" * 201).status_code == 422
    assert r.calls == []


def test_query_text_with_a_nul_is_a_422_not_a_503(repo):
    # Postgres text can't hold NUL, so it would fail the read. It's bad input: say so.
    r = repo([])
    assert get(q="co\x00zy").status_code == 422
    assert r.calls == []


def test_a_bad_date_is_a_422(repo):
    repo([])
    assert get(**{"from": "last tuesday"}).status_code == 422


# ── filtering ────────────────────────────────────────────────────────────────


def test_text_filter_keeps_matching_queries_in_any_case(repo):
    repo([entry("Cozy farming game", 1), entry("hard roguelike", 2), entry("a COZY puzzle", 3)])
    items = get(q="cozy").json()["items"]
    assert [e["query"] for e in items] == ["Cozy farming game", "a COZY puzzle"]


def test_date_range_keeps_queries_inside_from_to(repo):
    repo([entry("newest", 0), entry("inside", 60), entry("edge from", 120), entry("too old", 180)])
    start = (T0 - timedelta(minutes=120)).isoformat()
    end = (T0 - timedelta(minutes=30)).isoformat()
    items = get(**{"from": start, "to": end}).json()["items"]
    # [from, to): the query saved exactly at `from` is in, the one at `to` would be out.
    assert [e["query"] for e in items] == ["inside", "edge from"]


def test_filters_combine(repo):
    repo([entry("cozy new", 10), entry("cozy old", 500), entry("roguelike new", 20)])
    items = get(q="cozy", **{"from": (T0 - timedelta(hours=2)).isoformat()}).json()["items"]
    assert [e["query"] for e in items] == ["cozy new"]


def test_filtered_results_still_page_with_the_cursor(repo):
    entries = [entry(f"cozy {i}", i) for i in range(25)]
    entries += [entry(f"other {i}", 100 + i) for i in range(10)]
    repo(entries)
    first = get(q="cozy", limit=20).json()
    second = get(q="cozy", limit=20, cursor=first["next_cursor"]).json()

    queries = [e["query"] for e in first["items"] + second["items"]]
    assert queries == [f"cozy {i}" for i in range(25)]
    assert second["next_cursor"] is None


# ── the SQL ──────────────────────────────────────────────────────────────────


class FakeCursor:
    def __init__(self) -> None:
        self.executed: list[tuple] = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def execute(self, sql, params=None):
        self.executed.append((sql, params))

    async def fetchall(self):
        return []


@pytest.fixture
def sql(monkeypatch):
    def install(shape: str) -> FakeCursor:
        cur = FakeCursor()

        class Conn:
            def cursor(self):
                return cur

        @asynccontextmanager
        async def connection():
            yield Conn()

        async def catalogue_shape():
            return shape

        monkeypatch.setattr(repositories, "connection", connection)
        monkeypatch.setattr(repositories, "catalogue_shape", catalogue_shape)
        return cur

    return install


@pytest.mark.asyncio
@pytest.mark.parametrize("shape, column", [("hosted", "query_text"), ("legacy", "text")])
async def test_sql_filters_text_any_case_with_wildcards_escaped(sql, shape, column):
    cur = sql(shape)
    await repositories.list_query_history(uuid4(), limit=5, query_text="100%_off")

    (statement, params), = cur.executed
    assert f"{column} ilike %s escape '!'" in statement
    # % and _ in what the player typed are matched literally.
    assert params[4] == params[5] == "%100!%!_off%"


@pytest.mark.asyncio
@pytest.mark.parametrize("shape", ["hosted", "legacy"])
async def test_sql_filters_a_half_open_date_range(sql, shape):
    cur = sql(shape)
    start, end = T0 - timedelta(days=7), T0
    await repositories.list_query_history(uuid4(), limit=5, since=start, until=end)

    (statement, params), = cur.executed
    assert "created_at >= %s::timestamptz" in statement
    assert "created_at < %s::timestamptz" in statement
    assert params[6:10] == (start, start, end, end)


@pytest.mark.asyncio
async def test_filters_sit_inside_the_paged_subquery(sql):
    cur = sql("hosted")
    await repositories.list_query_history(uuid4(), limit=5, query_text="cozy")

    (statement, _), = cur.executed
    sub = statement[statement.index("from (select"):statement.index(") q ")]
    assert "ilike" in sub and "limit %s" in sub
