// @vitest-environment jsdom

// TM11-82 (REQ016): the feedback prompt on one Discover pick. Each describe block is one
// acceptance criterion, plus a failed save. The parent's save is a mock that either
// stores the feedback (re-rendering with `stored`) or rejects.

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { ApiError } from "@/lib/api/apiError";
import type { FeedbackResponse, FeedbackType } from "@/lib/api/types";
import { FeedbackPrompt } from "./FeedbackPrompt";

afterEach(cleanup);

const response = (type: FeedbackType, comment: string | null, duplicate = false): FeedbackResponse => ({
  query_id: "q-1",
  rank: 1,
  feedback_type: type,
  comment,
  created_at: "2026-12-01T12:00:00Z",
  duplicate,
});

/** The prompt with a parent that keeps what was stored, as the Discover page does. */
function Harness({
  save,
}: {
  save: (type: FeedbackType, comment: string | null) => Promise<FeedbackResponse>;
}) {
  const [stored, setStored] = useState<FeedbackResponse | null>(null);
  return (
    <FeedbackPrompt
      title="Hades"
      stored={stored}
      onSubmit={async (type, comment) => setStored(await save(type, comment))}
    />
  );
}

function setup(save = vi.fn(async (t: FeedbackType, c: string | null) => response(t, c))) {
  const user = userEvent.setup();
  render(<Harness save={save} />);
  return { user, save };
}

const action = (name: string) => screen.getByRole("button", { name });
const commentBox = () => screen.getByRole("textbox", { name: "Add a comment (optional)" });

describe("AC-01: Not interested, Already played and Add to wishlist", () => {
  it("offers all three actions, labelled for the game", () => {
    setup();
    const group = screen.getByRole("group", { name: "Feedback on Hades" });
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Not interested",
      "Already played",
      "Add to wishlist",
    ]);
  });

  it.each([
    ["Not interested", "NOT_INTERESTED"],
    ["Already played", "ALREADY_PLAYED"],
    ["Add to wishlist", "WISHLISTED"],
  ] as const)("saves %s as %s", async (label, type) => {
    const { user, save } = setup();
    await user.click(action(label));
    await user.click(screen.getByRole("button", { name: `Save: ${label}` }));
    expect(save).toHaveBeenCalledWith(type, null);
  });

  it("marks the chosen action and lets the player change their mind before saving", async () => {
    const { user, save } = setup();
    await user.click(action("Not interested"));
    expect(action("Not interested").getAttribute("aria-pressed")).toBe("true");
    await user.click(action("Already played"));
    expect(action("Not interested").getAttribute("aria-pressed")).toBe("false");
    await user.click(screen.getByRole("button", { name: "Save: Already played" }));
    expect(save).toHaveBeenCalledWith("ALREADY_PLAYED", null);
  });

  it("saves nothing until Save is pressed, and Cancel closes the comment box", async () => {
    const { user, save } = setup();
    await user.click(action("Add to wishlist"));
    await user.type(commentBox(), "maybe");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(save).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(document.activeElement).toBe(action("Add to wishlist"));
  });
});

describe("AC-02: an optional comment is captured", () => {
  it("sends the comment with the action, trimmed", async () => {
    const { user, save } = setup();
    await user.click(action("Add to wishlist"));
    await user.type(commentBox(), "  next weekend  ");
    await user.click(screen.getByRole("button", { name: "Save: Add to wishlist" }));
    expect(save).toHaveBeenCalledWith("WISHLISTED", "next weekend");
  });

  it("puts the cursor in the comment box once an action is chosen", async () => {
    const { user } = setup();
    await user.click(action("Already played"));
    await waitFor(() => expect(document.activeElement).toBe(commentBox()));
  });

  it("stops at the API's 500 characters and counts them", async () => {
    const { user } = setup();
    await user.click(action("Already played"));
    expect(commentBox().getAttribute("maxLength")).toBe("500");
    await user.type(commentBox(), "great");
    expect(screen.getByText(/^5\/500/)).toBeTruthy();
  });

  it("Escape in the comment box cancels", async () => {
    const { user } = setup();
    await user.click(action("Already played"));
    await user.type(commentBox(), "x{Escape}");
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("AC-03: confirmation shown and the prompt retired", () => {
  it("replaces the actions with a confirmation that gets focus", async () => {
    const { user } = setup();
    await user.click(action("Add to wishlist"));
    await user.type(commentBox(), "soon");
    await user.click(screen.getByRole("button", { name: "Save: Add to wishlist" }));

    const confirmation = await screen.findByRole("status");
    expect(confirmation.textContent).toContain("Saved: Added to wishlist");
    expect(confirmation.textContent).toContain("soon");
    expect(document.activeElement).toBe(confirmation);
    expect(screen.queryByRole("group", { name: "Feedback on Hades" })).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows the first feedback when the API already had some", async () => {
    const save = vi.fn(async () => response("ALREADY_PLAYED", null, true));
    const { user } = setup(save);
    await user.click(action("Not interested"));
    await user.click(screen.getByRole("button", { name: "Save: Not interested" }));
    expect((await screen.findByRole("status")).textContent).toContain(
      "Already saved: Already played",
    );
  });

  it("starts retired when the pick already has feedback", () => {
    render(<FeedbackPrompt title="Hades" stored={response("NOT_INTERESTED", null)} onSubmit={vi.fn()} />);
    expect(screen.getByRole("status").textContent).toContain("Saved: Not interested");
    expect(screen.queryByRole("button")).toBeNull();
    // Rendered already saved, so focus isn't pulled to it.
    expect(document.activeElement).toBe(document.body);
  });

  it("can't be sent twice while the first save is running", async () => {
    let resolve!: (r: FeedbackResponse) => void;
    const save = vi.fn(() => new Promise<FeedbackResponse>((r) => (resolve = r)));
    const { user } = setup(save);
    await user.click(action("Not interested"));
    const saveButton = screen.getByRole("button", { name: "Save: Not interested" });
    await user.click(saveButton);
    expect(saveButton.textContent).toBe("Saving…");
    expect((saveButton as HTMLButtonElement).disabled).toBe(true);
    await user.click(saveButton);
    expect(save).toHaveBeenCalledTimes(1);
    resolve(response("NOT_INTERESTED", null));
    expect(await screen.findByRole("status")).toBeTruthy();
  });
});

describe("a save that fails", () => {
  it("keeps the choice and the comment, says why, and Try again sends them again", async () => {
    const save = vi
      .fn()
      .mockRejectedValueOnce(new ApiError("POST /api/feedback failed", 503, null, "db_unavailable"))
      .mockImplementationOnce(async (t: FeedbackType, c: string | null) => response(t, c));
    const { user } = setup(save);
    await user.click(action("Already played"));
    await user.type(commentBox(), "loved it");
    await user.click(screen.getByRole("button", { name: "Save: Already played" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "We couldn't save your feedback. Try again.",
    );
    expect((commentBox() as HTMLTextAreaElement).value).toBe("loved it");
    expect(action("Already played").getAttribute("aria-pressed")).toBe("true");

    await user.click(screen.getByRole("button", { name: "Try again: Already played" }));
    expect(save).toHaveBeenLastCalledWith("ALREADY_PLAYED", "loved it");
    expect((await screen.findByRole("status")).textContent).toContain("Saved: Already played");
  });

  it("offers no retry when the pick can't be found", async () => {
    const save = vi
      .fn()
      .mockRejectedValue(new ApiError("POST /api/feedback failed", 404, null, "recommendation_not_found"));
    const { user } = setup(save);
    await user.click(action("Not interested"));
    await user.click(screen.getByRole("button", { name: "Save: Not interested" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/couldn't find this pick/);
    expect(screen.queryByRole("button", { name: /Try again|Save/ })).toBeNull();
  });
});

describe("inside a card", () => {
  it("marks its area so the card doesn't open the detail panel from it", () => {
    setup();
    expect(screen.getByTestId("feedback-prompt").hasAttribute("data-card-action")).toBe(true);
  });
});
