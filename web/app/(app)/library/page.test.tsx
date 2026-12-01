// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { LibraryItem } from "@/lib/api/types";
import type { OwnedGame } from "@/lib/mock/data";
import { getGame, getLibrary, recordGameView } from "@/lib/api/client";
import { fixtureGetGame } from "@/lib/api/fixtures";
import { useMock } from "@/lib/mock/store";
import { useLibraryRefresh, type LibraryRefresh } from "@/lib/library/useLibraryRefresh";
import LibraryPage from "./page";
import { clearGameCache, loadGame, peekGame } from "@/lib/discover/gameDetailCache";

vi.mock("@/lib/api/client", () => ({
  getLibrary: vi.fn(),
  getGame: vi.fn(),
  recordGameView: vi.fn(async () => {}),
}));
vi.mock("@/lib/mock/store", () => ({ useMock: vi.fn() }));
vi.mock("@/lib/library/useLibraryRefresh", () => ({ useLibraryRefresh: vi.fn() }));

const IDLE_REFRESH: LibraryRefresh = {
  canRefresh: false,
  refreshing: false,
  statuses: {},
  hasFailures: false,
  plan: { steamId: null, xbox: false, epic: false },
  epicNote: null,
  lastSynced: [],
  refresh: vi.fn(),
  retry: vi.fn(),
};

/** What the refresh hook reports, and the callback the page handed it. */
function refreshState(patch: Partial<LibraryRefresh> = {}) {
  const calls: { onLibraryChanged: () => void } = { onLibraryChanged: () => {} };
  vi.mocked(useLibraryRefresh).mockImplementation((onLibraryChanged) => {
    calls.onLibraryChanged = onLibraryChanged;
    return { ...IDLE_REFRESH, ...patch };
  });
  return calls;
}

const removeGame = vi.fn();

function setup({
  imported = [] as LibraryItem[],
  manual = [] as OwnedGame[],
  hydrated = true,
  fail = false,
} = {}) {
  vi.mocked(useMock).mockReturnValue({
    state: { games: manual },
    hydrated,
    addGame: vi.fn(),
    removeGame,
  } as unknown as ReturnType<typeof useMock>);
  vi.mocked(getLibrary).mockImplementation(() =>
    fail ? Promise.reject(new Error("503")) : Promise.resolve({ items: imported }),
  );
  return render(<LibraryPage />);
}

const rowFor = (title: string) => screen.getByText(title).closest("li")!;

beforeEach(() => {
  vi.clearAllMocks();
  clearGameCache(); // fetched details persist for the session (TM11-78)
  refreshState();
  // The page saves its view per tab; don't let one test's sort leak into the next.
  window.sessionStorage.clear();
});
afterEach(cleanup);

describe("Library page: owned titles with per-platform badges", () => {
  it("lists imported and hand-added games in one list", async () => {
    setup({
      imported: [{ title: "Rust", steam_appid: 252490, platform: "steam", playtime_minutes: 129351 }],
      manual: [{ id: "g1", title: "Halo Infinite", platform: "xbox" }],
    });
    const list = await screen.findByRole("list", { name: "Owned games" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(rowFor("Rust")).getByTitle("Steam")).toBeTruthy();
    expect(within(rowFor("Halo Infinite")).getByTitle("Xbox")).toBeTruthy();
  });

  it("shows a game owned on Steam and Xbox once, with both badges", async () => {
    setup({
      imported: [{ title: "Forza Horizon 5", steam_appid: 1551360, platform: "steam", playtime_minutes: 0 }],
      manual: [{ id: "g4", title: "Forza Horizon 5", platform: "xbox" }],
    });
    await screen.findByRole("list", { name: "Owned games" });
    expect(screen.getAllByText("Forza Horizon 5")).toHaveLength(1);
    const row = rowFor("Forza Horizon 5");
    expect(within(row).getByTitle("Steam")).toBeTruthy();
    expect(within(row).getByTitle("Xbox")).toBeTruthy();
  });

  it("shows imported playtime so the user can tell the import is real", async () => {
    setup({
      imported: [
        { title: "Rust", steam_appid: 252490, platform: "steam", playtime_minutes: 129351 },
        { title: "Wallpaper Engine", steam_appid: 431960, platform: "steam", playtime_minutes: 0 },
      ],
    });
    expect(await screen.findByText("2,155 h")).toBeTruthy();
    expect(within(rowFor("Wallpaper Engine")).getByText("Not played yet")).toBeTruthy();
  });

  it("filters by platform, counting a two-platform game under each", async () => {
    setup({
      imported: [
        { title: "Forza Horizon 5", steam_appid: 1551360, platform: "steam", playtime_minutes: 0 },
        { title: "Rust", steam_appid: 252490, platform: "steam", playtime_minutes: 0 },
      ],
      manual: [{ id: "g4", title: "Forza Horizon 5", platform: "xbox" }],
    });
    const xbox = await screen.findByRole("button", { name: /^Xbox/ });
    expect(xbox.textContent).toBe("Xbox1");
    expect(screen.getByRole("button", { name: /^Steam/ }).textContent).toBe("Steam2");

    await userEvent.click(xbox);
    expect(xbox.getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByText("Rust")).toBeNull();
    expect(screen.getByText("Forza Horizon 5")).toBeTruthy();
  });

  it("only offers to remove hand-added copies", async () => {
    setup({
      imported: [{ title: "Rust", steam_appid: 252490, platform: "steam", playtime_minutes: 0 }],
      manual: [{ id: "g1", title: "Halo Infinite", platform: "xbox" }],
    });
    await screen.findByRole("list", { name: "Owned games" });
    // Its cover opens the detail panel (TM11-78), but there's nothing to remove.
    expect(within(rowFor("Rust")).queryByRole("button", { name: /^Remove/ })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Remove Halo Infinite" }));
    expect(removeGame).toHaveBeenCalledWith("g1");
  });
});

it("does not leave focus on another game's Remove button after a removal", async () => {
  const halo: OwnedGame = { id: "a", title: "Halo Infinite", platform: "xbox" };
  const celeste: OwnedGame = { id: "b", title: "Celeste", platform: "playstation" };
  const view = setup({ manual: [halo, celeste] });
  await screen.findByRole("list", { name: "Owned games" });

  await userEvent.click(screen.getByRole("button", { name: "Remove Halo Infinite" }));
  // The store drops the game; the page re-renders without it.
  vi.mocked(useMock).mockReturnValue({
    state: { games: [celeste] },
    hydrated: true,
    addGame: vi.fn(),
    removeGame,
  } as unknown as ReturnType<typeof useMock>);
  view.rerender(<LibraryPage />);

  expect(screen.queryByText("Halo Infinite")).toBeNull();
  // Enter again must not delete a game the user never picked.
  expect(document.activeElement?.getAttribute("aria-label")).not.toBe("Remove Celeste");
});

it("opens the CSV import from the header (TM11-55)", async () => {
  setup();
  await userEvent.click(await screen.findByRole("button", { name: "Import CSV" }));
  expect(screen.getByRole("dialog", { name: "Import from a CSV file" })).toBeTruthy();
});

describe("Library page: empty state prompts linking a platform", () => {
  it("links to Settings when nothing is owned anywhere", async () => {
    setup();
    expect(await screen.findByText("Your library is empty")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Link a platform" });
    expect(link.getAttribute("href")).toBe("/settings");
    expect(screen.getByRole("button", { name: /Add a game by hand/ })).toBeTruthy();
  });

  it("does not claim the library is empty while it is still loading", () => {
    vi.mocked(useMock).mockReturnValue({
      state: { games: [] },
      hydrated: true,
      addGame: vi.fn(),
      removeGame,
    } as unknown as ReturnType<typeof useMock>);
    vi.mocked(getLibrary).mockReturnValue(new Promise(() => {}));
    render(<LibraryPage />);
    expect(screen.getByText("Loading your library…")).toBeTruthy();
    expect(screen.queryByText("Your library is empty")).toBeNull();
  });

  it("shows a placeholder grid while loading, then swaps in the games (TM11-76)", async () => {
    let finish!: (res: { items: LibraryItem[] }) => void;
    vi.mocked(useMock).mockReturnValue({
      state: { games: [] },
      hydrated: true,
      addGame: vi.fn(),
      removeGame,
    } as unknown as ReturnType<typeof useMock>);
    vi.mocked(getLibrary).mockReturnValue(new Promise((resolve) => (finish = resolve)));
    render(<LibraryPage />);
    expect(screen.getByTestId("library-skeleton-grid")).toBeTruthy();

    finish({
      items: [{ title: "Rust", steam_appid: 252490, platform: "steam", playtime_minutes: 60 }],
    });
    expect(await screen.findByRole("list", { name: "Owned games" })).toBeTruthy();
    expect(screen.queryByTestId("library-skeleton-grid")).toBeNull();
  });

  it("waits for saved hand-added games before deciding the library is empty", async () => {
    setup({ hydrated: false });
    await waitFor(() => expect(getLibrary).toHaveBeenCalled());
    expect(screen.getByText("Loading your library…")).toBeTruthy();
    expect(screen.queryByText("Your library is empty")).toBeNull();
  });

  it("reports a failed load instead of showing the empty state", async () => {
    setup({ fail: true });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn't load your imported games.");
    expect(screen.queryByText("Your library is empty")).toBeNull();
    expect(screen.queryByRole("link", { name: "Link a platform" })).toBeNull();
  });

  it("keeps hand-added games on screen when the import fails, and can retry", async () => {
    setup({ fail: true, manual: [{ id: "g1", title: "Halo Infinite", platform: "xbox" }] });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Games you added by hand are still shown.");
    expect(screen.getByText("Halo Infinite")).toBeTruthy();

    vi.mocked(getLibrary).mockResolvedValue({
      items: [{ title: "Rust", steam_appid: 252490, platform: "steam", playtime_minutes: 0 }],
    });
    await userEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Rust")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("Library page: renders 1000+ entries without freezing", () => {
  it("shows a 1,500-game library with only a window of rows mounted", async () => {
    const imported = Array.from({ length: 1500 }, (_, i) => ({
      title: `Game ${String(i).padStart(4, "0")}`,
      steam_appid: 10_000 + i,
      platform: "steam",
      playtime_minutes: 0,
    }));
    setup({ imported });
    const list = await screen.findByRole("list", { name: "Owned games" });
    expect(screen.getByRole("button", { name: /^All/ }).textContent).toBe("All1,500");
    const mounted = within(list).getAllByRole("listitem");
    expect(mounted.length).toBeLessThan(40);
    expect(mounted[0].getAttribute("aria-setsize")).toBe("1500");
  });
});

// TM11-51: sorting, title search and a view that survives navigation.

const STEAM_LIBRARY: LibraryItem[] = [
  { title: "Rust", steam_appid: 252490, platform: "steam", playtime_minutes: 129351 },
  { title: "Celeste", steam_appid: 504230, platform: "steam", playtime_minutes: 0 },
  { title: "Hades", steam_appid: 1145360, platform: "steam", playtime_minutes: 3000 },
];

async function shownTitles() {
  const list = await screen.findByRole("list", { name: "Owned games" });
  return within(list)
    .queryAllByRole("listitem")
    .map((li) => li.querySelector("p")?.textContent);
}

describe("Library page: AC1 sortable by title and playtime", () => {
  it("defaults to most played and re-sorts from the Sort menu", async () => {
    setup({ imported: STEAM_LIBRARY });
    expect(await shownTitles()).toEqual(["Rust", "Hades", "Celeste"]);

    const sort = screen.getByRole("combobox", { name: "Sort by" });
    await userEvent.selectOptions(sort, "Title A–Z");
    expect(await shownTitles()).toEqual(["Celeste", "Hades", "Rust"]);

    await userEvent.selectOptions(sort, "Least played");
    expect(await shownTitles()).toEqual(["Celeste", "Hades", "Rust"]);

    await userEvent.selectOptions(sort, "Title Z–A");
    expect(await shownTitles()).toEqual(["Rust", "Hades", "Celeste"]);
  });
});

describe("Library page: AC2 title search", () => {
  it("filters as the user types and counts the matches", async () => {
    setup({
      imported: STEAM_LIBRARY,
      manual: [{ id: "g1", title: "Halo Infinite", platform: "xbox" }],
    });
    const search = await screen.findByRole("searchbox", { name: "Search your library" });
    await userEvent.type(search, "ha");
    expect(await shownTitles()).toEqual(["Hades", "Halo Infinite"]);
    expect(screen.getByText("2 games match")).toBeTruthy();
  });

  it("searches within the selected platform", async () => {
    setup({
      imported: STEAM_LIBRARY,
      manual: [{ id: "g1", title: "Halo Infinite", platform: "xbox" }],
    });
    await userEvent.click(await screen.findByRole("button", { name: /^Xbox/ }));
    await userEvent.type(screen.getByRole("searchbox"), "ha");
    expect(await shownTitles()).toEqual(["Halo Infinite"]);
  });

  it("says when nothing matches, and clearing the search brings the list back", async () => {
    setup({ imported: STEAM_LIBRARY });
    await userEvent.type(await screen.findByRole("searchbox"), "zelda");
    expect(screen.getByText(/No games match .zelda./)).toBeTruthy();
    expect(await shownTitles()).toEqual([]);

    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(await shownTitles()).toEqual(["Rust", "Hades", "Celeste"]);
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("");
  });
});

describe("Library page: AC3 stays virtualised at real library sizes", () => {
  it("keeps only a window of rows mounted after sorting and searching 1,500 games", async () => {
    const imported = Array.from({ length: 1500 }, (_, i) => ({
      title: `Game ${String(i).padStart(4, "0")}`,
      steam_appid: 10_000 + i,
      platform: "steam",
      playtime_minutes: i,
    }));
    setup({ imported });
    const list = await screen.findByRole("list", { name: "Owned games" });

    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Sort by" }), "Title Z–A");
    let mounted = within(list).getAllByRole("listitem");
    expect(mounted.length).toBeLessThan(40);
    expect(mounted[0].textContent).toContain("Game 1499");

    // "Game 1" matches Game 1000–1999 that exist: 500 titles, still windowed.
    await userEvent.type(screen.getByRole("searchbox"), "game 1");
    mounted = within(list).getAllByRole("listitem");
    expect(mounted.length).toBeLessThan(40);
    expect(mounted[0].getAttribute("aria-setsize")).toBe("500");
  });
});

describe("Library page: AC4 view survives navigating away and back", () => {
  it("restores sort, search and platform filter after the page remounts", async () => {
    const manual: OwnedGame[] = [{ id: "g1", title: "Hades", platform: "xbox" }];
    const first = setup({ imported: STEAM_LIBRARY, manual });
    await userEvent.selectOptions(
      await screen.findByRole("combobox", { name: "Sort by" }),
      "Title A–Z",
    );
    await userEvent.click(screen.getByRole("button", { name: /^Steam/ }));
    await userEvent.type(screen.getByRole("searchbox"), "e");

    // Navigating to another page unmounts this one; coming back mounts it fresh.
    first.unmount();
    setup({ imported: STEAM_LIBRARY, manual });

    expect(await shownTitles()).toEqual(["Celeste", "Hades"]);
    expect((screen.getByRole("combobox", { name: "Sort by" }) as HTMLSelectElement).value).toBe(
      "title-asc",
    );
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("e");
    expect(screen.getByRole("button", { name: /^Steam/ }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("falls back to All when the saved platform no longer has games", async () => {
    window.sessionStorage.setItem(
      "gamegpt.library.view.v1",
      JSON.stringify({ sort: "playtime-desc", query: "", platform: "epic" }),
    );
    setup({ imported: STEAM_LIBRARY });
    expect(await shownTitles()).toEqual(["Rust", "Hades", "Celeste"]);
    expect(screen.getByRole("button", { name: /^All/ }).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("Library page: TM11-60 manual refresh", () => {
  const RUST: LibraryItem = {
    title: "Rust", steam_appid: 252490, platform: "steam", playtime_minutes: 60,
  };
  const HADES: LibraryItem = {
    title: "Hades", steam_appid: 1145360, platform: "steam", playtime_minutes: 0,
  };

  it("offers Refresh with each platform's last sync time", async () => {
    refreshState({ canRefresh: true, lastSynced: ["Steam · Synced 5 min ago"] });
    setup({ imported: [RUST] });

    await userEvent.click(await screen.findByRole("button", { name: "Refresh" }));

    expect(IDLE_REFRESH.refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Steam · Synced 5 min ago")).toBeTruthy();
  });

  it("AC1 disables the button and reads Refreshing while it runs", async () => {
    refreshState({
      canRefresh: true,
      refreshing: true,
      statuses: { steam: { state: "running", label: "Importing 4 of 10 Steam games…" } },
    });
    setup({ imported: [RUST] });

    const button = await screen.findByRole("button", { name: /Refreshing/ });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Importing 4 of 10 Steam games…")).toBeTruthy();
  });

  it("has no Refresh button with nothing syncable linked", async () => {
    setup({ imported: [RUST] });
    await screen.findByText("Rust");

    expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
  });

  it("AC3 re-renders the library in place when the refresh finishes", async () => {
    const calls = refreshState({ canRefresh: true });
    setup({ imported: [RUST] });
    await screen.findByText("Rust");
    vi.mocked(getLibrary).mockResolvedValue({ items: [RUST, HADES] });

    calls.onLibraryChanged();

    expect(await screen.findByText("Hades")).toBeTruthy();
    expect(screen.queryByText("Loading your library…")).toBeNull();
  });

  it("AC4 shows what failed with a retry, and keeps the games on screen", async () => {
    const retry = vi.fn();
    refreshState({
      canRefresh: true,
      hasFailures: true,
      retry,
      statuses: {
        steam: { state: "failed", message: "This Steam profile is private." },
        xbox: { state: "succeeded", message: "Imported 2 games from Xbox." },
      },
    });
    setup({ imported: [RUST] });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("This Steam profile is private.");
    expect(screen.getByText("Imported 2 games from Xbox.")).toBeTruthy();
    expect(screen.getByText("Rust")).toBeTruthy();

    await userEvent.click(within(alert).getByRole("button", { name: "Retry Steam" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("AC4 keeps the shown library if reading it again fails", async () => {
    const calls = refreshState({ canRefresh: true });
    setup({ imported: [RUST] });
    await screen.findByText("Rust");
    vi.mocked(getLibrary).mockRejectedValue(new Error("503"));

    calls.onLibraryChanged();

    await waitFor(() => expect(getLibrary).toHaveBeenCalledTimes(2));
    expect(screen.getByText("Rust")).toBeTruthy();
  });

  it("notes that Epic has nothing to sync", async () => {
    const note = "Epic games are added by hand or by CSV, so there's nothing to sync.";
    refreshState({
      canRefresh: true,
      epicNote: note,
      statuses: { steam: { state: "succeeded", message: "Steam: imported 10 games." } },
    });
    setup({ imported: [RUST] });

    expect(await screen.findByText(note)).toBeTruthy();
  });
});

describe("TM11-78 AC2: a library game opens the detail panel", () => {
  const RUST_ID = "44444444-4444-4444-8444-444444444444";

  it("fetches the game by its catalogue id and returns focus to the cover on close", async () => {
    vi.mocked(getGame).mockImplementation(async (id) => fixtureGetGame(id));
    const user = userEvent.setup();
    setup({
      imported: [
        { game_id: RUST_ID, title: "Rust", steam_appid: 252490, platform: "steam", playtime_minutes: 60 },
      ],
    });
    const cover = await screen.findByRole("button", { name: "Rust, open details" });

    await user.click(cover);

    const dialog = screen.getByRole("dialog", { name: "Rust" });
    expect(getGame).toHaveBeenCalledWith(RUST_ID);
    expect(recordGameView).toHaveBeenCalledWith(RUST_ID, "library"); // TM11-79
    expect(await within(dialog).findByText(/brutal multiplayer survival game/)).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(cover);
  });

  it("forgets cached details when the library is read, since owned_on may have changed", async () => {
    vi.mocked(getGame).mockImplementation(async (id) => fixtureGetGame(id));
    await loadGame(RUST_ID);
    expect(peekGame(RUST_ID)).toBeDefined();

    setup({ imported: [] });
    await waitFor(() => expect(getLibrary).toHaveBeenCalled());

    expect(peekGame(RUST_ID)).toBeUndefined();
  });

  it("shows a hand-added game with no catalogue id as unavailable, without a fetch", async () => {
    const user = userEvent.setup();
    setup({ manual: [{ id: "g1", title: "Halo Infinite", platform: "xbox" }] });

    await user.click(await screen.findByRole("button", { name: "Halo Infinite, open details" }));

    const dialog = screen.getByRole("dialog", { name: "Halo Infinite" });
    expect(getGame).not.toHaveBeenCalled();
    expect(dialog.textContent).toContain("isn't in our catalogue yet");
    expect(within(dialog).getAllByText("Unavailable").length).toBeGreaterThanOrEqual(5);
  });
});
