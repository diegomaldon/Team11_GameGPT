"""Feedback-weighted retrieval (TM11-86, REQ038).

TM11-83 stores what the player said about each recommendation. This is the
half that learns from it: the genres and tags of games the player marked
NOT_INTERESTED count against other games that share them, and those of games
they WISHLISTED count for them. ALREADY_PLAYED says nothing about which
genres the player likes (played isn't liked), so it moves no weights. A legacy
thumbs `vote` with no feedback_type is not read.

The game itself is a different matter. A game marked NOT_INTERESTED or
ALREADY_PLAYED is never recommended to that player again: it is in
`excluded_ids`, and the hybrid retriever drops it with the games the query rules
out. A small penalty wasn't enough, because a close match would stay at #1 (PR #84
review). A WISHLISTED game can still come back.

The profile is per user, built from their own feedback only:

  net(attr)      = sum of +1 (WISHLISTED) and -1 (NOT_INTERESTED) over every
                   reacted-to game carrying attr
  affinity(attr) = tanh(net / SATURATION)            always inside (-1, 1)

and a candidate's adjustment is

  overlap(kind)  = sum of affinity over the candidate's attrs of that kind
                   / how many attrs of that kind it has
  adjustment     = MAX_ADJUSTMENT * mean(overlap(genres), overlap(tags))

added to its hybrid retrieval score (TM11-65), which is 0..1. Three bounds
keep one reaction from dominating (AC3):

  * tanh saturates, so a single reaction gives each attr at most
    tanh(1 / SATURATION) ≈ 0.32 of the full swing, and no amount of feedback
    takes it past 1.
  * the overlap is a share of the candidate's own attrs, so a game that shares
    one tag out of ten moves a tenth as much as one that shares all ten.
  * MAX_ADJUSTMENT caps the whole shift, so even a saturated profile moves a
    score by at most 0.15. Similarity and the query's own signals still lead.

Only the PROFILE_LIMIT most recent reactions are read, so taste can drift.
Pure and deterministic: the same feedback gives the same profile, and its
fingerprint changes whenever the profile does, excluded games included, which
keys the recommend cache.
"""

from __future__ import annotations

import hashlib
import math
from dataclasses import dataclass, field
from typing import Iterable, Mapping, Sequence
from uuid import UUID

from api.db import has_db, repositories
from api.models import FeedbackType

# One reaction is 1/SATURATION of the way up tanh's curve: 3 gives ≈0.32 for
# one, ≈0.58 for two, ≈0.76 for three agreeing reactions.
SATURATION = 3.0
# The most any profile can move a 0..1 retrieval score, up or down.
MAX_ADJUSTMENT = 0.15
# The most recent reactions read per user.
PROFILE_LIMIT = 200

# Reactions that take the game itself out of that player's results.
EXCLUDES = frozenset({FeedbackType.NOT_INTERESTED, FeedbackType.ALREADY_PLAYED})

SIGNAL: Mapping[FeedbackType, float] = {
    FeedbackType.NOT_INTERESTED: -1.0,
    FeedbackType.WISHLISTED: 1.0,
    FeedbackType.ALREADY_PLAYED: 0.0,
}


@dataclass(frozen=True)
class FeedbackSignal:
    """One stored reaction and the game it was about."""

    feedback_type: FeedbackType
    genres: Sequence[str] = ()
    tags: Sequence[str] = ()
    game_id: UUID | None = None


@dataclass(frozen=True)
class FeedbackProfile:
    """A user's learned affinity per genre and tag, each inside (-1, 1), and the
    games they've ruled out."""

    genres: Mapping[str, float] = field(default_factory=dict)
    tags: Mapping[str, float] = field(default_factory=dict)
    reactions: int = 0
    excluded_ids: frozenset[UUID] = frozenset()

    def __bool__(self) -> bool:
        return bool(self.genres or self.tags or self.excluded_ids)

    @property
    def fingerprint(self) -> str:
        """Changes whenever the profile does. 'none' for an empty one."""
        if not self:
            return "none"
        parts = [f"g:{k}={v:.6f}" for k, v in sorted(self.genres.items())]
        parts += [f"t:{k}={v:.6f}" for k, v in sorted(self.tags.items())]
        parts += [f"x:{g}" for g in sorted(str(g) for g in self.excluded_ids)]
        return hashlib.md5(",".join(parts).encode()).hexdigest()

    def excludes(self, game_id: UUID) -> bool:
        """Whether the player marked this game Not interested or Already played."""
        return game_id in self.excluded_ids

    def adjustment(self, genres: Iterable[str], tags: Iterable[str]) -> float:
        """How much this profile moves a game with these genres and tags."""
        if not (self.genres or self.tags):
            return 0.0
        overlaps = [
            _overlap(genres, self.genres),
            _overlap(tags, self.tags),
        ]
        present = [o for o in overlaps if o is not None]
        if not present:
            return 0.0
        return MAX_ADJUSTMENT * sum(present) / len(present)


EMPTY_PROFILE = FeedbackProfile()


def _overlap(values: Iterable[str], affinity: Mapping[str, float]) -> float | None:
    """Summed affinity over the game's attrs, as a share of them. None if it has none."""
    attrs = {v.lower() for v in values}
    if not attrs:
        return None
    return sum(affinity.get(a, 0.0) for a in attrs) / len(attrs)


def _affinities(net: Mapping[str, float]) -> dict[str, float]:
    return {k: round(math.tanh(v / SATURATION), 6) for k, v in net.items() if v != 0}


def build_profile(signals: Iterable[FeedbackSignal]) -> FeedbackProfile:
    """The profile one user's reactions add up to."""
    genres: dict[str, float] = {}
    tags: dict[str, float] = {}
    excluded: set[UUID] = set()
    reactions = 0
    for s in signals:
        weight = SIGNAL.get(s.feedback_type, 0.0)
        reactions += 1
        if s.game_id is not None and s.feedback_type in EXCLUDES:
            excluded.add(s.game_id)
        if weight == 0:
            continue
        # A genre listed twice on one game still counts once for that reaction.
        for g in {g.lower() for g in s.genres}:
            genres[g] = genres.get(g, 0.0) + weight
        for t in {t.lower() for t in s.tags}:
            tags[t] = tags.get(t, 0.0) + weight
    return FeedbackProfile(
        _affinities(genres), _affinities(tags), reactions, frozenset(excluded),
    )


def profile_from_rows(
    rows: Iterable[tuple[str, UUID | str | None, Sequence[str], Sequence[str]]],
) -> FeedbackProfile:
    """build_profile over (feedback_type, game_id, genres, tags) rows. Unknown types are skipped."""
    signals = []
    for feedback_type, game_id, genres, tags in rows:
        try:
            kind = FeedbackType(feedback_type)
        except ValueError:
            continue
        gid = game_id if isinstance(game_id, UUID) or game_id is None else UUID(str(game_id))
        signals.append(FeedbackSignal(kind, tuple(genres or ()), tuple(tags or ()), gid))
    return build_profile(signals)


async def load_profile(user_id: UUID, *, limit: int = PROFILE_LIMIT) -> FeedbackProfile:
    """The user's profile from their stored feedback. Empty with no database."""
    if not has_db():
        return EMPTY_PROFILE
    return profile_from_rows(await repositories.list_feedback_signals(user_id, limit=limit))
