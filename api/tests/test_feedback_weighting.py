"""Feedback-weighted retrieval (TM11-86, REQ038).

One group per acceptance criterion, then the recommend route. The vector store
and database are faked, so these run offline. test_feedback_weighting_db.py
runs AC2's before and after against the seeded demo account.
"""

from __future__ import annotations

import math
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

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


def reaction(kind, *, genres=(), tags=()):
    return FeedbackSignal(kind, tuple(genres), tuple(tags))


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
        ("NOT_INTERESTED", ["Roguelike"], ["roguelike"]),
        ("THUMBS_UP", ["Adventure"], ["cozy"]),  # not a FeedbackType: skipped
    ])

    assert set(profile.genres) == {"roguelike"}
    assert profile.reactions == 1


@pytest.mark.asyncio
async def test_the_profile_is_loaded_for_that_user_only(monkeypatch):
    asked: list[UUID] = []

    async def signals(user_id, *, limit):
        asked.append(user_id)
        return [("WISHLISTED", ["Adventure"], ["cozy"])]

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

    assert EMPTY_PROFILE.fingerprint == "none"
    assert one.fingerprint == same.fingerprint
    assert one.fingerprint != two.fingerprint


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


def test_a_failed_feedback_read_still_recommends_unweighted(client):
    api, state = client
    state["profile"] = RuntimeError("db down")

    body = _ask(api)

    assert body["recommendations"][0]["title"] == "A Short Hike"
    assert CountingPipeline.profiles == [EMPTY_PROFILE]  # unweighted
