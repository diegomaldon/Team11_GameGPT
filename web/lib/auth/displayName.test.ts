// The header's name for the signed-in user (TM11-142; bug fixed in TM11-96).
import { describe, expect, it } from "vitest";
import { displayNameFor } from "./displayName";

const MOCK = "Alex Rivera";

describe("displayNameFor", () => {
  it("uses the display name from our registration form first", () => {
    const user = { email: "sam@syr.edu",
      user_metadata: { display_name: "Sam", full_name: "Samuel Ortiz" } };
    expect(displayNameFor(user, MOCK)).toBe("Sam");
  });

  it("uses Google's full_name, then name", () => {
    expect(displayNameFor({ user_metadata: { full_name: "Samuel Ortiz" } }, MOCK))
      .toBe("Samuel Ortiz");
    expect(displayNameFor({ user_metadata: { name: "Sam O" } }, MOCK)).toBe("Sam O");
  });

  it("never shows the mock name to a real user who skipped the display name", () => {
    // The TM11-96 bug: the header said "Alex Rivera" next to this user's own email.
    const user = { email: "demo@gamegpt.app", user_metadata: {} };
    expect(displayNameFor(user, MOCK)).toBe("demo");
  });

  it("treats blank and non-string names as absent", () => {
    const user = { email: "sam@syr.edu",
      user_metadata: { display_name: "  ", full_name: 42, name: null } };
    expect(displayNameFor(user, MOCK)).toBe("sam");
  });

  it("falls back only when there is no user to name", () => {
    expect(displayNameFor(null, MOCK)).toBe(MOCK);
    expect(displayNameFor({ email: "", user_metadata: undefined }, MOCK)).toBe(MOCK);
  });
});
