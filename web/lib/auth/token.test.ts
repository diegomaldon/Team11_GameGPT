// TM11-131: the bridge that lets the API client ask AuthProvider for a fresh token.

import { afterEach, describe, expect, it, vi } from "vitest";
import { refreshAccessToken, registerSessionRefresher } from "./token";

afterEach(() => registerSessionRefresher(null));

describe("refreshAccessToken", () => {
  it("is null when no session provider is mounted", async () => {
    await expect(refreshAccessToken()).resolves.toBeNull();
  });

  it("asks the registered refresher for a new token", async () => {
    registerSessionRefresher(async () => "fresh");
    await expect(refreshAccessToken()).resolves.toBe("fresh");
  });

  it("shares one refresh between calls that arrive together", async () => {
    let finish: (token: string) => void = () => {};
    const refresher = vi.fn(() => new Promise<string>((resolve) => { finish = resolve; }));
    registerSessionRefresher(refresher);

    const both = Promise.all([refreshAccessToken(), refreshAccessToken()]);
    finish("fresh");
    await expect(both).resolves.toEqual(["fresh", "fresh"]);
    expect(refresher).toHaveBeenCalledTimes(1);
  });

  it("treats a failed refresh as no token", async () => {
    registerSessionRefresher(async () => {
      throw new Error("refresh token revoked");
    });
    await expect(refreshAccessToken()).resolves.toBeNull();
  });
});
