// Typed fetch client for the GameGPT API.
//
// Base URL comes from NEXT_PUBLIC_API_URL (default http://localhost:8000) — it
// is never hardcoded to a deployed host.
//
// FIXTURE MODE (develop without a running API):
//   Set NEXT_PUBLIC_USE_FIXTURES=1 (e.g. in web/.env.local) and every call
//   below resolves against canned data in fixtures.ts instead of the network.
//   `npm run dev` then works fully standalone. Leave it unset to hit the real
//   API at NEXT_PUBLIC_API_URL.
//
// OBSERVABILITY (TM11-20): every call goes through `request()`, which stamps an
// `x-request-id` and attaches the current Supabase access token. Both exist so a
// server log line can name the user and be traced back to the click that caused
// it. A fetch added outside `request()` silently loses both.
//
// TIME LIMITS (TM11-77): recommend and the library, history and game detail reads give up
// after RECOMMEND_TIMEOUT_MS / READ_TIMEOUT_MS and throw ApiError with
// REQUEST_TIMEOUT_CODE, so a hung database or LLM ends in a "try again" state
// instead of loading forever. Syncs and uploads have no limit; they can run long.
import {
  fixtureAddManualGame,
  fixtureCommitCsv,
  fixtureFeedback,
  fixtureGetGame,
  fixtureGetHistory,
  fixtureGetLibrary,
  fixtureGetSyncJob,
  fixturePreviewCsv,
  fixtureRecommend,
  fixtureRemovePlatformGames,
  fixtureSearchGames,
  fixtureStartSync,
  fixtureSyncLibrary,
} from "./fixtures";
import { ApiError, NETWORK_ERROR_CODE, readErrorDetail, REQUEST_TIMEOUT_CODE } from "./apiError";
import { getAccessToken, refreshAccessToken } from "../auth/token";
import { newRequestId, setLastRequestId } from "../observability";
import type { HistoryQuery } from "@/lib/history/filters";
import type {
  CsvCommitResponse,
  CsvPlatform,
  CsvPreviewResponse,
  FeedbackRequest,
  FeedbackResponse,
  GameDetail,
  GameSearchResponse,
  GameViewRequest,
  GameViewSource,
  HistoryResponse,
  LibraryResponse,
  LibrarySyncJob,
  LibrarySyncResponse,
  LinkedPlatform,
  ManualAddResponse,
  ManualPlatform,
  PlatformGamesRemoved,
  RecommendResponse,
} from "./types";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const USE_FIXTURES = process.env.NEXT_PUBLIC_USE_FIXTURES === "1";

// Re-exported so existing `import { ApiError } from "./client"` keeps working.
export { ApiError, NETWORK_ERROR_CODE, REQUEST_TIMEOUT_CODE };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * REQ040 holds the API to 10 seconds. The client waits longer so a hosted server that is
 * still waking up, or still loading the search model after a restart, can answer.
 */
export const RECOMMEND_TIMEOUT_MS = 45_000;
/** A plain database read. */
export const READ_TIMEOUT_MS = 10_000;

async function request<TResponse>(
  path: string,
  init: RequestInit = {},
  { timeoutMs, retryToken }: { timeoutMs?: number; retryToken?: string } = {},
): Promise<TResponse | null> {
  const requestId = newRequestId();
  setLastRequestId(requestId);

  // Read, never subscribe: lib/auth/session.tsx is the only session subscriber
  // and publishes here on every change, including TOKEN_REFRESHED. A retry after a
  // 401 carries the token its refresh returned.
  const token = retryToken ?? getAccessToken();

  // A call with a time limit never also passes its own signal, so one controller is enough.
  const timeout = timeoutMs === undefined ? null : new AbortController();
  const timer = timeout && setTimeout(() => timeout.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      ...(timeout ? { signal: timeout.signal } : {}),
      headers: {
        "Content-Type": "application/json",
        "x-request-id": requestId,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init.headers ?? {}),
      },
    });
  } catch (err) {
    const method = init.method ?? "GET";
    if (timeout?.signal.aborted) {
      throw new ApiError(`${method} ${path} timed out`, 0, requestId, REQUEST_TIMEOUT_CODE);
    }
    // fetch only rejects when no response came back. Tagged, so a caller can tell this
    // from a bug in handling a response (TM11-79's retry does).
    throw new ApiError(`${method} ${path} didn't reach the API: ${String(err)}`, 0, requestId,
      NETWORK_ERROR_CODE);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }

  // Prefer the server's id: on a proxy hop or a retry they can differ, and the
  // one in the logs is the server's.
  setLastRequestId(res.headers.get("x-request-id") ?? requestId);

  // TM11-131: a 401 usually means the token expired between refreshes. Refresh the
  // session once and retry; if that fails, the 401 stands and the page says so.
  if (res.status === 401 && token && !retryToken) {
    const fresh = await refreshAccessToken();
    if (fresh) return request<TResponse>(path, init, { timeoutMs, retryToken: fresh });
  }

  if (!res.ok) {
    const { code, userMessage } = await readErrorDetail(res);
    throw new ApiError(
      `${init.method ?? "GET"} ${path} failed`,
      res.status,
      res.headers.get("x-request-id"),
      code,
      userMessage,
    );
  }
  return res.status === 204 ? null : ((await res.json()) as TResponse);
}

/** POST /api/recommend — natural-language query in, ranked recommendations out. */
export async function recommend(query: string): Promise<RecommendResponse> {
  if (USE_FIXTURES) {
    await sleep(1500); // mirror the API's real ~1.5s latency
    return fixtureRecommend(query);
  }
  return (await request<RecommendResponse>(
    "/api/recommend",
    { method: "POST", body: JSON.stringify({ query }) },
    { timeoutMs: RECOMMEND_TIMEOUT_MS },
  )) as RecommendResponse;
}

/**
 * POST /api/feedback — store the player's feedback on one recommendation (TM11-83).
 * Resolves with the feedback as stored. One per recommendation and the first wins: a
 * repeat stores nothing and resolves with the first one, `duplicate: true` (HTTP 200
 * instead of 201), so a retry or double click is safe.
 */
export async function sendFeedback(body: FeedbackRequest): Promise<FeedbackResponse> {
  if (USE_FIXTURES) {
    return fixtureFeedback(body);
  }
  return (await request<FeedbackResponse>("/api/feedback", {
    method: "POST",
    body: JSON.stringify(body),
  })) as FeedbackResponse;
}

/** GET /api/library — the current user's owned games. */
export async function getLibrary(): Promise<LibraryResponse> {
  if (USE_FIXTURES) {
    await sleep(300);
    return fixtureGetLibrary();
  }
  return (await request<LibraryResponse>(
    "/api/library",
    {},
    { timeoutMs: READ_TIMEOUT_MS },
  )) as LibraryResponse;
}

/**
 * GET /api/history — one page of the user's past searches, newest first (REQ037).
 * Pass the previous page's `next_cursor` as `cursor` for the next, older page; it is
 * null on the last page (TM11-85). `filters` narrows it by text and date (TM11-87); send
 * the same filters with every page.
 */
export async function getHistory(
  limit = 20,
  cursor?: string | null,
  filters: HistoryQuery = {},
): Promise<HistoryResponse> {
  if (USE_FIXTURES) {
    await sleep(300);
    return fixtureGetHistory(limit, cursor, filters);
  }
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) params.set("cursor", cursor);
  if (filters.q) params.set("q", filters.q);
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  return (await request<HistoryResponse>(
    `/api/history?${params.toString()}`,
    {},
    { timeoutMs: READ_TIMEOUT_MS },
  )) as HistoryResponse;
}

/**
 * GET /api/games/{game_id} — one game for the detail panel (TM11-78, REQ009). A 404
 * comes back as ApiError with code `game_not_found`.
 */
export async function getGame(gameId: string): Promise<GameDetail> {
  if (USE_FIXTURES) {
    await sleep(300);
    return fixtureGetGame(gameId);
  }
  return (await request<GameDetail>(
    `/api/games/${encodeURIComponent(gameId)}`,
    {},
    { timeoutMs: READ_TIMEOUT_MS },
  )) as GameDetail;
}

/**
 * POST /api/games/{game_id}/views — log that a detail panel was opened (TM11-79). A
 * view is a signal, not something the player waits on: this never throws, and a
 * failure only loses the log line.
 */
export async function recordGameView(gameId: string, source?: GameViewSource): Promise<void> {
  if (USE_FIXTURES) return;
  const body: GameViewRequest = source ? { source } : {};
  try {
    await request<void>(
      `/api/games/${encodeURIComponent(gameId)}/views`,
      { method: "POST", body: JSON.stringify(body) },
      { timeoutMs: READ_TIMEOUT_MS },
    );
  } catch {
    // Deliberately ignored; see above.
  }
}

/**
 * DELETE /api/library/platforms/{platform} — drop one platform's games when it is
 * disconnected (TM11-61). Copies on other platforms stay. 409 `sync_running` means a
 * Steam import is still going.
 */
export async function removePlatformGames(
  platform: LinkedPlatform,
): Promise<PlatformGamesRemoved> {
  if (USE_FIXTURES) {
    await sleep(300);
    return fixtureRemovePlatformGames(platform);
  }
  return (await request<PlatformGamesRemoved>(
    `/api/library/platforms/${encodeURIComponent(platform)}`,
    { method: "DELETE" },
  )) as PlatformGamesRemoved;
}

/** POST /api/library/sync — pull a public Steam library by steamID64. */
export async function syncLibrary(steamId: string): Promise<LibrarySyncResponse> {
  if (USE_FIXTURES) {
    await sleep(600);
    return fixtureSyncLibrary(steamId);
  }
  return (await request<LibrarySyncResponse>("/api/library/sync", {
    method: "POST",
    body: JSON.stringify({ steam_id: steamId }),
  })) as LibrarySyncResponse;
}

// ── Background library import (TM11-49) ──
//
// A 500-title import takes long enough to look frozen, so the UI starts a job
// and polls it. `runLibrarySync` is the one call the UI needs: it reports every
// update and resolves with the finished job. A job that ends in "failed" was
// rolled back server-side, so the previous library is unchanged.

/** POST /api/library/sync/jobs — start (or rejoin) a background import. */
export async function startLibrarySync(steamId: string): Promise<LibrarySyncJob> {
  if (USE_FIXTURES) return fixtureStartSync(steamId);
  return (await request<LibrarySyncJob>("/api/library/sync/jobs", {
    method: "POST",
    body: JSON.stringify({ steam_id: steamId }),
  })) as LibrarySyncJob;
}

/** GET /api/library/sync/jobs/{id} — progress and per-title failures so far. */
export async function getLibrarySyncJob(jobId: string): Promise<LibrarySyncJob> {
  if (USE_FIXTURES) return fixtureGetSyncJob(jobId);
  return (await request<LibrarySyncJob>(
    `/api/library/sync/jobs/${encodeURIComponent(jobId)}`,
  )) as LibrarySyncJob;
}

export function isSyncFinished(job: LibrarySyncJob): boolean {
  return job.state === "succeeded" || job.state === "failed";
}

export interface RunSyncOptions {
  /** Delay between polls. */
  intervalMs?: number;
  /** Consecutive poll errors tolerated before giving up (a blip should not end the UI). */
  maxPollErrors?: number;
  signal?: AbortSignal;
}

/**
 * Start an import and poll it to completion, calling `onUpdate` with every
 * snapshot. Resolves with the final job (succeeded or failed); rejects only if
 * the job cannot be started or tracked, or `signal` aborts.
 */
export async function runLibrarySync(
  steamId: string,
  onUpdate: (job: LibrarySyncJob) => void,
  { intervalMs = 750, maxPollErrors = 3, signal }: RunSyncOptions = {},
): Promise<LibrarySyncJob> {
  let job = await startLibrarySync(steamId);
  onUpdate(job);
  let errors = 0;
  while (!isSyncFinished(job)) {
    await sleep(intervalMs);
    if (signal?.aborted) throw new DOMException("Sync polling aborted", "AbortError");
    try {
      job = await getLibrarySyncJob(job.job_id);
      errors = 0;
    } catch (err) {
      // 404 means the server no longer knows the job (e.g. it restarted). No point retrying.
      if (err instanceof ApiError && err.status === 404) throw err;
      if (++errors >= maxPollErrors) throw err;
      continue;
    }
    onUpdate(job);
  }
  return job;
}

// ── CSV library upload (TM11-55) ──
//
// The browser reads the file (lib/library/csvFile.ts) and sends its text. The
// server checks everything; on a bad file it answers 422 with a message for the
// user, which arrives here as ApiError.userMessage.

/** POST /api/library/csv/preview — per-row match results. Writes nothing. */
export async function previewCsvImport(
  platform: CsvPlatform,
  csvText: string,
): Promise<CsvPreviewResponse> {
  if (USE_FIXTURES) {
    await sleep(400);
    return fixturePreviewCsv(platform, csvText);
  }
  return (await request<CsvPreviewResponse>("/api/library/csv/preview", {
    method: "POST",
    body: JSON.stringify({ platform, csv_text: csvText }),
  })) as CsvPreviewResponse;
}

/** POST /api/library/csv/commit — add the matched rows that weren't unticked. */
export async function commitCsvImport(
  platform: CsvPlatform,
  csvText: string,
  excludedRows: number[],
): Promise<CsvCommitResponse> {
  if (USE_FIXTURES) {
    await sleep(400);
    return fixtureCommitCsv(platform, csvText, excludedRows);
  }
  return (await request<CsvCommitResponse>("/api/library/csv/commit", {
    method: "POST",
    body: JSON.stringify({ platform, csv_text: csvText, excluded_rows: excludedRows }),
  })) as CsvCommitResponse;
}

// ── Manual title entry (TM11-54) ──
//
// The Add game dialog searches the games catalogue as the user types, then adds
// the game they pick. A failed add throws ApiError: 409 `already_owned` means
// the game is already in the library on that platform, 404 `game_not_found`
// that it isn't in the catalogue.

/** GET /api/games/search — catalogue games whose title contains `query`. */
export async function searchGames(
  query: string,
  { limit, signal }: { limit?: number; signal?: AbortSignal } = {},
): Promise<GameSearchResponse> {
  if (USE_FIXTURES) {
    await sleep(150);
    return fixtureSearchGames(query, limit);
  }
  const params = new URLSearchParams({ q: query });
  if (limit !== undefined) params.set("limit", String(limit));
  return (await request<GameSearchResponse>(`/api/games/search?${params}`, {
    signal,
  })) as GameSearchResponse;
}

/** POST /api/library/manual — add one catalogue game, stored as MANUAL. */
export async function addManualGame(
  platform: ManualPlatform,
  gameId: string,
): Promise<ManualAddResponse> {
  if (USE_FIXTURES) {
    await sleep(300);
    return fixtureAddManualGame(platform, gameId);
  }
  return (await request<ManualAddResponse>("/api/library/manual", {
    method: "POST",
    body: JSON.stringify({ platform, game_id: gameId }),
  })) as ManualAddResponse;
}
