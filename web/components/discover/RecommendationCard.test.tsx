// @vitest-environment jsdom

// TM11-75: one Discover result card. Each describe block is an acceptance criterion
// (AC-02, rank order, is covered across cards in the page test).

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Recommendation } from "@/lib/api/types";
import { RecommendationCard } from "./RecommendationCard";

// next/image needs Next's runtime; a plain element carrying the URL is enough to see
// which art the card asked for.
vi.mock("next/image", () => ({
  default: (props: { src: string; alt: string }) => (
    <span data-testid="cover-art" data-src={props.src} aria-label={props.alt} />
  ),
}));

const HADES: Recommendation = {
  rank: 1,
  game_id: "g-hades",
  title: "Hades",
  reason: "Fast runs you can finish in half an hour, with the story moving on every time.",
  steam_appid: 1145360,
  review_score: 0.98,
  platforms: ["xbox", "steam", "epic"],
};

const BARE: Recommendation = {
  rank: 2,
  game_id: "g-bare",
  title: "Unknown Indie Gem",
  reason: "Short, calm puzzles that match the relaxed evening you described.",
  steam_appid: null,
  review_score: null,
};

function renderCard(rec: Recommendation, overrides = {}) {
  const props = {
    rec,
    index: 0,
    onFeedback: vi.fn(async () => undefined),
    onOpen: vi.fn(),
    ...overrides,
  };
  render(
    <ul>
      <RecommendationCard {...props} />
    </ul>,
  );
  return props;
}

const card = () => screen.getByTestId("recommendation-card");

afterEach(cleanup);

describe("AC-01: ranked card with title, art, platforms and explanation", () => {
  it("shows the rank, title, art, score and explanation", () => {
    renderCard(HADES);
    expect(within(card()).getByRole("heading", { name: /1\.\s*Hades/ })).toBeTruthy();
    expect(within(card()).getByTestId("cover-art").getAttribute("data-src")).toContain("1145360");
    expect(card().textContent).toContain("98%");
    expect(within(card()).getByText(HADES.reason)).toBeTruthy();
  });

  it("lists every platform, labelled, in badge order", () => {
    renderCard(HADES);
    const list = within(card()).getByRole("list", { name: "Platforms" });
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Steam",
      "Xbox",
      "Epic",
    ]);
  });

  it("marks the top pick", () => {
    renderCard(HADES);
    expect(within(card()).getByText("1", { selector: "span[aria-hidden]" })).toBeTruthy();
  });

  it("keeps the Steam link", () => {
    renderCard(HADES);
    expect(
      within(card()).getByRole("link", { name: /view on steam/i }).getAttribute("href"),
    ).toBe("https://store.steampowered.com/app/1145360");
  });
});

// TM11-82: the feedback actions replace the thumbs.
describe("TM11-82: feedback on the pick", () => {
  it("has the three feedback actions and no thumbs", () => {
    renderCard(HADES);
    const group = within(card()).getByRole("group", { name: "Feedback on Hades" });
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Not interested",
      "Already played",
      "Add to wishlist",
    ]);
    expect(within(card()).queryByRole("button", { name: /thumbs/i })).toBeNull();
  });

  it("saves the feedback for this pick, with the comment", async () => {
    const user = userEvent.setup();
    const { onFeedback } = renderCard(HADES);
    await user.click(within(card()).getByRole("button", { name: "Add to wishlist" }));
    await user.type(within(card()).getByRole("textbox"), "soon");
    await user.click(within(card()).getByRole("button", { name: "Save: Add to wishlist" }));
    expect(onFeedback).toHaveBeenCalledWith(HADES, "WISHLISTED", "soon");
  });

  it("shows the confirmation instead of the actions once saved", () => {
    renderCard(HADES, {
      feedback: {
        query_id: "q-1",
        rank: 1,
        feedback_type: "ALREADY_PLAYED",
        comment: null,
        created_at: "2026-12-01T12:00:00Z",
        duplicate: false,
      },
    });
    expect(within(card()).getByRole("status").textContent).toContain("Saved: Already played");
    expect(within(card()).queryByRole("group", { name: "Feedback on Hades" })).toBeNull();
  });
});

describe("AC-03: the card opens the detail panel", () => {
  it("opens it from the title, passing the button so focus can return", async () => {
    const user = userEvent.setup();
    const { onOpen } = renderCard(HADES);
    const title = within(card()).getByRole("button", { name: "Hades, open details" });
    expect(title.getAttribute("aria-haspopup")).toBe("dialog");
    await user.click(title);
    expect(onOpen).toHaveBeenCalledWith(HADES, title);
  });

  it("opens it from the keyboard", async () => {
    const user = userEvent.setup();
    const { onOpen } = renderCard(HADES);
    within(card()).getByRole("button", { name: /open details/ }).focus();
    await user.keyboard("{Enter}");
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  // TM11-78: on a phone the title is a small target, so the whole card opens the panel.
  it("opens it from a click anywhere on the card, once, with the title as the opener", async () => {
    const user = userEvent.setup();
    const { onOpen } = renderCard(HADES);
    const title = within(card()).getByRole("button", { name: "Hades, open details" });

    await user.click(within(card()).getByText(HADES.reason));
    await user.click(card());

    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(onOpen).toHaveBeenLastCalledWith(HADES, title);
  });

  it("opens it only once from the title itself", async () => {
    const user = userEvent.setup();
    const { onOpen } = renderCard(HADES);
    await user.click(within(card()).getByRole("button", { name: "Hades, open details" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("never opens it from the feedback or the Steam link", async () => {
    const user = userEvent.setup();
    const { onOpen } = renderCard(HADES);

    await user.click(within(card()).getByRole("button", { name: "Already played" }));
    const box = within(card()).getByRole("textbox", { name: "Add a comment (optional)" });
    await user.click(box);
    await user.click(within(card()).getByText("Add a comment (optional)"));
    await user.click(within(card()).getByTestId("feedback-prompt"));
    within(card()).getByRole("link", { name: /view on steam/i }).click();

    expect(onOpen).not.toHaveBeenCalled();
  });

  it("doesn't open it when the click ends a text selection", async () => {
    const { onOpen } = renderCard(HADES);
    const selection = vi.spyOn(window, "getSelection").mockReturnValue({
      toString: () => "a selected phrase",
    } as Selection);

    card().click();

    expect(onOpen).not.toHaveBeenCalled();
    selection.mockRestore();
  });
});

describe("AC-04: renders correctly with no art or scores", () => {
  it("shows the title's initials instead of a broken image", () => {
    renderCard(BARE);
    expect(within(card()).queryByTestId("cover-art")).toBeNull();
    expect(card().textContent).toContain("UI");
  });

  it("says there is no score instead of leaving a gap", () => {
    renderCard(BARE);
    expect(card().textContent).toContain("No score yet");
    expect(card().textContent).not.toMatch(/\d+%/);
  });

  it("says when no platforms are listed", () => {
    renderCard(BARE);
    expect(within(card()).getByRole("list", { name: "Platforms" }).textContent).toBe(
      "Platforms not listed",
    );
  });

  it("drops the Steam link when there's no app id, but keeps the feedback", () => {
    renderCard(BARE);
    expect(within(card()).queryByRole("link")).toBeNull();
    expect(within(card()).getByRole("group", { name: "Feedback on Unknown Indie Gem" })).toBeTruthy();
  });

  it("still shows the explanation", () => {
    renderCard(BARE);
    expect(within(card()).getByText(BARE.reason)).toBeTruthy();
  });
});
