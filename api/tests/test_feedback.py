"""POST /api/feedback without a database (TM11-83, REQ016).

The request contract, the route's status codes, and insert_feedback's
"first wins" logic against a fake cursor. The same writes against a real
Postgres are in test_feedback_db.py.
"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from api.db import repositories
from api.main import create_app
from api.models import FeedbackRequest, FeedbackResponse, FeedbackType, Vote

QUERY = UUID("5eee89fc-1c2a-4f3b-9a1e-8b0c7d2e5f10")
USER = UUID("00000000-0000-4000-8000-000000000001")
AT = datetime(2026, 11, 30, 12, 0, tzinfo=timezone.utc)


def stored(**changes) -> FeedbackResponse:
    fields = dict(query_id=QUERY, rank=1, feedback_type=FeedbackType.WISHLISTED,
                  comment=None, created_at=AT, duplicate=False)
    return FeedbackResponse(**{**fields, **changes})


# ── the request contract ──


def test_a_feedback_type_and_comment_are_read():
    req = FeedbackRequest(query_id=QUERY, rank=2, feedback_type="ALREADY_PLAYED",
                          comment="Finished it last year")
    assert (req.feedback_type, req.comment, req.vote) == (
        FeedbackType.ALREADY_PLAYED, "Finished it last year", None)


def test_a_blank_comment_is_no_comment_and_one_is_trimmed():
    assert FeedbackRequest(query_id=QUERY, rank=1, feedback_type="WISHLISTED",
                           comment="   ").comment is None
    assert FeedbackRequest(query_id=QUERY, rank=1, feedback_type="WISHLISTED",
                           comment="  soon  ").comment == "soon"


def test_the_old_thumbs_down_reads_as_not_interested():
    req = FeedbackRequest(query_id=QUERY, rank=1, vote="down", title="Hades")
    assert (req.feedback_type, req.vote) == (FeedbackType.NOT_INTERESTED, Vote.down)


def test_the_old_thumbs_up_has_no_feedback_type():
    req = FeedbackRequest(query_id=QUERY, rank=1, vote="up")
    assert (req.feedback_type, req.vote) == (None, Vote.up)


@pytest.mark.parametrize("body", [
    {"rank": 1},                                                   # no rating
    {"rank": 1, "feedback_type": "WISHLISTED", "vote": "down"},    # both
    {"rank": 1, "feedback_type": "LOVED_IT"},                      # unknown type
    {"rank": 0, "feedback_type": "WISHLISTED"},                    # ranks start at 1
    {"feedback_type": "WISHLISTED"},                               # no rank
    {"rank": 1, "feedback_type": "WISHLISTED", "comment": "x" * 501},
])
def test_an_invalid_body_is_rejected(body):
    with pytest.raises(ValidationError):
        FeedbackRequest(query_id=QUERY, **body)


def test_a_500_character_comment_is_allowed():
    assert len(FeedbackRequest(query_id=QUERY, rank=1, feedback_type="WISHLISTED",
                               comment="x" * 500).comment) == 500


# ── the route ──


@pytest.fixture
def client():
    # No `with`: the lifespan warms the embedding model, which feedback never uses.
    return TestClient(create_app())


@pytest.fixture
def answer(monkeypatch):
    """Make insert_feedback return (or raise) `result`, and record its calls."""
    calls: list[tuple[UUID, FeedbackRequest]] = []

    def set_answer(result):
        async def insert_feedback(user_id, req):
            calls.append((user_id, req))
            if isinstance(result, Exception):
                raise result
            return result
        monkeypatch.setattr(repositories, "insert_feedback", insert_feedback)
        return calls

    return set_answer


def post(client, **body):
    return client.post("/api/feedback", json={"query_id": str(QUERY), "rank": 1, **body})


def test_new_feedback_is_201_with_what_was_stored(client, answer):
    calls = answer(stored(comment="Looks great"))

    res = post(client, feedback_type="WISHLISTED", comment="Looks great")

    assert res.status_code == 201
    body = res.json()
    assert (body["feedback_type"], body["comment"], body["duplicate"]) == (
        "WISHLISTED", "Looks great", False)
    assert body["created_at"].startswith("2026-11-30T12:00")
    [(_, req)] = calls
    assert (req.query_id, req.rank, req.feedback_type) == (QUERY, 1, FeedbackType.WISHLISTED)


def test_a_repeat_is_200_with_the_first_feedback(client, answer):
    # AC4 at the route: the stored row comes back, not the repeat's values.
    answer(stored(feedback_type=FeedbackType.WISHLISTED, duplicate=True))

    res = post(client, feedback_type="NOT_INTERESTED")

    assert res.status_code == 200
    assert (res.json()["feedback_type"], res.json()["duplicate"]) == ("WISHLISTED", True)


def test_no_recommendation_there_is_404(client, answer):
    answer(None)
    res = post(client, feedback_type="WISHLISTED")
    assert res.status_code == 404
    assert res.json()["detail"]["error"] == "recommendation_not_found"


def test_a_thumbs_up_the_schema_cant_store_is_422(client, answer):
    answer(repositories.ThumbsUpUnsupported("no type"))
    res = post(client, vote="up")
    assert res.status_code == 422
    assert res.json()["detail"]["error"] == "thumbs_up_unsupported"


def test_a_database_failure_is_503(client, answer):
    answer(RuntimeError("connection refused"))
    res = post(client, feedback_type="WISHLISTED")
    assert res.status_code == 503
    assert res.json()["detail"]["error"] == "db_unavailable"


def test_an_invalid_body_never_reaches_the_database(client, answer):
    calls = answer(stored())
    assert post(client).status_code == 422
    assert post(client, feedback_type="WISHLISTED", comment="x" * 501).status_code == 422
    assert calls == []


# ── insert_feedback: first wins, against a fake cursor ──


class FakeCursor:
    def __init__(self, rows: list) -> None:
        self.rows = rows          # what each fetchone returns, in order
        self.executed: list[tuple[str, dict]] = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def execute(self, sql, params=None):
        self.executed.append((sql, params))

    async def fetchone(self):
        return self.rows.pop(0)


class FakeConnection:
    def __init__(self, cur: FakeCursor) -> None:
        self.cur = cur
        self.commits = 0

    def cursor(self):
        return self.cur

    async def commit(self):
        self.commits += 1


@pytest.fixture
def fake_db(monkeypatch):
    def install(shape: str, rows: list) -> FakeConnection:
        conn = FakeConnection(FakeCursor(rows))

        @asynccontextmanager
        async def connection():
            yield conn

        async def catalogue_shape():
            return shape

        monkeypatch.setattr(repositories, "connection", connection)
        monkeypatch.setattr(repositories, "catalogue_shape", catalogue_shape)
        return conn

    return install


def run(req: FeedbackRequest):
    return asyncio.run(repositories.insert_feedback(USER, req))


def wishlist(**changes) -> FeedbackRequest:
    return FeedbackRequest(**{"query_id": QUERY, "rank": 1, "feedback_type": "WISHLISTED",
                              "comment": "soon", **changes})


@pytest.mark.parametrize("shape", ["hosted", "legacy"])
def test_a_new_row_is_returned_as_stored(fake_db, shape):
    conn = fake_db(shape, [("WISHLISTED", "soon", AT)])

    result = run(wishlist())

    assert result == stored(comment="soon")
    [(sql, params)] = conn.cur.executed
    assert sql.startswith("insert into") and "do nothing" in sql
    assert params == {"query_id": str(QUERY), "rank": 1, "user_id": str(USER),
                      "type": "WISHLISTED", "vote": None, "comment": "soon"}
    assert conn.commits == 1


@pytest.mark.parametrize("shape", ["hosted", "legacy"])
def test_a_repeat_reads_back_the_first_row(fake_db, shape):
    # The insert hits the unique key and returns nothing; the stored row is read.
    conn = fake_db(shape, [None, ("NOT_INTERESTED", None, AT)])

    result = run(wishlist())

    assert result == stored(feedback_type=FeedbackType.NOT_INTERESTED, duplicate=True)
    assert [sql.split()[0] for sql, _ in conn.cur.executed] == ["insert", "select"]


@pytest.mark.parametrize("shape", ["hosted", "legacy"])
def test_no_recommendation_there_is_none(fake_db, shape):
    fake_db(shape, [None, None])
    assert run(wishlist()) is None


@pytest.mark.parametrize("shape", ["hosted", "legacy"])
def test_only_the_users_own_queries_are_written_or_read(shape):
    # Another user's query_id must find no recommendation.
    assert "q.user_id = %(user_id)s" in repositories._INSERT_FEEDBACK_SQL[shape]
    assert "user_id = %(user_id)s" in repositories._STORED_FEEDBACK_SQL[shape]


def test_a_thumbs_up_is_refused_on_hosted_before_any_write(fake_db):
    conn = fake_db("hosted", [])
    with pytest.raises(repositories.ThumbsUpUnsupported):
        run(FeedbackRequest(query_id=QUERY, rank=1, vote="up"))
    assert conn.cur.executed == []


def test_a_thumbs_up_is_kept_as_a_vote_on_the_local_schema(fake_db):
    conn = fake_db("legacy", [(None, None, AT)])

    result = run(FeedbackRequest(query_id=QUERY, rank=1, vote="up"))

    assert result is not None and result.feedback_type is None
    [(_, params)] = conn.cur.executed
    assert (params["vote"], params["type"]) == ("up", None)
