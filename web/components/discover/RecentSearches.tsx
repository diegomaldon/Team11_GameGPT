"use client";

// The player's last few searches on Discover, each with the games it returned
// (TM11-78 AC2: the detail panel is reachable from history). Any of those games
// opens the detail panel. Reads GET /api/history (TM11-64), and reloads after each
// new search so the one just made shows up.
//
// This is the short history surface; "See all history" opens the full History page
// (TM11-84), and TM11-85/87 add paging, filters and re-running a query. A failed read
// shows TM11-77's "history temporarily unavailable" panel with a retry.

import { useEffect, useState } from "react";
import Link from "next/link";
import { getHistory } from "@/lib/api/client";
import type { HistoryEntry } from "@/lib/api/types";
import { describeFailure, type FailureState } from "@/lib/api/failureState";
import type { DetailTarget } from "@/lib/discover/gameDetail";
import { newestFirst } from "@/lib/history/history";
import { HistoryEntryItem } from "@/components/history/HistoryEntryItem";
import { ServiceError } from "@/components/ServiceError";

/** How many past searches Discover shows. */
export const RECENT_SEARCH_LIMIT = 3;

type Load =
  | { status: "loading" }
  | { status: "ready"; items: HistoryEntry[] }
  | { status: "failed"; failure: FailureState };

export function RecentSearches({
  refreshKey,
  onOpen,
}: {
  /** Changes after each search, so the list reloads. */
  refreshKey: number;
  onOpen: (target: DetailTarget, opener: HTMLElement) => void;
}) {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getHistory(RECENT_SEARCH_LIMIT).then(
      // Same order as the History page, so the two lists never disagree (PR #77 review).
      (res) => !cancelled && setLoad({ status: "ready", items: newestFirst(res.items) }),
      (err: unknown) =>
        !cancelled && setLoad({ status: "failed", failure: describeFailure(err, "history") }),
    );
    return () => {
      cancelled = true;
    };
  }, [refreshKey, attempt]);

  return (
    <section aria-labelledby="recent-searches-heading" className="mx-auto mt-16 max-w-[880px]">
      <div className="mb-4 flex items-baseline justify-between gap-4">
        <h2 id="recent-searches-heading" className="font-display text-[28px]">
          Recent searches
        </h2>
        <Link
          href="/history"
          className="inline-flex min-h-11 shrink-0 items-center text-sm font-semibold text-[var(--heading)] underline-offset-4 hover:underline"
        >
          See all history
        </Link>
      </div>

      {load.status === "loading" && (
        <p role="status" className="text-sm text-[var(--ink-faint)]">
          Loading your recent searches…
        </p>
      )}

      {load.status === "failed" && (
        <ServiceError failure={load.failure} onRetry={() => setAttempt((n) => n + 1)} />
      )}

      {load.status === "ready" && load.items.length === 0 && (
        <p className="text-sm text-[var(--ink-faint)]">
          Your past searches will show up here, with the games they found.
        </p>
      )}

      {load.status === "ready" && load.items.length > 0 && (
        <ul className="flex flex-col gap-3">
          {load.items.map((entry) => (
            <HistoryEntryItem
              key={entry.query_id}
              entry={entry}
              onOpen={onOpen}
              compact
              testId="recent-search"
            />
          ))}
        </ul>
      )}
    </section>
  );
}
