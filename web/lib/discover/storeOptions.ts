// Which stores the game detail panel offers, and which stored links are safe to open
// (TM11-81, REQ012).
//
// Every platform the game is on gets a row: a link when the API sent one for it, and
// otherwise the fallback text, so a store is never silently left out. Links come only
// from the API's purchase_links (never built here) and open the store's own page;
// GameGPT sells nothing and processes no transaction.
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

export type StoreOption = {
  /** Lowercase platform, e.g. "steam". */
  platform: string;
  label: string;
  /** The store page, or null when there is no safe stored link. */
  href: string | null;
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

/** One row per platform the game is on or has a link for, in badge order. */
export function storeOptions(
  detail: Pick<GameDetail, "available_platforms" | "purchase_links"> | null,
): StoreOption[] {
  if (!detail) {
    return [];
  }
  const links = new Map(
    Object.entries(detail.purchase_links ?? {}).map(([key, href]) => [normalise(key), href]),
  );
  const listed = (detail.available_platforms ?? []).map(normalise);
  const platforms = [...new Set([...listed, ...links.keys()])]
    .filter((platform) => storeHosts(platform).length > 0)
    .sort((a, b) => badgeRank(a) - badgeRank(b));
  return platforms.map((platform) => {
    const href = links.get(platform);
    return {
      platform,
      label: platformLabels([platform])[0],
      href: href ? safeStoreUrl(platform, href) : null,
    };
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
