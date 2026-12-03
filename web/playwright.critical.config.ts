import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

/**
 * GameGPT · TM11-89 · End-to-end tests for the critical demo path.
 *
 * Unlike playwright.config.ts, whose specs answer the API with page.route, this runs
 * the real stack: the FastAPI app on a seeded Postgres (scripts/seed_demo.py and
 * scripts/embed_games.py) behind the real Next dev server. Only what CI can't reach is
 * stubbed, at the network edge, inside the spec: Supabase Auth and the platform_accounts
 * table (no Supabase project in CI), and Steam's OpenID page (needs a real Steam login).
 * See docs/E2E.md.
 *
 *   DATABASE_URL  required: a throwaway seeded database on this machine. A run adds
 *                 queries and feedback to DEV_USER_ID's account, so anything that isn't
 *                 localhost is refused.
 *   E2E_PYTHON    the Python that has the API's requirements (default: python). A
 *                 relative path is taken from the repo root, where the API starts, so
 *                 `.venv/bin/python` works from web/.
 *
 * The API runs keyless on purpose (stub embeddings, deterministic ranking, Steam's
 * seeded fallback) so a run doesn't depend on, or spend, any live API. The ports
 * avoid 3000 and 8000, so a dev server already running there is never reused.
 *
 * Quarantine: a test tagged @quarantine is skipped here and run on its own, allowed to
 * fail (`npm run test:e2e:quarantine`). Tag a flaky test; never delete it.
 */

const WEB_PORT = 3100;
const API_PORT = 8100;
const WEB_URL = `http://localhost:${WEB_PORT}`;
const API_URL = `http://localhost:${API_PORT}`;
const QUARANTINE = /@quarantine/;
const quarantineRun = !!process.env.E2E_QUARANTINE;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "TM11-89 critical-path E2E needs DATABASE_URL pointing at a seeded database " +
      "(scripts/seed_demo.py, then scripts/embed_games.py). See docs/E2E.md.",
  );
}
// WHATWG URL keeps the brackets on an IPv6 host ("[::1]"), so strip them first.
const dbHost = new URL(process.env.DATABASE_URL).hostname.replace(/^\[|\]$/g, "");
if (!["localhost", "127.0.0.1", "::1"].includes(dbHost)) {
  throw new Error(
    `Refusing to run the critical-path E2E against ${dbHost}: it writes to DEV_USER_ID's ` +
      "account. Point DATABASE_URL at a throwaway local database. See docs/E2E.md.",
  );
}

// The API server's cwd is the repo root, so a relative E2E_PYTHON resolves from there.
// A bare command such as `python` is left for the shell to find on PATH.
const REPO_ROOT = path.resolve(__dirname, "..");
const rawPython = process.env.E2E_PYTHON ?? "python";
const PYTHON = rawPython.includes("/") || rawPython.includes("\\")
  ? path.resolve(REPO_ROOT, rawPython)
  : rawPython;

export default defineConfig({
  testDir: "./e2e/critical",
  testMatch: "**/*.spec.ts",
  // Siblings of the mocked config's folders, never inside them: Playwright empties its
  // own output folders at the start of a run, which wiped this report in CI (PR #86).
  outputDir: "test-results-critical",
  // One story, in order, against one database.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  // No retries: a retry would hide exactly the flakiness this suite must surface.
  retries: 0,
  grep: quarantineRun ? QUARANTINE : undefined,
  grepInvert: quarantineRun ? undefined : QUARANTINE,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [
    ["html", { outputFolder: "playwright-report-critical", open: "never" }],
    ["json", { outputFile: "test-results-critical/results.json" }],
    ["list"],
  ],
  use: {
    baseURL: WEB_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chrome", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      // Quoted, so a Python under a path with spaces (this repo's own folder) still starts.
      command: `"${PYTHON}" -m uvicorn api.main:app --port ${API_PORT}`,
      cwd: "..",
      url: `${API_URL}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        DATABASE_URL: process.env.DATABASE_URL,
        DEV_USER_ID: process.env.DEV_USER_ID ?? "00000000-0000-0000-0000-000000000001",
        CORS_ORIGINS: WEB_URL,
        EMBEDDING_STUB: "1",
        // Empty beats a value in ../.env (load_dotenv never overrides a set variable),
        // so a developer's real keys stay out of the run.
        GEMINI_API_KEY: "",
        ANTHROPIC_API_KEY: "",
        STEAM_API_KEY: "",
        RAWG_API_KEY: "",
        SENTRY_DSN: "",
        // TM11-131 (#83) turns JWT verification on when either is set, and the spec's
        // session is fake. Empty keeps the API in dev mode, as _env() reads "" as unset.
        SUPABASE_URL: "",
        SUPABASE_JWT_SECRET: "",
      },
    },
    {
      command: `npm run dev -- --port ${WEB_PORT}`,
      url: WEB_URL,
      reuseExistingServer: false,
      timeout: 180_000,
      env: {
        NEXT_PUBLIC_API_URL: API_URL,
        NEXT_PUBLIC_USE_FIXTURES: "0",
        // Placeholders: the spec answers this host, so no real Supabase is touched.
        NEXT_PUBLIC_SUPABASE_URL: "https://e2e-critical.supabase.co",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "e2e-critical-anon-key",
      },
    },
  ],
});
