"use client";

// History (TM11-84, REQ037): every past search, most recent first, each with what was
// asked, when, and the games it returned. Any game opens the detail panel (TM11-78),
// and closing it returns focus to that game. A player with no history is pointed to
// Discover for a first search.
//
// Reads GET /api/history (TM11-64) at the API's limit of 50; TM11-85 adds paging and
// TM11-87 filters and re-running a query. A failed or timed-out read shows TM11-77's
// "history temporarily unavailable" state with Try again (the View Past
// Recommendations rainy-day path).

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { getHistory } from "@/lib/api/client";
import type { HistoryEntry } from "@/lib/api/types";
import { describeFailure, type FailureState } from "@/lib/api/failureState";
import type { DetailTarget } from "@/lib/discover/gameDetail";
import { HISTORY_PAGE_LIMIT, historyCountText, newestFirst } from "@/lib/history/history";
import { History as HistoryIcon } from "@/components/icons";
import { EmptyState, PageHeader, cx } from "@/components/ui";
import { ServiceError } from "@/components/ServiceError";
import { HistorySkeleton } from "@/components/Skeletons";
import { GameDetailPanel } from "@/components/discover/GameDetailPanel";
import { HistoryEntryItem } from "@/components/history/HistoryEntryItem";

type Load =
  | { status: "loading" }
  | { status: "ready"; items: HistoryEntry[] }
  | { status: "failed"; failure: FailureState };

export default function HistoryPage() {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [detail, setDetail] = useState<DetailTarget | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoad({ status: "loading" });
    getHistory(HISTORY_PAGE_LIMIT).then(
      (res) => !cancelled && setLoad({ status: "ready", items: newestFirst(res.items) }),
      (err: unknown) =>
        !cancelled && setLoad({ status: "failed", failure: describeFailure(err, "history") }),
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  function openDetail(target: DetailTarget, opener: HTMLElement) {
    openerRef.current = opener;
    setDetail(target);
  }

  function closeDetail() {
    setDetail(null);
    if (openerRef.current?.isConnected) openerRef.current.focus();
  }

  return (
    <div className="mx-auto max-w-[880px]">
      <PageHeader
        title="History"
        subtitle={
          "Your past searches, newest first, with the games each one found. " +
          "Open any game for its details."
        }
      />

      {load.status === "loading" && <HistorySkeleton />}

      {load.status === "failed" && (
        <ServiceError failure={load.failure} onRetry={() => setAttempt((n) => n + 1)} />
      )}

      {load.status === "ready" && load.items.length === 0 && (
        <EmptyState
          icon={<HistoryIcon className="h-6 w-6" />}
          title="No searches yet"
          description={
            "Describe a vibe on Discover and your searches will show up here, " +
            "with the games they found."
          }
          action={
            <Link
              href="/"
              className={cx(
                "inline-flex min-h-11 items-center rounded-full bg-[var(--accent)] px-5",
                "text-[15px] font-semibold text-[var(--on-accent)] transition-colors",
                "hover:bg-[var(--accent-hover)]",
              )}
            >
              Make your first search
            </Link>
          }
        />
      )}

      {load.status === "ready" && load.items.length > 0 && (
        <>
          <p className="mb-4 text-sm text-[var(--ink-faint)]">
            {historyCountText(load.items.length)}
          </p>
          <ul aria-label="Past searches" className="flex flex-col gap-3">
            {load.items.map((entry) => (
              <HistoryEntryItem key={entry.query_id} entry={entry} onOpen={openDetail} />
            ))}
          </ul>
        </>
      )}

      <GameDetailPanel target={detail} onClose={closeDetail} />
    </div>
  );
}
