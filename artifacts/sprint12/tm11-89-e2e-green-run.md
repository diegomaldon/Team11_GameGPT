# E2E green run before delivery (TM11-89 AC4)

- **Run:** 2026-12-02, local, Playwright 1.63.0, Chromium
- **Branch:** `TM11-89-critical-path-e2e` (main + TM11-82's feedback actions, PR #85)
- **Database:** local pgvector (`pgvector/pgvector:pg16`, same image as CI),
  `scripts/seed_demo.py` then `scripts/embed_games.py` (stub vectors, as CI)
- **API:** FastAPI on :8100, keyless (stub embeddings, deterministic ranking, Steam seeded fallback)
- **CI:** the `E2E tests` job runs the same three commands on every PR. Its run is
  linked from the PR.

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
| Sync the library | real `POST /api/library/sync/jobs` → 202, polled to `succeeded` with games imported; Settings shows "Synced just now" |
| See the library | real `GET /api/library` → 200, includes the seeded Stardew Valley |
| Run a query | real `POST /api/recommend` → 200; one card per result; no owned game recommended |
| Open a game's detail | real `GET /api/games/{id}` → 200; dialog shows the title and genres |
| Leave feedback | real `POST /api/feedback` → 201 "Not interested" with a comment; a repeat returns 200 with the stored type and comment |
| Find it on History | real `GET /api/history` → 200; the newest entry is this run's query with its picks (added after the PR #86 review; rerun 5/5 green) |

## Quarantined (AC3)

The four 768px signed-in layout checks in `responsive.spec.ts`. They're kept and
tagged `@quarantine`, not deleted. They fail on `main` too: the header's account
button overflows to ~809px at 768px. Details and the fix that unblocks them are
in [docs/E2E.md](../../docs/E2E.md#currently-quarantined).
