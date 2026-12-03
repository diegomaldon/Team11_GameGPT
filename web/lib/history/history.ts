// Shaping GET /api/history for the History page and Discover's recent searches
// (TM11-84, REQ037). Kept free of React so the rules can be tested directly.

import type { HistoryEntry, HistoryRecommendation } from "@/lib/api/types";

/**
 * Searches per page on the History page: the API's documented page size (TM11-85).
 * "Load older searches" fetches the next page with the cursor the last one returned.
 */
export const HISTORY_PAGE_SIZE = 20;

function timeOf(iso: string): number {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
}

/**
 * Most recent first (AC-01). The API already sends them that way; sorting again means
 * the page never depends on it. Ties, and entries with a broken timestamp (which go
 * last), keep the order they came in.
 */
export function newestFirst(items: readonly HistoryEntry[]): HistoryEntry[] {
  return items
    .map((entry, i) => ({ entry, i }))
    .sort((a, b) => timeOf(b.entry.created_at) - timeOf(a.entry.created_at) || a.i - b.i)
    .map(({ entry }) => entry);
}

/**
 * The count line above the list. While older pages remain it says "most recent", so it
 * never implies that's all of them (PR #77 review, TM11-85).
 */
export function historyCountText(count: number, hasMore = false): string {
  if (hasMore) return `Your ${count} most recent searches`;
  return count === 1 ? "1 search" : `${count} searches`;
}

/**
 * The list after loading an older page: what was shown, then the new page, each search
 * once. The API's keyset paging shouldn't repeat one, but a retried request could.
 */
export function appendPage(shown: readonly HistoryEntry[], page: readonly HistoryEntry[]): HistoryEntry[] {
  const seen = new Set(shown.map((e) => e.query_id));
  return [...shown, ...page.filter((e) => !seen.has(e.query_id))];
}

/** Whether a timestamp parses, so `<time dateTime>` is only set to a valid value. */
export function isValidTimestamp(iso: string): boolean {
  return Number.isFinite(timeOf(iso));
}

/** A search's games in the order they were ranked, best first. */
export function rankedGames(entry: HistoryEntry): HistoryRecommendation[] {
  return [...(entry.recommendations ?? [])].sort((a, b) => a.rank - b.rank);
}

const DATE_AND_TIME = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

const SHORT_DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/**
 * When a search was made, e.g. "Nov 3, 2026, 3:00 PM" in the viewer's time zone, or
 * "Unknown time" for a timestamp that doesn't parse. `short` drops the year and time,
 * for Discover's compact list.
 */
export function searchedAt(iso: string, { short = false } = {}): string {
  const t = timeOf(iso);
  if (!Number.isFinite(t)) return "Unknown time";
  return (short ? SHORT_DATE : DATE_AND_TIME).format(new Date(t));
}
