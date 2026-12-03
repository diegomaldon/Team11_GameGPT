/**
 * TM11-94: the demo walkthrough from docs/DEMO_SCRIPT.md, timed and recorded.
 *
 *   sign in → library → search → open a pick → leave feedback → History
 *
 * The demo account is the seeded one (scripts/seed_demo.py): a linked Steam account
 * with 7 games, Stardew Valley among them, and 3 past searches. The query asks for a
 * farming game on purpose, so the video shows Stardew Valley being left out (REQ007).
 *
 * Real: the Next app, the FastAPI app, the embedding model and the seeded Postgres.
 * Answered here: Supabase Auth (password sign-in) and the platform_accounts table,
 * because the shared Supabase project is never touched by a recording.
 *
 * Each step is timed from the click to the screen being ready. The video then holds
 * for DEMO_PAUSE_MS so a viewer can read it; that hold isn't part of the timing.
 */

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Page, type Route, type Request } from "@playwright/test";

const API_URL = "http://localhost:8200";
const SUPABASE = "https://demo-walkthrough.supabase.co";
const QUERY = "a cozy farming game to play with friends";
const OWNED_MATCH = "Stardew Valley";
const PAUSE_MS = Number(process.env.DEMO_PAUSE_MS ?? 2000);

const DEMO_USER = {
  id: process.env.DEV_USER_ID ?? "00000000-0000-0000-0000-000000000001",
  email: "demo@gamegpt.app",
  password: "demo-walkthrough",
};

function session() {
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: "demo-walkthrough-access-token",
    refresh_token: "demo-walkthrough-refresh-token",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: now + 3600,
    user: {
      id: DEMO_USER.id,
      aud: "authenticated",
      role: "authenticated",
      email: DEMO_USER.email,
      app_metadata: { provider: "email" },
      user_metadata: {},
      identities: [],
      created_at: new Date().toISOString(),
    },
  };
}

/** Answers Supabase as the hosted project would for the demo account. */
async function stubSupabase(page: Page) {
  const unexpected: string[] = [];
  const steam = {
    platform: "STEAM",
    platform_user_id: "76561198000000094",
    linked_at: new Date(Date.now() - 7 * 86_400_000).toISOString(),
    last_synced_at: new Date(Date.now() - 3_600_000).toISOString(),
  };
  await page.route(`${SUPABASE}/**`, async (route: Route, request: Request) => {
    const url = new URL(request.url());
    const method = request.method();
    if (method === "OPTIONS") return route.fulfill({ status: 204, body: "" });
    if (url.pathname === "/auth/v1/token" && method === "POST") {
      return route.fulfill({ json: session() });
    }
    if (url.pathname === "/auth/v1/user") return route.fulfill({ json: session().user });
    if (url.pathname === "/rest/v1/platform_accounts" && method === "GET") {
      return route.fulfill({ json: [steam] });
    }
    unexpected.push(`${method} ${url.pathname}`);
    return route.fulfill({ status: 404, json: { message: "not answered by walkthrough.spec.ts" } });
  });
  return unexpected;
}

/** A caption across the bottom of the video, so the recording works without a narrator. */
async function caption(page: Page, text: string) {
  await page.evaluate((t) => {
    let el = document.getElementById("demo-caption");
    if (!el) {
      el = document.createElement("div");
      el.id = "demo-caption";
      el.setAttribute("aria-hidden", "true");
      Object.assign(el.style, {
        position: "fixed", left: "50%", bottom: "24px", transform: "translateX(-50%)",
        zIndex: "2147483647", padding: "10px 18px", borderRadius: "10px",
        background: "rgba(15, 15, 20, 0.85)", color: "#fff", pointerEvents: "none",
        font: "600 17px/1.3 system-ui, sans-serif", maxWidth: "90%", textAlign: "center",
        whiteSpace: "nowrap",
      });
      document.body.appendChild(el);
    }
    el.textContent = t;
  }, text);
}

type Timing = { step: string; ms: number; detail?: Record<string, unknown> };

/** Visits every route once without recording, so the dev server's first compile isn't timed. */
test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await stubSupabase(page);
  for (const path of ["/signin", "/", "/library", "/history"]) {
    await page.goto(path);
  }
  await context.close();
});

test("the demo walkthrough", async ({ page }, testInfo) => {
  const unexpected = await stubSupabase(page);
  const timings: Timing[] = [];
  type StepRun = () => Promise<Record<string, unknown> | void>;
  async function step(name: string, label: string, run: StepRun) {
    await test.step(name, async () => {
      const started = performance.now();
      const detail = (await run()) ?? undefined;
      timings.push({ step: name, ms: Math.round(performance.now() - started), detail });
      // Let the cards and dialogs finish fading in before the still and the hold.
      // A cancelled animation rejects its promise; it is done either way.
      await page.evaluate(() => Promise.all(
        document.getAnimations().map((a) => a.finished.catch(() => undefined)),
      ));
      await caption(page, label);
      // A still of each screen too: the fallback if the video won't play on the day.
      const n = String(timings.length).padStart(2, "0");
      await page.screenshot({
        path: join(testInfo.project.outputDir, "stills", `${n}-${name.replace(/\W+/g, "-")}.png`),
      });
      await page.waitForTimeout(PAUSE_MS);
    });
  }

  await page.goto("/signin");
  await caption(page, "1. Sign in as the demo account");
  await page.waitForTimeout(PAUSE_MS / 2);

  await step("sign in", "1. Signed in: the home screen is the search box", async () => {
    await page.getByLabel("Email").fill(DEMO_USER.email);
    await page.getByLabel("Password", { exact: true }).fill(DEMO_USER.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("search", { name: "Find games" })).toBeVisible();
  });

  let library: string[] = [];
  const libraryLabel = "2. The library, synced from Steam: 7 games, Stardew Valley among them";
  await step("library", libraryLabel, async () => {
    const loaded = page.waitForResponse(
      (r) => r.url() === `${API_URL}/api/library` && r.request().method() === "GET",
    );
    await page.goto("/library");
    const res = await loaded;
    expect(res.status()).toBe(200);
    library = ((await res.json()) as { items: { title: string }[] }).items.map((g) => g.title);
    expect(library).toContain(OWNED_MATCH);
    await expect(page.getByText(OWNED_MATCH).first()).toBeVisible();
    return { games: library.length };
  });

  let picks: { rank: number; title: string }[] = [];
  await page.goto("/");
  await caption(page, `3. Ask in plain words: "${QUERY}"`);
  await page.waitForTimeout(PAUSE_MS / 2);
  const searchLabel =
    "3. Three picks, each with a reason. Stardew Valley is owned, so it's left out";
  await step("search", searchLabel, async () => {
    const answered = page.waitForResponse(`${API_URL}/api/recommend`);
    const form = page.getByRole("search", { name: "Find games" });
    await form.getByRole("textbox", { name: "Describe the game you want" })
      .pressSequentially(QUERY, { delay: 25 });
    const typed = performance.now();
    await form.getByRole("button", { name: /find games/i }).click();
    const res = await answered;
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { recommendations: typeof picks };
    picks = body.recommendations;
    expect(picks.length).toBeGreaterThan(0);
    await expect(page.getByTestId("recommendation-card")).toHaveCount(picks.length);
    for (const pick of picks) expect(library).not.toContain(pick.title);
    return {
      picks: picks.map((p) => p.title),
      click_to_cards_ms: Math.round(performance.now() - typed),
      server_timing: res.headers()["server-timing"] ?? null,
    };
  });

  const detailLabel = "4. A pick's detail: genres, tags, platforms and where to buy";
  await step("open a pick", detailLabel, async () => {
    // The panel loads GET /api/games/{id}, which Discover prefetched when the cards
    // appeared (TM11-78), so locally it is already cached and this times a cache hit.
    // Against hosted each GET takes about 2 s; the script pauses on the cards first.
    // The prefetch may have finished before this step, so the dialog's sections are the
    // signal, not the request.
    const first = picks[0];
    await page.getByRole("button", { name: `${first.title}, open details` }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: first.title })).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Where to buy" })).toBeVisible();
  });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await step("feedback", "5. Feedback is saved, and shapes the next search", async () => {
    const last = picks[picks.length - 1];
    const card = page.getByTestId("recommendation-card").filter({
      has: page.getByRole("button", { name: `${last.title}, open details` }),
    });
    const saved = page.waitForResponse(`${API_URL}/api/feedback`);
    await card.getByRole("button", { name: "Not interested" }).click();
    await card.getByRole("button", { name: "Save: Not interested" }).click();
    expect((await saved).status()).toBe(201);
    await expect(card.getByRole("status")).toContainText("Saved: Not interested");
    return { game: last.title };
  });

  await step("history", "6. History keeps every search and the games it found", async () => {
    const loaded = page.waitForResponse((r) => r.url().startsWith(`${API_URL}/api/history`));
    await page.goto("/history");
    expect((await loaded).status()).toBe(200);
    await expect(page.getByTestId("history-entry").first()).toContainText(QUERY);
  });

  expect(unexpected, "Supabase calls the spec doesn't answer").toEqual([]);

  const out = join(testInfo.project.outputDir, "demo-timings.json");
  writeFileSync(out, JSON.stringify({
    recorded_at: new Date().toISOString(),
    query: QUERY,
    live_llm: process.env.DEMO_LIVE_LLM === "1",
    pause_ms: PAUSE_MS,
    steps: timings,
  }, null, 2));
});
