"use client";

// One past search: what was asked, when, and the games it returned (TM11-84, REQ037).
// Each game is a button that opens the detail panel (AC-02) through targetFromHistory,
// so TM11-79 logs the view with source "history". Shared by the History page and
// Discover's Recent searches (TM11-78), so both read the same way.

import type { HistoryEntry } from "@/lib/api/types";
import { targetFromHistory, type DetailTarget } from "@/lib/discover/gameDetail";
import { isValidTimestamp, rankedGames, searchedAt } from "@/lib/history/history";
import { cx } from "@/components/ui";

export function HistoryEntryItem({
  entry,
  onOpen,
  compact = false,
  testId = "history-entry",
  footer,
}: {
  entry: HistoryEntry;
  onOpen: (target: DetailTarget, opener: HTMLElement) => void;
  /** Discover's short list: date only, no rank numbers. */
  compact?: boolean;
  testId?: string;
  /** Extra controls under the games, e.g. the History page's Run again (TM11-87). */
  footer?: React.ReactNode;
}) {
  const games = rankedGames(entry);

  return (
    <li
      data-testid={testId}
      className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-5 py-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <q className="min-w-0 break-words text-[15px] font-semibold text-[var(--ink)]">
          {entry.query}
        </q>
        <time
          // Only a valid timestamp goes in dateTime; "Unknown time" gets none (PR #77 review).
          dateTime={isValidTimestamp(entry.created_at) ? entry.created_at : undefined}
          className="shrink-0 text-[13px] text-[var(--ink-faint)]"
        >
          {searchedAt(entry.created_at, { short: compact })}
        </time>
      </div>
      {games.length > 0 ? (
        <ol
          aria-label={`Games found for "${entry.query}"`}
          className="mt-2 flex flex-wrap gap-x-1 gap-y-1"
        >
          {games.map((rec) => (
            // value= makes a screen reader's "item N" the saved rank, matching the
            // visible number even if a search's ranks have a gap (PR #77 review).
            <li key={`${rec.rank}-${rec.title}`} value={rec.rank}>
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={(e) => onOpen(targetFromHistory(rec), e.currentTarget)}
                className={cx(
                  "inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-left",
                  "text-sm font-medium text-[var(--heading)] underline-offset-4",
                  "hover:underline focus-visible:underline",
                )}
              >
                {!compact && (
                  <span aria-hidden className="text-xs text-[var(--ink-faint)]">
                    {rec.rank}.
                  </span>
                )}
                {rec.title}
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-2 text-sm text-[var(--ink-faint)]">
          No games were saved for this search.
        </p>
      )}
      {footer}
    </li>
  );
}
