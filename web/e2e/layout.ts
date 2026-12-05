import { expect, type Page } from "@playwright/test";

/**
 * Layout checks shared by the responsive specs (REQ039): the app's pages
 * (responsive.spec.ts) and the public docs and 404 pages (docs.spec.ts, TM11-95).
 */

/** The document must not scroll sideways at the given width (1px rounding slack). */
export async function expectNoHorizontalScroll(page: Page, width: number) {
  const scrollWidth = await page.evaluate(
    () => document.documentElement.scrollWidth,
  );
  expect(
    scrollWidth,
    `document scrollWidth (${scrollWidth}px) exceeds viewport width (${width}px) → horizontal scroll`,
  ).toBeLessThanOrEqual(width + 1);
}

/**
 * Every visible interactive control must sit fully inside the viewport
 * horizontally. Catches buttons/inputs pushed off the right edge or clipped on
 * the left — the "no clipped controls" criterion. Controls inside a container that
 * scrolls sideways on its own (the Popular games strip) are skipped: they are off-screen
 * by design and reached by scrolling that container, not the page.
 */
export async function expectControlsNotClipped(page: Page, width: number) {
  const offenders = await page.evaluate((vw) => {
    const bad: string[] = [];
    const inScroller = (el: Element) => {
      for (let p = el.parentElement; p; p = p.parentElement) {
        const ox = getComputedStyle(p).overflowX;
        if ((ox === "auto" || ox === "scroll") && p.scrollWidth > p.clientWidth) return true;
      }
      return false;
    };
    const controls = document.querySelectorAll(
      'a, button, input, select, textarea, [role="switch"], [role="dialog"]',
    );
    controls.forEach((el) => {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return; // not rendered
      if (inScroller(el)) return;
      if (r.right > vw + 1 || r.left < -1) {
        const label =
          el.getAttribute("aria-label") ||
          el.textContent?.trim().slice(0, 30) ||
          "";
        bad.push(
          `<${el.tagName.toLowerCase()}${label ? ` "${label}"` : ""}> left=${Math.round(r.left)} right=${Math.round(r.right)}`,
        );
      }
    });
    return bad;
  }, width);

  expect(
    offenders,
    `controls clipped or off-screen horizontally:\n  ${offenders.join("\n  ")}`,
  ).toEqual([]);
}
