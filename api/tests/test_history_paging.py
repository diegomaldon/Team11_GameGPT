"""History pagination (TM11-85, REQ037). Offline: the repository is faked.

Each section is one acceptance criterion:

  AC-01  server-side pagination with a documented page size
  AC-02  stable ordering across pages
  AC-03  verified with 100+ history entries (here in memory; against a real
         Postgres in test_history_paging_db.py)
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from api.db import repositories
from api.main import create_app
from api.models import HistoryEntry
from api.models.schemas import HISTORY_DEFAULT_LIMIT, HISTORY_MAX_LIMIT
from api.routers import history as history_router
from api.services.history_cursor import InvalidCursor, decode_cursor, encode_cursor

T0 = datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc)


class FakeHistory:
    """An in-memory owner of queries that pages exactly as the SQL does."""

    def __init__(self, count: int, *, ties_every: int = 0) -> None:
        self.entries: list[HistoryEntry] = []
        for i in range(count):
            # Every `ties_every`-th query shares the previous one's timestamp.
            step = i - 1 if ties_every and i % ties_every == 0 and i else i
            self.add(T0 - timedelta(minutes=step), f"search {i}")
        self.calls: list[tuple[int, tuple | None]] = []

    def add(self, created_at: datetime, query: str) -> HistoryEntry:
        entry = HistoryEntry(query_id=uuid4(), query=query, created_at=created_at)
        self.entries.append(entry)
        return entry

    def ordered(self) -> list[HistoryEntry]:
        return sorted(self.entries, key=lambda e: (e.created_at, e.query_id), reverse=True)

    async def __call__(self, user_id, *, limit, before=None, **filters):
        self.calls.append((limit, before))
        rows = self.ordered()
        if before is not None:
            rows = [e for e in rows if (e.created_at, e.query_id) < before]
        return rows[:limit]


@pytest.fixture
def fake(monkeypatch):
    def install(count: int, **kw) -> FakeHistory:
        f = FakeHistory(count, **kw)
        monkeypatch.setattr(repositories, "list_query_history", f)
        return f

    return install


def get(client: TestClient, **params):
    return client.get("/api/history", params=params)


def walk(client: TestClient, limit: int) -> tuple[list[UUID], int]:
    """Page through all of history; return every id seen and how many pages it took."""
    ids: list[UUID] = []
    cursor, pages = None, 0
    while True:
        params = {"limit": limit} | ({"cursor": cursor} if cursor else {})
        body = get(client, **params).json()
        ids += [UUID(e["query_id"]) for e in body["items"]]
        pages += 1
        cursor = body["next_cursor"]
        if cursor is None:
            return ids, pages


# ── AC-01: server-side pagination with a documented page size ───────────────


def test_the_documented_page_size_is_20_and_at_most_50():
    assert (HISTORY_DEFAULT_LIMIT, HISTORY_MAX_LIMIT) == (20, 50)


def test_a_first_page_holds_20_and_points_to_the_next(fake):
    fake(45)
    body = get(TestClient(create_app())).json()

    assert len(body["items"]) == 20
    assert body["next_cursor"]


def test_the_last_page_has_no_next_cursor(fake):
    fake(20)
    body = get(TestClient(create_app())).json()

    assert len(body["items"]) == 20
    assert body["next_cursor"] is None


def test_an_empty_history_is_one_empty_page(fake):
    fake(0)
    body = get(TestClient(create_app())).json()

    assert body == {"items": [], "next_cursor": None}


def test_the_cursor_is_passed_to_the_database_as_the_last_entrys_position(fake):
    f = fake(30)
    client = TestClient(create_app())
    first = get(client, limit=10).json()
    last = f.ordered()[9]

    get(client, limit=10, cursor=first["next_cursor"])

    assert f.calls[-1] == (11, (last.created_at, last.query_id))


@pytest.mark.parametrize("cursor", ["not-a-cursor", "e30", "eyJ0IjoiMjAyNiJ9", "!!!"])
def test_a_cursor_this_api_did_not_issue_is_a_422(fake, cursor):
    f = fake(5)
    resp = get(TestClient(create_app()), cursor=cursor)

    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "invalid_cursor"
    assert f.calls == []  # nothing read


def test_a_cursor_round_trips():
    qid = uuid4()
    decoded = decode_cursor(encode_cursor(T0, qid))
    assert (decoded.created_at, decoded.query_id) == (T0, qid)


def test_a_cursor_without_a_time_zone_is_rejected():
    import base64
    import json

    naive = base64.urlsafe_b64encode(
        json.dumps({"t": "2026-12-01T12:00:00", "id": str(uuid4())}).encode()
    ).decode()
    with pytest.raises(InvalidCursor):
        decode_cursor(naive)


# ── AC-02: stable ordering across pages ─────────────────────────────────────


def test_pages_never_overlap_or_skip(fake):
    f = fake(57)
    ids, pages = walk(TestClient(create_app()), limit=20)

    assert pages == 3
    assert ids == [e.query_id for e in f.ordered()]
    assert len(set(ids)) == 57


def test_queries_saved_at_the_same_moment_are_split_across_pages_cleanly(fake):
    # Every 3rd query shares a timestamp; query_id breaks the tie.
    f = fake(40, ties_every=3)
    ids, _ = walk(TestClient(create_app()), limit=7)

    assert ids == [e.query_id for e in f.ordered()]
    assert len(set(ids)) == 40


def test_a_search_made_while_paging_does_not_shift_later_pages(fake):
    f = fake(30)
    client = TestClient(create_app())
    first = get(client, limit=10).json()

    f.add(T0 + timedelta(minutes=5), "new search mid-paging")  # newest of all
    second = get(client, limit=10, cursor=first["next_cursor"]).json()

    expected = [str(e.query_id) for e in sorted(
        [e for e in f.entries if e.query != "new search mid-paging"],
        key=lambda e: (e.created_at, e.query_id), reverse=True,
    )[10:20]]
    assert [e["query_id"] for e in second["items"]] == expected


# ── AC-03: 100+ entries ─────────────────────────────────────────────────────


@pytest.mark.parametrize("limit", [20, 50, 13])
def test_120_entries_page_through_completely_in_order(fake, limit):
    f = fake(120, ties_every=5)
    ids, pages = walk(TestClient(create_app()), limit=limit)

    assert ids == [e.query_id for e in f.ordered()]
    assert pages == -(-120 // limit)  # ceil


def test_history_page_is_usable_for_any_user(fake):
    f = fake(25)
    import asyncio

    page = asyncio.run(history_router.history_page(uuid4(), limit=20, cursor=None))

    assert len(page.items) == 20 and page.next_cursor
    assert f.calls == [(21, None)]
