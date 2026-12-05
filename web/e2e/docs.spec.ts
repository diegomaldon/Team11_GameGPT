import { test, expect, type TestInfo, type Page } from "@playwright/test";
import path from "node:path";
import { expectControlsNotClipped, expectNoHorizontalScroll } from "./layout";

/**
 * TM11-95: the public docs the Open House poster links to by QR code, and the 404 page.
 * Visitors open them on their phones, signed out, so every page is checked at phone,
 * tablet and laptop widths in Chrome and Safari (see playwright.config.ts):
 *   • no horizontal scroll and no clipped controls (the REQ039 checks, e2e/layout.ts)
 *   • a header that stays short on a phone, with the nav reachable
 *   • schema.org JSON-LD and link-preview tags on every page
 *   • a real 404, with a status of 404, for a URL with no page
 */

const VIEWPORTS = [
  { label: "320-small", width: 320, height: 640 },
  { label: "375-mobile", width: 375, height: 812 },
  { label: "768-tablet", width: 768, height: 1024 },
  { label: "1440-desktop", width: 1440, height: 900 },
] as const;

const DOC_PAGES = [
  { name: "docs-hub", path: "/docs", heading: /How GameGPT was built/, schema: "CollectionPage" },
  { name: "architecture", path: "/docs/architecture", heading: /How GameGPT is built/, schema: "TechArticle" },
  { name: "models", path: "/docs/models", heading: /The models, as built/, schema: "TechArticle" },
  { name: "testing", path: "/docs/testing", heading: /How GameGPT is tested/, schema: "TechArticle" },
  { name: "runbook", path: "/docs/runbook", heading: /Running GameGPT/, schema: "TechArticle" },
  { name: "retrospective", path: "/docs/retrospective", heading: /What 13 sprints taught us/, schema: "TechArticle" },
] as const;

async function capture(page: Page, name: string, label: string, testInfo: TestInfo) {
  const file = path.join(testInfo.project.testDir, "screens", testInfo.project.name, `${name}-${label}.png`);
  const buf = await page.screenshot({ fullPage: true, path: file });
  await testInfo.attach(`${name}-${label}`, { body: buf, contentType: "image/png" });
}

/** Every JSON-LD block on the page, parsed, with @graph entries flattened out. */
async function jsonLdTypes(page: Page) {
  const blocks = await page.locator('script[type="application/ld+json"]').allTextContents();
  const types: string[] = [];
  for (const text of blocks) {
    const data = JSON.parse(text); // throws, failing the test, on invalid JSON
    expect(data["@context"]).toBe("https://schema.org");
    for (const node of data["@graph"] ?? [data]) types.push(node["@type"]);
  }
  return types;
}

for (const vp of VIEWPORTS) {
  test.describe(`${vp.width}px`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    for (const p of DOC_PAGES) {
      test(`${p.name} — no h-scroll, controls in view`, async ({ page }, testInfo) => {
        const res = await page.goto(p.path);
        expect(res?.status()).toBe(200);
        await expect(page.getByRole("heading", { level: 1, name: p.heading })).toBeVisible();
        await expectNoHorizontalScroll(page, vp.width);
        await expectControlsNotClipped(page, vp.width);
        await capture(page, p.name, vp.label, testInfo);
      });
    }

    test(`404 — no h-scroll, controls in view`, async ({ page }, testInfo) => {
      const res = await page.goto("/docs/not-a-page");
      expect(res?.status()).toBe(404);
      await expect(page.getByRole("heading", { level: 1, name: /doesn.t exist/ })).toBeVisible();
      await expectNoHorizontalScroll(page, vp.width);
      await expectControlsNotClipped(page, vp.width);
      await capture(page, "not-found", vp.label, testInfo);
    });
  });
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test("the header stays short and every doc is reachable from its nav", async ({ page }) => {
    await page.goto("/docs/architecture");
    const header = page.locator("header").first();
    const box = await header.boundingBox();
    // Two rows: the name and Try GameGPT, then the nav. Five wrapped rows was 283px.
    expect(box!.height).toBeLessThan(130);

    const nav = page.getByRole("navigation", { name: "Docs" });
    await expect(nav.getByRole("link", { name: "Architecture" })).toHaveAttribute("aria-current", "page");
    await nav.getByRole("link", { name: "Retrospective" }).click();
    await expect(page).toHaveURL(/\/docs\/retrospective$/);
    await expect(page.getByRole("heading", { level: 1, name: /What 13 sprints taught us/ })).toBeVisible();
  });
});

test.describe("structured data and link previews", () => {
  for (const p of DOC_PAGES) {
    test(`${p.name} has valid JSON-LD and a preview image`, async ({ page, request }) => {
      await page.goto(p.path);
      const types = await jsonLdTypes(page);
      expect(types).toContain("WebSite"); // from the root layout
      expect(types).toContain(p.schema);
      if (p.schema === "TechArticle") expect(types).toContain("BreadcrumbList");

      const ogImage = await page.locator('meta[property="og:image"]').first().getAttribute("content");
      expect(ogImage).toBe("https://team11-gamegpt.vercel.app/og.png");
      await expect(page.locator('meta[name="twitter:image"]').first()).toHaveAttribute("content", ogImage!);
      // The image is served by this deployment; fetch it by path rather than production.
      const img = await request.get(new URL(ogImage!).pathname);
      expect(img.status()).toBe(200);
      expect(img.headers()["content-type"]).toContain("image/png");

      await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", /GameGPT/);
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", `https://team11-gamegpt.vercel.app${p.path}`);
    });
  }

  test("the favicon and touch icon are served", async ({ page, request }) => {
    await page.goto("/docs");
    for (const sel of ['link[rel="icon"]', 'link[rel="apple-touch-icon"]']) {
      const href = await page.locator(sel).first().getAttribute("href");
      expect(href, sel).toBeTruthy();
      const res = await request.get(href!);
      expect(res.status(), href!).toBe(200);
    }
    expect((await request.get("/favicon.ico")).status()).toBe(200);
  });
});
