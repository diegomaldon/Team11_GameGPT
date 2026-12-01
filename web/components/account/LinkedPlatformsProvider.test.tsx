// @vitest-environment jsdom

// TM11-80: the signed-in layout loads the player's linked platforms once and shares them.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth/session";
import { useLinkedAccounts, type LinkedAccountsState } from "@/lib/account/useLinkedAccounts";
import type { LinkedAccount } from "@/lib/account/linkedAccounts";
import { useLinkedPlatforms } from "@/lib/account/linkedPlatformsContext";
import { LinkedPlatformsProvider } from "./LinkedPlatformsProvider";

vi.mock("next/navigation", () => ({ usePathname: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ useAuth: vi.fn() }));
vi.mock("@/lib/account/useLinkedAccounts", () => ({ useLinkedAccounts: vi.fn() }));

const reload = vi.fn();

function account(platform: LinkedAccount["platform"], connected: boolean): LinkedAccount {
  return {
    platform,
    connectVia: null,
    connected,
    accountId: connected ? "id" : null,
    linkedAt: null,
    lastSyncedAt: null,
  };
}

function accounts(state: LinkedAccountsState) {
  vi.mocked(useLinkedAccounts).mockReturnValue({ state, reload });
}

function Show() {
  return <p data-testid="linked">{useLinkedPlatforms().join(",") || "none"}</p>;
}

function renderProvider() {
  return render(
    <LinkedPlatformsProvider>
      <Show />
    </LinkedPlatformsProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(usePathname).mockReturnValue("/");
  vi.mocked(useAuth).mockReturnValue({ user: { id: "u1" } } as ReturnType<typeof useAuth>);
});
afterEach(cleanup);

describe("LinkedPlatformsProvider", () => {
  it("shares only the platforms the player has connected", () => {
    accounts({
      status: "ready",
      accounts: [account("steam", true), account("xbox", false), account("epic", true)],
    });
    renderProvider();
    expect(screen.getByTestId("linked").textContent).toBe("steam,epic");
    expect(useLinkedAccounts).toHaveBeenCalledWith("u1");
  });

  it("shares none while loading or after a failed read", () => {
    accounts({ status: "loading" });
    const { unmount } = renderProvider();
    expect(screen.getByTestId("linked").textContent).toBe("none");
    unmount();

    accounts({ status: "error", message: "offline" });
    renderProvider();
    expect(screen.getByTestId("linked").textContent).toBe("none");
  });

  it("reads them again after moving to another page, so a new link shows up", () => {
    accounts({ status: "ready", accounts: [] });
    const { rerender } = renderProvider();
    expect(reload).not.toHaveBeenCalled();

    vi.mocked(usePathname).mockReturnValue("/settings");
    rerender(
      <LinkedPlatformsProvider>
        <Show />
      </LinkedPlatformsProvider>,
    );
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
