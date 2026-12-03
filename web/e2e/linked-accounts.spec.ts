import { test, expect, type Page, type Route } from "@playwright/test";

/**
 * TM11-52 (REQ003) — Linked accounts on Settings, in a real browser.
 *
 *   AC1  each platform with its connected state and lastSyncedAt
 *   AC2  Connect and Disconnect per platform
 *   AC3  accurate after a page refresh, and with zero platforms linked
 *
 * Supabase's REST endpoint for platform_accounts is answered from an in-memory table kept
 * in this test, so a page reload reads back whatever the page wrote, the same way it would
 * read the real table. Auth is a fake, unexpired Supabase session in localStorage: never a
 * real token. The Steam OpenID round trip itself needs a real Steam account and is covered
 * by unit tests; here the page is handed `?steam=verified` as the callback would.
 */

const USER_ID = "00000000-0000-0000-0000-000000000052";
const STEAM_ID = "76561197960287930";

type Row = {
  user_id: string;
  platform: string;
  platform_user_id: string;
  import_method: string;
  linked_at: string | null;
  last_synced_at: string | null;
};

function supabaseHost(): string {
  return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://placeholder.supabase.co")
    .hostname;
}

function authStorageKey(): string {
  return `sb-${supabaseHost().split(".")[0]}-auth-token`;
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

async function servePlatformAccounts(page: Page, table: Row[]) {
  await page.route(`https://${supabaseHost()}/rest/v1/platform_accounts*`, async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const mine = table.filter((r) => r.user_id === USER_ID && matches(r, url));
    switch (req.method()) {
      case "GET":
        return route.fulfill({ json: mine });
      case "POST": {
        const body = req.postDataJSON() as Row | Row[];
        for (const row of Array.isArray(body) ? body : [body]) {
          table.push({ ...row, last_synced_at: row.last_synced_at ?? null });
        }
        return route.fulfill({ status: 201, body: "" });
      }
      case "PATCH":
        mine.forEach((r) => Object.assign(r, req.postDataJSON()));
        return route.fulfill({ status: 204, body: "" });
      case "DELETE":
        mine.forEach((r) => table.splice(table.indexOf(r), 1));
        return route.fulfill({ status: 204, body: "" });
      default:
        return route.fulfill({ status: 405, body: "" });
    }
  });
}

async function signIn(page: Page) {
  await page.addInitScript(
    ({ key, userId }) => {
      const now = Math.floor(Date.now() / 1000);
      window.localStorage.setItem(
        key,
        JSON.stringify({
          access_token: "e2e-fake-access-token",
          refresh_token: "e2e-fake-refresh-token",
          token_type: "bearer",
          expires_in: 3600,
          expires_at: now + 3600,
          user: {
            id: userId,
            aud: "authenticated",
            role: "authenticated",
            email: "e2e@example.com",
            app_metadata: { provider: "email" },
            user_metadata: {},
            created_at: new Date().toISOString(),
          },
        }),
      );
      window.localStorage.setItem("gamegpt.mock.v1", JSON.stringify({ signedIn: true }));
    },
    { key: authStorageKey(), userId: USER_ID },
  );
}

const platforms = (page: Page) => page.getByRole("list", { name: "Platforms" });
const row = (page: Page, name: string) => platforms(page).getByRole("listitem", { name });

async function open(page: Page, path = "/settings") {
  await page.goto(path);
  await expect(platforms(page)).toBeVisible();
}

const steamRow = (overrides: Partial<Row> = {}): Row => ({
  user_id: USER_ID,
  platform: "STEAM",
  platform_user_id: STEAM_ID,
  import_method: "OAUTH",
  linked_at: new Date().toISOString(),
  last_synced_at: null,
  ...overrides,
});

test("AC1 + AC3 zero linked: every platform listed, none connected, after a reload", async ({
  page,
}) => {
  await signIn(page);
  await servePlatformAccounts(page, []);
  await open(page);

  await expect(page.getByText("No platforms linked yet.", { exact: false })).toBeVisible();
  for (const name of ["Steam", "Xbox", "Epic Games"]) {
    await expect(row(page, name)).toContainText("Not connected");
  }
  await expect(row(page, "PlayStation")).toContainText("Not supported yet");
  await expect(page.getByRole("button", { name: "Connect PlayStation" })).toBeDisabled();

  await page.reload();
  await expect(platforms(page)).toBeVisible();
  await expect(page.getByText("No platforms linked yet.", { exact: false })).toBeVisible();
  await page.screenshot({ path: "test-results/screens/linked-accounts-ac3-zero.png" });
});

test("AC1 shows the connected account and when it last synced", async ({ page }) => {
  await signIn(page);
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60_000).toISOString();
  await servePlatformAccounts(page, [steamRow({ last_synced_at: twoHoursAgo })]);
  await open(page);

  await expect(row(page, "Steam")).toContainText(`Connected · ${STEAM_ID}`);
  await expect(row(page, "Steam")).toContainText("Synced 2 h ago");
  await expect(row(page, "Xbox")).toContainText("Not connected");
  await expect(page.getByText("No platforms linked yet.", { exact: false })).toHaveCount(0);
  await page.screenshot({ path: "test-results/screens/linked-accounts-ac1-connected.png" });
});

test("AC2 + AC3 disconnect asks first, and stays disconnected after a reload", async ({
  page,
}) => {
  await signIn(page);
  const table = [steamRow()];
  await servePlatformAccounts(page, table);
  // TM11-61: disconnecting also clears that platform's games through the API.
  const cleared: string[] = [];
  await page.route("**/api/library/platforms/*", async (route) => {
    const platform = new URL(route.request().url()).pathname.split("/").pop() ?? "";
    cleared.push(`${route.request().method()} ${platform}`);
    await route.fulfill({ json: { platform, removed: 3 } });
  });
  await open(page);

  // The dialog fades in; without this the screenshot catches it half drawn.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "Disconnect Steam" }).click();
  const dialog = page.getByRole("dialog");
  // TM11-61 reworded the warning: disconnecting now clears every Steam game, hand-added too.
  await expect(dialog).toContainText("Your Steam games will be removed from your library");
  await page.screenshot({ path: "test-results/screens/linked-accounts-ac2-confirm.png" });
  await dialog.getByRole("button", { name: "Disconnect" }).click();

  await expect(row(page, "Steam")).toContainText("Not connected");
  expect(table).toHaveLength(0);
  expect(cleared).toEqual(["DELETE steam"]);

  await page.reload();
  await expect(row(page, "Steam")).toContainText("Not connected");
});

test("AC2 + AC3 connect Epic by name, and it is still connected after a reload", async ({
  page,
}) => {
  await signIn(page);
  const table: Row[] = [];
  await servePlatformAccounts(page, table);
  await open(page);

  await page.getByRole("button", { name: "Connect Epic Games" }).click();
  await page.getByLabel("Epic Games account name").fill("NinjaGamer");
  await page.getByRole("dialog").getByRole("button", { name: "Connect" }).click();
  await expect(row(page, "Epic Games")).toContainText("Connected · NinjaGamer");
  expect(table[0]).toMatchObject({ platform: "EPIC", import_method: "MANUAL" });

  await page.reload();
  await expect(row(page, "Epic Games")).toContainText("Connected · NinjaGamer");
  await expect(row(page, "Epic Games")).toContainText("Never synced");
});

test("AC2 a verified Steam sign-in is saved, imports, and stamps lastSyncedAt", async ({
  page,
}) => {
  await signIn(page);
  const table: Row[] = [];
  await servePlatformAccounts(page, table);
  // The server half of the Steam link (unit-tested): writes the row, returns the id.
  await page.route("**/api/steam/link", async (route) => {
    table.push(steamRow());
    await route.fulfill({ json: { steamId: STEAM_ID } });
  });
  const job = {
    job_id: "11111111-1111-1111-1111-111111111111",
    total: 3,
    processed: 3,
    synced: 3,
    failed: [],
  };
  await page.route("**/api/library/sync/jobs", (route) =>
    route.fulfill({ status: 202, json: { ...job, state: "queued", processed: 0, synced: 0 } }),
  );
  await page.route(`**/api/library/sync/jobs/${job.job_id}`, (route) =>
    route.fulfill({ json: { ...job, state: "succeeded" } }),
  );

  await open(page, "/settings?steam=verified");
  await expect(page.getByText("Steam connected.", { exact: false })).toBeVisible();
  await expect(row(page, "Steam")).toContainText(`Connected · ${STEAM_ID}`);
  await expect(row(page, "Steam")).toContainText("Synced just now");
  await expect(page).toHaveURL(/\/settings$/);
  expect(table[0].last_synced_at).not.toBeNull();
});

test("fits a 375px phone without horizontal scroll", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page);
  await servePlatformAccounts(page, [steamRow({ last_synced_at: new Date().toISOString() })]);
  await open(page);
  await platforms(page).scrollIntoViewIfNeeded();
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth).toBeLessThanOrEqual(376);
  await page.screenshot({ path: "test-results/screens/linked-accounts-375.png" });
});
