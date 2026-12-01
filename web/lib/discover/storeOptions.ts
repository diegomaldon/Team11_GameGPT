// Which stores the game detail panel offers, and which stored links are safe to open
// (TM11-81, REQ012).
//
// Every platform the game is on gets a row: a link when the API sent one for it, and
// otherwise the fallback text, so a store is never silently left out. Links come only
// from the API's purchase_links (never built here) and open the store's own page;
// GameGPT sells nothing and processes no transaction.
//
// TM11-80 (REQ008): each row also says what the player can do there, following the
// CIS453 Access Purchase Links flow: owned on that platform → "Owned" with no purchase
// prompt; not owned but the platform is linked → "Buy on"; not linked → a neutral
// "View on". Ownership comes from the API's owned_on (TM11-58), linked platforms from
// LinkedPlatformsContext.
//
// The API's links were checked at ingestion (scripts/purchase_links.py, check_link).
// They are checked again here before going into an href: https, the store's own host,
// no credentials, no port, and a Steam link must be an /app/<id> page. A link that fails
// is treated as no link. A platform with no known store (none today) gets no row.

import type { GameDetail } from "@/lib/api/types";
import { platformLabels } from "@/lib/discover/recommendations";
import { PLATFORM_ORDER } from "@/lib/library/unified";

/** Hosts each store's links may point at, as in check_link's allowlist. */
const STORE_HOSTS: Readonly<Record<string, readonly string[]>> = {
  steam: ["store.steampowered.com"],
  xbox: ["www.xbox.com", "xbox.com", "www.microsoft.com", "microsoft.com"],
  epic: ["store.epicgames.com", "www.epicgames.com", "epicgames.com"],
};

/** check_link's STEAM_APP_PATH: a Steam link must be a game's /app/<id> page. */
const STEAM_APP_PATH = /^\/app\/\d+(\/|$)/;

/** What a row offers: owned, a purchase on a linked platform, a look, or nothing. */
export type StoreAction = "owned" | "buy" | "view" | "unavailable";

export type StoreOption = {
  /** Lowercase platform, e.g. "steam". */
  platform: string;
  label: string;
  /** The store page, or null when there is no safe stored link or the game is owned. */
  href: string | null;
  action: StoreAction;
};

/** `href` when it is an https link on `platform`'s own store, else null. */
export function safeStoreUrl(platform: string, href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const hosts = storeHosts(platform);
  const isSafe =
    url.protocol === "https:" &&
    hosts.includes(url.hostname) &&
    url.username === "" &&
    url.password === "" &&
    url.port === "" &&
    (platform !== "steam" || STEAM_APP_PATH.test(url.pathname));
  return isSafe ? url.href : null;
}

/**
 * One row per platform the game is on, is owned on or has a link for, in badge order.
 * `linkedPlatforms` are the player's connected accounts; none means every row is neutral.
 */
export function storeOptions(
  detail: Pick<GameDetail, "available_platforms" | "purchase_links" | "owned_on"> | null,
  linkedPlatforms: readonly string[] = [],
): StoreOption[] {
  if (!detail) {
    return [];
  }
  const links = new Map(
    Object.entries(detail.purchase_links ?? {}).map(([key, href]) => [normalise(key), href]),
  );
  const owned = new Set((detail.owned_on ?? []).map(normalise));
  const linked = new Set(linkedPlatforms.map(normalise));
  const listed = (detail.available_platforms ?? []).map(normalise);
  const platforms = [...new Set([...listed, ...owned, ...links.keys()])]
    .filter((platform) => storeHosts(platform).length > 0)
    .sort((a, b) => badgeRank(a) - badgeRank(b));
  return platforms.map((platform) => {
    const label = platformLabels([platform])[0];
    if (owned.has(platform)) {
      return { platform, label, href: null, action: "owned" };
    }
    const stored = links.get(platform);
    const href = stored ? safeStoreUrl(platform, stored) : null;
    const action = !href ? "unavailable" : linked.has(platform) ? "buy" : "view";
    return { platform, label, href, action };
  });
}

/** The fallback shown for a platform with no store link. */
export function noStoreLinkText(label: string): string {
  return `No ${label} store link yet`;
}

/** The store's allowed hosts. Own keys only, so "constructor" isn't read as a store. */
function storeHosts(platform: string): readonly string[] {
  return Object.hasOwn(STORE_HOSTS, platform) ? STORE_HOSTS[platform] : [];
}

function normalise(platform: string): string {
  return platform.trim().toLowerCase();
}

/** Position in the library's badge order (every store platform is in it). */
function badgeRank(platform: string): number {
  return (PLATFORM_ORDER as string[]).indexOf(platform);
}
