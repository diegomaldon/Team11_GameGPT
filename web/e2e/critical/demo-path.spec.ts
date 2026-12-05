import { test, expect, type Page, type Route, type Request } from "@playwright/test";

/**
 * TM11-89 — the critical demo path, end to end, in a real browser.
 *
 *   register → link Steam → sync the library → run a query → open a game's detail →
 *   leave feedback → find the search on History
 *
 * Real: the Next app, the FastAPI app and the seeded Postgres behind it. Every
 * /api/library, /api/recommend, /api/games and /api/feedback call reaches the real API
 * and the real database. Stubbed at the network edge, because CI has no Supabase project
 * and no Steam login:
 *
 *   Supabase Auth        POST /auth/v1/signup answers with a session for a new user
 *   platform_accounts    Supabase's REST table, kept in memory here (as linked-accounts.spec.ts)
 *   Steam OpenID         steamcommunity.com sends the browser back as our callback would
 *                        after verifying (?steam=verified); /api/steam/link, the server half
 *                        that writes platform_accounts with the user's JWT, is answered here
 *
 * The API stays in dev mode on purpose (the config blanks SUPABASE_URL and
 * SUPABASE_JWT_SECRET, which TM11-131 reads as unset): the session here is fake, so the
 * API acts as DEV_USER_ID and its side of the path is the seeded demo account. The run
 * first empties that account's Steam library, so the sync really imports (the seed's
 * rows would otherwise be reused as the result). Run with playwright.critical.config.ts.
 */

const API_URL = "http://localhost:8100";
const SUPABASE = "https://e2e-critical.supabase.co";
const STEAM_ID = "76561198000000089";
const QUERY = "something cozy and relaxing to play after work";

const NEW_USER = {
  id: "00000000-0000-4000-8000-000000000089",
  email: `e2e-${Date.now()}@example.com`,
  password: "Critical-Path-89",
};

type Row = {
  user_id: string;
  platform: string;
  platform_user_id: string;
  import_method: string;
  linked_at: string | null;
  last_synced_at: string | null;
};

function session() {
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: "e2e-critical-access-token",
    refresh_token: "e2e-critical-refresh-token",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: now + 3600,
    user: {
      id: NEW_USER.id,
      aud: "authenticated",
      role: "authenticated",
      email: NEW_USER.email,
      app_metadata: { provider: "email" },
      user_metadata: {},
      // A fresh sign-up has one identity. GoTrue returns none for an address that
      // already exists, which register.ts reads as a duplicate (see Case B there).
      identities: [
        { id: NEW_USER.id, user_id: NEW_USER.id, provider: "email",
          identity_data: { email: NEW_USER.email, sub: NEW_USER.id } },
      ],
      created_at: new Date().toISOString(),
    },
  };
}

/** PostgREST filters arrive as `column=eq.value`. */
function matches(row: Row, url: URL): boolean {
  for (const [column, value] of url.searchParams) {
    if (value.startsWith("eq.") && String(row[column as keyof Row]) !== value.slice(3)) {
      return false;
    }
  }
  return true;
}

/** Answers Supabase. Returns the platform_accounts table and any request it didn't expect. */
async function stubSupabase(page: Page) {
  const table: Row[] = [];
  const unexpected: string[] = [];
  await page.route(`${SUPABASE}/**`, async (route: Route, request: Request) => {
    const url = new URL(request.url());
    const method = request.method();
    if (method === "OPTIONS") return route.fulfill({ status: 204, body: "" });

    if (url.pathname === "/auth/v1/signup" && method === "POST") {
      return route.fulfill({ json: session() });
    }
    if (url.pathname === "/auth/v1/user") {
      return route.fulfill({ json: session().user });
    }
    if (url.pathname === "/rest/v1/platform_accounts") {
      const mine = table.filter((r) => matches(r, url));
      if (method === "GET") return route.fulfill({ json: mine });
      if (method === "PATCH") {
        const patch = request.postDataJSON() as Partial<Row>;
        mine.forEach((r) => Object.assign(r, patch));
        return route.fulfill({ status: 204, body: "" });
      }
      if (method === "DELETE") {
        for (const r of mine) table.splice(table.indexOf(r), 1);
        return route.fulfill({ status: 204, body: "" });
      }
    }
    unexpected.push(`${method} ${url.pathname}`);
    return route.fulfill({ status: 404, json: { message: "not stubbed in demo-path.spec.ts" } });
  });
  return { table, unexpected };
}

/**
 * Steam's sign-in. Our /api/steam/login runs for real; the redirect it answers with is
 * checked, and instead of following it to Steam the browser comes back the way
 * /api/steam/callback sends it after Steam verifies the user. Playwright doesn't route a
 * request that a redirect started, so the hop is caught here, not at steamcommunity.com.
 */
async function stubSteam(page: Page, table: Row[]) {
  const sentToSteam: URL[] = [];
  // A predicate, not a glob: `*` stops at the `/` in `?next=/settings`.
  await page.route((url) => url.pathname === "/api/steam/login", async (route) => {
    const real = await route.fetch({ maxRedirects: 0 });
    expect(real.status()).toBe(307);
    const steam = new URL(real.headers()["location"]);
    sentToSteam.push(steam);
    const origin = new URL(route.request().url()).origin;
    return route.fulfill({
      contentType: "text/html",
      body: `<script>location.replace(${JSON.stringify(`${origin}/settings?steam=verified`)})</script>`,
    });
  });
  // Belt and braces: nothing in this run may reach the real Steam.
  await page.route("https://steamcommunity.com/**", (route) => route.abort());
  await page.route("**/api/steam/link", async (route) => {
    table.push({
      user_id: NEW_USER.id,
      platform: "STEAM",
      platform_user_id: STEAM_ID,
      import_method: "OAUTH",
      linked_at: new Date().toISOString(),
      last_synced_at: null,
    });
    await route.fulfill({ json: { steamId: STEAM_ID } });
  });
  return sentToSteam;
}

const steamRow = (page: Page) =>
  page.getByRole("listitem").filter({ has: page.getByText("Steam", { exact: true }) });

test("the demo path: register, link Steam, sync, query, open a game, leave feedback, history", async ({
  page,
  request,
}) => {
  const { table, unexpected } = await stubSupabase(page);
  const sentToSteam = await stubSteam(page, table);

  await test.step("start from an empty Steam library", async () => {
    // Without a Steam key the sync reuses any rows the account already has, so with the
    // seeded library it would import nothing (PR #86 review). Emptied, it imports the
    // fallback library through title matching against the real catalogue.
    const res = await request.delete(`${API_URL}/api/library/platforms/steam`);
    expect(res.status()).toBe(200);
  });

  await test.step("register a new account", async () => {
    await page.goto("/register");
    await page.getByLabel("Email").fill(NEW_USER.email);
    await page.getByLabel("Password", { exact: true }).fill(NEW_USER.password);
    await page.getByLabel("Confirm password").fill(NEW_USER.password);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("search", { name: "Find games" })).toBeVisible();
  });

  // Every sync job response from the real API, in order.
  type Job = { state?: string; synced?: number; matched?: number | null };
  const syncJobs: { status: number; state: string; synced: number; matched: number }[] = [];
  page.on("response", async (r) => {
    if (!r.url().startsWith(`${API_URL}/api/library/sync/jobs`)) return;
    if (r.request().method() === "OPTIONS") return;
    const job = (await r.json().catch(() => ({}))) as Job;
    syncJobs.push({ status: r.status(), state: job.state ?? "", synced: job.synced ?? 0,
      matched: job.matched ?? 0 });
  });

  await test.step("link Steam from Settings", async () => {
    await page.goto("/settings");
    await page.getByRole("button", { name: "Connect Steam" }).click();
    await expect(page.getByText("Steam connected.", { exact: false })).toBeVisible();
    // Our login route sent the user to Steam's OpenID endpoint, to come back to our callback.
    expect(sentToSteam).toHaveLength(1);
    expect(sentToSteam[0].origin + sentToSteam[0].pathname).toBe(
      "https://steamcommunity.com/openid/login",
    );
    expect(sentToSteam[0].searchParams.get("openid.return_to")).toMatch(
      /^http:\/\/localhost:3100\/api\/steam\/callback\?state=/,
    );
    expect(table).toMatchObject([{ platform: "STEAM", platform_user_id: STEAM_ID }]);
  });

  await test.step("sync the library through the real API", async () => {
    // Linking starts the import; the API runs it against the seeded database.
    await expect(steamRow(page)).toContainText("Synced just now");
    expect(table[0].last_synced_at).not.toBeNull();
    // Started (202) and finished on the real API, with games imported into the emptied
    // library and matched to the catalogue. Polled: the response handler that records the
    // last poll can still be reading its body (PR #86).
    await expect.poll(() => syncJobs[0]?.status).toBe(202);
    await expect.poll(() => syncJobs.at(-1)).toMatchObject({ status: 200, state: "succeeded" });
    expect(syncJobs.at(-1)!.synced).toBeGreaterThan(0);
    expect(syncJobs.at(-1)!.matched).toBeGreaterThan(0);
  });

  let library: string[] = [];
  await test.step("see the synced library", async () => {
    const loaded = page.waitForResponse(
      (r) => r.url() === `${API_URL}/api/library` && r.request().method() === "GET",
    );
    await page.goto("/library");
    const res = await loaded;
    expect(res.status()).toBe(200);
    library = ((await res.json()) as { items: { title: string }[] }).items.map((g) => g.title);
    expect(library).toContain("Stardew Valley");
    await expect(page.getByText("Stardew Valley").first()).toBeVisible();
  });

  let queryId = "";
  let picks: { rank: number; title: string; game_id: string | null }[] = [];
  // Discover prefetches every pick's details as soon as the results render, so the GET
  // for a game can finish before its card is clicked, and the click is then served from
  // the cache with no request at all. Record every detail response from here on, rather
  // than waiting for one after the click, which raced the prefetch.
  const detailStatus = new Map<string, number>();
  page.on("response", (r) => {
    const url = r.url();
    if (r.request().method() === "GET" && url.startsWith(`${API_URL}/api/games/`) && !url.endsWith("/views")) {
      detailStatus.set(decodeURIComponent(url.slice(`${API_URL}/api/games/`.length)), r.status());
    }
  });

  await test.step("run a query", async () => {
    await page.goto("/");
    const answered = page.waitForResponse(`${API_URL}/api/recommend`);
    const form = page.getByRole("search", { name: "Find games" });
    await form.getByRole("textbox", { name: "Describe the game you want" }).fill(QUERY);
    await form.getByRole("button", { name: /find games/i }).click();
    const res = await answered;
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { query_id: string; recommendations: typeof picks };
    queryId = body.query_id;
    picks = body.recommendations;

    expect(picks.length).toBeGreaterThan(0);
    await expect(page.getByTestId("recommendation-card")).toHaveCount(picks.length);
    // REQ007: nothing the user owns is recommended.
    for (const pick of picks) expect(library).not.toContain(pick.title);
  });

  await test.step("open a game's detail", async () => {
    const first = picks[0];
    expect(first.game_id).toBeTruthy();
    await page.getByRole("button", { name: `${first.title}, open details` }).click();
    // Loaded by the prefetch or by the click, whichever came first.
    await expect.poll(() => detailStatus.get(first.game_id!)).toBe(200);
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: first.title })).toBeVisible();
    await expect(dialog.getByRole("list", { name: "Genres and tags" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });

  await test.step("leave feedback, stored by the real API", async () => {
    const first = picks[0];
    const card = page.getByTestId("recommendation-card").filter({
      has: page.getByRole("button", { name: `${first.title}, open details` }),
    });
    const saved = page.waitForResponse(`${API_URL}/api/feedback`);
    await card.getByRole("button", { name: "Not interested" }).click();
    await card.getByRole("textbox", { name: "Add a comment (optional)" }).fill("not tonight");
    await card.getByRole("button", { name: "Save: Not interested" }).click();
    expect((await saved).status()).toBe(201);
    await expect(card.getByRole("status")).toContainText("Saved: Not interested");

    // Read it back: a repeat answers 200 with what the database holds (TM11-83).
    const repeat = await request.post(`${API_URL}/api/feedback`, {
      data: { query_id: queryId, rank: first.rank, feedback_type: "WISHLISTED" },
    });
    expect(repeat.status()).toBe(200);
    expect(await repeat.json()).toMatchObject({
      query_id: queryId,
      rank: first.rank,
      feedback_type: "NOT_INTERESTED",
      comment: "not tonight",
      duplicate: true,
    });
  });

  await test.step("find the search on History", async () => {
    // The feedback's 201 needed the saved recommendation row, so History already has it.
    const loaded = page.waitForResponse((r) => r.url().startsWith(`${API_URL}/api/history`)
      && r.request().method() === "GET");
    await page.goto("/history");
    const res = await loaded;
    expect(res.status()).toBe(200);
    // Tied to this run by its query_id, not the query text, which the seed and earlier
    // runs share (PR #86 review). The page lists items in the API's order, newest first.
    const { items } = (await res.json()) as { items: { query_id: string }[] };
    expect(items[0]?.query_id).toBe(queryId);
    const newest = page.getByTestId("history-entry").first();
    await expect(newest).toContainText(QUERY);
    const games = newest.getByRole("list", { name: `Games found for "${QUERY}"` });
    for (const pick of picks) {
      // The rank number is aria-hidden, so the button's name is exactly the title.
      await expect(games.getByRole("button", { name: pick.title, exact: true })).toBeVisible();
    }
  });

  expect(unexpected, "Supabase calls the spec doesn't answer").toEqual([]);
});
