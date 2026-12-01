// TM11-82: the feedback actions' wording and the rules around a save.
import { describe, expect, it } from "vitest";
import { ApiError, REQUEST_TIMEOUT_CODE } from "@/lib/api/apiError";
import type { FeedbackResponse } from "@/lib/api/types";
import {
  actionFor,
  cleanComment,
  confirmationFor,
  FEEDBACK_ACTIONS,
  FEEDBACK_COMMENT_MAX,
  feedbackFailure,
} from "./feedback";

const stored = (changes: Partial<FeedbackResponse> = {}): FeedbackResponse => ({
  query_id: "q-1",
  rank: 1,
  feedback_type: "WISHLISTED",
  comment: null,
  created_at: "2026-12-01T12:00:00Z",
  duplicate: false,
  ...changes,
});

describe("FEEDBACK_ACTIONS (AC-01)", () => {
  it("offers Not interested, Already played and Add to wishlist, in that order", () => {
    expect(FEEDBACK_ACTIONS.map((a) => [a.type, a.label])).toEqual([
      ["NOT_INTERESTED", "Not interested"],
      ["ALREADY_PLAYED", "Already played"],
      ["WISHLISTED", "Add to wishlist"],
    ]);
  });

  it("finds an action by its type", () => {
    expect(actionFor("ALREADY_PLAYED").label).toBe("Already played");
  });

  it("allows the same comment length as the API", () => {
    expect(FEEDBACK_COMMENT_MAX).toBe(500);
  });
});

describe("cleanComment (AC-02)", () => {
  it("trims a comment", () => {
    expect(cleanComment("  next weekend  ")).toBe("next weekend");
  });

  it("treats a blank comment as none", () => {
    expect(cleanComment("")).toBeNull();
    expect(cleanComment("  \n ")).toBeNull();
  });
});

describe("confirmationFor (AC-03)", () => {
  it("names what was saved", () => {
    expect(confirmationFor(stored()).heading).toBe("Saved: Added to wishlist");
    expect(confirmationFor(stored({ feedback_type: "NOT_INTERESTED" })).heading).toBe(
      "Saved: Not interested",
    );
  });

  it("mentions the comment when one was kept", () => {
    expect(confirmationFor(stored({ comment: "soon" })).detail).toMatch(/comment/);
    expect(confirmationFor(stored()).detail).not.toMatch(/comment/);
  });

  it("shows the first feedback on a repeat, not the new choice", () => {
    const c = confirmationFor(stored({ feedback_type: "ALREADY_PLAYED", duplicate: true }));
    expect(c.heading).toBe("Already saved: Already played");
    expect(c.detail).toMatch(/kept that one/);
  });

  it("still confirms an old thumbs-up with no type", () => {
    expect(confirmationFor(stored({ feedback_type: null })).heading).toBe("Saved: Feedback saved");
  });
});

describe("feedbackFailure", () => {
  it("offers a retry when the database was unavailable", () => {
    const f = feedbackFailure(new ApiError("POST /api/feedback failed", 503, null, "db_unavailable"));
    expect(f).toEqual({ message: "We couldn't save your feedback. Try again.", retry: true });
  });

  it("offers a retry after a timeout", () => {
    const f = feedbackFailure(new ApiError("timed out", 0, null, REQUEST_TIMEOUT_CODE));
    expect(f.retry).toBe(true);
    expect(f.message).toMatch(/too long/);
  });

  it("offers no retry when the recommendation isn't there", () => {
    const f = feedbackFailure(
      new ApiError("POST /api/feedback failed", 404, null, "recommendation_not_found"),
    );
    expect(f.retry).toBe(false);
  });

  it("treats a network error as retryable", () => {
    expect(feedbackFailure(new TypeError("Failed to fetch")).retry).toBe(true);
  });
});
