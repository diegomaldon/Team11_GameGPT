"""Load test POST /api/recommend at several concurrency levels. TM11-90 · REQ040.

Sends the 20 benchmark prompts (TM11-63) to a running API with 1, 5 and 10 users in
flight by default, and reports p50 and p95 end to end and per stage against the
10 second ceiling. api/observability/load_test.py has the method.

Each request is a real recommendation: it ranks with the LLM (or the offline fallback
when the API has no LLM key) and saves a history row for the signed-in user (or
DEV_USER_ID in dev mode). Run it against an API you are allowed to load, and reset the
demo account afterwards (scripts/seed_demo.py).

When the API verifies sign-ins (SUPABASE_URL set, TM11-131), put an access token in
GAMEGPT_LOAD_TOKEN. It is read from the environment so it never lands in shell history.

Writes artifacts/sprint12/tm11-90-load-test.json and .md.

Usage (from the repo root, venv active, API running):
    python scripts/load_test_recommend.py
    python scripts/load_test_recommend.py --base-url http://localhost:8000 --levels 1,5,10

Exits 0 when every level passes, 1 when one fails, 2 when the API can't be reached.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from api.observability.load_test import (  # noqa: E402
    REQUEST_TIMEOUT_SECONDS,
    LevelReport,
    build_queries,
    run_level,
    summarise_level,
    to_markdown,
)
from api.services.query_benchmark import load_query_benchmark  # noqa: E402

ARTIFACT_DIR = Path(__file__).resolve().parents[1] / "artifacts" / "sprint12"
TOKEN_ENV = "GAMEGPT_LOAD_TOKEN"


def _levels(value: str) -> list[int]:
    try:
        levels = [int(part) for part in value.split(",")]
    except ValueError:
        raise argparse.ArgumentTypeError("levels are whole numbers, e.g. 1,5,10") from None
    if any(level < 1 for level in levels):
        raise argparse.ArgumentTypeError("each level needs at least one user")
    return levels


def _per_level(value: str) -> int:
    try:
        count = int(value)
    except ValueError:
        raise argparse.ArgumentTypeError("requests per level is a whole number") from None
    if count < 1:
        raise argparse.ArgumentTypeError("each level needs at least one request")
    return count


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base-url", default="http://localhost:8000")
    parser.add_argument("--levels", type=_levels, default=[1, 5, 10],
                        help="users in flight per level, comma separated")
    parser.add_argument("--per-level", type=_per_level, default=20, help="requests per level")
    return parser.parse_args(argv)


def token_from_env() -> str | None:
    return os.environ.get(TOKEN_ENV) or None


async def run(args: argparse.Namespace, token: str | None) -> tuple[list[LevelReport], str]:
    prompts = [query.prompt for query in load_query_benchmark()]
    run_id = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")
    async with httpx.AsyncClient(base_url=args.base_url) as client:
        health = await client.get("/api/health", timeout=REQUEST_TIMEOUT_SECONDS)
        health.raise_for_status()
        commit = health.json().get("commit") or "unknown"
        # One request first so the embedding model and title list are loaded; not counted.
        await run_level(client, build_queries(prompts, count=1, run_id=f"{run_id}-warm"),
                        concurrency=1, token=token)
        levels = []
        for concurrency in args.levels:
            queries = build_queries(prompts, count=args.per_level,
                                    run_id=f"{run_id}-c{concurrency}")
            results = await run_level(client, queries, concurrency=concurrency, token=token)
            levels.append(summarise_level(concurrency, results))
    return levels, commit


def describe_run(args: argparse.Namespace, commit: str) -> str:
    started = datetime.now(timezone.utc).isoformat(timespec="seconds")
    return (
        f"Run {started} against `{args.base_url}` (API commit `{commit}`), "
        f"{args.per_level} requests per level after one warm-up request. Each query is a "
        "benchmark prompt made unique, so the response cache never answered. Rank uses the "
        "LLM, or its offline fallback when the API has no LLM key; a rank time of a few "
        "milliseconds means the fallback ran. Produced by `scripts/load_test_recommend.py`."
    )


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        levels, commit = asyncio.run(run(args, token_from_env()))
    except httpx.HTTPError as exc:
        print(f"could not reach the API at {args.base_url}: {type(exc).__name__}",
              file=sys.stderr)
        return 2

    markdown = to_markdown(levels, intro=describe_run(args, commit))
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    (ARTIFACT_DIR / "tm11-90-load-test.json").write_text(json.dumps({
        "base_url": args.base_url,
        "commit": commit,
        "requests_per_level": args.per_level,
        "levels": [{**asdict(level), "passes": level.passes} for level in levels],
    }, indent=2) + "\n")
    (ARTIFACT_DIR / "tm11-90-load-test.md").write_text(markdown)
    print(markdown)
    return 0 if all(level.passes for level in levels) else 1


if __name__ == "__main__":
    sys.exit(main())
