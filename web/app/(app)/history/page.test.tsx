// @vitest-environment jsdom

// TM11-84 (REQ037): the History page. Each describe block is one acceptance criterion,
// plus the rainy-day path. The API is mocked with the same canned data fixture mode serves.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ApiError, getGame, getHistory } from "@/lib/api/client";
import { fixtureGetGame, fixtureGetHistory } from "@/lib/api/fixtures";
import type { HistoryResponse } from "@/lib/api/types";
import { clearGameCache } from "@/lib/discover/gameDetailCache";
import HistoryPage from "./page";

vi.mock("@/lib/api/client", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api/client")>()),
  getHistory: vi.fn(),
  getGame: vi.fn(),
  recordGameView: vi.fn(),
}));
// Cover art isn't under test and pulls in next/image.
vi.mock("@/components/discover/GameArt", () => ({ GameArt: () => null }));
// next/link needs Next's router; a plain anchor is enough to check where it goes.
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const TWO_SEARCHES: HistoryResponse = {
  items: [
    // Sent oldest first, to show the page sorts rather than trusting the order.
    {
      query_id: "q-old",
      query: "a cozy farming game",
      created_at: "2026-11-01T15:00:00Z",
      recommendations: [
        { rank: 2, game_id: "g-dorf", title: "Dorfromantik", reason: "Calm tile placing." },
        { rank: 1, game_id: "g-stardew", title: "Stardew Valley", reason: "Relaxed farming." },
      ],
    },
    {
      query_id: "q-new",
      query: "a hard roguelike",
      created_at: "2026-11-20T18:30:00Z",
      recommendations: [{ rank: 1, game_id: "g-hades", title: "Hades", reason: "Fast runs." }],
    },
  ],
};

const entries = () => screen.getAllByTestId("history-entry");

beforeEach(() => {
  vi.clearAllMocks();
  clearGameCache();
  vi.mocked(getHistory).mockImplementation(async (limit) => fixtureGetHistory(limit));
  vi.mocked(getGame).mockImplementation(async (id) => fixtureGetGame(id));
});
afterEach(cleanup);

describe("AC-01: history listed most recent first with query text, titles and timestamp", () => {
  it("asks for the first page of 20 (TM11-85)", async () => {
    render(<HistoryPage />);
    await screen.findAllByTestId("history-entry");
    expect(getHistory).toHaveBeenCalledWith(20);
  });

  it("puts the newest search first", async () => {
    vi.mocked(getHistory).mockResolvedValueOnce(TWO_SEARCHES);
    render(<HistoryPage />);
    await screen.findAllByTestId("history-entry");
    expect(entries().map((e) => within(e).getByText(/a .*/, { selector: "q" }).textContent)).toEqual([
      "a hard roguelike",
      "a cozy farming game",
    ]);
  });

  it("shows each search's query, its returned titles best first, and when it was made", async () => {
    vi.mocked(getHistory).mockResolvedValueOnce(TWO_SEARCHES);
    render(<HistoryPage />);
    await screen.findAllByTestId("history-entry");
    const cozy = entries()[1];

    expect(within(cozy).getByText("a cozy farming game")).toBeTruthy();
    const games = within(cozy).getByRole("list", { name: 'Games found for "a cozy farming game"' });
    expect(within(games).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "1.Stardew Valley",
      "2.Dorfromantik",
    ]);
    const time = cozy.querySelector("time");
    expect(time?.getAttribute("dateTime")).toBe("2026-11-01T15:00:00Z");
    expect(time?.textContent).toMatch(/Nov \d{1,2}, 2026/);
  });

  it("counts the searches", async () => {
    vi.mocked(getHistory).mockResolvedValueOnce(TWO_SEARCHES);
    render(<HistoryPage />);
    expect(await screen.findByText("2 searches")).toBeTruthy();
  });

  it("says 'most recent' while older pages remain", async () => {
    vi.mocked(getHistory).mockResolvedValueOnce(page(0, 20, "cursor-1"));
    render(<HistoryPage />);
    expect(await screen.findByText("Your 20 most recent searches")).toBeTruthy();
  });

  it("says when a search saved no games", async () => {
    vi.mocked(getHistory).mockResolvedValueOnce({
      items: [{ query_id: "q-0", query: "nothing", created_at: "2026-11-20T10:00:00Z", recommendations: [] }],
    });
    render(<HistoryPage />);
    expect(await screen.findByText("No games were saved for this search.")).toBeTruthy();
  });

  it("shows a loading state until history arrives", async () => {
    let resolve!: (r: HistoryResponse) => void;
    vi.mocked(getHistory).mockReturnValueOnce(new Promise((r) => (resolve = r)));
    render(<HistoryPage />);
    expect(screen.getByRole("status", { name: "Loading your history…" })).toBeTruthy();
    resolve(TWO_SEARCHES);
    await screen.findAllByTestId("history-entry");
    expect(screen.queryByRole("status", { name: "Loading your history…" })).toBeNull();
  });
});

describe("AC-02: each entry links to the detail panel for its titles", () => {
  it("opens the panel for a title, and focus goes back to it on close", async () => {
    const user = userEvent.setup();
    render(<HistoryPage />);
    await screen.findAllByTestId("history-entry");
    const opener = screen.getByRole("button", { name: "Dorfromantik" });

    await user.click(opener);

    const dialog = screen.getByRole("dialog", { name: "Dorfromantik" });
    expect(getGame).toHaveBeenCalledWith("22222222-2222-4222-8222-222222222222");
    expect(await within(dialog).findByText(/ever-growing village landscape/)).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("opens every title of every entry", async () => {
    vi.mocked(getHistory).mockResolvedValueOnce(TWO_SEARCHES);
    const user = userEvent.setup();
    render(<HistoryPage />);
    await screen.findAllByTestId("history-entry");
    for (const title of ["Hades", "Stardew Valley", "Dorfromantik"]) {
      await user.click(screen.getByRole("button", { name: title }));
      expect(screen.getByRole("dialog", { name: title })).toBeTruthy();
      await user.keyboard("{Escape}");
    }
  });

  it("shows why the game was recommended in the panel", async () => {
    vi.mocked(getHistory).mockResolvedValueOnce(TWO_SEARCHES);
    const user = userEvent.setup();
    render(<HistoryPage />);
    await screen.findAllByTestId("history-entry");
    await user.click(screen.getByRole("button", { name: "Hades" }));
    expect(within(screen.getByRole("dialog", { name: "Hades" })).getByText("Fast runs.")).toBeTruthy();
  });
});

describe("AC-03: empty state prompts a first search", () => {
  it("says there are no searches yet and links to Discover", async () => {
    vi.mocked(getHistory).mockResolvedValueOnce({ items: [] });
    render(<HistoryPage />);
    expect(await screen.findByText("No searches yet")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Make your first search" }).getAttribute("href")).toBe("/");
    expect(screen.queryByTestId("history-entry")).toBeNull();
  });
});

describe("Rainy day: history can't be read", () => {
  it("says history is unavailable and Try again reloads it", async () => {
    vi.mocked(getHistory).mockRejectedValueOnce(new ApiError("GET /api/history failed", 503));
    const user = userEvent.setup();
    render(<HistoryPage />);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("History is temporarily unavailable");
    await user.click(within(alert).getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(getHistory).toHaveBeenCalledTimes(2));
    expect(await screen.findAllByTestId("history-entry")).toHaveLength(1);
  });
});

/** Searches `from`..`from + count - 1`, newest first, as one API page. */
function page(from: number, count: number, next_cursor: string | null): HistoryResponse {
  return {
    items: Array.from({ length: count }, (_, k) => {
      const i = from + k;
      return {
        query_id: `q-${i}`,
        query: `search ${i}`,
        created_at: new Date(Date.UTC(2026, 11, 1, 12, 0) - i * 60_000).toISOString(),
        recommendations: [],
      };
    }),
    next_cursor,
  };
}

describe("TM11-85: loading older pages", () => {
  it("appends the next page with the cursor the last one returned", async () => {
    vi.mocked(getHistory)
      .mockResolvedValueOnce(page(0, 20, "cursor-1"))
      .mockResolvedValueOnce(page(20, 20, "cursor-2"));
    const user = userEvent.setup();
    render(<HistoryPage />);
    await screen.findByText("Your 20 most recent searches");

    await user.click(screen.getByRole("button", { name: "Load older searches" }));

    expect(await screen.findByText("Your 40 most recent searches")).toBeTruthy();
    expect(getHistory).toHaveBeenLastCalledWith(20, "cursor-1");
    const queries = entries().map((e) => e.querySelector("q")?.textContent);
    expect(queries).toEqual(Array.from({ length: 40 }, (_, i) => `search ${i}`));
  });

  it("drops the button on the last page and counts the whole history", async () => {
    vi.mocked(getHistory)
      .mockResolvedValueOnce(page(0, 20, "cursor-1"))
      .mockResolvedValueOnce(page(20, 5, null));
    const user = userEvent.setup();
    render(<HistoryPage />);
    await user.click(await screen.findByRole("button", { name: "Load older searches" }));

    expect(await screen.findByText("25 searches")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Load older searches" })).toBeNull();
  });

  it("shows no button when everything fits on the first page", async () => {
    vi.mocked(getHistory).mockResolvedValueOnce(page(0, 3, null));
    render(<HistoryPage />);
    expect(await screen.findByText("3 searches")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Load older searches" })).toBeNull();
  });

  it("walks 120 searches in order with no repeats", async () => {
    const pages = [page(0, 20, "c1"), page(20, 20, "c2"), page(40, 20, "c3"),
      page(60, 20, "c4"), page(80, 20, "c5"), page(100, 20, null)];
    pages.forEach((p) => vi.mocked(getHistory).mockResolvedValueOnce(p));
    const user = userEvent.setup();
    render(<HistoryPage />);
    await screen.findByText("Your 20 most recent searches");
    for (let n = 40; n <= 120; n += 20) {
      await user.click(screen.getByRole("button", { name: "Load older searches" }));
      await screen.findByText(n === 120 ? "120 searches" : `Your ${n} most recent searches`);
    }
    const queries = entries().map((e) => e.querySelector("q")?.textContent);
    expect(queries).toEqual(Array.from({ length: 120 }, (_, i) => `search ${i}`));
    expect(new Set(queries).size).toBe(120);
  });

  it("keeps the list when an older page fails, and Try again loads it", async () => {
    vi.mocked(getHistory)
      .mockResolvedValueOnce(page(0, 20, "cursor-1"))
      .mockRejectedValueOnce(new ApiError("GET /api/history failed", 503))
      .mockResolvedValueOnce(page(20, 2, null));
    const user = userEvent.setup();
    render(<HistoryPage />);
    await user.click(await screen.findByRole("button", { name: "Load older searches" }));

    const alert = await screen.findByRole("alert");
    expect(entries()).toHaveLength(20); // what was shown stays
    await user.click(within(alert).getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("22 searches")).toBeTruthy();
    expect(getHistory).toHaveBeenLastCalledWith(20, "cursor-1");
  });
});
