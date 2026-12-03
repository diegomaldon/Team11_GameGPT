"""Feedback-weighted retrieval (TM11-86, REQ038).

One group per acceptance criterion, then the recommend route. The vector store
and database are faked, so these run offline. test_feedback_weighting_db.py
runs AC2's before and after against the seeded demo account.
"""

from __future__ import annotations

import asyncio
import math
from uuid import UUID, uuid4

import psycopg
import pytest
from fastapi.testclient import TestClient

from api.db import repositories
from api.main import create_app
from api.models import FeedbackType, GameCandidate, Recommendation
from api.routers import recommend as recommend_router
from api.services import DeduplicationService, RAGPipeline
from api.services import feedback_weighting
from api.services.feedback_weighting import (
    EMPTY_PROFILE,
    MAX_ADJUSTMENT,
    SATURATION,
    FeedbackSignal,
    build_profile,
    profile_from_rows,
)
from api.services.hybrid_retrieval import HybridRetriever, merge_and_score
from api.services.query_parser import ParsedQuery, QueryParser
from api.services.rag_pipeline import RecommendOutcome

NOT_INTERESTED = FeedbackType.NOT_INTERESTED
WISHLISTED = FeedbackType.WISHLISTED
ALREADY_PLAYED = FeedbackType.ALREADY_PLAYED

ONE_REACTION = MAX_ADJUSTMENT * math.tanh(1 / SATURATION)


def game(title, similarity, *, genres=(), tags=()):
    return GameCandidate(
        game_id=uuid4(), title=title, similarity=similarity,
        genres=list(genres), tags=list(tags), platforms=["steam"],
    )


def reaction(kind, *, genres=(), tags=(), game_id=None):
    return FeedbackSignal(kind, tuple(genres), tuple(tags), game_id)


def titles(scored) -> list[str]:
    return [s.candidate.title for s in scored]


# A small catalogue where two genres sit close together on similarity.
ROGUELIKE = game("Dead Cells", 0.80, genres=["Action", "Roguelike"], tags=["roguelike", "pixel"])
ROGUELIKE_2 = game("Enter the Gungeon", 0.79, genres=["Action", "Roguelike"],
                   tags=["roguelike", "bullet hell"])
COZY = game("A Short Hike", 0.77, genres=["Adventure"], tags=["cozy", "relaxing"])
COZY_2 = game("Unpacking", 0.76, genres=["Puzzle"], tags=["cozy", "relaxing"])
CATALOGUE = [ROGUELIKE, ROGUELIKE_2, COZY, COZY_2]


# ───── AC1: Not interested down-weights similar genres and tags; Wishlisted up-weights them ─────


def test_not_interested_down_weights_games_sharing_its_genres_and_tags():
    profile = build_profile([reaction(NOT_INTERESTED, genres=["Roguelike"], tags=["roguelike"])])

    assert profile.adjustment(ROGUELIKE_2.genres, ROGUELIKE_2.tags) < 0
    assert profile.adjustment(COZY.genres, COZY.tags) == 0


def test_wishlisted_up_weights_games_sharing_its_genres_and_tags():
    profile = build_profile([reaction(WISHLISTED, genres=["Adventure"], tags=["cozy"])])

    assert profile.adjustment(COZY.genres, COZY.tags) > 0
    assert profile.adjustment(ROGUELIKE.genres, ROGUELIKE.tags) == 0


def test_already_played_moves_nothing():
    profile = build_profile([reaction(ALREADY_PLAYED, genres=["Roguelike"], tags=["roguelike"])])

    assert not profile
    assert profile.reactions == 1
    assert profile.adjustment(ROGUELIKE.genres, ROGUELIKE.tags) == 0


def test_matching_ignores_case():
    profile = build_profile([reaction(WISHLISTED, genres=["ADVENTURE"], tags=["Cozy"])])

    assert profile.adjustment(["adventure"], ["COZY"]) > 0


def test_retrieval_reorders_toward_wishlisted_and_away_from_not_interested():
    before = merge_and_score([CATALOGUE], ParsedQuery())
    profile = build_profile([
        reaction(NOT_INTERESTED, genres=ROGUELIKE.genres, tags=ROGUELIKE.tags),
        reaction(WISHLISTED, genres=COZY.genres, tags=COZY.tags),
    ])
    after = merge_and_score([CATALOGUE], ParsedQuery(), profile=profile)

    assert titles(before) == ["Dead Cells", "Enter the Gungeon", "A Short Hike", "Unpacking"]
    assert titles(after)[:2] == ["A Short Hike", "Unpacking"]
    assert titles(after)[-1] == "Dead Cells"
    assert all(s.feedback < 0 for s in after if "Roguelike" in s.candidate.genres)


def test_the_profile_reads_only_feedback_types_it_knows():
    profile = profile_from_rows([
        ("NOT_INTERESTED", str(ROGUELIKE.game_id), ["Roguelike"], ["roguelike"]),
        ("THUMBS_UP", None, ["Adventure"], ["cozy"]),  # not a FeedbackType: skipped
    ])

    assert set(profile.genres) == {"roguelike"}
    assert profile.reactions == 1
    assert profile.excluded_ids == {ROGUELIKE.game_id}


@pytest.mark.asyncio
async def test_the_profile_is_loaded_for_that_user_only(monkeypatch):
    asked: list[UUID] = []

    async def signals(user_id, *, limit):
        asked.append(user_id)
        return [("WISHLISTED", None, ["Adventure"], ["cozy"])]

    monkeypatch.setattr(feedback_weighting, "has_db", lambda: True)
    monkeypatch.setattr(feedback_weighting.repositories, "list_feedback_signals", signals)
    user = uuid4()

    profile = await feedback_weighting.load_profile(user)

    assert asked == [user]
    assert profile.genres == {"adventure": pytest.approx(math.tanh(1 / SATURATION), abs=1e-6)}


@pytest.mark.asyncio
async def test_no_database_means_no_weighting(monkeypatch):
    monkeypatch.setattr(feedback_weighting, "has_db", lambda: False)

    assert await feedback_weighting.load_profile(uuid4()) is EMPTY_PROFILE


# ───── the reacted-to game itself (PR #84 review) ─────


def test_a_not_interested_game_never_comes_back():
    # The review's case: X leads Y by 0.06, more than a penalty could close.
    x = game("Game X", 0.80, genres=["Action"], tags=["arena"])
    y = game("Game Y", 0.74, genres=["Puzzle"], tags=["calm"])
    profile = build_profile([reaction(NOT_INTERESTED, genres=x.genres, tags=x.tags,
                                      game_id=x.game_id)])

    assert titles(merge_and_score([[x, y]], ParsedQuery(), profile=profile)) == ["Game Y"]


def test_an_already_played_game_never_comes_back_and_misses_the_cache():
    profile = build_profile([reaction(ALREADY_PLAYED, genres=COZY.genres, tags=COZY.tags,
                                      game_id=COZY.game_id)])

    assert "A Short Hike" not in titles(merge_and_score([CATALOGUE], ParsedQuery(),
                                                        profile=profile))
    # Played moves no weights, but the profile, and its fingerprint, still change.
    assert not profile.genres and not profile.tags
    assert profile and profile.fingerprint != EMPTY_PROFILE.fingerprint


def test_a_wishlisted_game_can_come_back():
    profile = build_profile([reaction(WISHLISTED, genres=COZY.genres, tags=COZY.tags,
                                      game_id=COZY.game_id)])

    assert not profile.excluded_ids
    assert "A Short Hike" in titles(merge_and_score([CATALOGUE], ParsedQuery(), profile=profile))


# ───── AC2: before and after query (offline; the seeded DB version is in *_db.py) ─────


class FakeEmbedding:
    async def embed_query(self, text):
        return [0.1] * 384


class FakeStore:
    def __init__(self, catalogue):
        self.catalogue = catalogue

    async def top_k(self, embedding, k=20, filters=None):
        return sorted(self.catalogue, key=lambda c: -c.similarity)[:k]


class OwnsNothing:
    async def filter_owned(self, user_id, candidates):
        return list(candidates)


class RecordingLLM:
    def __init__(self):
        self.seen: list[str] = []

    async def rank(self, query, candidates, n=3):
        self.seen = [c.title for c in candidates]
        return [Recommendation(rank=i, title=c.title, reason="fits") for i, c in
                enumerate(candidates[:n], start=1)]


async def _no_catalogue():
    return None


@pytest.mark.asyncio
async def test_the_same_query_returns_different_results_after_feedback():
    llm = RecordingLLM()
    pipeline = RAGPipeline(
        FakeEmbedding(), FakeStore(CATALOGUE), OwnsNothing(), llm,
        k=2, n=2, refill_k=2, parser=QueryParser(load_titles=_no_catalogue),
    )
    before = await pipeline.recommend_outcome(uuid4(), "something to play tonight")
    profile = build_profile([
        reaction(NOT_INTERESTED, genres=ROGUELIKE.genres, tags=ROGUELIKE.tags),
        reaction(WISHLISTED, genres=COZY.genres, tags=COZY.tags),
    ])
    after = await pipeline.recommend_outcome(
        uuid4(), "something to play tonight", profile=profile
    )

    assert [r.title for r in before.recommendations] == ["Dead Cells", "Enter the Gungeon"]
    # Past the k=2 cut before feedback, both cozy games make it in after.
    assert [r.title for r in after.recommendations] == ["A Short Hike", "Unpacking"]


@pytest.mark.asyncio
async def test_an_empty_profile_retrieves_exactly_as_before():
    store = FakeStore(CATALOGUE)
    plain = await HybridRetriever(store).retrieve([0.1], ParsedQuery(), k=4)
    weighted = await HybridRetriever(store).retrieve([0.1], ParsedQuery(), k=4,
                                                     profile=EMPTY_PROFILE)

    assert plain == weighted


# ───── AC3: weighting bounded so one reaction cannot dominate ─────


def test_one_reaction_moves_a_score_by_at_most_a_third_of_the_cap():
    profile = build_profile([reaction(NOT_INTERESTED, genres=["Roguelike"], tags=["roguelike"])])

    shift = profile.adjustment(["Roguelike"], ["roguelike"])

    assert shift == pytest.approx(-ONE_REACTION, abs=1e-6)
    assert abs(shift) < MAX_ADJUSTMENT / 2


def test_one_reaction_cannot_overturn_a_clearly_better_match():
    strong = game("Hades II", 0.90, genres=["Roguelike"], tags=["roguelike"])
    weak = game("Spiritfarer", 0.70, genres=["Adventure"], tags=["cozy"])
    profile = build_profile([
        reaction(NOT_INTERESTED, genres=["Roguelike"], tags=["roguelike"]),
    ])

    assert titles(merge_and_score([[strong, weak]], ParsedQuery(), profile=profile)) == [
        "Hades II", "Spiritfarer",
    ]


def test_no_amount_of_feedback_moves_a_score_past_the_cap():
    many = [reaction(NOT_INTERESTED, genres=["Roguelike"], tags=["roguelike"])] * 500
    profile = build_profile(many)

    shift = profile.adjustment(["Roguelike"], ["roguelike"])

    assert -MAX_ADJUSTMENT <= shift < 0
    assert shift == pytest.approx(-MAX_ADJUSTMENT, abs=1e-3)


def test_a_shared_tag_moves_a_game_by_its_share_of_tags():
    profile = build_profile([reaction(NOT_INTERESTED, tags=["pixel"])])

    all_shared = profile.adjustment([], ["pixel"])
    one_in_four = profile.adjustment([], ["pixel", "cozy", "farming", "relaxing"])

    assert one_in_four == pytest.approx(all_shared / 4, abs=1e-6)


def test_opposite_reactions_cancel():
    profile = build_profile([
        reaction(NOT_INTERESTED, genres=["Roguelike"]),
        reaction(WISHLISTED, genres=["Roguelike"]),
    ])

    assert not profile
    assert profile.adjustment(["Roguelike"], []) == 0


def test_the_fingerprint_follows_the_profile():
    one = build_profile([reaction(WISHLISTED, genres=["Adventure"])])
    same = build_profile([reaction(WISHLISTED, genres=["adventure"])])
    two = build_profile([reaction(WISHLISTED, genres=["Adventure"])] * 2)
    played = build_profile([reaction(WISHLISTED, genres=["Adventure"]),
                            reaction(ALREADY_PLAYED, game_id=COZY.game_id)])

    assert EMPTY_PROFILE.fingerprint == "none"
    assert one.fingerprint == same.fingerprint
    assert one.fingerprint != two.fingerprint
    assert one.fingerprint != played.fingerprint


# ───── the recommend route ─────


class CountingPipeline:
    runs = 0
    profiles: list = []

    def __init__(self, *args, **kwargs):
        pass

    async def recommend_outcome(self, user_id, query, *, timings=None, profile=None):
        type(self).runs += 1
        type(self).profiles.append(profile)
        return RecommendOutcome(recommendations=[
            Recommendation(rank=1, title="A Short Hike", reason="Cozy."),
        ])


@pytest.fixture
def client(monkeypatch):
    state = {"profile": EMPTY_PROFILE}

    async def fingerprint(self, user_id):
        return "3:abc"

    async def profile(user_id):
        if isinstance(state["profile"], Exception):
            raise state["profile"]
        return state["profile"]

    async def no_save(**_):
        return None

    monkeypatch.setattr(DeduplicationService, "library_fingerprint", fingerprint)
    monkeypatch.setattr(recommend_router, "load_profile", profile)
    monkeypatch.setattr("api.db.repositories.save_query_history", no_save)
    monkeypatch.setattr(recommend_router, "RAGPipeline", CountingPipeline)
    CountingPipeline.runs = 0
    CountingPipeline.profiles = []
    return TestClient(create_app()), state


def _ask(client):
    resp = client.post("/api/recommend", json={"query": "something cozy"})
    assert resp.status_code == 200
    return resp.json()


def test_new_feedback_misses_the_cache(client):
    api, state = client
    _ask(api)
    _ask(api)
    assert CountingPipeline.runs == 1  # same library, same feedback: a cache hit

    state["profile"] = build_profile([reaction(WISHLISTED, genres=["Adventure"])])
    _ask(api)

    assert CountingPipeline.runs == 2
    assert CountingPipeline.profiles[-1] is state["profile"]


def test_an_already_played_reaction_misses_the_cache(client):
    api, state = client
    _ask(api)
    state["profile"] = build_profile([reaction(ALREADY_PLAYED, game_id=COZY.game_id)])
    _ask(api)

    assert CountingPipeline.runs == 2


def test_the_profile_and_fingerprint_reads_run_together(client, monkeypatch):
    api, state = client
    started: list[str] = []
    both = asyncio.Event()

    async def fingerprint(self, user_id):
        started.append("fingerprint")
        if len(started) == 2:
            both.set()
        try:
            await asyncio.wait_for(both.wait(), timeout=1)
        except TimeoutError:
            started.append("timed out")  # the route swallows it, so record it
            raise
        return "3:abc"

    async def profile(user_id):
        started.append("profile")
        if len(started) == 2:
            both.set()
        try:  # times out if the reads run one after the other
            await asyncio.wait_for(both.wait(), timeout=1)
        except TimeoutError:
            started.append("timed out")
            raise
        return EMPTY_PROFILE

    monkeypatch.setattr(DeduplicationService, "library_fingerprint", fingerprint)
    monkeypatch.setattr(recommend_router, "load_profile", profile)

    _ask(api)

    assert sorted(started) == ["fingerprint", "profile"]


def test_the_profile_read_is_timed_on_its_own(client, caplog):
    api, state = client
    state["profile"] = build_profile([reaction(WISHLISTED, genres=["Adventure"])])

    with caplog.at_level("INFO", logger="gamegpt.recommend"):
        _ask(api)

    [line] = [r for r in caplog.records if r.getMessage() == "recommend.feedback_profile"]
    assert line.feedback_ms >= 0
    assert line.reactions == 1 and line.genres == 1 and line.excluded == 0


def test_a_failed_feedback_read_still_recommends_unweighted(client):
    api, state = client
    state["profile"] = RuntimeError("db down")

    body = _ask(api)

    assert body["recommendations"][0]["title"] == "A Short Hike"
    assert CountingPipeline.profiles == [EMPTY_PROFILE]  # unweighted


def test_a_failed_feedback_read_skips_the_cache(client):
    # TM11-96 B3: with no feedback yet, the answer is cached under "fb:none". After a
    # Not interested, a failed read also fingerprints as "none", so it must not read
    # that entry back (it would bring the rejected game back), nor store over it.
    api, state = client
    _ask(api)                       # no feedback yet: cached
    state["profile"] = RuntimeError("db down")
    _ask(api)
    _ask(api)

    assert CountingPipeline.runs == 3  # neither failed read was served from the cache

    state["profile"] = EMPTY_PROFILE
    _ask(api)
    assert CountingPipeline.runs == 3  # the original entry is still there, unchanged


# ───── the SQL, pinned on both schemas (PR #84 review) ─────
#
# The hosted shape has never run against the hosted project, and a failed read
# only logs recommend.feedback_unavailable, so a broken query would quietly turn
# the feature off. These pin what each shape sends.


class FakeCursor:
    def __init__(self, rows):
        self.rows = rows
        self.sent: list[tuple[str, tuple]] = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def execute(self, sql, params=()):
        self.sent.append((sql, params))

    async def fetchall(self):
        return self.rows


class FakeConnection:
    def __init__(self, cursor):
        self._cursor = cursor

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    def cursor(self):
        return self._cursor


def _use_shape(monkeypatch, shape, cursor):
    async def current_shape():
        return shape

    monkeypatch.setattr(repositories, "catalogue_shape", current_shape)
    monkeypatch.setattr(repositories, "connection", lambda: FakeConnection(cursor))


HOSTED_SIGNALS_SQL = (
    "select f.feedback_type::text, r.game_id, g.genres, g.tags "
    "from public.recommendation_feedback f "
    "join public.recommendations r on r.recommendation_id = f.recommendation_id "
    "join public.games g on g.game_id = r.game_id "
    "where f.user_id = %s "
    "order by f.created_at desc limit %s"
)
LEGACY_SIGNALS_SQL = (
    "select f.feedback_type, f.game_id, g.genres, g.tags "
    "from recommendation_feedback f "
    "join queries q on q.id = f.query_id "
    "join games g on g.id = f.game_id "
    "where q.user_id = %s and f.feedback_type is not null "
    "order by f.created_at desc limit %s"
)


@pytest.mark.asyncio
@pytest.mark.parametrize("shape,expected", [
    ("hosted", HOSTED_SIGNALS_SQL), ("legacy", LEGACY_SIGNALS_SQL),
])
async def test_each_schema_sends_its_pinned_feedback_query(monkeypatch, shape, expected):
    game_id = uuid4()
    cursor = FakeCursor([("NOT_INTERESTED", str(game_id), ["Roguelike"], None)])
    _use_shape(monkeypatch, shape, cursor)
    user = uuid4()

    rows = await repositories.list_feedback_signals(user, limit=200)

    assert cursor.sent == [(expected, (str(user), 200))]
    assert rows == [("NOT_INTERESTED", game_id, ["Roguelike"], [])]


@pytest.mark.asyncio
async def test_the_optional_feedback_read_retries_once(monkeypatch):
    calls = []

    class Down:
        async def __aenter__(self):
            calls.append(1)
            raise psycopg.OperationalError("db down")

        async def __aexit__(self, *exc):
            return False

    async def legacy():
        return "legacy"

    monkeypatch.setattr(repositories, "catalogue_shape", legacy)
    monkeypatch.setattr(repositories, "connection", lambda: Down())

    with pytest.raises(psycopg.OperationalError):
        await repositories.list_feedback_signals(uuid4(), limit=200)
    assert len(calls) == 2  # the first try and one retry
