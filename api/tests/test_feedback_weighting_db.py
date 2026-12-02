"""Feedback-weighted retrieval against the seeded demo account (TM11-86 AC1, AC2).

Reads the account's stored feedback through repositories.list_feedback_signals,
stores one more reaction the way POST /api/feedback does, and checks that the
same search scores games sharing its genres and tags differently afterwards.

Writes a row, so like test_feedback_db.py it only runs on the local schema
(CI's db-seeded job, or a database built with scripts/seed_demo.py and
scripts/embed_games.py), and deletes what it wrote. Skips when DATABASE_URL is
unset, unreachable or the hosted schema.
"""

from __future__ import annotations

import asyncio
from uuid import UUID, uuid4

import psycopg
import pytest

from api.config import get_settings
from api.db import connection, has_db, repositories
from api.db.schema import catalogue_shape
from api.models import FeedbackRequest, FeedbackType
from api.services.embedding import EmbeddingService
from api.services.feedback_weighting import EMPTY_PROFILE, load_profile
from api.services.hybrid_retrieval import merge_and_score
from api.services.query_parser import ParsedQuery
from api.services.vector_store import VectorStore

DEV_USER = UUID(get_settings().dev_user_id)
# The seeded "cozy" query (scripts/seed_demo.py): rank 2, Coffee Talk, has no vote.
COZY_QUERY = "something cozy and relaxing to play after work"


def _run(coro):
    return asyncio.run(coro)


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
def cozy_query_id() -> UUID:
    if not has_db():
        pytest.skip("no DATABASE_URL configured")
    try:
        shape = _run(catalogue_shape())
    except psycopg.Error as exc:
        pytest.skip(f"DB not usable: {type(exc).__name__}")
    if shape != "legacy":
        pytest.skip("writes rows, so it only runs on the local schema")
    rows = _run(_fetch("select id from queries where user_id = %s and text = %s",
                       str(DEV_USER), COZY_QUERY))
    if not rows:
        pytest.skip("no demo account: run scripts/seed_demo.py")
    return UUID(str(rows[0][0]))


@pytest.fixture
def wishlisted_coffee_talk(cozy_query_id):
    _run(_execute("delete from recommendation_feedback where query_id = %s and rank = 2",
                  str(cozy_query_id)))
    stored = _run(repositories.insert_feedback(DEV_USER, FeedbackRequest(
        query_id=cozy_query_id, rank=2, feedback_type=FeedbackType.WISHLISTED,
    )))
    assert stored is not None and not stored.duplicate
    yield
    _run(_execute("delete from recommendation_feedback where query_id = %s and rank = 2",
                  str(cozy_query_id)))


def test_ac1_the_seeded_not_interested_is_read_with_its_games_genres(cozy_query_id):
    signals = _run(repositories.list_feedback_signals(DEV_USER, limit=200))

    # Seeded: one thumbs-down (read as NOT_INTERESTED) and four untyped thumbs-ups.
    assert [(t, sorted(g)) for t, _, g, _ in signals] == [
        ("NOT_INTERESTED", ["Metroidvania", "Roguelike"]),
    ]
    dead_cells = _run(_fetch("select id from games where title = 'Dead Cells'"))
    assert signals[0][1] == UUID(str(dead_cells[0][0]))


def test_the_seeded_not_interested_game_is_never_retrieved(cozy_query_id):
    if not _run(_fetch("select 1 from games where embedding is not null limit 1")):
        pytest.skip("no embeddings: run scripts/embed_games.py")
    embedding = _run(EmbeddingService().embed_query("a fast, hard roguelike like Dead Cells"))
    leg = _run(VectorStore().top_k(embedding, k=167))
    profile = _run(load_profile(DEV_USER))

    assert "Dead Cells" in [c.title for c in leg]
    assert "Dead Cells" not in [s.candidate.title for s in
                                merge_and_score([leg], ParsedQuery(), profile=profile)]


def test_ac1_another_users_feedback_is_never_read(cozy_query_id):
    assert _run(repositories.list_feedback_signals(uuid4(), limit=200)) == []
    assert _run(load_profile(uuid4())) == EMPTY_PROFILE


def test_ac2_a_new_wishlist_reweights_the_same_search(cozy_query_id, wishlisted_coffee_talk):
    if not _run(_fetch("select 1 from games where embedding is not null limit 1")):
        pytest.skip("no embeddings: run scripts/embed_games.py")
    query = "something fun to play this weekend"
    embedding = _run(EmbeddingService().embed_query(query))
    leg = _run(VectorStore().top_k(embedding, k=50))

    after_profile = _run(load_profile(DEV_USER))
    before = {s.candidate.title: s for s in merge_and_score([leg], ParsedQuery())}
    after = {s.candidate.title: s for s in merge_and_score([leg], ParsedQuery(),
                                                         profile=after_profile)}

    assert after_profile.genres["simulation"] > 0  # from Coffee Talk
    assert after_profile.genres["roguelike"] < 0   # the seeded Dead Cells
    # A game that is both Simulation and Roguelike can cancel out, so compare
    # only games whose weighted attributes all point the same way.
    def leaning(s):
        attrs = [after_profile.genres.get(g.lower(), 0.0) for g in s.candidate.genres]
        attrs += [after_profile.tags.get(t.lower(), 0.0) for t in s.candidate.tags]
        if any(a > 0 for a in attrs) and not any(a < 0 for a in attrs):
            return 1
        if any(a < 0 for a in attrs) and not any(a > 0 for a in attrs):
            return -1
        return 0

    risers = [t for t, s in after.items() if leaning(s) == 1]
    fallers = [t for t, s in after.items() if leaning(s) == -1]
    assert risers, "the search should reach a game like Coffee Talk"
    assert all(after[t].score > before[t].score for t in risers)
    assert all(after[t].score < before[t].score for t in fallers)
    unweighted = [t for t, s in after.items() if s.feedback == 0]
    assert all(after[t].score == before[t].score for t in unweighted)
