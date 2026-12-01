// TM11-81 (REQ012): which stores the detail panel offers, and which links are safe to open.

import { describe, expect, it } from "vitest";
import { noStoreLinkText, safeStoreUrl, storeOptions } from "./storeOptions";

const STEAM = "https://store.steampowered.com/app/413150";
const XBOX = "https://www.xbox.com/en-US/games/store/stardew-valley/C3D891Z6TNQM";
const EPIC = "https://store.epicgames.com/en-US/p/hades";

describe("storeOptions", () => {
  it("lists every carrying platform in badge order, each with its stored link or none", () => {
    expect(
      storeOptions({ available_platforms: ["xbox", "steam"], purchase_links: { steam: STEAM } }),
    ).toEqual([
      { platform: "steam", label: "Steam", href: STEAM },
      { platform: "xbox", label: "Xbox", href: null },
    ]);
  });

  it("still offers a stored link for a platform the game isn't listed on", () => {
    expect(storeOptions({ available_platforms: [], purchase_links: { epic: EPIC } })).toEqual([
      { platform: "epic", label: "Epic", href: EPIC },
    ]);
  });

  it("reads keys and platforms in any case, once each", () => {
    expect(
      storeOptions({ available_platforms: ["STEAM", "steam"], purchase_links: { STEAM: STEAM } }),
    ).toEqual([{ platform: "steam", label: "Steam", href: STEAM }]);
  });

  it("offers nothing when the game has no platforms and no links", () => {
    expect(storeOptions({ available_platforms: [], purchase_links: {} })).toEqual([]);
    expect(storeOptions(null)).toEqual([]);
  });

  it("leaves out a platform with no known store, rather than a made-up row", () => {
    const listed = ["steam", "other", "playstation"];
    const detail = { available_platforms: listed, purchase_links: {} };
    expect(storeOptions(detail).map((s) => s.platform)).toEqual(["steam"]);
  });

  it("keeps a platform whose link isn't safe, with no link", () => {
    const detail = { available_platforms: ["xbox"], purchase_links: { xbox: "javascript:alert(1)" } };
    expect(storeOptions(detail)).toEqual([{ platform: "xbox", label: "Xbox", href: null }]);
  });
});

describe("safeStoreUrl: https on the store's own host, as check_link allows", () => {
  it("accepts an https link on the store's own host", () => {
    expect(safeStoreUrl("steam", STEAM)).toBe(STEAM);
    expect(safeStoreUrl("xbox", XBOX)).toBe(XBOX);
    expect(safeStoreUrl("epic", EPIC)).toBe(EPIC);
  });

  it.each([
    ["a script", "javascript:alert(1)"],
    ["plain http", "http://store.steampowered.com/app/413150"],
    ["another store's host", "https://www.xbox.com/en-US/games/store/x"],
    ["a look-alike host", "https://store.steampowered.com.evil.example/app/1"],
    ["credentials", "https://user:pass@store.steampowered.com/app/1"],
    ["a port", "https://store.steampowered.com:8443/app/1"],
    ["not a URL", "store.steampowered.com/app/1"],
  ])("rejects %s", (_case, href) => {
    expect(safeStoreUrl("steam", href)).toBeNull();
  });

  it("accepts a Steam /app/<id> page with or without its slug", () => {
    const withSlug = "https://store.steampowered.com/app/413150/Stardew_Valley/";
    expect(safeStoreUrl("steam", withSlug)).toBe(withSlug);
  });

  it.each([
    ["a search page", "https://store.steampowered.com/search?term=farm"],
    ["a non-numeric app id", "https://store.steampowered.com/app/stardew"],
    ["the store front page", "https://store.steampowered.com/"],
  ])("rejects a Steam link to %s, as check_link does", (_case, href) => {
    expect(safeStoreUrl("steam", href)).toBeNull();
  });

  it.each(["constructor", "toString", "__proto__"])(
    "treats %s as an unknown platform, not an object key",
    (platform) => {
      expect(safeStoreUrl(platform, "https://store.steampowered.com/app/1")).toBeNull();
      expect(storeOptions({ available_platforms: [platform], purchase_links: {} })).toEqual([]);
    },
  );

  it("rejects any link for a platform with no known store", () => {
    expect(safeStoreUrl("playstation", "https://store.playstation.com/x")).toBeNull();
  });
});

it("says plainly when a platform has no store link", () => {
  expect(noStoreLinkText("Xbox")).toBe("No Xbox store link yet");
});
