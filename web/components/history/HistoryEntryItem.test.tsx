// @vitest-environment jsdom

// TM11-84: one past search, as the History page and Discover's Recent searches show it.
// Added from the PR #77 review: compact mode, the timestamp attribute and list numbers.

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { HistoryEntry } from "@/lib/api/types";
import { HistoryEntryItem } from "./HistoryEntryItem";

const ENTRY: HistoryEntry = {
  query_id: "q-1",
  query: "a cozy farming game",
  created_at: "2026-11-03T15:00:00Z",
  recommendations: [
    { rank: 2, game_id: "g-dorf", title: "Dorfromantik", reason: "Calm tile placing.", steam_appid: 1455840 },
    { rank: 1, game_id: "g-stardew", title: "Stardew Valley", reason: "Relaxed farming." },
  ],
};

function renderItem(props: Partial<Parameters<typeof HistoryEntryItem>[0]> = {}) {
  const onOpen = vi.fn();
  render(
    <ul>
      <HistoryEntryItem entry={ENTRY} onOpen={onOpen} {...props} />
    </ul>,
  );
  return { onOpen };
}

const games = () => screen.getByRole("list", { name: 'Games found for "a cozy farming game"' });

afterEach(cleanup);

describe("full form (History page)", () => {
  it("shows the query, the full date and time, and the games best first with ranks", () => {
    renderItem();
    expect(screen.getByText("a cozy farming game")).toBeTruthy();
    expect(screen.getByTestId("history-entry").querySelector("time")?.textContent).toMatch(
      /Nov \d{1,2}, 2026,? \d{1,2}:\d{2}/,
    );
    expect(within(games()).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "1.Stardew Valley",
      "2.Dorfromantik",
    ]);
  });

  it("names each button by its title alone, since the rank is hidden from screen readers", () => {
    renderItem();
    expect(within(games()).getByRole("button", { name: "Stardew Valley" })).toBeTruthy();
  });

  it("numbers each list item by its saved rank, so a gap in ranks reads correctly", () => {
    renderItem({
      entry: {
        ...ENTRY,
        recommendations: [
          { rank: 1, title: "First" },
          { rank: 3, title: "Third" },
        ],
      },
    });
    const items = within(games()).getAllByRole("listitem");
    expect(items.map((li) => (li as HTMLLIElement).value)).toEqual([1, 3]);
  });
});

describe("compact form (Discover's Recent searches)", () => {
  it("shows the date only and no rank numbers", () => {
    renderItem({ compact: true, testId: "recent-search" });
    const time = screen.getByTestId("recent-search").querySelector("time");
    expect(time?.textContent).toMatch(/^Nov \d{1,2}$/);
    expect(within(games()).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Stardew Valley",
      "Dorfromantik",
    ]);
  });
});

describe("timestamp attribute", () => {
  it("puts a valid timestamp in dateTime", () => {
    renderItem();
    expect(screen.getByTestId("history-entry").querySelector("time")?.getAttribute("datetime")).toBe(
      "2026-11-03T15:00:00Z",
    );
  });

  it("leaves dateTime off when the time doesn't parse, and says so", () => {
    renderItem({ entry: { ...ENTRY, created_at: "not a date" } });
    const time = screen.getByTestId("history-entry").querySelector("time");
    expect(time?.hasAttribute("datetime")).toBe(false);
    expect(time?.textContent).toBe("Unknown time");
  });
});

describe("opening a game", () => {
  it("passes the game's details and the clicked button, so focus can return to it", async () => {
    const user = userEvent.setup();
    const { onOpen } = renderItem();
    const button = within(games()).getByRole("button", { name: "Dorfromantik" });
    expect(button.getAttribute("aria-haspopup")).toBe("dialog");

    await user.click(button);

    expect(onOpen).toHaveBeenCalledTimes(1);
    const [target, opener] = onOpen.mock.calls[0];
    expect(target).toMatchObject({
      gameId: "g-dorf",
      title: "Dorfromantik",
      reason: "Calm tile placing.",
      steamAppid: 1455840,
    });
    expect(opener).toBe(button);
  });

  it("says when a search saved no games", () => {
    renderItem({ entry: { ...ENTRY, recommendations: [] } });
    expect(screen.getByText("No games were saved for this search.")).toBeTruthy();
    expect(screen.queryByRole("list", { name: /Games found/ })).toBeNull();
  });
});
