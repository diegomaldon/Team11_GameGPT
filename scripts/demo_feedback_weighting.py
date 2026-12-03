"""Before and after: one query, the seeded account, two new reactions (TM11-86 AC2).

Runs the same query through the live retrieval path (EmbeddingService ->
VectorStore -> HybridRetriever) twice for the demo account:

  before  with the feedback the account already has (scripts/seed_demo.py
          stores one NOT_INTERESTED, on Dead Cells)
  after   once two more reactions are stored the way POST /api/feedback
          stores them: NOT_INTERESTED on Enter the Gungeon, WISHLISTED on
          Coffee Talk

and prints both top-k lists with each game's score and the part of it the
feedback profile contributed. The two reactions are deleted again at the end
unless --keep is given, so `seed_demo.py --check` still passes.

Usage (from the repo root, with the venv active, on a database built with
scripts/seed_demo.py and scripts/embed_games.py):
    python scripts/demo_feedback_weighting.py
    python scripts/demo_feedback_weighting.py --query "fast roguelike" --k 10 --json out.json

Exits 2 when there is no database, it is the hosted schema, or the demo account
is missing. Only the local schema is supported, because it writes rows.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from pathlib import Path
from uuid import UUID

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from api.config import get_settings  # noqa: E402
from api.db import connection, has_db, repositories  # noqa: E402
from api.db.schema import catalogue_shape  # noqa: E402
from api.models import FeedbackRequest, FeedbackType  # noqa: E402
from api.services.embedding import EmbeddingService  # noqa: E402
from api.services.feedback_weighting import FeedbackProfile, load_profile  # noqa: E402
from api.services.hybrid_retrieval import (  # noqa: E402
    DEFAULT_POOL_SIZE,
    ScoredCandidate,
    merge_and_score,
    metadata_filters,
)
from api.services.query_parser import QueryParser  # noqa: E402
from api.services.vector_store import VectorStore  # noqa: E402
from seed_demo import DEMO_QUERIES  # noqa: E402

DEFAULT_QUERY = "something fun to play this weekend"

# (demo query index, rank, reaction): free slots in scripts/seed_demo.py's votes.
NEW_REACTIONS = (
    (1, 3, FeedbackType.NOT_INTERESTED),  # Enter the Gungeon
    (0, 2, FeedbackType.WISHLISTED),      # Coffee Talk
)


async def ranked(query: str, profile: FeedbackProfile, k: int) -> list[ScoredCandidate]:
    """The live hybrid retrieval for `query`, scored with `profile`, best first."""
    parsed = await QueryParser().parse(query)
    embedding = await EmbeddingService().embed_query(query)
    store = VectorStore()
    pool = max(DEFAULT_POOL_SIZE, k)
    legs = [await store.top_k(embedding, k=pool)]
    filters = metadata_filters(parsed)
    if filters is not None:
        legs.append(await store.top_k(embedding, k=pool, filters=filters))
    return merge_and_score(legs, parsed, profile=profile)[:k]


async def add_reactions(user_id: UUID) -> list[tuple[str, str]]:
    added = []
    for query_index, rank, kind in NEW_REACTIONS:
        q = DEMO_QUERIES[query_index]
        stored = await repositories.insert_feedback(
            user_id, FeedbackRequest(query_id=q.query_id, rank=rank, feedback_type=kind)
        )
        if stored is None:
            raise SystemExit("demo account is missing: run scripts/seed_demo.py")
        added.append((q.recommendations[rank - 1].title, kind.value))
    return added


async def remove_reactions() -> None:
    async with connection() as conn:
        async with conn.cursor() as cur:
            for query_index, rank, _ in NEW_REACTIONS:
                await cur.execute(
                    "delete from recommendation_feedback where query_id = %s and rank = %s",
                    (str(DEMO_QUERIES[query_index].query_id), rank),
                )
        await conn.commit()


def rows(scored: list[ScoredCandidate]) -> list[dict]:
    return [
        {"rank": i, "title": s.candidate.title, "score": s.score, "feedback": s.feedback,
         "genres": s.candidate.genres}
        for i, s in enumerate(scored, start=1)
    ]


def print_table(label: str, profile: FeedbackProfile, scored: list[ScoredCandidate]) -> None:
    print(f"\n{label}: {profile.reactions} reaction(s), "
          f"{len(profile.genres)} genre(s) and {len(profile.tags)} tag(s) weighted")
    print(f"{'#':>2}  {'title':<36} {'score':>7} {'feedback':>9}  genres")
    for r in rows(scored):
        print(f"{r['rank']:>2}  {r['title'][:36]:<36} {r['score']:>7.4f} {r['feedback']:>+9.4f}"
              f"  {', '.join(r['genres'])}")


async def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--query", default=DEFAULT_QUERY)
    parser.add_argument("--k", type=int, default=10)
    parser.add_argument("--keep", action="store_true", help="leave the two reactions stored")
    parser.add_argument("--json", type=Path, help="also write both lists here")
    args = parser.parse_args()

    if not has_db():
        print("demo_feedback_weighting: no DATABASE_URL", file=sys.stderr)
        return 2
    if await catalogue_shape() != "legacy":
        print("demo_feedback_weighting: writes rows, so it only runs on the local schema",
              file=sys.stderr)
        return 2
    user_id = UUID(get_settings().dev_user_id)

    await remove_reactions()  # a run stopped half-way left them behind
    before_profile = await load_profile(user_id)
    before = await ranked(args.query, before_profile, args.k)
    try:
        added = await add_reactions(user_id)
        after_profile = await load_profile(user_id)
        after = await ranked(args.query, after_profile, args.k)
    finally:
        if not args.keep:
            await remove_reactions()

    print(f"query: {args.query!r}  user: {user_id}")
    print_table("before", before_profile, before)
    print("\nadded: " + "; ".join(f"{kind} on {title}" for title, kind in added))
    print_table("after", after_profile, after)
    moved = [t for t in (r["title"] for r in rows(after))
             if t not in {r["title"] for r in rows(before)}]
    print(f"\nnew in the top {args.k}: {', '.join(moved) or 'none'}")

    if args.json:
        args.json.write_text(json.dumps({
            "query": args.query, "k": args.k, "added": added,
            "before": {"reactions": before_profile.reactions, "results": rows(before)},
            "after": {"reactions": after_profile.reactions, "results": rows(after)},
        }, indent=2) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
