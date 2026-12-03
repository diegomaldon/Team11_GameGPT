// How a re-run of a past search differs from the original (TM11-87 AC-03). The re-run
// uses the player's current library and catalogue, so picks can appear, drop out or
// move. Kept free of React so the rules can be tested directly.

import type { HistoryRecommendation, Recommendation } from "@/lib/api/types";

export type PickChange =
  | { kind: "new" }
  | { kind: "same" }
  | { kind: "up"; by: number; was: number }
  | { kind: "down"; by: number; was: number };

export type RerunPick = { rec: Recommendation; change: PickChange };

export type RunComparison = {
  /** The re-run's picks, best first, each marked against the original. */
  picks: RerunPick[];
  /** Original picks the re-run no longer returns, best first. */
  dropped: HistoryRecommendation[];
  /** True when the re-run returned the same games in the same order. */
  unchanged: boolean;
};

/** Same game: by catalogue id when both have one, else by title (any case, trimmed). */
function keyOf(gameId: string | null | undefined, title: string): string {
  return gameId ? `id:${gameId}` : `title:${title.trim().toLowerCase()}`;
}

export function compareRuns(
  original: readonly HistoryRecommendation[],
  rerun: readonly Recommendation[],
): RunComparison {
  const before = new Map<string, HistoryRecommendation>();
  for (const rec of original) before.set(keyOf(rec.game_id, rec.title), rec);
  // A game the original only knew by title still matches by title.
  const beforeByTitle = new Map(original.map((r) => [keyOf(null, r.title), r]));

  const seen = new Set<HistoryRecommendation>();
  const picks = [...rerun]
    .sort((a, b) => a.rank - b.rank)
    .map((rec): RerunPick => {
      const was =
        before.get(keyOf(rec.game_id, rec.title)) ??
        beforeByTitle.get(keyOf(null, rec.title));
      if (!was) return { rec, change: { kind: "new" } };
      seen.add(was);
      if (was.rank === rec.rank) return { rec, change: { kind: "same" } };
      return was.rank > rec.rank
        ? { rec, change: { kind: "up", by: was.rank - rec.rank, was: was.rank } }
        : { rec, change: { kind: "down", by: rec.rank - was.rank, was: was.rank } };
    });

  const dropped = [...original].sort((a, b) => a.rank - b.rank).filter((r) => !seen.has(r));
  const unchanged = dropped.length === 0 && picks.every((p) => p.change.kind === "same");
  return { picks, dropped, unchanged };
}

/** A short label for a change, e.g. "New", "Up 2 (was #3)". */
export function changeLabel(change: PickChange): string {
  switch (change.kind) {
    case "new":
      return "New";
    case "same":
      return "Same spot";
    case "up":
      return `Up ${change.by} (was #${change.was})`;
    case "down":
      return `Down ${change.by} (was #${change.was})`;
  }
}
