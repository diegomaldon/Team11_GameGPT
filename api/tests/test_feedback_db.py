"""Feedback against a real Postgres (TM11-83, REQ016).

Saves a query through the recommend route's own repository, posts feedback on
its results, and reads recommendation_feedback back on a new connection. AC4
is the duplicate submission: the second POST stores nothing, answers with the
first feedback, and the database itself refuses a second row.

Writes rows, so like test_query_history_db.py it only runs on the local schema
(CI's db-seeded job, or a database built with scripts/seed_demo.py), and
deletes what it wrote. Skips when DATABASE_URL is unset, unreachable or the
hosted schema. The hosted SQL was checked by hand against a copy of the hosted
migrations; see the PR.
"""

from __future__ import annotations

import asyncio
from uuid import UUID, uuid4

import psycopg
import pytest
from fastapi.testclient import TestClient

from api.config import get_settings
from api.db import connection, has_db, repositories
from api.db.schema import catalogue_shape
from api.main import create_app
from api.models import Recommendation

DEV_USER = UUID(get_settings().dev_user_id)


async def _fetch(sql: str, *params) -> list[tuple]:
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(sql, params)
            return await cur.fetchall()


async def _execute(sql: str, *params) -> None:
    async with connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(sql, params)
        await conn.commit()


@pytest.fixture(scope="module")
def catalogue_games() -> list[tuple[UUID, str]]:
    if not has_db():
        pytest.skip("no DATABASE_URL configured")
    try:
        shape = asyncio.run(catalogue_shape())
    except psycopg.Error as exc:
        pytest.skip(f"DB not usable: {type(exc).__name__}")
    if shape != "legacy":
        pytest.skip("writes rows, so it only runs on the local schema")
    games = asyncio.run(_fetch("select id, title from games order by title limit 3"))
    if len(games) < 3:
        pytest.skip("the catalogue is empty: run scripts/seed_demo.py")
    return games


@pytest.fixture
def query_id(catalogue_games):
    """A saved query with three ranked results; deleted afterwards (feedback cascades)."""
    qid = uuid4()
    asyncio.run(repositories.save_query_history(
        query_id=qid, user_id=DEV_USER, query="tm11-83 feedback",
        recommendations=[
            Recommendation(rank=rank, game_id=game_id, title=title, reason=f"why {title}")
            for rank, (game_id, title) in enumerate(catalogue_games, start=1)
        ],
    ))
    yield qid
    asyncio.run(_execute("delete from queries where id = %s", str(qid)))


@pytest.fixture
def client():
    return TestClient(create_app())


def stored_rows(query_id: UUID) -> list[tuple]:
    return asyncio.run(_fetch(
        "select rank, feedback_type, comment, created_at, title "
        "from recommendation_feedback where query_id = %s order by rank",
        str(query_id),
    ))


def test_feedback_is_written_with_its_type_comment_and_time(client, query_id, catalogue_games):
    # AC1 and AC3.
    res = client.post("/api/feedback", json={
        "query_id": str(query_id), "rank": 2,
        "feedback_type": "ALREADY_PLAYED", "comment": "Finished it last spring",
    })

    assert res.status_code == 201
    [(rank, feedback_type, comment, created_at, title)] = stored_rows(query_id)
    assert (rank, feedback_type, comment) == (2, "ALREADY_PLAYED", "Finished it last spring")
    assert created_at is not None
    assert title == catalogue_games[1][1]  # from the recommendation, not the request
    assert res.json()["created_at"].startswith(created_at.isoformat()[:19])


def test_a_duplicate_submission_keeps_the_first_feedback(client, query_id):
    # AC4: the second POST for the same recommendation stores nothing.
    first = client.post("/api/feedback", json={
        "query_id": str(query_id), "rank": 1, "feedback_type": "WISHLISTED", "comment": "soon",
    })
    again = client.post("/api/feedback", json={
        "query_id": str(query_id), "rank": 1, "feedback_type": "NOT_INTERESTED",
    })

    assert (first.status_code, again.status_code) == (201, 200)
    assert again.json()["duplicate"] is True
    assert (again.json()["feedback_type"], again.json()["comment"]) == ("WISHLISTED", "soon")
    assert again.json()["created_at"] == first.json()["created_at"]
    assert [(r[0], r[1], r[2]) for r in stored_rows(query_id)] == [(1, "WISHLISTED", "soon")]


def test_the_database_itself_refuses_a_second_row(query_id):
    # AC2: the unique key, not just the API, keeps it to one per recommendation.
    insert = ("insert into recommendation_feedback (query_id, rank, feedback_type) "
              "values (%s, 1, %s)")
    asyncio.run(_execute(insert, str(query_id), "WISHLISTED"))
    with pytest.raises(psycopg.errors.UniqueViolation):
        asyncio.run(_execute(insert, str(query_id), "NOT_INTERESTED"))


def test_the_database_checks_the_type_and_comment_length(query_id):
    insert = ("insert into recommendation_feedback (query_id, rank, feedback_type, comment) "
              "values (%s, %s, %s, %s)")
    with pytest.raises(psycopg.errors.CheckViolation):
        asyncio.run(_execute(insert, str(query_id), 1, "LOVED_IT", None))
    with pytest.raises(psycopg.errors.CheckViolation):
        asyncio.run(_execute(insert, str(query_id), 2, "WISHLISTED", "x" * 501))


def test_each_recommendation_takes_its_own_feedback(client, query_id):
    for rank, feedback_type in ((1, "WISHLISTED"), (2, "NOT_INTERESTED"), (3, "ALREADY_PLAYED")):
        assert client.post("/api/feedback", json={
            "query_id": str(query_id), "rank": rank, "feedback_type": feedback_type,
        }).status_code == 201
    assert [(r[0], r[1]) for r in stored_rows(query_id)] == [
        (1, "WISHLISTED"), (2, "NOT_INTERESTED"), (3, "ALREADY_PLAYED"),
    ]


def test_a_rank_the_query_never_had_is_404(client, query_id):
    res = client.post("/api/feedback", json={
        "query_id": str(query_id), "rank": 5, "feedback_type": "WISHLISTED",
    })
    assert res.status_code == 404
    assert stored_rows(query_id) == []


def test_another_users_query_is_404(client, catalogue_games):
    # Feedback only lands on a query the requesting user owns.
    other_user, other_query = uuid4(), uuid4()
    asyncio.run(_execute("insert into users (id, email) values (%s, %s)",
                         str(other_user), f"tm11-83-{other_user}@gamegpt.local"))
    try:
        asyncio.run(repositories.save_query_history(
            query_id=other_query, user_id=other_user, query="someone else's",
            recommendations=[Recommendation(rank=1, game_id=catalogue_games[0][0],
                                            title=catalogue_games[0][1], reason="x")],
        ))
        res = client.post("/api/feedback", json={
            "query_id": str(other_query), "rank": 1, "feedback_type": "WISHLISTED",
        })
        assert res.status_code == 404
        assert stored_rows(other_query) == []
    finally:
        asyncio.run(_execute("delete from users where id = %s", str(other_user)))


def test_the_old_thumbs_still_work_until_tm11_82(client, query_id):
    down = client.post("/api/feedback", json={
        "query_id": str(query_id), "rank": 1, "vote": "down", "title": "ignored",
    })
    up = client.post("/api/feedback", json={"query_id": str(query_id), "rank": 2, "vote": "up"})

    assert (down.status_code, up.status_code) == (201, 201)
    assert asyncio.run(_fetch(
        "select rank, vote, feedback_type from recommendation_feedback "
        "where query_id = %s order by rank", str(query_id),
    )) == [(1, "down", "NOT_INTERESTED"), (2, "up", None)]
