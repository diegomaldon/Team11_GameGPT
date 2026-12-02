import { defineConfig, devices } from "@playwright/test";

/**
 * GameGPT · REQ039 · Mobile / responsive E2E.
 *
 * Verifies the app is fully usable on a phone with nothing installed: no
 * horizontal scroll and no clipped controls at 320 / 360 / 375 / 768 / 1440 px, in both
 * Chrome (Chromium) and Safari (WebKit). These are the two engines that ship on
 * real phones — Chrome on Android and every iOS browser (all iOS browsers are
 * WebKit under the hood). Emulation is not a literal replacement for a physical
 * handset, but it exercises the same layout engines at the same widths, which is
 * what the layout part of the acceptance criteria turns on.
 *
 * Kept separate from the Vitest unit suite: Playwright owns `e2e/**`, Vitest owns
 * everything else (see the `e2e/**` exclude in vitest.config.ts).
 */
const quarantineRun = !!process.env.E2E_QUARANTINE;

export default defineConfig({
  testDir: "./e2e",
  // Only our Playwright specs — never the Vitest *.test.ts(x) files under app/.
  testMatch: "**/*.spec.ts",
  // TM11-89's critical path needs the real API and a seeded database:
  // playwright.critical.config.ts runs it.
  testIgnore: "critical/**",
  // TM11-89 quarantine: a test tagged @quarantine is skipped by a normal run and run on
  // its own by `npm run test:e2e:quarantine`, which may fail. Tag, never delete. See
  // docs/E2E.md for what is quarantined and why.
  grep: quarantineRun ? /@quarantine/ : undefined,
  grepInvert: quarantineRun ? undefined : /@quarantine/,
  // Screenshots + traces land here so they can be browsed after a run. The quarantine
  // run gets its own folders, so it can't wipe the gated suite's report (PR #86).
  outputDir: quarantineRun ? "test-results-quarantine" : "test-results",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // A test that only passes on a retry fails the run in CI: retries collect a trace,
  // they don't hide a flake (TM11-89, docs/E2E.md). Quarantine it instead.
  failOnFlakyTests: !!process.env.CI,
  // First hit on a Next dev route triggers an on-demand compile, so give each
  // test room beyond the 30s default.
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [
    [
      "html",
      { outputFolder: quarantineRun ? "playwright-report-quarantine" : "playwright-report", open: "never" },
    ],
    ["list"],
  ],
  use: {
    baseURL: "http://localhost:3000",
    trace: "on-first-retry",
    // We capture our own full-page screenshots as evidence; also grab one on
    // failure automatically.
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "chrome", use: { ...devices["Desktop Chrome"] } },
    { name: "safari", use: { ...devices["Desktop Safari"] } },
  ],
  webServer: {
    command: "npm run dev",
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    // lib/supabase.ts throws on import if these are missing, which would crash
    // /register before we can test its layout. They're public, browser-safe
    // values; harmless placeholders let the page render for layout checks. Real
    // values from the shell/.env.local take precedence (Next won't override an
    // env var already set on the process).
    env: {
      NEXT_PUBLIC_SUPABASE_URL:
        process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://placeholder.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY:
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "placeholder-anon-key-for-e2e",
    },
  },
});
