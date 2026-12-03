import { test, expect, type Page } from "@playwright/test";

/**
 * TM11-51 — Library sorting, search and pagination, in a real browser.
 *
 *   AC1  sortable by title and playtime
 *   AC2  title search filters (client-side, see docs/FRONTEND.md)
 *   AC3  virtualised: a 1,500-game library mounts only a window of rows
 *   AC4  sort / search / platform filter survive navigating away and back
 *
 * GET /api/library is answered by page.route, so no API or database is needed.
 * Auth is a fake, unexpired Supabase session in localStorage: supabase-js reads
 * it without a network call. Never a real token.
 */

const LIBRARY_SIZE = 1500;

const LIBRARY = {
  items: Array.from({ length: LIBRARY_SIZE }, (_, i) => ({
    game_id: null,
    title: `Game ${String(i).padStart(4, "0")}`,
    steam_appid: 10_000 + i,
    platform: "steam",
    // Most played is the highest index, so playtime and title orders differ.
    playtime_minutes: i * 60,
  })),
};

/** Same project ref the dev server is started with in playwright.config.ts. */
function authStorageKey(): string {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://placeholder.supabase.co";
  return `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;
}

async function seedSignedInWithLibrary(page: Page) {
  await page.addInitScript((key) => {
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
          id: "00000000-0000-0000-0000-000000000051",
          aud: "authenticated",
          role: "authenticated",
          email: "e2e@example.com",
          app_metadata: { provider: "email" },
          user_metadata: {},
          created_at: new Date().toISOString(),
        },
      }),
    );
    // Only seed the mock store once, so a reload keeps what the test did.
    if (!window.localStorage.getItem("gamegpt.mock.v1")) {
      window.localStorage.setItem(
        "gamegpt.mock.v1",
        JSON.stringify({
          signedIn: true,
          games: [{ id: "x1", title: "Halo Infinite", platform: "xbox" }],
        }),
      );
    }
  }, authStorageKey());
  await page.route("**/api/library", (route) => route.fulfill({ json: LIBRARY }));
}

const list = (page: Page) => page.getByRole("list", { name: "Owned games" });
const rows = (page: Page) => list(page).getByRole("listitem");

test.beforeEach(async ({ page }) => {
  await seedSignedInWithLibrary(page);
  await page.goto("/library");
  await expect(page.getByRole("heading", { name: "Your library" })).toBeVisible();
  await expect(rows(page).first()).toBeVisible();
});

test("AC1 sorts by playtime and by title", async ({ page }) => {
  // Default: most played first.
  await expect(rows(page).first()).toContainText("Game 1499");

  const sort = page.getByRole("combobox", { name: "Sort by" });
  await sort.selectOption({ label: "Title A–Z" });
  await expect(rows(page).first()).toContainText("Game 0000");

  await sort.selectOption({ label: "Title Z–A" });
  await expect(rows(page).first()).toContainText("Halo Infinite");

  await sort.selectOption({ label: "Least played" });
  await expect(rows(page).first()).toContainText("Game 0000");
});

test("AC2 search filters by title as the user types", async ({ page }) => {
  const search = page.getByRole("searchbox", { name: "Search your library" });
  await search.fill("game 014");
  await expect(page.getByText("10 games match")).toBeVisible();
  await expect(rows(page)).toHaveCount(10);
  await page.screenshot({ path: "test-results/screens/library-ac2-search.png" });

  await search.fill("halo");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("Halo Infinite");

  await search.fill("zelda");
  await expect(page.getByText("No games match “zelda”.")).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(search).toHaveValue("");
});

test("AC3 keeps a 1,500-game library virtualised while scrolling", async ({ page }) => {
  await expect(page.getByRole("button", { name: /^All/ })).toContainText("1,501");
  expect(await rows(page).count()).toBeLessThan(60);

  await page.mouse.wheel(0, 40_000);
  await expect(rows(page).first()).not.toContainText("Game 1499");
  expect(await rows(page).count()).toBeLessThan(60);
});

test("AC4 view survives navigating away and back, and a reload", async ({ page }) => {
  await page.getByRole("combobox", { name: "Sort by" }).selectOption({ label: "Title A–Z" });
  await page.getByRole("button", { name: /^Steam/ }).click();
  await page.getByRole("searchbox").fill("game 12");

  const expectRestored = async () => {
    await expect(page.getByRole("searchbox")).toHaveValue("game 12");
    await expect(page.getByRole("combobox", { name: "Sort by" })).toHaveValue("title-asc");
    await expect(page.getByRole("button", { name: /^Steam/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(rows(page).first()).toContainText("Game 1200");
  };

  // Client-side navigation through the app's own nav.
  await page.getByRole("link", { name: "Settings" }).first().click();
  await expect(page).toHaveURL(/\/settings$/);
  await page.getByRole("link", { name: "Library" }).first().click();
  await expect(page).toHaveURL(/\/library$/);
  await expectRestored();
  await page.screenshot({ path: "test-results/screens/library-ac4-restored.png" });

  await page.reload();
  await expectRestored();
});

test("search and sort controls fit a 375px phone without horizontal scroll", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByRole("searchbox")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Sort by" })).toBeVisible();
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth).toBeLessThanOrEqual(376);
  await page.screenshot({
    path: "test-results/screens/library-375-search-sort.png",
    fullPage: false,
  });
});
