// Game details already fetched this session, so the detail panel opens instantly the
// second time (TM11-78). Discover also prefetches the details of every pick as soon as
// results arrive, so the first open is usually instant too.
//
// Each GET /api/games/{game_id} costs about 2 s from a dev machine today (a new database
// connection per query), so this hides most of the wait. It keeps the promise, not just
// the value, so two opens of the same game while it's still loading share one request.
//
// Staleness: catalogue fields barely change, but `owned_on` does when the library does.
// The library page clears the cache whenever it reads the library, and an entry expires
// after CACHE_TTL_MS anyway. A failed read is never kept, so Try again really retries.
//
// Rainy day (TM11-79, REQ009): a transient failure (a 5xx, or the request never
// reaching the API) is retried once after retryPolicy.delayMs before the panel shows its
// error, since the API's own database retries can still lose a blip. A 404 or other
// 4xx won't change on a retry, and a timeout has already waited READ_TIMEOUT_MS, so
// those go straight to the panel.

import { ApiError, NETWORK_ERROR_CODE } from "@/lib/api/apiError";
import { getGame } from "@/lib/api/client";
import type { GameDetail } from "@/lib/api/types";

/** Mutable so the panel and page tests needn't wait a real second. */
export const retryPolicy = { delayMs: 1000 };

export const CACHE_TTL_MS = 10 * 60 * 1000;
/** Enough for a long session of searches; the oldest entry goes first. */
export const CACHE_MAX_GAMES = 100;

type Entry = { at: number; promise: Promise<GameDetail>; value?: GameDetail };

const entries = new Map<string, Entry>();

function fresh(gameId: string, now: number): Entry | undefined {
  const entry = entries.get(gameId);
  if (entry && now - entry.at > CACHE_TTL_MS) {
    entries.delete(gameId);
    return undefined;
  }
  return entry;
}

/** Worth one more try: a server error, or a request that never reached the API. */
export function isTransient(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false; // e.g. a bug handling the response
  return err.status >= 500 || err.code === NETWORK_ERROR_CODE;
}

async function getGameWithRetry(gameId: string): Promise<GameDetail> {
  try {
    return await getGame(gameId);
  } catch (err) {
    if (!isTransient(err)) throw err;
    await new Promise((r) => setTimeout(r, retryPolicy.delayMs));
    return getGame(gameId);
  }
}

/** The game's details, from the cache when they're there and still fresh. */
export function loadGame(gameId: string, now = Date.now()): Promise<GameDetail> {
  const cached = fresh(gameId, now);
  if (cached) return cached.promise;

  const entry: Entry = { at: now, promise: getGameWithRetry(gameId) };
  entry.promise.then(
    (value) => {
      entry.value = value;
    },
    () => {
      // Only drop this entry: a later load may already have replaced it.
      if (entries.get(gameId) === entry) entries.delete(gameId);
    },
  );
  entries.set(gameId, entry);
  while (entries.size > CACHE_MAX_GAMES) {
    entries.delete(entries.keys().next().value as string);
  }
  return entry.promise;
}

/** Details that have already arrived, so the panel can skip its skeleton. */
export function peekGame(gameId: string, now = Date.now()): GameDetail | undefined {
  return fresh(gameId, now)?.value;
}

/** Start loading these games in the background. Failures are left for the panel to show. */
export function prefetchGames(gameIds: readonly (string | null | undefined)[]): void {
  for (const id of new Set(gameIds)) {
    if (id) loadGame(id).catch(() => {});
  }
}

/** Forget everything, e.g. after the library changed and `owned_on` may be stale. */
export function clearGameCache(): void {
  entries.clear();
}
