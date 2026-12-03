// TM11-84: ordering and timestamps for the History page.
import { describe, expect, it } from "vitest";
import type { HistoryEntry } from "@/lib/api/types";
import {
  HISTORY_PAGE_SIZE,
  appendPage,
  historyCountText,
  isValidTimestamp,
  newestFirst,
  rankedGames,
  searchedAt,
} from "./history";

const entry = (id: string, created_at: string, ranks: number[] = []): HistoryEntry => ({
  query_id: id,
  query: `query ${id}`,
  created_at,
  recommendations: ranks.map((rank) => ({ rank, title: `Game ${rank}`, game_id: `g-${rank}` })),
});

describe("newestFirst (AC-01: most recent first)", () => {
  it("orders by when the search was made, newest first", () => {
    const out = newestFirst([
      entry("old", "2026-11-01T10:00:00Z"),
      entry("new", "2026-11-20T10:00:00Z"),
      entry("mid", "2026-11-10T10:00:00Z"),
    ]);
    expect(out.map((e) => e.query_id)).toEqual(["new", "mid", "old"]);
  });

  it("compares real times, not strings, across time zones", () => {
    const out = newestFirst([
      entry("a", "2026-11-20T10:00:00+05:00"), // 05:00Z
      entry("b", "2026-11-20T06:00:00Z"),
    ]);
    expect(out.map((e) => e.query_id)).toEqual(["b", "a"]);
  });

  it("keeps the API's order for the same time", () => {
    const t = "2026-11-20T10:00:00Z";
    expect(newestFirst([entry("first", t), entry("second", t)]).map((e) => e.query_id)).toEqual([
      "first",
      "second",
    ]);
  });

  it("puts an entry with a broken timestamp last instead of failing", () => {
    const out = newestFirst([entry("bad", "not a date"), entry("ok", "2026-11-20T10:00:00Z")]);
    expect(out.map((e) => e.query_id)).toEqual(["ok", "bad"]);
  });

  it("does not change the list it was given", () => {
    const input = [entry("old", "2026-11-01T10:00:00Z"), entry("new", "2026-11-20T10:00:00Z")];
    newestFirst(input);
    expect(input.map((e) => e.query_id)).toEqual(["old", "new"]);
  });

  it("pages 20 at a time, the API's documented page size (TM11-85)", () => {
    expect(HISTORY_PAGE_SIZE).toBe(20);
  });
});

describe("rankedGames (AC-01: returned titles)", () => {
  it("lists a search's games best first", () => {
    expect(rankedGames(entry("x", "2026-11-20T10:00:00Z", [3, 1, 2])).map((g) => g.rank)).toEqual([
      1, 2, 3,
    ]);
  });

  it("is empty when nothing was saved", () => {
    expect(rankedGames({ ...entry("x", "2026-11-20T10:00:00Z"), recommendations: [] })).toEqual([]);
  });
});

describe("searchedAt (AC-01: timestamp)", () => {
  it("gives the date and time in full", () => {
    const text = searchedAt("2026-11-03T15:00:00Z");
    expect(text).toMatch(/Nov \d{1,2}, 2026/);
    expect(text).toMatch(/\d{1,2}:\d{2}\s?(AM|PM)/);
  });

  it("gives just the date in short form", () => {
    const text = searchedAt("2026-11-03T15:00:00Z", { short: true });
    expect(text).toMatch(/^Nov \d{1,2}$/);
  });

  it("says the time is unknown rather than showing Invalid Date", () => {
    expect(searchedAt("garbage")).toBe("Unknown time");
    expect(searchedAt("")).toBe("Unknown time");
  });
});

describe("historyCountText (PR #77 review, TM11-85)", () => {
  it("counts one and several searches when that's all of them", () => {
    expect(historyCountText(1)).toBe("1 search");
    expect(historyCountText(2)).toBe("2 searches");
    expect(historyCountText(49)).toBe("49 searches");
  });

  it("says 'most recent' while older pages remain", () => {
    expect(historyCountText(20, true)).toBe("Your 20 most recent searches");
    expect(historyCountText(40, true)).toBe("Your 40 most recent searches");
  });
});

describe("isValidTimestamp", () => {
  it("accepts an ISO timestamp and rejects anything that doesn't parse", () => {
    expect(isValidTimestamp("2026-11-03T15:00:00Z")).toBe(true);
    expect(isValidTimestamp("garbage")).toBe(false);
    expect(isValidTimestamp("")).toBe(false);
  });
});

describe("appendPage (TM11-85)", () => {
  it("adds an older page after what's shown", () => {
    const shown = [entry("a", "2026-11-20T10:00:00Z"), entry("b", "2026-11-19T10:00:00Z")];
    const older = [entry("c", "2026-11-18T10:00:00Z")];
    expect(appendPage(shown, older).map((e) => e.query_id)).toEqual(["a", "b", "c"]);
  });

  it("never shows a search twice, even if a retried page repeats one", () => {
    const shown = [entry("a", "2026-11-20T10:00:00Z"), entry("b", "2026-11-19T10:00:00Z")];
    const older = [entry("b", "2026-11-19T10:00:00Z"), entry("c", "2026-11-18T10:00:00Z")];
    expect(appendPage(shown, older).map((e) => e.query_id)).toEqual(["a", "b", "c"]);
  });
});
