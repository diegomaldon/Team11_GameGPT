#!/usr/bin/env python3
"""Scheduled incremental refresh of the hosted catalogue (TM11-100).

Each run, from .github/workflows/catalogue-refresh.yml or by hand:

  1. picks the --batch stalest Steam games (games.metadata_checked_at, oldest
     first) and up to --new games from SteamSpy's top-100 ranking that aren't
     in the catalogue yet;
  2. fetches each one from Steam and SteamSpy, paced as steam_catalogue.py is;
  3. upserts the rows through ingest_games.py, which leaves an identical row
     untouched, so only games whose data changed are updated;
  4. re-embeds through EmbeddingPipeline, which skips every game whose document
     still hashes the same, so only new and changed games get a new vector;
  5. records the run in public.catalogue_refresh_runs.

  AC-01  new and changed titles: steps 1 to 3
  AC-02  only changed rows re-embedded: step 4
  AC-03  run history: catalogue_refresh_runs, `--history`, and the job summary
  AC-04  safe alongside user traffic: one run at a time (an advisory lock), a
         bounded batch, every write a short upsert committed in batches, and
         PGOPTIONS lock/statement timeouts in the workflow so it gives way
         instead of blocking a user's query

Seed-fixture games are never refreshed: their text is curated (TM11-159).
A game Steam no longer lists as a game is counted as gone and left in place.

Usage (repo root, DATABASE_URL = the Supabase Session pooler URI):
    python scripts/refresh_catalogue.py                     # one run
    python scripts/refresh_catalogue.py --batch 50 --new 10
    python scripts/refresh_catalogue.py --skip-embed        # data only
    python scripts/refresh_catalogue.py --history           # the last runs, read only

Exits 0 when the run succeeded or another run holds the lock, 1 when it
failed, and 2 when there is no database.
"""
from __future__ import annotations

import argparse
import logging
import os
import sys
import time
from dataclasses import asdict, dataclass, fields
from pathlib import Path
from typing import Callable, Iterable, Protocol

SCRIPTS_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS_DIR))
sys.path.insert(0, str(SCRIPTS_DIR.parent))

import catalogue_source as cs  # noqa: E402
import steam_catalogue  # noqa: E402
import steam_store  # noqa: E402

log = logging.getLogger("refresh_catalogue")

DEFAULT_BATCH = 100
DEFAULT_NEW = 25
# Any constant works; it only has to be the same for every run.
LOCK_KEY = 1100_2026_12
ARTIFACT_ROOT = SCRIPTS_DIR.parent / "artifacts" / "ingestion"


@dataclass
class RefreshCounts:
    checked: int = 0       # fetched from Steam this run
    new_found: int = 0     # of those, games not in the catalogue before
    inserted: int = 0
    updated: int = 0
    unchanged: int = 0
    rejected: int = 0      # failed validation or the database write
    gone: int = 0          # a catalogue game Steam no longer lists as a game
    fetch_failed: int = 0
    embedded: int = 0
    embed_failed: int = 0


class RefreshDb(Protocol):
    def try_lock(self) -> bool: ...
    def unlock(self) -> None: ...
    def start_run(self, trigger: str) -> str: ...
    def finish_run(self, run_id: str, status: str, counts: RefreshCounts,
                   error: str | None = None) -> None: ...
    def stalest(self, limit: int, exclude: set[int]) -> list[int]: ...
    def known(self, appids: Iterable[int]) -> set[int]: ...
    def titles(self) -> set[str]: ...
    def mark_checked(self, appids: list[int]) -> None: ...


# ─────────────────────────── fetching ───────────────────────────


def fetch_spy(appid: int, get: Callable = steam_catalogue._get_json) -> tuple[dict, dict]:
    """SteamSpy's ranking fields and tag votes for one app, in one request."""
    data = get(steam_catalogue.STEAMSPY_APP.format(appid=appid)) or {}
    ranked = {"appid": appid, "name": data.get("name"),
              "positive": data.get("positive") or 0, "negative": data.get("negative") or 0}
    tags = data.get("tags")
    votes = {k: v for k, v in tags.items() if isinstance(v, int)} if isinstance(tags, dict) else {}
    return ranked, votes


def collect_rows(appids: list[int], new_ids: set[int], taken_titles: set[str],
                 counts: RefreshCounts, *,
                 fetch_details: Callable[[int], dict] = steam_store.fetch_appdetails,
                 fetch_spy: Callable[[int], tuple[dict, dict]] = fetch_spy,
                 sleep: Callable[[float], None] = time.sleep) -> tuple[list[dict], list[int]]:
    """Fetch each app and build its ingest row. Returns (rows, the appids checked)."""
    rows: list[dict] = []
    checked: list[int] = []
    for i, appid in enumerate(appids):
        if i:
            sleep(steam_store.PACE_SECONDS)
        try:
            details = fetch_details(appid)
            sleep(steam_catalogue.SPY_APP_PACE)
            ranked, votes = fetch_spy(appid)
        except Exception as exc:  # noqa: BLE001 - counted; the next run retries it
            counts.fetch_failed += 1
            log.error("fetch steam:%s failed: %s", appid, exc)
            continue
        checked.append(appid)
        counts.checked += 1
        reason = steam_catalogue.skip_reason(details)
        if reason:
            if appid not in new_ids:
                counts.gone += 1
                log.warning("steam:%s is in the catalogue but %s; left in place", appid, reason)
            continue
        row = steam_catalogue.to_row(ranked, details, votes)
        if appid in new_ids:
            title = row["title"].casefold()
            if title in taken_titles:
                log.info("skipped new steam:%s: title %r already in the catalogue",
                         appid, row["title"])
                continue
            taken_titles.add(title)
            counts.new_found += 1
        rows.append(row)
    return rows, checked


# ─────────────────────────── one run ───────────────────────────


def seed_appids() -> set[int]:
    return {e["steam_appid"] for e in cs.load_fixture() if isinstance(e.get("steam_appid"), int)}


def run_refresh(db: RefreshDb, *, ingest: Callable[[list[dict]], object],
                embed: Callable[[], tuple[int, int]] | None,
                fetch_ranking: Callable[[int], list[dict]] = steam_catalogue.fetch_ranking_page,
                batch: int = DEFAULT_BATCH, new: int = DEFAULT_NEW, trigger: str = "manual",
                **fetch_kw) -> tuple[str, RefreshCounts]:
    """One refresh. Returns (status, counts); status is skipped, succeeded or failed."""
    counts = RefreshCounts()
    if not db.try_lock():
        log.info("another catalogue refresh is running; nothing to do")
        return "skipped", counts
    run_id = db.start_run(trigger)
    try:
        seeds = seed_appids()
        stale = db.stalest(batch, exclude=seeds)
        new_ids: list[int] = []
        if new > 0:
            ranked = [int(r["appid"]) for r in fetch_ranking(0)]
            candidates = [a for a in ranked if a not in seeds]
            known = db.known(candidates)
            new_ids = [a for a in candidates if a not in known][:new]
        log.info("refreshing %d stale games and checking %d new ones", len(stale), len(new_ids))

        rows, checked = collect_rows(stale + new_ids, set(new_ids), db.titles(), counts,
                                     **fetch_kw)
        stats = ingest(rows)
        counts.inserted = stats.inserted
        counts.updated = stats.updated
        counts.unchanged = stats.unchanged
        counts.rejected = stats.rejected
        db.mark_checked(checked)
        if embed is not None:
            counts.embedded, counts.embed_failed = embed()
    except Exception as exc:
        db.finish_run(run_id, "failed", counts, error=f"{type(exc).__name__}: {exc}"[:500])
        log.exception("catalogue refresh failed")
        return "failed", counts
    finally:
        db.unlock()
    db.finish_run(run_id, "succeeded", counts)
    return "succeeded", counts


def summary_markdown(status: str, counts: RefreshCounts) -> str:
    lines = [f"### Catalogue refresh: {status}", "", "| | Count |", "|---|---|"]
    lines += [f"| {f.name.replace('_', ' ')} | {getattr(counts, f.name)} |" for f in fields(counts)]
    return "\n".join(lines) + "\n"


# ─────────────────────────── Postgres ───────────────────────────


class PostgresRefreshDb:
    """The refresh's own reads and writes. Autocommit, so each one is short."""

    def __init__(self, dsn: str):
        import psycopg  # lazy, like ingest_games.PostgresStore
        self.conn = psycopg.connect(dsn, autocommit=True)

    def try_lock(self) -> bool:
        return bool(self.conn.execute("select pg_try_advisory_lock(%s)", (LOCK_KEY,)).fetchone()[0])

    def unlock(self) -> None:
        self.conn.execute("select pg_advisory_unlock(%s)", (LOCK_KEY,))

    def start_run(self, trigger: str) -> str:
        row = self.conn.execute(
            "insert into public.catalogue_refresh_runs (trigger) values (%s) returning run_id",
            (trigger,)).fetchone()
        return str(row[0])

    def finish_run(self, run_id: str, status: str, counts: RefreshCounts,
                   error: str | None = None) -> None:
        cols = [f.name for f in fields(counts)]
        sets = ", ".join(f"{c} = %({c})s" for c in cols)
        self.conn.execute(
            f"update public.catalogue_refresh_runs set {sets}, status = %(status)s, "
            "error = %(error)s, finished_at = now() where run_id = %(run_id)s",
            {**asdict(counts), "status": status, "error": error, "run_id": run_id})

    def stalest(self, limit: int, exclude: set[int]) -> list[int]:
        rows = self.conn.execute(
            "select steam_appid from public.games where steam_appid is not null "
            "and not (steam_appid = any(%s)) "
            "order by metadata_checked_at nulls first, steam_appid limit %s",
            (sorted(exclude), limit)).fetchall()
        return [r[0] for r in rows]

    def known(self, appids: Iterable[int]) -> set[int]:
        rows = self.conn.execute(
            "select steam_appid from public.games where steam_appid = any(%s)",
            (sorted(set(appids)),)).fetchall()
        return {r[0] for r in rows}

    def titles(self) -> set[str]:
        rows = self.conn.execute("select lower(btrim(title)) from public.games").fetchall()
        return {r[0].casefold() for r in rows if r[0]}

    def mark_checked(self, appids: list[int]) -> None:
        if appids:
            self.conn.execute(
                "update public.games set metadata_checked_at = now() "
                "where steam_appid = any(%s)", (sorted(appids),))

    def history(self, limit: int) -> list[tuple]:
        return self.conn.execute(
            "select started_at, status, trigger, checked, new_found, inserted, updated, "
            "unchanged, gone, fetch_failed, embedded, embed_failed, error "
            "from public.catalogue_refresh_runs order by started_at desc limit %s",
            (limit,)).fetchall()

    def close(self) -> None:
        self.conn.close()


def _ingest_with_postgres(dsn: str, run_id: str):
    import ingest_games

    def ingest(rows: list[dict]):
        store = ingest_games.PostgresStore(dsn)
        try:
            return ingest_games.run_job(rows, store, run_id, "steam-refresh",
                                        limit=max(len(rows), 1), target=0,
                                        artifact_root=ARTIFACT_ROOT)
        finally:
            store.close()
    return ingest


def _embed_changed() -> tuple[int, int]:
    import asyncio

    from api.services.embedding import EmbeddingService
    from api.services.embedding_pipeline import EmbeddingPipeline

    report = asyncio.run(EmbeddingPipeline(EmbeddingService()).run())
    log.info("embedding: %d new, %d changed, %d unchanged skipped",
             report.new_count, report.changed_count, report.unchanged_skipped)
    return report.embedded_count, len(report.failed_game_ids)


# ─────────────────────────── main ───────────────────────────


def _parse_args(argv: list[str] | None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Refresh the hosted catalogue incrementally.")
    p.add_argument("--batch", type=int, default=DEFAULT_BATCH,
                   help="stalest catalogue games to re-check this run")
    p.add_argument("--new", type=int, default=DEFAULT_NEW,
                   help="new games from SteamSpy's top ranking to add at most")
    p.add_argument("--skip-embed", action="store_true", help="update data only")
    p.add_argument("--trigger", default="manual", help="recorded with the run, e.g. schedule")
    p.add_argument("--summary", type=Path, help="append a Markdown summary here")
    p.add_argument("--history", type=int, nargs="?", const=10, metavar="N",
                   help="print the last N runs (default 10) and exit")
    return p.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = _parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    dsn = os.environ.get("DATABASE_URL")
    if not dsn:
        print("refresh_catalogue: DATABASE_URL is not set, so there is no catalogue to refresh.")
        return 2
    db = PostgresRefreshDb(dsn)
    try:
        if args.history is not None:
            for row in db.history(args.history):
                print(" | ".join("" if v is None else str(v) for v in row))
            return 0
        run_id = time.strftime("refresh-%Y%m%dT%H%M%SZ", time.gmtime())
        status, counts = run_refresh(
            db, ingest=_ingest_with_postgres(dsn, run_id),
            embed=None if args.skip_embed else _embed_changed,
            batch=args.batch, new=args.new, trigger=args.trigger)
    finally:
        db.close()
    text = summary_markdown(status, counts)
    print(text)
    if args.summary:
        with args.summary.open("a", encoding="utf-8") as fh:
            fh.write(text)
    return 1 if status == "failed" else 0


if __name__ == "__main__":
    raise SystemExit(main())
