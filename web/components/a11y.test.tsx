// @vitest-environment jsdom

// TM11-99 · Accessibility pass on the discovery flow. These pin down the three fixes from
// the audit (Tab trapped in the detail panel, a skip link, a valid carousel slide) and the
// colour contrast of the design tokens, so a later change can't quietly undo them.

import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Modal } from "./ui";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/lib/mock/store", () => ({
  useMock: () => ({ state: { profile: { name: "Test User", email: "test@example.com" } } }),
}));
vi.mock("@/lib/auth/session", () => ({
  useAuth: () => ({ user: null, signOut: vi.fn() }),
}));
vi.mock("@/components/discover/GameArt", () => ({ GameArt: () => null }));

import { AppShell } from "./AppShell";
import { Spotlight } from "./discover/Spotlight";

afterEach(cleanup);

beforeEach(() => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});

function DetailPanel({ onClose = () => {} }: { onClose?: () => void }) {
  return (
    <>
      <button type="button">Behind the panel</button>
      <Modal open onClose={onClose} title="Hades" size="lg">
        <a href="https://store.steampowered.com/app/1145360">Open on Steam</a>
        <button type="button">Find more like this</button>
      </Modal>
    </>
  );
}

describe("Modal focus trap", () => {
  it("opens with focus on the dialog", () => {
    render(<DetailPanel />);
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
  });

  it("wraps Tab from the last control back to the first", async () => {
    const user = userEvent.setup();
    render(<DetailPanel />);
    const close = screen.getByRole("button", { name: "Close" });
    const last = screen.getByRole("button", { name: "Find more like this" });

    await user.tab(); // dialog -> Close
    expect(document.activeElement).toBe(close);
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("link", { name: "Open on Steam" }));
    await user.tab();
    expect(document.activeElement).toBe(last);
    await user.tab(); // would have left for the page behind before the fix
    expect(document.activeElement).toBe(close);
  });

  it("wraps Shift+Tab from the first control to the last", async () => {
    const user = userEvent.setup();
    render(<DetailPanel />);
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" }));
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Find more like this" }),
    );
  });

  it("never lets Tab reach the page behind the dialog", async () => {
    const user = userEvent.setup();
    render(<DetailPanel />);
    const behind = screen.getByRole("button", { name: "Behind the panel" });
    for (let i = 0; i < 8; i++) {
      await user.tab();
      expect(document.activeElement).not.toBe(behind);
    }
  });

  it("still closes on Escape", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<DetailPanel onClose={onClose} />);
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("Skip link", () => {
  it("is the first Tab stop and points at the main landmark", async () => {
    const user = userEvent.setup();
    render(
      <AppShell>
        <p>Page content</p>
      </AppShell>,
    );
    await user.tab();
    const skip = screen.getByRole("link", { name: "Skip to main content" });
    expect(document.activeElement).toBe(skip);
    expect(skip.getAttribute("href")).toBe("#main-content");

    const main = screen.getByRole("main");
    expect(main.id).toBe("main-content");
    // tabIndex -1 so the link can move focus there without adding a Tab stop.
    expect(main.getAttribute("tabindex")).toBe("-1");
  });
});

describe("Spotlight", () => {
  it("marks the slide as a labelled group inside the carousel", () => {
    render(<Spotlight onFindLike={() => {}} />);
    const carousel = screen.getByRole("region", { name: "Featured games" });
    const slide = screen.getAllByRole("group").find(
      (el) => el.getAttribute("aria-roledescription") === "slide",
    );
    expect(slide).toBeDefined();
    expect(carousel.contains(slide!)).toBe(true);
    expect(slide!.getAttribute("aria-label")).toMatch(/\d+ of \d+/);
  });

  it("gives every control an accessible name", () => {
    render(<Spotlight onFindLike={() => {}} />);
    for (const button of screen.getAllByRole("button")) {
      expect(button.textContent?.trim() || button.getAttribute("aria-label")).toBeTruthy();
    }
  });
});

// ── Contrast (WCAG 1.4.3 text 4.5:1, 1.4.11 UI and focus ring 3:1) ──

const css = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "app", "globals.css"),
  "utf8",
);
const rootBlock = css.slice(css.indexOf(":root"), css.indexOf("}", css.indexOf(":root")));

function token(name: string): [number, number, number] {
  const m = rootBlock.match(new RegExp(`--${name}:\\s*#([0-9a-fA-F]{6})`));
  if (!m) throw new Error(`token --${name} not found in globals.css`);
  const hex = m[1];
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance([r, g, b]: [number, number, number]) {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: [number, number, number], b: [number, number, number]) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("Token contrast", () => {
  const TEXT = ["ink", "ink-soft", "ink-faint", "label", "heading"];
  const GROUNDS = ["bg", "surface", "raised", "raised-2"];

  for (const fg of TEXT) {
    for (const bg of GROUNDS) {
      it(`--${fg} on --${bg} is at least 4.5:1`, () => {
        expect(contrast(token(fg), token(bg))).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  it("--on-accent on --accent and --accent-hover is at least 4.5:1", () => {
    expect(contrast(token("on-accent"), token("accent"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("on-accent"), token("accent-hover"))).toBeGreaterThanOrEqual(4.5);
  });

  for (const bg of GROUNDS) {
    it(`the focus ring (--accent) on --${bg} is at least 3:1`, () => {
      expect(contrast(token("accent"), token(bg))).toBeGreaterThanOrEqual(3);
    });
  }

  it("input borders on --surface are at least 3:1", () => {
    expect(contrast(token("border-input"), token("surface"))).toBeGreaterThanOrEqual(3);
  });

  it("Spotlight text stays readable over the brightest possible key art", () => {
    // The text panel is rgb(5 10 24 / 0.9) over the hero image. Worst case is a pure
    // white pixel showing through the 10% the panel lets past.
    const panel = token("bg").map((c) => Math.round(c * 0.9 + 255 * 0.1)) as [
      number,
      number,
      number,
    ];
    for (const fg of ["ink", "ink-soft", "ink-faint", "label", "heading"]) {
      expect(contrast(token(fg), panel)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
