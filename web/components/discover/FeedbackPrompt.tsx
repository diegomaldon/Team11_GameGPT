"use client";

// Feedback on one Discover pick (TM11-82, REQ016): Not interested, Already played or
// Add to wishlist (AC-01), with an optional comment (AC-02). Once saved, the actions
// give way to a confirmation and don't come back for that pick (AC-03).
//
// Choosing an action opens the comment box with Save and Cancel; the comment goes with
// the action because the API keeps only the first feedback per pick (TM11-83). Saving
// waits for the API: a failure keeps the choice and the comment and says why, with
// Try again when another attempt could work.
//
// The card opens the detail panel on a click anywhere but its links and buttons, so the
// prompt's root carries data-card-action to keep clicks in the comment box to itself.

import { useEffect, useId, useRef, useState } from "react";
import type { FeedbackResponse, FeedbackType } from "@/lib/api/types";
import {
  actionFor,
  cleanComment,
  confirmationFor,
  FEEDBACK_ACTIONS,
  FEEDBACK_COMMENT_MAX,
  feedbackFailure,
} from "@/lib/discover/feedback";
import { Check } from "@/components/icons";
import { cx } from "@/components/ui";

export function FeedbackPrompt({
  title,
  stored,
  onSubmit,
}: {
  /** The game's title, for the controls' accessible names. */
  title: string;
  /** The feedback saved for this pick, once there is one. */
  stored?: FeedbackResponse | null;
  /** Save the feedback. Resolves once the parent has it as `stored`; rejects on failure. */
  onSubmit: (type: FeedbackType, comment: string | null) => Promise<unknown>;
}) {
  const [chosen, setChosen] = useState<FeedbackType | null>(null);
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<{ message: string; retry: boolean } | null>(null);
  const commentRef = useRef<HTMLTextAreaElement>(null);
  const confirmationRef = useRef<HTMLDivElement>(null);
  const actionRefs = useRef(new Map<FeedbackType, HTMLButtonElement>());
  // Set when this prompt's Save led to the confirmation, so focus follows it there.
  const focusConfirmation = useRef(false);
  const commentId = useId();
  const countId = useId();

  useEffect(() => {
    if (stored && focusConfirmation.current) {
      focusConfirmation.current = false;
      confirmationRef.current?.focus();
    }
  }, [stored]);

  if (stored) {
    const { heading, detail } = confirmationFor(stored);
    return (
      <div
        ref={confirmationRef}
        tabIndex={-1}
        role="status"
        data-card-action
        data-testid="feedback-confirmation"
        className="flex items-start gap-2 rounded-2xl bg-[var(--raised-2)] px-4 py-3 text-sm outline-none"
      >
        <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--heading)]" />
        <p>
          <span className="font-semibold text-[var(--heading)]">{heading}</span>{" "}
          <span className="text-[var(--ink-soft)]">{detail}</span>
          {stored.comment && (
            <span className="mt-1 block break-words text-[var(--ink-faint)]">
              <span className="sr-only">Your comment: </span>
              <q>{stored.comment}</q>
            </span>
          )}
        </p>
      </div>
    );
  }

  function choose(type: FeedbackType) {
    setChosen(type);
    setFailure(null);
    // After the box renders.
    requestAnimationFrame(() => commentRef.current?.focus());
  }

  function cancel() {
    const was = chosen;
    setChosen(null);
    setComment("");
    setFailure(null);
    if (was) actionRefs.current.get(was)?.focus();
  }

  async function save() {
    if (!chosen || saving) return;
    setSaving(true);
    setFailure(null);
    focusConfirmation.current = true;
    try {
      await onSubmit(chosen, cleanComment(comment));
    } catch (err) {
      focusConfirmation.current = false;
      setFailure(feedbackFailure(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div data-card-action data-testid="feedback-prompt" className="flex flex-col gap-2">
      <div role="group" aria-label={`Feedback on ${title}`} className="flex flex-wrap gap-1.5">
        {FEEDBACK_ACTIONS.map((action) => {
          const active = chosen === action.type;
          return (
            <button
              key={action.type}
              ref={(el) => {
                if (el) actionRefs.current.set(action.type, el);
                else actionRefs.current.delete(action.type);
              }}
              type="button"
              aria-pressed={active}
              disabled={saving}
              onClick={() => choose(action.type)}
              className={cx(
                "min-h-11 rounded-full border px-3.5 text-sm font-medium transition-colors disabled:opacity-60",
                active
                  ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]"
                  : "border-[var(--border-strong)] text-[var(--ink-soft)] hover:bg-[var(--raised-2)] hover:text-[var(--heading)]",
              )}
            >
              {action.label}
            </button>
          );
        })}
      </div>

      {chosen && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label htmlFor={commentId} className="text-xs font-medium text-[var(--ink-faint)]">
            Add a comment (optional)
          </label>
          <textarea
            ref={commentRef}
            id={commentId}
            value={comment}
            maxLength={FEEDBACK_COMMENT_MAX}
            rows={2}
            disabled={saving}
            aria-describedby={countId}
            onChange={(e) => setComment(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                cancel();
              }
            }}
            className="w-full resize-y rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)] placeholder:text-[var(--ink-faint)] disabled:opacity-60"
            placeholder={`Anything to add about ${title}?`}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span id={countId} className="text-xs text-[var(--ink-faint)]">
              {comment.length}/{FEEDBACK_COMMENT_MAX}
              <span className="sr-only"> characters</span>
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={cancel}
                disabled={saving}
                className="min-h-11 rounded-full px-4 text-sm font-medium text-[var(--ink-soft)] hover:bg-[var(--raised-2)] disabled:opacity-60"
              >
                Cancel
              </button>
              {(!failure || failure.retry) && (
                <button
                  type="submit"
                  disabled={saving}
                  aria-label={`${failure ? "Try again" : "Save"}: ${actionFor(chosen).label}`}
                  className="min-h-11 rounded-full bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--on-accent)] hover:bg-[var(--accent-hover)] disabled:opacity-60"
                >
                  {saving ? "Saving…" : failure ? "Try again" : "Save"}
                </button>
              )}
            </div>
          </div>
          {failure && (
            <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-[13px] text-rose-700">
              {failure.message}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
