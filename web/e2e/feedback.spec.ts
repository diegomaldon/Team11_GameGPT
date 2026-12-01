import { test, expect, type Page, type Request } from "@playwright/test";

/**
 * TM11-82 — feedback actions on Discover's picks, in a real browser.
 *
 *   AC1  Not interested, Already played and Add to wishlist on every recommendation
 *   AC2  an optional comment is captured and sent
 *   AC3  a confirmation replaces the actions for that pick
 *
 * The API is answered by page.route, so no API or database is needed. POST
 * /api/feedback answers the way the real one does (TM11-83): 201 the first time,
 * 200 with the first feedback after. Auth is a fake, unexpired Supabase session in
 * localStorage, as in library.spec.ts. Never a real token.
 */

const QUERY_ID = "5eee89fc-1c2a-4f3b-9a1e-8b0c7d2e5f10";

const RECOMMEND = {
  query_id: QUERY_ID,
  query: "a cozy farming game",
  recommendations: [
    { rank: 1, game_id: "11111111-1111-4111-8111-111111111111", title: "Stardew Valley",
      reason: "Relaxed farming with no fail state.", steam_appid: 413150, review_score: 0.98,
      platforms: ["steam", "xbox"] },
    { rank: 2, game_id: "22222222-2222-4222-8222-222222222222", title: "Dorfromantik",
      reason: "Calm tile placing that builds a village.", steam_appid: 1455840,
      review_score: 0.95, platforms: ["steam"] },
    { rank: 3, game_id: "33333333-3333-4333-8333-333333333333", title: "Unpacking",
      reason: "A quiet puzzle about a life in boxes.", steam_appid: 1135690, review_score: 0.96,
      platforms: ["steam", "xbox"] },
  ],
  notice: null,
};

function authStorageKey(): string {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://placeholder.supabase.co";
  return `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;
}

/** Signs in, answers the API, and returns the feedback bodies the page sent. */
async function setUp(page: Page): Promise<Record<string, unknown>[]> {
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
          id: "00000000-0000-0000-0000-000000000082",
          aud: "authenticated",
          role: "authenticated",
          email: "e2e@example.com",
          app_metadata: { provider: "email" },
          user_metadata: {},
          created_at: new Date().toISOString(),
        },
      }),
    );
    window.localStorage.setItem("gamegpt.mock.v1", JSON.stringify({ signedIn: true, games: [] }));
  }, authStorageKey());

  const sent: Record<string, unknown>[] = [];
  const stored = new Map<number, Record<string, unknown>>();
  await page.route("**/api/recommend", (route) => route.fulfill({ json: RECOMMEND }));
  await page.route("**/api/history*", (route) => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/feedback", (route, request: Request) => {
    const body = request.postDataJSON() as { rank: number; feedback_type: string; comment?: string };
    sent.push(body);
    const first = stored.get(body.rank);
    if (first) return route.fulfill({ status: 200, json: { ...first, duplicate: true } });
    const row = {
      query_id: QUERY_ID,
      rank: body.rank,
      feedback_type: body.feedback_type,
      comment: body.comment ?? null,
      created_at: new Date().toISOString(),
      duplicate: false,
    };
    stored.set(body.rank, row);
    return route.fulfill({ status: 201, json: row });
  });
  return sent;
}

const cards = (page: Page) => page.getByTestId("recommendation-card");
const cardFor = (page: Page, title: string) =>
  cards(page).filter({ has: page.getByRole("button", { name: `${title}, open details` }) });

async function search(page: Page) {
  await page.goto("/");
  const form = page.getByRole("search", { name: "Find games" });
  await form.getByRole("textbox", { name: "Describe the game you want" }).fill("a cozy farming game");
  await form.getByRole("button", { name: /find games/i }).click();
  await expect(cards(page)).toHaveCount(3);
}

test("AC1 every pick has Not interested, Already played and Add to wishlist", async ({ page }) => {
  await setUp(page);
  await search(page);
  for (const card of await cards(page).all()) {
    for (const name of ["Not interested", "Already played", "Add to wishlist"]) {
      await expect(card.getByRole("button", { name })).toBeVisible();
    }
  }
});

test("AC2 + AC3 a comment is sent with the action and the pick is confirmed", async ({ page }) => {
  const sent = await setUp(page);
  await search(page);
  const card = cardFor(page, "Dorfromantik");

  await card.getByRole("button", { name: "Add to wishlist" }).click();
  const box = card.getByRole("textbox", { name: "Add a comment (optional)" });
  await expect(box).toBeFocused();
  await box.fill("for the weekend");
  // Typing in the comment box must not open the detail panel.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await card.getByRole("button", { name: "Save: Add to wishlist" }).click();

  const confirmation = card.getByRole("status");
  await expect(confirmation).toContainText("Saved: Added to wishlist");
  await expect(confirmation).toContainText("for the weekend");
  await expect(confirmation).toBeFocused();
  await expect(card.getByRole("button", { name: "Add to wishlist" })).toHaveCount(0);
  expect(sent).toEqual([
    { query_id: QUERY_ID, rank: 2, feedback_type: "WISHLISTED", comment: "for the weekend" },
  ]);

  // The other picks keep their actions.
  await expect(cardFor(page, "Stardew Valley").getByRole("button", { name: "Not interested" })).toBeVisible();
});

test("AC3 saving with no comment sends none", async ({ page }) => {
  const sent = await setUp(page);
  await search(page);
  const card = cardFor(page, "Stardew Valley");
  await card.getByRole("button", { name: "Already played" }).click();
  await card.getByRole("button", { name: "Save: Already played" }).click();
  await expect(card.getByRole("status")).toContainText("Saved: Already played");
  expect(sent).toEqual([{ query_id: QUERY_ID, rank: 1, feedback_type: "ALREADY_PLAYED", comment: null }]);
});

test("the open comment box fits a 320px phone without horizontal scroll", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await setUp(page);
  await search(page);
  const card = cardFor(page, "Stardew Valley");
  await card.getByRole("button", { name: "Not interested" }).click();
  await expect(card.getByRole("textbox")).toBeVisible();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  for (const name of ["Not interested", "Already played", "Add to wishlist", "Cancel", "Save: Not interested"]) {
    const box = await card.getByRole("button", { name, exact: true }).boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 320).toBe(true);
  }
});
