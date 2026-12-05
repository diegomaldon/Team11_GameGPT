# GameGPT — SysML/UML models, as built (TM11-92)

The CIS453 models (use case diagram, structure diagram and requirement cards) reconciled
with what the team built, checked against `main` on 2026-12-03. Each section shows the
as-built diagram, then lists what changed from the CIS453 version and why.

## Contents
- [Files](#files)
- [Requirements](#requirements)
- [Re-scoped requirements](#re-scoped-requirements)
- [Use case diagram](#use-case-diagram)
- [Structure diagram](#structure-diagram)
- [Recommendation sequence](#recommendation-sequence)
- [Regenerating the diagrams](#regenerating-the-diagrams)

---

## Files

| File | What it is |
|---|---|
| `docs/models/use-case-as-built.svg` | Use case diagram, as built |
| `docs/models/structure-as-built.svg` | Structure diagram (block definition), as built |
| `docs/models/recommend-sequence.svg` | Sequence diagram for `POST /api/recommend` (new) |
| `docs/models/cis453/*.png` | The CIS453 originals, exported from Visual Paradigm, for comparison |
| `scripts/models/*.py` | The scripts that draw the three SVGs |

The diagrams are drawn in the same Visual Paradigm style as the CIS453 originals (sky-blue
boundaries and packages, pale-blue blocks, a `uc` / `bdd` / `sd` frame tab), so the two
can be compared side by side. What changed is shown the UML way, as a stereotype on the
element: no keyword means as designed in CIS453, **«changed»** is built but changed or
re-scoped, **«new»** was added during the build, **«partial»** is only partly built, and
**«replaced»** is in CIS453 but not built as one element. Notes on the use case diagram
point to the re-scoped requirements.

---

## Requirements

The 20 CIS453 requirement cards (`docs/models/cis453/requirements.png`), checked against
the code. The `REQ` numbers match the Jira labels and the final report's traceability
table.

| ID | Name | As built | Status |
|---|---|---|---|
| REQ001 | Account Creation | Email and password through Supabase Auth (`web/lib/auth/register.ts`) | Met |
| REQ002 | User Creation (third party) | Google sign-in through Supabase OAuth (`web/lib/auth/oauth.ts`) | Met |
| REQ003 | Disconnect Platform Accounts | Clears the platform's games, then deletes the account row (TM11-52, TM11-61) | Met |
| REQ004 | Import Epic Games Library | Add a game by hand or by CSV, for Epic **and Xbox**; catalogue games only | **Re-scoped**, see below |
| REQ005 | Account Deletion & Data Control | `web/app/api/account/delete`: revoke, then `delete_my_account()`, cascade | Met |
| REQ006 | Library Refresh | Library page Refresh: Steam background job, Xbox re-import | Met |
| REQ007 | Automatic Ownership Filtering | `DeduplicationService.filter_owned` before ranking, with refill (TM11-66) | Met |
| REQ008 | Multi-Platform Availability | Stores on each card; stores and "Owned" in the detail panel | Met |
| REQ009 | View Game Details | `GameDetailPanel`: description, genres, tags, platforms, scores | Met |
| REQ010 | Link Steam Account | OpenID link, then owned games with playtime (`SteamClient`) | Met, see note 1 |
| REQ011 | Natural-language search | `QueryParser` + `HybridRetriever` over the catalogue | Met |
| REQ012 | Purchase Links | In the detail panel, from `games.purchase_links` | Met |
| REQ014 | Link Xbox Account | Link by Microsoft sign-in; import the **title history** on request | **Re-scoped**, see below |
| REQ015 | Receive Personalized Recommendations | 3 ranked picks, each with a reason (`LLMService`) | Met |
| REQ016 | Provide Recommendation Feedback | Not interested, Already played, Add to wishlist, optional comment | Met |
| REQ037 | View Past Recommendations | History page with paging, filters and Run again (TM11-84/85/87) | Met |
| REQ038 | Persistent Preferences | Library, history and feedback are stored; feedback tunes retrieval (TM11-86) | Met |
| REQ039 | No Installation Required | Web app on Vercel (https://team11-gamegpt.vercel.app), API on Render (https://gamegpt-api.onrender.com). The free Render plan sleeps after 15 idle minutes | Met |
| REQ040 | Timely Results | p95 3.3 s at 5 users with the offline rank; 1 in 20 fails at 10 (TM11-182) | Partly met |
| REQ041 | Transparent Privacy Policy | Not shared with third parties (TM11-91); policy not shown at registration | Partly met, note 2 |

**Note 1 (REQ010).** The Steam code is complete and tested, but the owned-library writes
use the local schema's columns, so a sync can't yet run end to end against the hosted
database (`docs/steam-library.md`, "Known gap"). The same applies to CSV and Xbox imports.

**Note 2 (REQ041).** The privacy policy and consent screen from Sprint 2 (TM11-28) is
`privacy.html`, a static prototype in the repo root. The Next.js registration page doesn't
show or link it. The data-handling half of REQ041 is met: row-level security on every user
table, verified JWTs on the API (TM11-131), and user data sent only to the documented
model and metadata providers (`docs/security-review.md`).

---

## Re-scoped requirements

### REQ004: Import Epic Games Library

**CIS453:** "Users shall be able to add their Epic Games library by manually entering game
titles or uploading a list of owned games."

**As built:** two ways to add games by hand, for **any platform without a library API**,
which today means Epic and Xbox:

- **Add game** (TM11-54): search the catalogue and add one game on a chosen platform,
  stored with `import_method = MANUAL` (`api/services/manual_import.py`).
- **CSV upload** (TM11-55): preview a CSV of titles, see which matched, then commit
  (`api/services/csv_import.py`). Each run is recorded in `library_imports`.

**Rationale:**

1. **Epic has no public library API**, so manual entry was always the only path for Epic.
   Widening it to "any platform without an API" cost nothing and also covered Xbox while
   its own link was uncertain.
2. **Only catalogue games can be added**, not free text. Ownership filtering (REQ007)
   matches on `game_id`. A free-typed title with no game behind it would sit in the library
   but could never hide a recommendation, which is the reason to import at all.
3. **Steam is excluded** because it has its own import (REQ010). Xbox stays on the list
   even with its own link: a hand-added copy and an imported copy are told apart by
   `import_method` (`api/models/schemas.py`, `ManualPlatform`).

**Known gap:** CSV rows are written without an `import_method`, so they get the column's
default, `OAUTH`, instead of `MANUAL` (`repositories.add_owned_games`).

### REQ014: Link Xbox Account

**CIS453:** "Users shall be able to connect their Microsoft/Xbox account so that their full
library of owned games is automatically imported." The structure diagram had an
`XboxLiveAPI` block with `getOwnedGames()` and `authenticateOAuth()`.

**As built:**

- **Linking** (TM11-53, ADR 0001): Microsoft identity platform OAuth with PKCE, then Xbox
  Live and XSTS tokens, which give a verified XUID and gamertag. The link is stored in
  `platform_accounts` as `XBOX`, `OAUTH`.
- **Import** (TM11-56): the account's **title history** (games it has played), read from
  Xbox titlehub, matched to the catalogue and written idempotently
  (`api/services/xbox_import.py`).
- **Not automatic:** each import is started by the user and signs in to Microsoft again.
  No token is stored (`docs/adr/0001-xbox-account-linking.md`).
- **Not verified live:** the round trip needs an Azure app registration and a real Xbox
  account, which the team never had. It is covered by tests with faked responses
  (`docs/auth-xbox.md`).

**Rationale:**

1. **Microsoft has no "owned games" API for an app like ours.** The supported Xbox
   Services API needs a published or partner title (ADR 0001, option C). Title history is
   the closest list we can read. It misses a game bought but never played, and includes a
   Game Pass game the user tried.
2. **No stored tokens.** Keeping a refresh token would have meant storing a long-lived
   credential in `platform_accounts.access_token`, which is plaintext (security review F5).
   Signing in again for each import avoids holding one, at the cost of no background sync.
3. **OpenXBL was rejected**: a third party would hold users' Xbox sessions (ADR 0001,
   option B).

---

## Use case diagram

![Use case diagram, as built](models/use-case-as-built.svg)

CIS453 version: `docs/models/cis453/use-case.png`.

**Changed from CIS453:**

| Use case | Change |
|---|---|
| Database (actor) | Now **Supabase** (Auth + Postgres). Steam, Microsoft / Xbox Live and the LLM providers are drawn as actors too, since the system calls each one. |
| Secure Login | Supabase Auth in the web app, and the API verifies its JWT (`api/auth.py`, TM11-131). |
| Import Epic Games Library | Now **Add Games Manually or by CSV**, for Epic and Xbox (REQ004). It no longer includes Refresh Linked Libraries: hand-added games aren't refreshed. |
| Link Xbox Account | Linking only. Importing is a separate step, **Import Xbox Title History** (new), started by the user (REQ014). |
| Refresh Linked Libraries | Steam runs a background job; Xbox goes through Import Xbox Title History. |
| Access Purchase Links | Was its own use case off the User. Now part of View Game Details, which includes it. |
| View Game Details | Also reached from View Past Recommendations, not only from new results. |
| Review Privacy Policy | Partly built (REQ041, note 2). |

**Added:** Import Xbox Title History, and Filter & Re-run Past Searches (TM11-85, TM11-87).

**Moved to a note:** Secure Data Handling, No Third-Party Data Sharing, Receive Results in
<10s, Use Intuitive Interface, Access Platform via Web Browser and Persist Preferences
Across Sessions. They are quality requirements, not things a user does, so the as-built
diagram lists them in a note with their status instead of drawing them as use cases.

---

## Structure diagram

![Structure diagram, as built](models/structure-as-built.svg)

CIS453 version: `docs/models/cis453/structure.png`. The six service blocks that
`docs/ARCHITECTURE.md` maps to code keep their names.

**CIS453 blocks, as built:**

| CIS453 block | As built |
|---|---|
| AuthService (`registerWithEmail`, `registerWithOAuth`, `authenticate`, `refreshSession`) | Not built as one block. Supabase Auth in the web does registration, sign-in and sessions; `TokenVerifier` in `api/auth.py` authenticates API calls. |
| LibrarySyncService (`syncSteamLibrary`, `syncXboxLibrary`, `importEpicLibrary`, scheduled sync) | Steam only, through `SteamClient`, as a background job the user starts. Xbox moved to `XboxImportService`, Epic to `ManualImportService` and `CsvImportService`. No scheduled sync. |
| RAGPipeline (`embedQuery`, `retrieveCandidates`, `generateRecommendations`) | As designed, with parsing, hybrid retrieval and an ownership refill added (see the sequence). |
| EmbeddingService (`embedText`, `modelName`) | As designed: local `all-MiniLM-L6-v2`, 384 dimensions. |
| VectorStore (`upsertEmbedding`, `querySimilar`) | `top_k` over `game_embeddings` with an HNSW index. Writing embeddings moved to the batch `EmbeddingPipeline`. |
| LLMService (`generateCompletion`, `modelName`) | `rank_outcome`: Gemini, then Anthropic, then a deterministic ranking, with a guard against picks that aren't candidates. |
| DeduplicationService (`filterOwnedGames`, `checkOwnership`) | As designed, plus `owned_platforms` for the "Owned" badges. |
| SupabaseDB | Postgres + pgvector with row-level security, in two schema shapes (hosted migrations and the local `0001_init.sql`). |
| SteamWebAPI (`getOwnedGames`, `authenticateOpenID`) | As designed. |
| XboxLiveAPI (`getOwnedGames`, `authenticateOAuth`) | OAuth + XSTS sign-in and titlehub title history; there is no owned-games call (REQ014). |

**Added blocks:** QueryParser, HybridRetriever, FeedbackWeighting, ResponseCache,
QueryHistory, TokenVerifier, SemanticSearchService, SteamClient, TitleMatcher,
ManualImportService, CsvImportService and XboxImportService in the API; a new Web package
for the Next.js route handlers (Supabase auth client, Steam OpenID, Xbox, account
deletion); and SupabaseAuth, LLMProviders and MetadataAPIs in Infrastructure.

**Enumerations:** all four are unchanged (`supabase/migrations/20260915120100_create_enums.sql`).
The web lists PlayStation as a platform, but it has no `PlatformType` value and can't be
stored. CSV rows default to `ImportMethod.OAUTH` (REQ004, known gap).

**Core domain, attribute differences:**

| Block | Difference |
|---|---|
| User | No `passwordHash`: Supabase Auth holds credentials. `getGamingDNA()` wasn't built; the closest is the FeedbackWeighting profile. Display name also lives in the new `UserProfile`. |
| PlatformAccount | `accessToken` exists but is never written, since no tokens are stored. |
| OwnedGame | `achievementProgress` exists but is never written. Each row belongs to a PlatformAccount. |
| Game | `embedding` moved to the new `GameEmbedding` table (one row per game and model). `availablePlatforms` is a `PlatformType[]`, `purchaseLinks` is jsonb. |
| Query | `embedding` exists but is never written. |
| RecommendationFeedback | Added `comment` (up to 500 characters); one per user per result. |

**Added tables:** UserProfile, GameEmbedding, LibraryImport and UnmatchedImportTitle (import
runs and the titles that didn't match), and CatalogueRefreshRun (the weekly catalogue
refresh).

---

## Recommendation sequence

![Recommendation sequence, as built](models/recommend-sequence.svg)

New in TM11-92. `POST /api/recommend` on `main`, in order:

1. **Request:** Discover calls `recommend(query)` with the Supabase token and a 45 s
   timeout (`web/lib/api/client.ts`). `TokenVerifier` resolves the user or returns 401.
2. **Reads in parallel:** the library fingerprint (`DeduplicationService`) and the feedback
   profile (`FeedbackWeighting.load_profile`). Both fail soft.
3. **Cache:** a hit on user, query, library and feedback returns a copy straight away
   (`ResponseCache`, 10 minutes).
4. **On a miss, `RAGPipeline.recommend_outcome`,** one timed stage at a time:
   1. `parse`: `QueryParser` reads genres, moods, platforms and reference titles.
   2. `embed`: `EmbeddingService` makes a 384-dimension vector.
   3. `retrieve`: `HybridRetriever` runs a semantic and a filtered search concurrently,
      merges and scores them, and applies the feedback profile.
   4. `filter`: `DeduplicationService.filter_owned` drops owned games. With fewer than 3
      left it retrieves 100 more and filters only the new ones. With none left it returns
      the `all_owned` notice and skips the LLM.
   5. `rank`: `LLMService` asks Gemini, then Anthropic, within a shared 7.5 s, and falls
      back to a deterministic order. A guard drops any pick that wasn't a candidate.
5. **Response:** the outcome is cached (unless ranking was degraded) and returned with a
   `Server-Timing` header for the five stages.
6. **After the response:** a background task saves the query and its results in one
   transaction (`QueryHistory`), for the History page.
7. **Detail data:** the page shows three cards and prefetches each game's detail
   (`GET /api/games/{id}`), which adds the "Owned" platforms and purchase links.

---

## Regenerating the diagrams

The SVGs are drawn by small Python scripts with no dependencies. After changing one, run
it from the repo root and commit the SVG it writes:

```bash
python scripts/models/use_case.py docs/models/use-case-as-built.svg
python scripts/models/structure.py docs/models/structure-as-built.svg
python scripts/models/sequence.py docs/models/recommend-sequence.svg
```
