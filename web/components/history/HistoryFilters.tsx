"use client";

// The History page's filter bar (TM11-87 AC-01): text the query contains, and a date
// range. The form keeps its own draft; the page only reloads on Apply (or Enter), so a
// half-typed date never fires a request. Clear resets everything and reloads.

import { useEffect, useId, useRef, useState } from "react";
import {
  filtersProblem,
  hasFilters,
  NO_FILTERS,
  type HistoryFilters as Filters,
} from "@/lib/history/filters";
import { Search } from "@/components/icons";
import { cx } from "@/components/ui";

const FIELD = cx(
  "h-11 w-full rounded-xl border border-[var(--border-input)] bg-[var(--surface)] px-3",
  "text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]",
);
const LABEL = "mb-1 block text-xs font-semibold uppercase tracking-[0.1em] text-[var(--label)]";

export function HistoryFilters({
  applied,
  onApply,
}: {
  applied: Filters;
  onApply: (filters: Filters) => void;
}) {
  const [draft, setDraft] = useState<Filters>(applied);
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();
  const problemId = `${id}-problem`;
  const textRef = useRef<HTMLInputElement>(null);

  // Follow the applied filters when the page changes them (e.g. Clear from elsewhere).
  useEffect(() => setDraft(applied), [applied]);

  function apply(next: Filters) {
    const why = filtersProblem(next);
    setProblem(why);
    if (!why) onApply(next);
  }

  return (
    <form
      role="search"
      aria-label="Filter your history"
      // Our own message explains a backwards range; the browser's tooltip wouldn't.
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        apply(draft);
      }}
      className={cx(
        "mb-6 grid gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4",
        "sm:grid-cols-[1fr_auto_auto_auto] sm:items-end",
      )}
    >
      <div>
        <label htmlFor={`${id}-text`} className={LABEL}>
          Search text
        </label>
        <div className="relative">
          <Search
            className={cx(
              "pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2",
              "text-[var(--ink-faint)]",
            )}
          />
          <input
            ref={textRef}
            id={`${id}-text`}
            type="search"
            value={draft.text}
            maxLength={200}
            onChange={(e) => setDraft({ ...draft, text: e.target.value })}
            placeholder="e.g. cozy"
            className={cx(FIELD, "pl-9")}
          />
        </div>
      </div>
      <div>
        <label htmlFor={`${id}-from`} className={LABEL}>
          From
        </label>
        <input
          id={`${id}-from`}
          type="date"
          value={draft.fromDate}
          max={draft.toDate || undefined}
          onChange={(e) => setDraft({ ...draft, fromDate: e.target.value })}
          aria-describedby={problem ? problemId : undefined}
          className={FIELD}
        />
      </div>
      <div>
        <label htmlFor={`${id}-to`} className={LABEL}>
          To
        </label>
        <input
          id={`${id}-to`}
          type="date"
          value={draft.toDate}
          min={draft.fromDate || undefined}
          onChange={(e) => setDraft({ ...draft, toDate: e.target.value })}
          aria-describedby={problem ? problemId : undefined}
          className={FIELD}
        />
      </div>
      <div className="flex gap-2">
        <button
          type="submit"
          className={cx(
            "inline-flex h-11 items-center rounded-full bg-[var(--accent)] px-5 text-sm",
            "font-semibold text-[var(--on-accent)] transition-colors",
            "hover:bg-[var(--accent-hover)]",
          )}
        >
          Apply
        </button>
        {(hasFilters(applied) || hasFilters(draft)) && (
          <button
            type="button"
            onClick={() => {
              setDraft(NO_FILTERS);
              apply(NO_FILTERS);
              // Clear goes away once nothing is set; keep focus in the form.
              textRef.current?.focus();
            }}
            className={cx(
              "inline-flex h-11 items-center rounded-full border border-[var(--border-strong)]",
              "px-4 text-sm font-semibold text-[var(--heading)] transition-colors",
              "hover:bg-[var(--raised-2)]",
            )}
          >
            Clear
          </button>
        )}
      </div>
      {problem && (
        <p id={problemId} role="alert" className="text-sm text-rose-300 sm:col-span-4">
          {problem}
        </p>
      )}
    </form>
  );
}
