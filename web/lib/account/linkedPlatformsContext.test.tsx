// @vitest-environment jsdom

// TM11-80: the platforms the signed-in player has linked, shared with the detail panel.

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { LinkedPlatformsContext, useLinkedPlatforms } from "./linkedPlatformsContext";

afterEach(cleanup);

function Show() {
  return <p>{useLinkedPlatforms().join(",") || "none"}</p>;
}

describe("useLinkedPlatforms", () => {
  it("is empty outside a provider, so nothing is offered as a purchase by mistake", () => {
    render(<Show />);
    expect(screen.getByText("none")).toBeTruthy();
  });

  it("reads what the provider holds", () => {
    render(
      <LinkedPlatformsContext.Provider value={["steam", "xbox"]}>
        <Show />
      </LinkedPlatformsContext.Provider>,
    );
    expect(screen.getByText("steam,xbox")).toBeTruthy();
  });
});
