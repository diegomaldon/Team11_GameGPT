// The three feedback actions on a Discover pick (TM11-82, REQ016), and what the card
// says once one is saved. Kept free of React so the wording can be tested directly.
//
// The API stores one feedback per recommendation and the first wins (TM11-83), so the
// comment travels with the action rather than being added later. A repeat answers with
// the feedback already stored, and the confirmation shows that one.

import { ApiError, REQUEST_TIMEOUT_CODE } from "@/lib/api/apiError";
import type { FeedbackResponse, FeedbackType } from "@/lib/api/types";

/** The API's limit on a comment (FEEDBACK_COMMENT_MAX in api/models/schemas.py). */
export const FEEDBACK_COMMENT_MAX = 500;

export type FeedbackAction = {
  type: FeedbackType;
  /** The button. */
  label: string;
  /** How the confirmation names it once saved. */
  saved: string;
};

/** In the order the card shows them. */
export const FEEDBACK_ACTIONS: readonly FeedbackAction[] = [
  { type: "NOT_INTERESTED", label: "Not interested", saved: "Not interested" },
  { type: "ALREADY_PLAYED", label: "Already played", saved: "Already played" },
  { type: "WISHLISTED", label: "Add to wishlist", saved: "Added to wishlist" },
];

export function actionFor(type: FeedbackType): FeedbackAction {
  return FEEDBACK_ACTIONS.find((a) => a.type === type) ?? FEEDBACK_ACTIONS[0];
}

/** A comment as the API will store it: trimmed, and blank means none. */
export function cleanComment(text: string): string | null {
  const trimmed = text.trim();
  return trimmed ? trimmed : null;
}

/** What replaces the actions once feedback is saved (AC-03). */
export function confirmationFor(stored: FeedbackResponse): { heading: string; detail: string } {
  const saved = stored.feedback_type ? actionFor(stored.feedback_type).saved : "Feedback saved";
  if (stored.duplicate) {
    return {
      heading: `Already saved: ${saved}`,
      detail: "You'd already given feedback on this pick, so we kept that one.",
    };
  }
  return {
    heading: `Saved: ${saved}`,
    detail: stored.comment ? "Thanks, we kept your comment too." : "Thanks for the feedback.",
  };
}

/**
 * Why a save failed, in words for the card, and whether trying again could help.
 * The prompt stays open with the choice and comment kept, so nothing typed is lost.
 */
export function feedbackFailure(err: unknown): { message: string; retry: boolean } {
  if (err instanceof ApiError && err.code === "recommendation_not_found") {
    return {
      message: "We couldn't find this pick any more, so feedback can't be saved for it.",
      retry: false,
    };
  }
  if (err instanceof ApiError && err.code === REQUEST_TIMEOUT_CODE) {
    return { message: "Saving took too long. Try again.", retry: true };
  }
  return { message: "We couldn't save your feedback. Try again.", retry: true };
}
