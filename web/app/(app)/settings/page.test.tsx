// @vitest-environment jsdom

// TM11-96 bug bash, B1 and B14: the header and Settings both name the signed-in user,
// never the mock profile, and Settings saves the name to the Supabase user.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const MOCK = { name: "Alex Rivera", email: "alex@example.com" };
const auth = vi.hoisted(() => ({ user: null as unknown }));
const updateUser = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  usePathname: () => "/settings",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/lib/mock/store", () => ({
  useMock: () => ({
    state: {
      profile: MOCK,
      prefs: { autoSync: true, emailUpdates: false, matureContent: false },
    },
    updatePrefs: vi.fn(),
  }),
}));
vi.mock("@/lib/auth/session", () => ({
  useAuth: () => ({ user: auth.user, signOut: vi.fn() }),
}));
vi.mock("@/lib/supabase", () => ({ supabase: { auth: { updateUser } } }));
vi.mock("@/components/account/LinkedAccountsCard", () => ({ LinkedAccountsCard: () => null }));

import SettingsPage from "./page";
import { AppShell } from "@/components/AppShell";

beforeEach(() => {
  auth.user = { email: "demo@gamegpt.app", user_metadata: {} };
  updateUser.mockReset().mockResolvedValue({ data: {}, error: null });
});
afterEach(cleanup);

describe("Settings profile (B14)", () => {
  it("shows the signed-in user's name and email, not the mock profile", () => {
    render(<SettingsPage />);

    expect(screen.getByLabelText("Display name")).toHaveProperty("value", "demo");
    expect(screen.getByLabelText("Email")).toHaveProperty("value", "demo@gamegpt.app");
    expect(screen.getByText("Signed in as demo@gamegpt.app")).toBeTruthy();
    expect(document.body.textContent).not.toContain(MOCK.name);
    expect(document.body.textContent).not.toContain(MOCK.email);
  });

  it("uses the display name the user registered with", () => {
    auth.user = { email: "sam@syr.edu", user_metadata: { display_name: "Sam" } };
    render(<SettingsPage />);
    expect(screen.getByLabelText("Display name")).toHaveProperty("value", "Sam");
  });

  it("saves a new name to the Supabase user", async () => {
    const user = userEvent.setup();
    render(<SettingsPage />);

    const field = screen.getByLabelText("Display name");
    await user.clear(field);
    await user.type(field, "Demo Player");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(updateUser).toHaveBeenCalledWith({ data: { display_name: "Demo Player" } });
    await waitFor(() => expect(screen.getByText("Saved")).toBeTruthy());
  });

  it("says so when the save fails", async () => {
    updateUser.mockResolvedValue({ data: {}, error: new Error("network") });
    const user = userEvent.setup();
    render(<SettingsPage />);

    await user.type(screen.getByLabelText("Display name"), "x");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect((await screen.findByRole("alert")).textContent).toContain("Couldn't save");
  });
});

describe("Header (B1)", () => {
  it("names the signed-in user through displayNameFor", () => {
    render(
      <AppShell>
        <p>Page</p>
      </AppShell>,
    );
    expect(document.body.textContent).toContain("demo");
    expect(document.body.textContent).not.toContain(MOCK.name);
  });
});
