"use client";

// Run a past search again (TM11-87 AC-02/AC-03). The re-run goes through the normal
// POST /api/recommend, so it uses the player's current library (owned games are left
// out) and is saved to history as a new search. Underneath the entry it then shows the
// new picks marked against the original: New, Same spot, Up/Down with the old rank, and
// the ones that dropped out. Opening a new pick uses the same detail panel.

import { useState } from "react";
import { recommend } from "@/lib/api/client";
import type { HistoryEntry, RecommendResponse } from "@/lib/api/types";
import { describeFailure, type FailureState } from "@/lib/api/failureState";
import { targetFromRecommendation, type DetailTarget } from "@/lib/discover/gameDetail";
import { changeLabel, compareRuns, type PickChange } from "@/lib/history/compare";
import { Spinner } from "@/components/icons";
import { cx } from "@/components/ui";
import { ServiceError } from "@/components/ServiceError";

type Run =
  | { status: "idle" }
  | { status: "running" }
  | { status: "done"; response: RecommendResponse }
  | { status: "failed"; failure: FailureState };

const TONE: Record<PickChange["kind"], string> = {
  new: "border-emerald-400/40 text-emerald-300",
  same: "border-[var(--border-strong)] text-[var(--ink-faint)]",
  up: "border-sky-400/40 text-sky-300",
  down: "border-amber-400/40 text-amber-300",
};

export function RerunPanel({
  entry,
  onRerun,
  onOpen,
}: {
  entry: HistoryEntry;
  /** Called with the re-run's response once it's saved, so the page can list it. */
  onRerun: (response: RecommendResponse) => void;
  onOpen: (target: DetailTarget, opener: HTMLElement) => void;
}) {
  const [run, setRun] = useState<Run>({ status: "idle" });

  async function rerun() {
    if (run.status === "running") return;
    setRun({ status: "running" });
    try {
      const response = await recommend(entry.query);
      setRun({ status: "done", response });
      onRerun(response);
    } catch (err) {
      setRun({ status: "failed", failure: describeFailure(err, "search") });
    }
  }

  const button = (
    <button
      type="button"
      onClick={() => void rerun()}
      disabled={run.status === "running"}
      aria-label={`Run "${entry.query}" again`}
      className={cx(
        "inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--border-strong)]",
        "px-4 text-sm font-semibold text-[var(--heading)] transition-colors",
        "hover:bg-[var(--raised-2)] disabled:opacity-60",
      )}
    >
      {run.status === "running" ? (
        <>
          <Spinner className="h-4 w-4" /> Running again…
        </>
      ) : (
        "Run again"
      )}
    </button>
  );

  return (
    <div className="mt-3 border-t border-[var(--border)] pt-3">
      {run.status !== "failed" && button}
      {run.status === "failed" && (
        <ServiceError failure={run.failure} onRetry={() => void rerun()} />
      )}
      {run.status === "done" && (
        <Comparison entry={entry} response={run.response} onOpen={onOpen} />
      )}
    </div>
  );
}

function Comparison({
  entry,
  response,
  onOpen,
}: {
  entry: HistoryEntry;
  response: RecommendResponse;
  onOpen: (target: DetailTarget, opener: HTMLElement) => void;
}) {
  const { picks, dropped, unchanged } = compareRuns(
    entry.recommendations ?? [],
    response.recommendations,
  );

  return (
    <section
      aria-label={`Run again: what changed for "${entry.query}"`}
      data-testid="rerun-comparison"
      className="mt-3"
    >
      <p role="status" className="text-sm text-[var(--ink-soft)]">
        {unchanged
          ? "Same picks in the same order as before. Saved to your history as a new search."
          : "Here's what changed with your current library. Saved to your history as a new search."}
      </p>
      {response.notice && (
        <p
          className={cx(
            "mt-2 rounded-xl border border-[var(--border)] px-3 py-2 text-sm",
            "text-[var(--ink-soft)]",
          )}
        >
          {response.notice.message}
        </p>
      )}
      {picks.length > 0 && (
        <ol aria-label="New results" className="mt-2 flex flex-col gap-1.5">
          {picks.map(({ rec, change }) => (
            <li
              key={`${rec.rank}-${rec.title}`}
              value={rec.rank}
              className="flex flex-wrap items-center gap-2"
            >
              <span aria-hidden className="w-5 text-right text-xs text-[var(--ink-faint)]">
                {rec.rank}.
              </span>
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={(e) => onOpen(targetFromRecommendation(rec), e.currentTarget)}
                className={cx(
                  "min-h-11 text-left text-sm font-medium text-[var(--heading)]",
                  "underline-offset-4 hover:underline focus-visible:underline",
                )}
              >
                {rec.title}
              </button>
              <span
                className={cx(
                  "rounded-full border px-2 py-0.5 text-xs font-semibold",
                  TONE[change.kind],
                )}
              >
                {changeLabel(change)}
              </span>
            </li>
          ))}
        </ol>
      )}
      {dropped.length > 0 && (
        <p className="mt-2 text-sm text-[var(--ink-faint)]">
          <span className="font-semibold text-[var(--ink-soft)]">No longer recommended:</span>{" "}
          {dropped.map((r) => r.title).join(", ")}
        </p>
      )}
    </section>
  );
}
