import { defineConfig, devices } from "@playwright/test";

/**
 * GameGPT · TM11-94 · The demo walkthrough, timed and recorded.
 *
 * Plays the scripted demo (docs/DEMO_SCRIPT.md) in a real browser against the real
 * stack: the FastAPI app with the real embedding model, on a seeded local Postgres,
 * behind the Next app. Two outputs:
 *
 *   - a video of the whole walkthrough, the recorded segment the script falls back
 *     to if the live API fails on the day (test-results-demo/<test>/video.webm)
 *   - the time each step took (test-results-demo/demo-timings.json), which the
 *     script's timing column comes from
 *
 * Only Supabase Auth and the platform_accounts table are answered in the spec, as in
 * the other E2E specs, so no shared project is touched. Not part of CI: it runs the
 * real model, and with DEMO_LIVE_LLM=1 the real LLM.
 *
 *   DATABASE_URL   required: a seeded database on this machine (scripts/seed_demo.py,
 *                  then scripts/embed_games.py). The run adds a search and a feedback
 *                  row to the demo account, so anything that isn't localhost is refused.
 *   DEMO_LIVE_LLM  1 to rank with GEMINI_API_KEY / ANTHROPIC_API_KEY from the shell or
 *                  ../.env, as the deployed API does. Unset, ranking is the offline
 *                  fallback and no key is used.
 *   DEMO_PYTHON    the Python that has the API's requirements (default: python)
 *   DEMO_PAUSE_MS  how long the video holds on each screen (default 2000). Pauses are
 *                  not counted in the step timings.
 *
 *   npm run demo:record
 */

const WEB_PORT = 3200;
const API_PORT = 8200;
const WEB_URL = `http://localhost:${WEB_PORT}`;
const API_URL = `http://localhost:${API_PORT}`;
const liveLLM = process.env.DEMO_LIVE_LLM === "1";
const PYTHON = process.env.DEMO_PYTHON ?? "python";
const VIEWPORT = { width: 1280, height: 720 };

if (!process.env.DATABASE_URL) {
  throw new Error(
    "The demo recording needs DATABASE_URL pointing at a seeded local database " +
      "(scripts/seed_demo.py, then scripts/embed_games.py). See docs/DEMO_SCRIPT.md.",
  );
}
// WHATWG URL keeps the brackets on an IPv6 host.
const dbHost = new URL(process.env.DATABASE_URL).hostname.replace(/^\[|\]$/g, "");
if (!["localhost", "127.0.0.1", "::1"].includes(dbHost)) {
  throw new Error(
    `Refusing to record against ${dbHost}: the run writes to the demo account. ` +
      "Point DATABASE_URL at a local seeded database. See docs/DEMO_SCRIPT.md.",
  );
}

// "" beats a value in ../.env: load_dotenv never overrides a variable that is set.
const llmKeys: Record<string, string> =
  liveLLM ? {} : { GEMINI_API_KEY: "", ANTHROPIC_API_KEY: "" };

export default defineConfig({
  testDir: "./demo",
  testMatch: "**/*.spec.ts",
  outputDir: "test-results-demo",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  // The first search loads the embedding model, and a live LLM can take seconds.
  timeout: 300_000,
  expect: { timeout: 30_000 },
  reporter: [["list"]],
  use: {
    baseURL: WEB_URL,
    viewport: VIEWPORT,
    video: { mode: "on", size: VIEWPORT },
    trace: "retain-on-failure",
  },
  projects: [
    { name: "chrome", use: { ...devices["Desktop Chrome"], viewport: VIEWPORT } },
  ],
  webServer: [
    {
      // Quoted, so a Python under a path with spaces still starts.
      command: `"${PYTHON}" -m uvicorn api.main:app --port ${API_PORT}`,
      cwd: "..",
      url: `${API_URL}/api/health`,
      reuseExistingServer: false,
      timeout: 180_000,
      env: {
        DATABASE_URL: process.env.DATABASE_URL,
        CORS_ORIGINS: WEB_URL,
        ...llmKeys,
        STEAM_API_KEY: "",
        RAWG_API_KEY: "",
        SENTRY_DSN: "",
        // The spec's session is fake, so the API stays in dev mode and acts as
        // DEV_USER_ID, the seeded demo account (TM11-131 reads "" as unset).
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
        NEXT_PUBLIC_SUPABASE_URL: "https://demo-walkthrough.supabase.co",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "demo-walkthrough-anon-key",
      },
    },
  ],
});
