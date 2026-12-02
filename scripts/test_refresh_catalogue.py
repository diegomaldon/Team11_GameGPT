"""refresh_catalogue.py: the scheduled incremental refresh (TM11-100).

Steam, SteamSpy and the database are faked; run from scripts/ like the other
ingest tests: python -m unittest test_refresh_catalogue
"""
import unittest
from types import SimpleNamespace

import refresh_catalogue as rc


def details(name, *, kind="game", description="A game."):
    return {"success": True, "type": kind, "name": name, "short_description": description,
            "genres": ["Indie"], "categories": ["Single-player"], "developers": ["Dev"],
            "publishers": ["Pub"], "release_date": "1 Jan, 2020", "header_image": "https://x/h.jpg"}


class FakeDb:
    def __init__(self, *, catalogue=(101, 102, 103), titles=("game 101", "game 102", "game 103"),
                 locked=False):
        self.catalogue = list(catalogue)
        self._titles = set(titles)
        self.locked = locked
        self.runs = {}
        self.checked = []
        self.unlocked = False

    def try_lock(self):
        return not self.locked

    def unlock(self):
        self.unlocked = True

    def start_run(self, trigger):
        run_id = f"run-{len(self.runs) + 1}"
        self.runs[run_id] = {"trigger": trigger, "status": "running"}
        return run_id

    def finish_run(self, run_id, status, counts, error=None):
        self.runs[run_id].update(status=status, counts=counts, error=error)

    def stalest(self, limit, exclude):
        return [a for a in self.catalogue if a not in exclude][:limit]

    def known(self, appids):
        return set(appids) & set(self.catalogue)

    def titles(self):
        return set(self._titles)

    def mark_checked(self, appids):
        self.checked.extend(appids)


class FakeIngest:
    """Stands in for ingest_games.run_job: 'changed' rows update, the rest are unchanged."""

    def __init__(self, changed=()):
        self.changed = set(changed)
        self.rows = []

    def __call__(self, rows):
        self.rows = rows
        known = [r for r in rows if r["source_id"] < 1000]
        new = [r for r in rows if r["source_id"] >= 1000]
        updated = [r for r in known if r["source_id"] in self.changed]
        return SimpleNamespace(inserted=len(new), updated=len(updated),
                               unchanged=len(known) - len(updated), rejected=0)


def run(db=None, *, ingest=None, embed=lambda: (2, 0), ranking=(), fetch_details=None,
        fetch_spy=None, **kw):
    db = db or FakeDb()
    ingest = ingest or FakeIngest()
    fetch_details = fetch_details or (lambda appid: details(f"Game {appid}"))
    fetch_spy = fetch_spy or (lambda appid: ({"appid": appid, "name": f"Game {appid}",
                                              "positive": 90, "negative": 10}, {"Cozy": 5}))
    status, counts = rc.run_refresh(
        db, ingest=ingest, embed=embed,
        fetch_ranking=lambda page: [{"appid": a} for a in ranking],
        fetch_details=fetch_details, fetch_spy=fetch_spy, sleep=lambda s: None, **kw)
    return status, counts, db, ingest


class NewAndChangedTitles(unittest.TestCase):
    """AC-01: the job pulls new and changed titles."""

    def test_rechecks_the_stalest_games_and_adds_new_ranked_ones(self):
        status, counts, db, ingest = run(ranking=[102, 2000, 2001], new=5)
        self.assertEqual(status, "succeeded")
        self.assertEqual([r["source_id"] for r in ingest.rows], [101, 102, 103, 2000, 2001])
        self.assertEqual((counts.checked, counts.new_found, counts.inserted), (5, 2, 2))

    def test_a_changed_game_is_an_update_and_an_identical_one_is_unchanged(self):
        _, counts, _, _ = run(ingest=FakeIngest(changed={102}))
        self.assertEqual((counts.updated, counts.unchanged), (1, 2))

    def test_batch_and_new_limits_bound_the_run(self):
        _, counts, _, ingest = run(ranking=[2000, 2001, 2002], batch=2, new=1)
        self.assertEqual([r["source_id"] for r in ingest.rows], [101, 102, 2000])

    def test_seed_fixture_games_are_never_refreshed(self):
        seed = next(iter(rc.seed_appids()))
        db = FakeDb(catalogue=(seed, 101))
        _, _, _, ingest = run(db, ranking=[seed])
        self.assertNotIn(seed, [r["source_id"] for r in ingest.rows])

    def test_a_new_game_whose_title_is_already_taken_is_skipped(self):
        db = FakeDb(titles=("game 2000",))
        _, counts, _, ingest = run(db, ranking=[2000])
        self.assertNotIn(2000, [r["source_id"] for r in ingest.rows])
        self.assertEqual(counts.new_found, 0)

    def test_a_catalogue_game_steam_no_longer_lists_is_counted_gone_and_kept(self):
        fetch = lambda appid: details("Game", kind="dlc") if appid == 102 else details(f"Game {appid}")
        _, counts, db, ingest = run(fetch_details=fetch)
        self.assertEqual(counts.gone, 1)
        self.assertNotIn(102, [r["source_id"] for r in ingest.rows])
        self.assertIn(102, db.checked)  # checked, so it isn't first in line again

    def test_a_failed_fetch_is_counted_and_retried_next_run(self):
        def fetch(appid):
            if appid == 103:
                raise TimeoutError("steam")
            return details(f"Game {appid}")
        status, counts, db, _ = run(fetch_details=fetch)
        self.assertEqual((status, counts.fetch_failed), ("succeeded", 1))
        self.assertNotIn(103, db.checked)


class OnlyChangedRowsReEmbedded(unittest.TestCase):
    """AC-02: re-embedding is EmbeddingPipeline's, which skips unchanged documents."""

    def test_embedding_runs_after_the_upserts_and_its_counts_are_recorded(self):
        order = []
        ingest = FakeIngest()

        def tracked_ingest(rows):
            order.append("ingest")
            return ingest(rows)

        def embed():
            order.append("embed")
            return 3, 1

        _, counts, _, _ = run(ingest=tracked_ingest, embed=embed)
        self.assertEqual(order, ["ingest", "embed"])
        self.assertEqual((counts.embedded, counts.embed_failed), (3, 1))

    def test_skip_embed_leaves_vectors_alone(self):
        _, counts, _, _ = run(embed=None)
        self.assertEqual(counts.embedded, 0)

    def test_the_pipeline_it_calls_skips_a_game_whose_text_is_unchanged(self):
        import sys
        from pathlib import Path
        sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
        from api.services.embedding_pipeline import (EmbeddingRunReport, document_hash,
                                                     select_games_to_embed, TEMPLATE_VERSION)
        from api.services.game_document import build_game_document

        game = {"game_id": "g", "title": "Hades", "description": "Rogue-like", "genres": [],
                "tags": [], "template_version": TEMPLATE_VERSION}
        game["document_hash"] = document_hash(build_game_document(game))
        changed = {**game, "description": "Now a sequel"}
        report = EmbeddingRunReport(model="m")
        picked = select_games_to_embed([game, changed], report, re_embed_all=False)
        self.assertEqual(picked, [changed])
        self.assertEqual((report.unchanged_skipped, report.changed_count), (1, 1))


class RunHistory(unittest.TestCase):
    """AC-03: every run is recorded, success or failure."""

    def test_a_successful_run_is_recorded_with_its_counts(self):
        _, counts, db, _ = run(trigger="schedule")
        [record] = db.runs.values()
        self.assertEqual((record["trigger"], record["status"]), ("schedule", "succeeded"))
        self.assertIs(record["counts"], counts)

    def test_a_failed_run_is_recorded_with_the_error_and_exits_failed(self):
        def broken(rows):
            raise RuntimeError("database went away")
        status, _, db, _ = run(ingest=broken)
        [record] = db.runs.values()
        self.assertEqual(status, "failed")
        self.assertEqual(record["status"], "failed")
        self.assertIn("database went away", record["error"])

    def test_the_summary_lists_every_count(self):
        text = rc.summary_markdown("succeeded", rc.RefreshCounts(inserted=4))
        self.assertIn("### Catalogue refresh: succeeded", text)
        self.assertIn("| inserted | 4 |", text)
        self.assertIn("| embed failed | 0 |", text)


class SafeAlongsideTraffic(unittest.TestCase):
    """AC-04: one run at a time, and the lock is always released."""

    def test_a_second_run_while_one_holds_the_lock_does_nothing(self):
        status, _, db, ingest = run(FakeDb(locked=True))
        self.assertEqual(status, "skipped")
        self.assertEqual((db.runs, ingest.rows), ({}, []))

    def test_the_lock_is_released_after_success_and_after_failure(self):
        _, _, db, _ = run()
        self.assertTrue(db.unlocked)

        def broken(rows):
            raise RuntimeError("x")
        _, _, db, _ = run(ingest=broken)
        self.assertTrue(db.unlocked)

    def test_steam_calls_are_paced(self):
        pauses = []
        rc.collect_rows([1, 2], set(), set(), rc.RefreshCounts(),
                        fetch_details=lambda a: details(f"G{a}"),
                        fetch_spy=lambda a: ({"appid": a}, {}), sleep=pauses.append)
        self.assertEqual(pauses.count(rc.steam_store.PACE_SECONDS), 1)
        self.assertEqual(pauses.count(rc.steam_catalogue.SPY_APP_PACE), 2)


class Cli(unittest.TestCase):
    def test_no_database_exits_2(self):
        import os
        from unittest import mock
        with mock.patch.dict(os.environ, {"DATABASE_URL": ""}):
            self.assertEqual(rc.main([]), 2)

    def test_spy_response_parsing(self):
        ranked, votes = rc.fetch_spy(7, get=lambda url: {
            "name": "Seven", "positive": 3, "negative": 1, "tags": {"Cozy": 9, "bad": "x"}})
        self.assertEqual(ranked, {"appid": 7, "name": "Seven", "positive": 3, "negative": 1})
        self.assertEqual(votes, {"Cozy": 9})


if __name__ == "__main__":
    unittest.main()
