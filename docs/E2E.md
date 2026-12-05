# End-to-end tests

TM11-89. Two Playwright suites live in `web/e2e/`. CI runs both in the `E2E tests`
job on every PR.

| Suite | Config | What's real | Command |
|---|---|---|---|
| **Critical demo path** | `web/playwright.critical.config.ts` | Next app, FastAPI, seeded Postgres | `npm run test:e2e:critical` |
| Mocked suite | `web/playwright.config.ts` | Next app only; the spec answers the API | `npm run test:e2e` |
| Quarantine | `web/playwright.config.ts`, `@quarantine` tag | as the mocked suite | `npm run test:e2e:quarantine` |

## The critical demo path

`web/e2e/critical/demo-path.spec.ts` walks the graded demo in one test, with one
step per stage, so a failure names the stage it broke at:

0. **Empty the Steam library**: real `DELETE /api/library/platforms/steam`.
   Without a Steam key the sync reuses whatever library the account already
   has, so on the seeded account it would import nothing (PR #86 review).
1. **Register** a new account on `/register`
2. **Link Steam** from Settings
3. **Sync the library**. The import job runs on the real API (202, then
   `succeeded`) and imports Steam's built-in fallback library, matched against
   the real catalogue (`synced` and `matched` both above 0).
4. **See the library**: `GET /api/library`, the games step 3 imported
5. **Run a query**: real `POST /api/recommend`, and nothing returned is owned
6. **Open a game's detail**: real `GET /api/games/{id}`
7. **Leave feedback**: real `POST /api/feedback` stores it, then a repeat read
   shows exactly what the database holds
8. **Find the search on History**: real `GET /api/history`; its newest entry
   has this run's `query_id`, and the page shows it first with its picks. History doesn't show feedback yet, so
   step 7's read-back is what checks the stored feedback.

### What's stubbed, and why

Only what CI can't reach, at the network edge, inside the spec:

| Stubbed | Why | What still runs for real |
|---|---|---|
| Supabase Auth (`/auth/v1/signup`, `/auth/v1/user`) | no Supabase project in CI | the register form, its validation and the post-sign-up redirect |
| Supabase `platform_accounts` table | same | the Settings page reading and writing it (in-memory table) |
| Steam's OpenID page | needs a real Steam login | `/api/steam/login`, whose redirect to Steam is checked |
| `/api/steam/link` (Next server route) | writes `platform_accounts` with the user's JWT | `?steam=verified` handling and the import it starts |

The API runs keyless: stub embeddings (`EMBEDDING_STUB=1`), deterministic
ranking (no LLM key) and Steam's seeded fallback (no `STEAM_API_KEY`). A run
spends nothing and gives the same answers every time. The config blanks those
keys explicitly, so a developer's `.env` can't leak real ones into a run.

**Dev mode, on purpose.** TM11-131 (#83) makes the API verify Supabase JWTs
when `SUPABASE_URL` or `SUPABASE_JWT_SECRET` is set. The spec's session is
fake, so the config blanks both and the API stays in dev mode, acting as
`DEV_USER_ID` whatever token it gets. The API half of the path is the seeded
demo account, not the newly registered user.

### Run it locally

**Throwaway database only.** Every run replaces `DEV_USER_ID`'s Steam library
with the fallback one, and adds a query, its recommendations and a feedback row. The config refuses a `DATABASE_URL`
that isn't `localhost`, so it can't be pointed at the hosted project by
mistake. Use a container you can delete, as below.

macOS / Linux:

```
docker run -d --rm --name gamegpt-e2e -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=gamegpt \
  -p 55432:5432 pgvector/pgvector:pg16
export DATABASE_URL=postgresql://postgres:postgres@localhost:55432/gamegpt EMBEDDING_STUB=1
python scripts/seed_demo.py && python scripts/embed_games.py
cd web
E2E_PYTHON=.venv/bin/python npm run test:e2e:critical
```

Windows (PowerShell):

```powershell
docker run -d --rm --name gamegpt-e2e -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=gamegpt `
  -p 55432:5432 pgvector/pgvector:pg16
$env:DATABASE_URL = "postgresql://postgres:postgres@localhost:55432/gamegpt"
$env:EMBEDDING_STUB = "1"
python scripts/seed_demo.py; python scripts/embed_games.py
cd web
$env:E2E_PYTHON = ".venv\Scripts\python.exe"; npm run test:e2e:critical
```

`E2E_PYTHON` is resolved from the repo root, where the API starts, and quoted,
so a path with spaces works. A bare `python` is looked up on `PATH`.

It starts its own API on port 8100 and Next on 3100, so dev servers on 8000 and
3000 are left alone. The npm scripts use `cross-env`, so `npm run
test:e2e:quarantine` works the same in cmd.exe, PowerShell and a POSIX shell.

Reports go to sibling folders, so one suite can't wipe another's:
`playwright-report/` (mocked), `playwright-report-critical/` and
`playwright-report-quarantine/`. CI uploads all three as the
`playwright-report` artifact.

## Quarantine

A flaky or knowingly broken test is **tagged, not deleted**:

```ts
test("…", { tag: ["@quarantine"],
  annotation: [{ type: "quarantine", description: "why, and what fixes it" }] }, async () => {…});
```

A normal run skips it (`grepInvert`). The quarantine step runs only tagged tests,
on every PR, with `continue-on-error`. It shows up in the job log and the report
but can't block a merge. Remove the tag in the same PR as the fix.

Flakiness is checked with `--repeat-each` and no retries. Retries never hide a
flake:

- the critical config has `retries: 0`;
- the mocked suite retries twice in CI only to collect a trace, with
  `failOnFlakyTests`, so a test that passes only on a retry fails the run;
- the quarantine runs with `--retries=0`, so each quarantined test runs once.

### Currently quarantined

None.

The 768px signed-in pages (`responsive.spec.ts`) were quarantined from 2026-12-02 to
2026-12-04. At that width the header's account button ended at ~809px, so every
signed-in page scrolled sideways. The header now keeps the tabs on their own row below
`lg` (1024px), and the tests run in the gated suite again.

The public docs and the 404 page have their own spec, `docs.spec.ts` (TM11-95). It runs
the same layout checks (`e2e/layout.ts`) at 320, 375, 768 and 1440px, plus the docs
header on a phone, JSON-LD, link-preview tags and the favicon.

## Found while building this

- `.gitignore` ignored all of `web/e2e/`, so `library.spec.ts` (TM11-51) and
  `linked-accounts.spec.ts` (TM11-52) had never been committed. It now
  ignores only `web/e2e/screens/` (screenshots).
- `linked-accounts.spec.ts` had gone stale against TM11-61. The disconnect
  copy changed, and disconnect now calls `DELETE /api/library/platforms/{platform}`,
  which the spec didn't answer. Both are fixed.
- WebKit (the `safari` project) crashes on launch on macOS 26 with the
  installed Playwright build, on `main` as well. CI runs Chromium only. The
  `safari` project stays in the mocked config for machines where it works.
