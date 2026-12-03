// @vitest-environment jsdom

// TM11-84 (REQ037): the History page. Each describe block is one acceptance criterion,
// plus the rainy-day path. The API is mocked with the same canned data fixture mode serves.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ApiError, getGame, getHistory, recommend } from "@/lib/api/client";
import { fixtureGetGame, fixtureGetHistory } from "@/lib/api/fixtures";
import type { HistoryResponse } from "@/lib/api/types";
import { clearGameCache } from "@/lib/discover/gameDetailCache";
import HistoryPage from "./page";

vi.mock("@/lib/api/client", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api/client")>()),
  getHistory: vi.fn(),
  getGame: vi.fn(),
  recommend: vi.fn(),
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
  // Drop one-off responses a failed test left queued, so they can't leak into the next.
  vi.mocked(getHistory).mockReset();
  vi.mocked(recommend).mockReset();
  clearGameCache();
  vi.mocked(getHistory).mockImplementation(async (limit) => fixtureGetHistory(limit));
  vi.mocked(getGame).mockImplementation(async (id) => fixtureGetGame(id));
});
afterEach(cleanup);

describe("AC-01: history listed most recent first with query text, titles and timestamp", () => {
  it("asks for the first page of 20 (TM11-85)", async () => {
    render(<HistoryPage />);
    await screen.findAllByTestId("history-entry");
    expect(getHistory).toHaveBeenCalledWith(20, null, {});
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
    expect(getHistory).toHaveBeenLastCalledWith(20, "cursor-1", {});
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
    expect(getHistory).toHaveBeenLastCalledWith(20, "cursor-1", {});
  });
});

describe("TM11-87 AC-01: filter by date range and query text", () => {
  it("sends the text and dates as q, from and to, and pages with the same filters", async () => {
    vi.mocked(getHistory)
      .mockResolvedValueOnce(page(0, 20, null))
      .mockResolvedValueOnce(page(0, 20, "cursor-f"))
      .mockResolvedValueOnce(page(20, 3, null));
    const user = userEvent.setup();
    render(<HistoryPage />);
    await screen.findByText("20 searches");

    const bar = screen.getByRole("search", { name: "Filter your history" });
    await user.type(within(bar).getByLabelText("Search text"), "  cozy ");
    fireEvent.change(within(bar).getByLabelText("From"), { target: { value: "2026-11-01" } });
    fireEvent.change(within(bar).getByLabelText("To"), { target: { value: "2026-11-30" } });
    await user.click(within(bar).getByRole("button", { name: "Apply" }));

    await screen.findByText("Your 20 most recent searches");
    const [, , filters] = vi.mocked(getHistory).mock.calls[1];
    expect(filters?.q).toBe("cozy");
    expect(new Date(filters!.from!).getDate()).toBe(1); // start of Nov 1, local time
    expect(new Date(filters!.to!).getDate()).toBe(1); // start of Dec 1: Nov 30 is included

    await user.click(screen.getByRole("button", { name: "Load older searches" }));
    await screen.findByText("23 searches");
    expect(vi.mocked(getHistory).mock.calls[2]).toEqual([20, "cursor-f", filters]);
  });

  it("says when nothing matches and Clear filters brings everything back", async () => {
    vi.mocked(getHistory)
      .mockResolvedValueOnce(page(0, 5, null))
      .mockResolvedValueOnce({ items: [], next_cursor: null })
      .mockResolvedValueOnce(page(0, 5, null));
    const user = userEvent.setup();
    render(<HistoryPage />);
    await screen.findByText("5 searches");

    await user.type(screen.getByLabelText("Search text"), "nothing like this{Enter}");

    expect(await screen.findByText("No searches match these filters")).toBeTruthy();
    expect(screen.queryByText("No searches yet")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(await screen.findByText("5 searches")).toBeTruthy();
    expect(vi.mocked(getHistory).mock.calls[2][2]).toEqual({});
  });

  it("won't apply a range that ends before it starts", async () => {
    vi.mocked(getHistory).mockResolvedValueOnce(page(0, 5, null));
    const user = userEvent.setup();
    render(<HistoryPage />);
    await screen.findByText("5 searches");

    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-12-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-11-01" } });
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(screen.getByRole("alert").textContent).toContain("start date has to be on or before");
    expect(getHistory).toHaveBeenCalledTimes(1);
  });

  it("hides the filter bar when there's no history at all", async () => {
    vi.mocked(getHistory).mockResolvedValueOnce({ items: [], next_cursor: null });
    render(<HistoryPage />);
    await screen.findByText("No searches yet");
    expect(screen.queryByRole("search", { name: "Filter your history" })).toBeNull();
  });
});

describe("TM11-87 AC-02/AC-03: re-run a past search and see what changed", () => {
  const ORIGINAL: HistoryResponse = {
    items: [
      {
        query_id: "q-cozy",
        query: "a cozy farming game",
        created_at: "2026-11-20T10:00:00Z",
        recommendations: [
          { rank: 1, game_id: "g-stardew", title: "Stardew Valley", reason: "r" },
          { rank: 2, game_id: "g-dorf", title: "Dorfromantik", reason: "r" },
          { rank: 3, game_id: "g-spire", title: "Slay the Spire", reason: "r" },
        ],
      },
    ],
    next_cursor: null,
  };

  it("re-runs the query through recommend and marks each pick against the original", async () => {
    vi.mocked(getHistory).mockResolvedValueOnce(ORIGINAL);
    vi.mocked(recommend).mockResolvedValueOnce({
      query_id: "q-rerun",
      query: "a cozy farming game",
      recommendations: [
        { rank: 1, game_id: "g-dorf", title: "Dorfromantik", reason: "Calm tiles." },
        { rank: 2, game_id: "g-stardew", title: "Stardew Valley", reason: "Farming." },
        { rank: 3, game_id: "g-unpacking", title: "Unpacking", reason: "Cozy." },
      ],
    });
    const user = userEvent.setup();
    render(<HistoryPage />);
    await screen.findByText("1 search");

    await user.click(screen.getByRole("button", { name: 'Run "a cozy farming game" again' }));

    expect(recommend).toHaveBeenCalledWith("a cozy farming game");
    const changes = await screen.findByTestId("rerun-comparison");
    const newResults = within(changes).getByRole("list", { name: "New results" });
    const rows = within(newResults).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([
      "1.DorfromantikUp 1 (was #2)",
      "2.Stardew ValleyDown 1 (was #1)",
      "3.UnpackingNew",
    ]);
    expect(changes.textContent).toContain("No longer recommended: Slay the Spire");
    expect(changes.textContent).toContain("Saved to your history as a new search");
  });

  it("lists the re-run at the top as a new search", async () => {
    vi.mocked(getHistory).mockResolvedValueOnce(ORIGINAL);
    vi.mocked(recommend).mockResolvedValueOnce({
      query_id: "q-rerun",
      query: "a cozy farming game",
      recommendations: [{ rank: 1, game_id: "g-stardew", title: "Stardew Valley", reason: "r" }],
    });
    const user = userEvent.setup();
    render(<HistoryPage />);
    await screen.findByText("1 search");

    await user.click(screen.getByRole("button", { name: 'Run "a cozy farming game" again' }));

    expect(await screen.findByText("2 searches")).toBeTruthy();
    expect(entries()).toHaveLength(2);
    expect(within(entries()[1]).getByTestId("rerun-comparison")).toBeTruthy(); // under the original
  });

  it("says when nothing changed", async () => {
    vi.mocked(getHistory).mockResolvedValueOnce(ORIGINAL);
    vi.mocked(recommend).mockResolvedValueOnce({
      query_id: "q-rerun",
      query: "a cozy farming game",
      recommendations: (ORIGINAL.items[0].recommendations ?? []).map((r) => ({
        ...r,
        reason: "r",
      })),
    });
    const user = userEvent.setup();
    render(<HistoryPage />);
    await screen.findByText("1 search");

    await user.click(screen.getByRole("button", { name: 'Run "a cozy farming game" again' }));

    expect((await screen.findByTestId("rerun-comparison")).textContent).toContain(
      "Same picks in the same order as before",
    );
  });

  it("shows the API's notice, e.g. when every match is now owned", async () => {
    vi.mocked(getHistory).mockResolvedValueOnce(ORIGINAL);
    vi.mocked(recommend).mockResolvedValueOnce({
      query_id: "q-rerun",
      query: "a cozy farming game",
      recommendations: [],
      notice: { code: "all_owned", message: "You already own every game that matches." },
    });
    const user = userEvent.setup();
    render(<HistoryPage />);
    await screen.findByText("1 search");

    await user.click(screen.getByRole("button", { name: 'Run "a cozy farming game" again' }));

    const changes = await screen.findByTestId("rerun-comparison");
    expect(changes.textContent).toContain("You already own every game that matches.");
    expect(changes.textContent).toContain(
      "No longer recommended: Stardew Valley, Dorfromantik, Slay the Spire",
    );
  });

  it("a failed re-run says so and Try again runs it again", async () => {
    vi.mocked(getHistory).mockResolvedValueOnce(ORIGINAL);
    vi.mocked(recommend)
      .mockRejectedValueOnce(new ApiError("POST /api/recommend failed", 502))
      .mockResolvedValueOnce({
        query_id: "q-rerun",
        query: "a cozy farming game",
        recommendations: [],
      });
    const user = userEvent.setup();
    render(<HistoryPage />);
    await screen.findByText("1 search");

    await user.click(screen.getByRole("button", { name: 'Run "a cozy farming game" again' }));
    const alert = await screen.findByRole("alert");
    await user.click(within(alert).getByRole("button", { name: "Try again" }));

    expect(await screen.findByTestId("rerun-comparison")).toBeTruthy();
    expect(recommend).toHaveBeenCalledTimes(2);
  });
});

// Diego's review on #94: a re-run or an older page lands seconds after it starts. By
// then the filters or the list may have changed, and the result must go onto the list
// as it is now, not the one that was on screen when it started.
describe("TM11-87: results that land late go onto the current list", () => {
  const search = (id: string, query: string, minute: number) => ({
    query_id: id,
    query,
    created_at: new Date(Date.UTC(2026, 10, 20, 12, minute)).toISOString(),
    recommendations: [],
  });
  const ALPHA_BETA: HistoryResponse = {
    items: [search("q-alpha", "alpha", 2), search("q-beta", "beta", 1)],
    next_cursor: null,
  };
  const shown = () => entries().map((e) => (e.textContent?.includes("alpha") ? "alpha" : "beta"));

  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => (resolve = r));
    return { promise, resolve };
  }

  async function applyText(user: ReturnType<typeof userEvent.setup>, text: string) {
    await user.type(screen.getByLabelText("Search text"), `${text}{Enter}`);
  }

  it("a re-run that lands after the filters changed doesn't bring back the old list", async () => {
    const rerun = deferred<Awaited<ReturnType<typeof recommend>>>();
    vi.mocked(getHistory)
      .mockResolvedValueOnce(ALPHA_BETA)
      .mockResolvedValueOnce({ items: [search("q-beta", "beta", 1)], next_cursor: null });
    vi.mocked(recommend).mockReturnValueOnce(rerun.promise);
    const user = userEvent.setup();
    render(<HistoryPage />);
    await screen.findByText("2 searches");

    await user.click(screen.getByRole("button", { name: 'Run "alpha" again' }));
    await applyText(user, "beta");
    await screen.findByText("1 search");

    rerun.resolve({ query_id: "q-alpha-2", query: "alpha", recommendations: [] });
    // Let the re-run's result settle before checking nothing changed.
    await waitFor(() => expect(recommend).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(shown()).toEqual(["beta"]);
    expect(screen.getByText("1 search")).toBeTruthy();
  });

  it("two re-runs that overlap both make it onto the list", async () => {
    const first = deferred<Awaited<ReturnType<typeof recommend>>>();
    const second = deferred<Awaited<ReturnType<typeof recommend>>>();
    vi.mocked(getHistory).mockResolvedValueOnce(ALPHA_BETA);
    vi.mocked(recommend).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const user = userEvent.setup();
    render(<HistoryPage />);
    await screen.findByText("2 searches");

    await user.click(screen.getByRole("button", { name: 'Run "alpha" again' }));
    await user.click(screen.getByRole("button", { name: 'Run "beta" again' }));
    first.resolve({ query_id: "q-alpha-2", query: "alpha", recommendations: [] });
    second.resolve({ query_id: "q-beta-2", query: "beta", recommendations: [] });

    expect(await screen.findByText("4 searches")).toBeTruthy();
    expect(entries()).toHaveLength(4);
  });

  it("an older page that lands after the filters changed is dropped", async () => {
    const older = deferred<HistoryResponse>();
    vi.mocked(getHistory)
      .mockResolvedValueOnce({ items: [search("q-alpha", "alpha", 2)], next_cursor: "cursor-1" })
      .mockReturnValueOnce(older.promise)
      .mockResolvedValueOnce({ items: [search("q-beta", "beta", 1)], next_cursor: null });
    const user = userEvent.setup();
    render(<HistoryPage />);
    await screen.findByText(/Your 1 most recent/);

    await user.click(screen.getByRole("button", { name: "Load older searches" }));
    await applyText(user, "beta");
    await screen.findByText("1 search");

    older.resolve({ items: [search("q-zeta", "zeta", 0)], next_cursor: null });
    await new Promise((r) => setTimeout(r, 0));
    expect(entries()).toHaveLength(1);
    expect(shown()).toEqual(["beta"]);
    expect(screen.queryByText(/Loading older searches/)).toBeNull();
  });
});

describe("TM11-87: Clear keeps keyboard focus in the filter bar", () => {
  it("moves focus to the search field once Clear has gone", async () => {
    vi.mocked(getHistory)
      .mockResolvedValueOnce(page(0, 5, null))
      .mockResolvedValueOnce(page(0, 2, null))
      .mockResolvedValueOnce(page(0, 5, null));
    const user = userEvent.setup();
    render(<HistoryPage />);
    await screen.findByText("5 searches");

    await user.type(screen.getByLabelText("Search text"), "search{Enter}");
    await screen.findByText("2 searches");
    await user.click(screen.getByRole("button", { name: "Clear" }));

    await screen.findByText("5 searches");
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText("Search text"));
  });
});
