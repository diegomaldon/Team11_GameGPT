// Canned responses for fixture mode. See client.ts for how these are used.
//
// Fixture mode lets the frontend run standalone with `npm run dev` and NO API.
// Enable it by setting `NEXT_PUBLIC_USE_FIXTURES=1` in web/.env.local (or the
// shell env). When set, every client call resolves locally instead of hitting
// the network, still simulating the ~1.5s recommend latency.
import { ApiError } from "./apiError";
import type {
  CsvCommitResponse,
  CsvPlatform,
  CsvPreviewResponse,
  CsvRowResult,
  FeedbackRequest,
  FeedbackResponse,
  GameDetail,
  GameSearchResponse,
  HistoryResponse,
  LibraryItem,
  LibraryResponse,
  LibrarySyncJob,
  LibrarySyncResponse,
  LinkedPlatform,
  ManualAddResponse,
  ManualPlatform,
  PlatformGamesRemoved,
  RecommendResponse,
} from "./types";

// A stable fake query_id so feedback in fixture mode has something to echo.
const FIXTURE_QUERY_ID = "00000000-0000-4000-8000-000000000001";

export function fixtureRecommend(query: string): RecommendResponse {
  return {
    query_id: FIXTURE_QUERY_ID,
    query,
    recommendations: [
      {
        rank: 1,
        game_id: "11111111-1111-4111-8111-111111111111",
        title: "Stardew Valley",
        reason:
          "A relaxed farming sim with no fail state — easy to play with one hand while a podcast runs in the background.",
        steam_appid: 413150,
        review_score: 0.98,
        platforms: ["steam", "xbox"],
      },
      {
        rank: 2,
        game_id: "22222222-2222-4222-8222-222222222222",
        title: "Dorfromantik",
        reason:
          "A calm tile-placement puzzler. Quiet, low-stakes, and pauses whenever you need to focus on what you're listening to.",
        steam_appid: 1455840,
        review_score: 0.96,
        platforms: ["steam"],
      },
      {
        rank: 3,
        game_id: "33333333-3333-4333-8333-333333333333",
        title: "Slay the Spire",
        reason:
          "Turn-based deckbuilding means you set the pace, so it fits comfortably around a podcast without demanding constant attention.",
        steam_appid: 646570,
        review_score: 0.97,
        platforms: ["steam", "xbox"],
      },
    ],
  };
}

// ── GET /api/games/{game_id} (TM11-78) ──
// The three recommend picks, plus two library games, so the panel opens with real
// content from every surface in fixture mode. Firewatch has no critic score, tags,
// platforms or store link, to show what "unavailable" looks like. Any other id is a
// 404, like a game that isn't in the catalogue.

const FIXTURE_RUST_ID = "44444444-4444-4444-8444-444444444444";
const FIXTURE_FIREWATCH_ID = "55555555-5555-4555-8555-555555555555";

const FIXTURE_GAMES_DETAIL: Record<string, GameDetail> = {
  "11111111-1111-4111-8111-111111111111": {
    game_id: "11111111-1111-4111-8111-111111111111",
    title: "Stardew Valley",
    description:
      "You've inherited your grandfather's old farm plot in Stardew Valley. Armed with hand-me-down tools and a few coins, you set out to begin your new life.",
    genres: ["Simulation", "RPG"],
    tags: ["Farming Sim", "Cozy", "Life Sim", "Pixel Graphics", "Multiplayer"],
    release_date: "2016-02-26",
    developers: ["ConcernedApe"],
    publishers: ["ConcernedApe"],
    header_image_url: null,
    review_score: 0.98,
    critic_score: 0.89,
    steam_appid: 413150,
    available_platforms: ["steam", "xbox"],
    purchase_links: { steam: "https://store.steampowered.com/app/413150" },
    owned_on: [],
  },
  "22222222-2222-4222-8222-222222222222": {
    game_id: "22222222-2222-4222-8222-222222222222",
    title: "Dorfromantik",
    description:
      "A peaceful building strategy and puzzle game where you create a beautiful and ever-growing village landscape by placing tiles.",
    genres: ["Strategy", "Puzzle"],
    tags: ["Relaxing", "Tile-Laying", "Building"],
    release_date: "2022-04-28",
    developers: ["Toukana Interactive"],
    publishers: ["Toukana Interactive"],
    header_image_url: null,
    review_score: 0.96,
    critic_score: 0.84,
    steam_appid: 1455840,
    available_platforms: ["steam"],
    purchase_links: { steam: "https://store.steampowered.com/app/1455840" },
    owned_on: [],
  },
  "33333333-3333-4333-8333-333333333333": {
    game_id: "33333333-3333-4333-8333-333333333333",
    title: "Slay the Spire",
    description:
      "We fused card games and roguelikes together to make the best single player deckbuilder we could. Craft a unique deck, encounter bizarre creatures and discover relics of immense power.",
    genres: ["Strategy", "Roguelike"],
    tags: ["Deckbuilding", "Card Game", "Turn-Based"],
    release_date: "2019-01-23",
    developers: ["Mega Crit"],
    publishers: ["Humble Games"],
    header_image_url: null,
    review_score: 0.97,
    critic_score: 0.89,
    steam_appid: 646570,
    available_platforms: ["steam", "xbox"],
    purchase_links: { steam: "https://store.steampowered.com/app/646570" },
    owned_on: [],
  },
  [FIXTURE_RUST_ID]: {
    game_id: FIXTURE_RUST_ID,
    title: "Rust",
    description: "A brutal multiplayer survival game where trust is the scarcest resource.",
    genres: ["Survival", "Multiplayer"],
    tags: ["PvP", "Open World", "Crafting", "Base Building"],
    release_date: "2018-02-08",
    developers: ["Facepunch Studios"],
    publishers: ["Facepunch Studios"],
    header_image_url: null,
    review_score: 0.85,
    critic_score: 0.69,
    steam_appid: 252490,
    available_platforms: ["steam"],
    purchase_links: { steam: "https://store.steampowered.com/app/252490" },
    owned_on: ["steam"],
  },
  [FIXTURE_FIREWATCH_ID]: {
    game_id: FIXTURE_FIREWATCH_ID,
    title: "Firewatch",
    description:
      "A single-player first-person mystery set in the Wyoming wilderness, in the summer of 1989.",
    genres: ["Adventure"],
    tags: [],
    release_date: "2016-02-09",
    developers: ["Campo Santo"],
    publishers: [],
    header_image_url: null,
    review_score: 0.92,
    critic_score: null,
    steam_appid: 383870,
    available_platforms: [],
    purchase_links: {},
    owned_on: ["steam"],
  },
};

export function fixtureGetGame(gameId: string): GameDetail {
  const game = FIXTURE_GAMES_DETAIL[gameId];
  if (!game) {
    throw new ApiError(
      `GET /api/games/${gameId} failed`,
      404,
      null,
      "game_not_found",
      "We couldn't find that game in the catalogue.",
    );
  }
  return game;
}

/** GET /api/history: one past search, built from the recommend fixture (TM11-77). */
export function fixtureGetHistory(
  limit = 20,
  cursor?: string | null,
  filters: { q?: string } = {},
): HistoryResponse {
  const past = fixtureRecommend("a chill game I can play while listening to a podcast");
  const entry = {
    query_id: past.query_id,
    query: past.query,
    created_at: "2026-11-03T15:00:00Z",
    recommendations: past.recommendations.map(({ rank, game_id, title, reason, steam_appid }) => ({
      rank,
      game_id,
      title,
      reason,
      steam_appid,
      generated_at: "2026-11-03T15:00:00Z",
    })),
  };
  // One canned search, so there is never an older page (TM11-85). The text filter
  // applies (TM11-87); the canned search's date is fixed, so dates aren't simulated.
  const matches = !filters.q || entry.query.toLowerCase().includes(filters.q.toLowerCase());
  return { items: cursor || !matches ? [] : [entry].slice(0, limit), next_cursor: null };
}

// Feedback stored this session, keyed `${query_id}:${rank}`, so fixture mode keeps the
// API's rule: one per recommendation, and the first wins (TM11-83).
const fixtureFeedbackStore = new Map<string, FeedbackResponse>();

export function fixtureFeedback(body: FeedbackRequest): FeedbackResponse {
  const key = `${body.query_id}:${body.rank}`;
  const first = fixtureFeedbackStore.get(key);
  if (first) return { ...first, duplicate: true };
  const stored: FeedbackResponse = {
    query_id: body.query_id,
    rank: body.rank,
    feedback_type: body.feedback_type ?? (body.vote === "down" ? "NOT_INTERESTED" : null),
    comment: body.comment?.trim() || null,
    created_at: new Date().toISOString(),
    duplicate: false,
  };
  fixtureFeedbackStore.set(key, stored);
  console.info("[fixtures] feedback recorded", stored);
  return stored;
}

/** Forget fixture feedback (tests). */
export function clearFixtureFeedback(): void {
  fixtureFeedbackStore.clear();
}

export function fixtureSyncLibrary(steamId: string): LibrarySyncResponse {
  // Deterministic count derived from the id so the UI shows something plausible.
  const synced = 12 + (steamId.length % 7);
  markFixtureImported();
  return { synced, source: "seed", total: synced, failed: [] };
}

// ── Fixture library (TM11-50) ──
//
// Empty until a fixture import has run, like a real account before Steam is
// linked, so both the empty state and the imported list can be seen without an
// API. Titles and playtimes are the ones in the recorded Steam fixture
// (api/tests/fixtures/steam/owned_games.json).
//
// NEXT_PUBLIC_FIXTURE_LIBRARY_SIZE pads the list with generated titles, to try
// the library view at 1000+ games by hand.
const IMPORTED_KEY = "gamegpt.fixture.imported";

const FIXTURE_LIBRARY: LibraryItem[] = [
  {
    game_id: FIXTURE_RUST_ID,
    title: "Rust",
    steam_appid: 252490,
    platform: "steam",
    playtime_minutes: 129351,
  },
  { title: "Counter-Strike 2", steam_appid: 730, platform: "steam", playtime_minutes: 72815 },
  {
    title: "The Witcher 3: Wild Hunt \u2014 Remastered",
    steam_appid: 292030,
    platform: "steam",
    playtime_minutes: 13136,
  },
  { title: "Forza Horizon 5", steam_appid: 1551360, platform: "steam", playtime_minutes: 4577 },
  { title: "Rocket League", steam_appid: 252950, platform: "steam", playtime_minutes: 4559 },
  {
    game_id: FIXTURE_FIREWATCH_ID,
    title: "Firewatch",
    steam_appid: 383870,
    platform: "steam",
    playtime_minutes: 679,
  },
  { title: "Balatro", steam_appid: 2379780, platform: "steam", playtime_minutes: 671 },
  { title: "Papers, Please", steam_appid: 239030, platform: "steam", playtime_minutes: 139 },
  { title: "Wallpaper Engine", steam_appid: 431960, platform: "steam", playtime_minutes: 0 },
  {
    title: "HITMAN World of Assassination",
    steam_appid: 1659040,
    platform: "steam",
    playtime_minutes: 0,
  },
];

function markFixtureImported(): void {
  try {
    sessionStorage.setItem(IMPORTED_KEY, "1");
  } catch {
    // No storage (private mode, SSR): the list just stays empty on reload.
  }
}

function fixtureImported(): boolean {
  try {
    return sessionStorage.getItem(IMPORTED_KEY) === "1";
  } catch {
    return false;
  }
}

export function fixtureGetLibrary(): LibraryResponse {
  if (!fixtureImported()) return { items: [...fixtureManual] };
  const size = Number(process.env.NEXT_PUBLIC_FIXTURE_LIBRARY_SIZE) || 0;
  const padding: LibraryItem[] = [];
  for (let i = FIXTURE_LIBRARY.length; i < size; i++) {
    padding.push({
      title: `Fixture Game ${String(i + 1).padStart(4, "0")}`,
      steam_appid: 9_000_000 + i,
      platform: "steam",
      playtime_minutes: (i * 37) % 600,
    });
  }
  return { items: [...FIXTURE_LIBRARY, ...padding, ...fixtureManual] };
}

/** Disconnect (TM11-61): the imported list is all Steam, so Steam empties it until a re-import. */
export function fixtureRemovePlatformGames(platform: LinkedPlatform): PlatformGamesRemoved {
  let removed = 0;
  if (platform === "steam" && fixtureImported()) {
    removed = FIXTURE_LIBRARY.length;
    try {
      sessionStorage.removeItem(IMPORTED_KEY);
    } catch {
      // No storage: there was no imported list to clear either.
    }
  }
  for (let i = fixtureManual.length - 1; i >= 0; i--) {
    if (fixtureManual[i].platform === platform) {
      fixtureManual.splice(i, 1);
      removed += 1;
    }
  }
  return { platform, removed };
}

// Fixture-mode import job (TM11-49): advances one chunk per poll and includes one
// per-title failure, so the progress bar and the failure list can be seen without an API.
const FIXTURE_TOTAL = 48;
const FIXTURE_CHUNK = 12;
const fixtureJobs = new Map<string, LibrarySyncJob>();

export function fixtureStartSync(steamId: string): LibrarySyncJob {
  const job: LibrarySyncJob = {
    job_id: `fixture-${steamId}-${Date.now()}`,
    state: "fetching",
    total: 0,
    processed: 0,
    synced: 0,
    failed: [],
    source: "seed",
    started_at: new Date().toISOString(),
  };
  fixtureJobs.set(job.job_id, job);
  return { ...job };
}

export function fixtureGetSyncJob(jobId: string): LibrarySyncJob {
  const job = fixtureJobs.get(jobId);
  // Same as the API: a job it doesn't know is a 404, which runLibrarySync stops on.
  if (!job) throw new ApiError("fixture poll failed", 404, null, "job_not_found", "No such sync job.");
  if (job.state === "fetching") {
    Object.assign(job, { state: "importing", total: FIXTURE_TOTAL });
  } else if (job.state === "importing") {
    const processed = Math.min(FIXTURE_TOTAL, (job.processed ?? 0) + FIXTURE_CHUNK);
    const failed =
      processed >= 24
        ? [{ steam_appid: 999999999, title: "Delisted Demo", reason: "invalid appid" }]
        : [];
    Object.assign(job, { processed, failed, synced: processed - failed.length });
    if (processed === FIXTURE_TOTAL) {
      Object.assign(job, { state: "succeeded", finished_at: new Date().toISOString() });
      markFixtureImported();
    }
  }
  return { ...job, failed: [...(job.failed ?? [])] };
}

// ── Fixture CSV upload (TM11-55) ──
//
// A rough stand-in so the review screen can be tried without an API: titles in
// FIXTURE_CSV_CATALOGUE match, everything else is unmatched. The real parsing,
// limits and matching live in api/services/library_csv.py and csv_import.py.
const FIXTURE_CSV_CATALOGUE = ["Hades", "Celeste", "Hollow Knight", "Halo Infinite"];

export function fixturePreviewCsv(platform: CsvPlatform, csvText: string): CsvPreviewResponse {
  const lines = csvText.split(/\r?\n/);
  if (lines[0]?.trim().toLowerCase() !== "title") {
    throw new ApiError("fixture preview failed", 422, null, "missing_title_column",
      'The first row must be a header with a "title" column, separated by commas.');
  }
  const rows: CsvRowResult[] = [];
  lines.slice(1).forEach((line, i) => {
    const title = line.trim();
    if (!title) {
      return;
    }
    const known = FIXTURE_CSV_CATALOGUE.find((t) => t.toLowerCase() === title.toLowerCase());
    rows.push({
      row_number: i + 2,
      title,
      status: known ? "matched" : "unmatched",
      game_id: known ? `00000000-0000-4000-8000-00000000000${rows.length % 10}` : null,
      game_title: known ?? null,
      message: known ? null : "No game found with this title. Saved for review.",
    });
  });
  const matched = rows.filter((r) => r.status === "matched").length;
  return { platform, rows, matched, needs_review: rows.length - matched, skipped: 0 };
}

export function fixtureCommitCsv(
  platform: CsvPlatform,
  csvText: string,
  excludedRows: number[],
): CsvCommitResponse {
  const kept = fixturePreviewCsv(platform, csvText).rows.filter(
    (r) => !excludedRows.includes(r.row_number),
  );
  const added = kept.filter((r) => r.status === "matched").length;
  return {
    added,
    needs_review: kept.length - added,
    skipped: excludedRows.length,
    import_id: null,
  };
}

// ── Fixture manual title entry (TM11-54) ──
//
// A small catalogue to search, and an in-memory list of what was added, so the
// Add game dialog works end to end without an API. Adding the same game twice
// on one platform answers 409 like the real route. The list is per page load.
const FIXTURE_GAMES = [
  "Hades", "Hades II", "Hollow Knight", "Celeste", "Elden Ring", "Stardew Valley",
  "Halo Infinite", "Forza Horizon 5", "Fortnite", "Rocket League", "Alan Wake 2",
  "Baldur's Gate 3", "Slay the Spire", "Disco Elysium",
].map((title, i) => ({
  game_id: `00000000-0000-4000-9000-${String(i + 1).padStart(12, "0")}`,
  title,
  steam_appid: null,
}));

const fixtureManual: LibraryItem[] = [];

export function fixtureSearchGames(query: string, limit = 8): GameSearchResponse {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return { items: [] };
  const hits = FIXTURE_GAMES.filter((g) => g.title.toLowerCase().includes(q));
  // Same order as the API: prefix matches first, then shorter titles.
  hits.sort(
    (a, b) =>
      Number(b.title.toLowerCase().startsWith(q)) - Number(a.title.toLowerCase().startsWith(q)) ||
      a.title.length - b.title.length,
  );
  return { items: hits.slice(0, limit) };
}

export function fixtureAddManualGame(platform: ManualPlatform, gameId: string): ManualAddResponse {
  const game = FIXTURE_GAMES.find((g) => g.game_id === gameId);
  if (!game) {
    throw new ApiError("fixture add failed", 404, null, "game_not_found",
      "That game isn't in the catalogue. Pick one from the suggestions.");
  }
  if (fixtureManual.some((g) => g.game_id === gameId && g.platform === platform)) {
    throw new ApiError("fixture add failed", 409, null, "already_owned",
      "That game is already in your library on this platform.");
  }
  fixtureManual.push({ game_id: gameId, title: game.title, platform, playtime_minutes: 0 });
  return { game_id: gameId, title: game.title, platform, import_method: "MANUAL" };
}
