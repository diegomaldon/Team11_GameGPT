// TM11-87 AC-03: how a re-run differs from the original run.
import { describe, expect, it } from "vitest";
import type { HistoryRecommendation, Recommendation } from "@/lib/api/types";
import { changeLabel, compareRuns } from "./compare";

const old = (
  rank: number,
  title: string,
  game_id: string | null = `g-${title}`,
): HistoryRecommendation => ({
  rank,
  title,
  game_id,
});
const now = (
  rank: number,
  title: string,
  game_id: string | null = `g-${title}`,
): Recommendation => ({
  rank,
  title,
  game_id,
  reason: `why ${title}`,
});

describe("compareRuns", () => {
  it("marks new picks, moves with the old rank, the same spot and what dropped out", () => {
    const { picks, dropped, unchanged } = compareRuns(
      [old(1, "A"), old(2, "B"), old(3, "C")],
      [now(1, "B"), now(2, "A"), now(3, "D")],
    );
    expect(picks.map((p) => [p.rec.title, p.change])).toEqual([
      ["B", { kind: "up", by: 1, was: 2 }],
      ["A", { kind: "down", by: 1, was: 1 }],
      ["D", { kind: "new" }],
    ]);
    expect(dropped.map((d) => d.title)).toEqual(["C"]);
    expect(unchanged).toBe(false);
  });

  it("says unchanged only when every pick is in the same spot and none dropped", () => {
    const same = compareRuns([old(1, "A"), old(2, "B")], [now(1, "A"), now(2, "B")]);
    expect(same.unchanged).toBe(true);
    expect(compareRuns([old(1, "A"), old(2, "B")], [now(1, "A")]).unchanged).toBe(false);
  });

  it("matches a game by catalogue id even if its title changed", () => {
    const { picks } = compareRuns([old(1, "Old Title", "g-1")], [now(1, "New Title", "g-1")]);
    expect(picks[0].change).toEqual({ kind: "same" });
  });

  it("matches by title, any case, when the original had no catalogue id", () => {
    const { picks, dropped } = compareRuns(
      [old(2, "Hades", null)],
      [now(1, "  HADES ", "g-hades")],
    );
    expect(picks[0].change).toEqual({ kind: "up", by: 1, was: 2 });
    expect(dropped).toEqual([]);
  });

  it("orders picks and dropped games best first whatever order they arrive in", () => {
    const { picks, dropped } = compareRuns(
      [old(3, "C"), old(1, "A"), old(2, "B")],
      [now(2, "X"), now(1, "Y")],
    );
    expect(picks.map((p) => p.rec.rank)).toEqual([1, 2]);
    expect(dropped.map((d) => d.rank)).toEqual([1, 2, 3]);
  });

  it("handles an empty re-run (e.g. everything now owned)", () => {
    const { picks, dropped, unchanged } = compareRuns([old(1, "A")], []);
    expect(picks).toEqual([]);
    expect(dropped.map((d) => d.title)).toEqual(["A"]);
    expect(unchanged).toBe(false);
  });
});

describe("changeLabel", () => {
  it("reads naturally", () => {
    expect(changeLabel({ kind: "new" })).toBe("New");
    expect(changeLabel({ kind: "same" })).toBe("Same spot");
    expect(changeLabel({ kind: "up", by: 2, was: 3 })).toBe("Up 2 (was #3)");
    expect(changeLabel({ kind: "down", by: 1, was: 1 })).toBe("Down 1 (was #1)");
  });
});
