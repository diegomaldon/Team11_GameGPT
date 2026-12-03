# E2E green run before delivery (TM11-89 AC4)

- **Run:** 2026-12-02, local, Playwright 1.63.0, Chromium
- **Branch:** `TM11-89-critical-path-e2e` (main + TM11-82's feedback actions, PR #85)
- **Database:** local pgvector (`pgvector/pgvector:pg16`, same image as CI),
  `scripts/seed_demo.py` then `scripts/embed_games.py` (stub vectors, as CI)
- **API:** FastAPI on :8100, keyless (stub embeddings, deterministic ranking, Steam seeded fallback)
- **CI:** the `E2E tests` job runs the same three commands on every PR:
  [run 46948097868](https://github.com/diegomaldon/Team11_GameGPT/actions/runs/46948097868)
  (2m20s, critical path 1 passed, mocked 42 passed, quarantine 4 failed as allowed).
  That run predates the empty-library step below.

## Results

| Suite | Command | Result |
|---|---|---|
| Critical demo path | `npm run test:e2e:critical` | **1 passed** (8.4 s test, 14.9 s with server start) |
| Critical path, flake check | `npm run test:e2e:critical -- --repeat-each=10` (no retries) | **10 / 10 passed** |
| Mocked suite | `npx playwright test --project=chrome` | **42 passed** |
| Mocked suite, flake check | `… --repeat-each=5` | **210 / 210 passed** |
| Quarantine | `npm run test:e2e:quarantine -- --project=chrome` | 4 failed, as expected (allowed to fail) |

## The critical path, step by step (AC1)

| Step | Checked against |
|---|---|
| Register a new account | `/register` form submits, stubbed sign-up session, lands on Discover |
| Link Steam | `/api/steam/login` really redirects to `steamcommunity.com/openid/login` with our callback as `return_to`; `?steam=verified` saves the link |
| Empty the library | real `DELETE /api/library/platforms/steam` → 200 (added after the PR #86 review, below) |
| Sync the library | real `POST /api/library/sync/jobs` → 202, polled to `succeeded`, with `synced` and `matched` above 0; Settings shows "Synced just now" |
| See the library | real `GET /api/library` → 200, includes Stardew Valley from the import |
| Run a query | real `POST /api/recommend` → 200; one card per result; no owned game recommended |
| Open a game's detail | real `GET /api/games/{id}` → 200; dialog shows the title and genres |
| Leave feedback | real `POST /api/feedback` → 201 "Not interested" with a comment; a repeat returns 200 with the stored type and comment |
| Find it on History | real `GET /api/history` → 200; its newest item has this run's `query_id`, and the first entry on the page shows the query and its picks |

## What the sync step proves, and what it didn't before

Diego's review of #86 found that the first version of this record overstated the
sync step. Without a Steam key, `library_sync.py` reuses an account's existing
rows as the result, and the seed gives the demo account 7 Steam games. So the run
above polled a job to `succeeded` that **reused the seeded library and imported
nothing**; `owned_games` kept the seed's rows and timestamps.

The spec now empties the Steam library first, so the sync really runs the import:
Steam's fallback library, title-matched against the catalogue and written to
`owned_games`. Doing that exposed TM11-96 bug B7: `list_catalogue_games` selected
`game_id`, which only the hosted schema has, so every import on the local and CI
schema failed with `column "game_id" does not exist`. It now selects the right key
on either shape, like `list_catalogue_titles`
(`api/tests/test_catalogue_match_keys.py`).

Rerun on 2026-12-03 after merging main (#90 history paging, #95 accessibility):
critical path 1 passed, then 3/3 with `--repeat-each=3` on the same database;
without the B7 fix it fails at the sync step. Afterwards the demo account's
library held the 4 fallback games, all matched to a `games` row. Mocked suite 42
passed with `CI=1`; quarantine 4 failed as expected.

On the local schema the import report itself isn't saved, because there is no
`library_imports` table there. `library_sync.py` logs that and keeps the sync
successful, which is the designed behaviour, so the test doesn't depend on it.

## Quarantined (AC3)

The four 768px signed-in layout checks in `responsive.spec.ts`. They're kept and
tagged `@quarantine`, not deleted. They fail on `main` too: the header's account
button overflows to ~809px at 768px. Details and the fix that unblocks them are
in [docs/E2E.md](../../docs/E2E.md#currently-quarantined).
