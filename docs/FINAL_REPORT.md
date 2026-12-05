# GameGPT final report (TM11-93)

CIS454 Team 11: Diego Maldonado, Fred Joseph, Maceo Morgan, Noah Merhai.

GameGPT recommends games a player doesn't own yet. The player links Steam or Xbox, or
imports a library by hand or by CSV, then describes what they want in plain words
("a cozy farming game to play with friends"). The app answers with three ranked picks,
each with a reason, where to buy it, and a way to give feedback.

Every number below comes from Jira (project TM11) or the repo on 2026-12-03, the day
before the presentation. Sprint 12's row is a snapshot from Dec 4: the only items still
open were this report, the poster (TM11-95) and the Adapter pattern homework story
(TM11-184, added to the sprint on Dec 3).

## Contents

- [Architecture](#architecture)
- [Requirement traceability](#requirement-traceability)
- [Sprint metrics](#sprint-metrics)
- [Known issues](#known-issues)
- [Lessons learned](#lessons-learned)
- [Member sections](#member-sections)
- [Team review](#team-review)

**The full report for submission** is the CIS454 template version,
[final-report/GameGPT_Final_Report.pdf](final-report/GameGPT_Final_Report.pdf)
([.docx](final-report/GameGPT_Final_Report.docx)). It has the rubric's sections (analysis
and design, story metrics, hours, and each member's object-oriented programming, coding
standards and unit testing evidence), plus everything in this page.

## Architecture

The full design is in [ARCHITECTURE.md](ARCHITECTURE.md), and the SysML and UML models
updated to what was built are in [MODELS.md](MODELS.md). In short:

- **Web:** Next.js (App Router) and Tailwind in `web/`. Supabase Auth handles sign-in
  (email and Google), and the browser sends the access token to the API.
- **API:** FastAPI in `api/`. Each block in the CIS453 SysML structure diagram is one
  service class with the same name: `EmbeddingService`, `VectorStore`, `LLMService`,
  `DeduplicationService`, `RAGPipeline` and `LibrarySyncService`.
- **Data:** Supabase Postgres with pgvector. Row-level security covers every
  user-scoped table, and the catalogue holds one embedding per game.
- **Recommend path:** parse the query, embed it with a local Hugging Face model,
  retrieve similar games (vector plus metadata), drop the games the user owns, then
  have the LLM (Gemini, then Claude, then a deterministic fallback) rank three and
  explain each one. Each stage is timed and sent back as a `Server-Timing` header.
- **Delivery:** GitHub Actions runs lint, typecheck, unit tests, API tests,
  seeded-database tests and a coverage gate on every PR. `main` needs one
  approval and an up-to-date branch. Every push to `main` deploys the web app to
  Vercel (https://team11-gamegpt.vercel.app) and the API to Render
  (https://gamegpt-api.onrender.com, from `render.yaml`). Setup and the demo reset
  are in [RUNBOOK.md](RUNBOOK.md).

## Requirement traceability

Built from the `REQ` part of each Jira label (for example `quality_performance_REQ040`).
A story can trace to more than one requirement. Sprint EC was the extra-credit sprint
between 11 and 12.

| Requirement | What it asks for | Stories (sprint) | Status |
|---|---|---|---|
| REQ001 | Email and password account, kept signed in | TM11-24 (S1), TM11-27 (S2) | Met |
| REQ002 | Google sign-in | TM11-26 (S2), TM11-27 (S2) | Met |
| REQ003 | Manage and disconnect linked platforms | TM11-52 (S5), TM11-61 (S8) | Met |
| REQ004 | Manual and CSV library import | TM11-54 (S5), TM11-55 (S5) | Re-scoped: add a catalogue game by hand or by CSV, for Epic and Xbox ([MODELS.md](MODELS.md#req004-import-epic-games-library)) |
| REQ005 | Delete the account and all its data | TM11-31 (S3) | Met |
| REQ006 | Import progress and library refresh | TM11-49 (S4), TM11-60 (S8) | Met |
| REQ007 | Never recommend a game the user owns | TM11-48 (S4), TM11-57 (S7), TM11-58 (S7), TM11-59 (S7), TM11-66 (S9) | Met |
| REQ008 | Platform availability and ownership badges | TM11-36 (S3), TM11-58 (S7), TM11-80 (EC) | Met |
| REQ009 | Game detail view | TM11-78 (S11), TM11-79 (EC) | Met |
| REQ010 | Steam account link and library sync | TM11-44 (S3), TM11-45 (S3), TM11-46 (S4), TM11-47 (S4), TM11-48 (S4), TM11-50 (S4) | Met; the sync can't yet write to the hosted database ([Known issues](#known-issues)) |
| REQ011 | Natural-language search over the catalogue | TM11-34 (S3), TM11-38 (S6), TM11-42 (S7), TM11-62 (S8), TM11-65 (S9), TM11-74 (S10) | Met |
| REQ012 | Where-to-buy links | TM11-37 (S4), TM11-81 (EC) | Met |
| REQ014 | Xbox account link and library import | TM11-50 (S4), TM11-53 (S5), TM11-56 (S6) | Re-scoped: links by Microsoft sign-in and imports the title history on request, since Microsoft has no owned-games API for us; never tried with a live Xbox account ([MODELS.md](MODELS.md#req014-link-xbox-account)) |
| REQ015 | 3 to 5 ranked picks, each explained | TM11-65 (S9), TM11-69 (S10), TM11-70 (S10), TM11-71 (S10), TM11-75 (S11) | Met |
| REQ016 | Feedback on a recommendation | TM11-82 (EC), TM11-83 (EC) | Met |
| REQ037 | Profile and past recommendations | TM11-29 (S2), TM11-64 (S8), TM11-84 (EC), TM11-85 (S12), TM11-87 (S12) | Met |
| REQ038 | Store queries, results and feedback for reuse | TM11-17 (S1), TM11-64 (S8), TM11-86 (S12) | Met |
| REQ039 | Deployed, responsive web app | TM11-19 (S1), TM11-23 (S1), TM11-25 (S2) | Met: web app on Vercel, API on Render, responsive (TM11-25, `web/e2e/responsive.spec.ts`). The free Render plan sleeps after 15 idle minutes |
| REQ040 | A recommendation within 10 seconds | TM11-68 (S9), TM11-72 (S11), TM11-73 (S11), TM11-77 (S11), TM11-90 (S12), TM11-182 (backlog) *to do* | Met at 1 and 5 users with the offline rank (p95 3.3 s); a real LLM rank adds its own time. At 10 users, 1 request in 20 fails: TM11-182 |
| REQ041 | Security and privacy of user data | TM11-11 (S1), TM11-28 (S2), TM11-30 (S2), TM11-91 (S12), TM11-131 (S12) | Partly met: the API verifies Supabase tokens (TM11-131), and F1 (database grants) and F2 (three missing migrations) from the [security review](security-review.md) are applied on hosted. The Sprint 2 privacy policy is still a static page that registration doesn't show ([MODELS.md](MODELS.md), note 2) |

Requirement numbers missing from this table have no labelled stories in Jira.

## Sprint metrics

Points are story-point estimates on stories and tasks (report subtasks carry none). Items
and points include the sprint report and midterm stories, which carry points. The one
rollover, TM11-133, is the Sprint 6 Report story, not product work.

| Sprint | Items | Points committed | Points done | Rolled over | Hours logged |
|---|---|---|---|---|---|
| 1 | 9 | 32 | 32 | 0 | 18.5 |
| 2 | 9 | 29 | 29 | 0 | 29.0 |
| 3 | 7 | 27 | 27 | 0 | 25.4 |
| 4 | 8 | 27 | 27 | 0 | 23.3 |
| 5 | 8 | 27 | 26 | 1 (TM11-133, 1 pt) | 34.5 |
| 6 | 11 | 29 | 29 | 0 | 29.5 |
| 7 | 7 | 25 | 25 | 0 | 28.5 |
| 8 | 7 | 26 | 26 | 0 | 44.8 |
| 9 | 6 | 25 | 25 | 0 | 24.5 |
| 10 | 6 | 21 | 21 | 0 | 24.8 |
| 11 | 8 | 24 | 24 | 0 | 32.5 |
| EC | 7 | 22 | 22 | 0 | 24.0 |
| 12 | 20 | 70 | 59 (Dec 4) | none | 66.8 (Dec 4) |

- **Velocity:** 313 points done over Sprints 1 to 11 and EC, an average of 26 per sprint.
  Sprint 12 was a 70-point push before the presentation, and 59 were done by Dec 4.
  The velocity chart and the two biggest estimation misses are in
  [RETROSPECTIVE.md](RETROSPECTIVE.md).
- **Predictability:** every sprint before 12 finished what it committed, except the
  1-point Sprint 6 Report story, which moved from Sprint 5 to 6.
- **Hours:** 339.2 hours logged in Jira over Sprints 1 to 11 and EC, an average of 28.3
  per sprint, and 66.8 in Sprint 12 (counted Dec 4). Here a worklog counts in the sprint
  of the issue it's on. The template report counts it in the sprint its start date falls
  in, so its per-sprint hours differ a little; the totals agree to within 0.6 hours.

  | Member | Sprints 1–11 and EC | Sprint 12 | Total |
  |---|---|---|---|
  | Diego Maldonado | 77.5 | 24.9 | 102.4 |
  | Fred Joseph | 95.0 | 13.2 | 108.2 |
  | Maceo Morgan | 70.8 | 11.2 | 82.0 |
  | Noah Merhai | 95.9 | 17.5 | 113.4 |
  | **Team** | **339.2** | **66.8** | **406.0** |

- **Delivery:** 92 merged pull requests before this report, and 364 commits on `main`.
- **Tests:** CI on `main` runs 1,363 API tests (1,279 offline and 84 against a seeded
  Postgres), 794 web unit tests and the Playwright end-to-end suite. It fails a PR when
  API coverage drops under 90% (92.9% on `main`) or when the PR's new code is under 80%
  covered (TM11-98).
- **Latency (REQ040):** in the TM11-90 load test, with the offline rank, p95 end to
  end was 3.2 s at 1 user and 3.3 s at 5. At 10 users, 1 request in 20 failed on
  database connections
  ([OBSERVABILITY.md](OBSERVABILITY.md#load-test--tm11-90)).

## Known issues

From the TM11-96 bug bash ([triage](../artifacts/sprint12/tm11-96-bug-bash.md)). Each
one is left on purpose and has a workaround or a filed fix.

- **Library writes on the hosted database.** Steam sync, CSV upload, Add game and Xbox
  import write `owned_games` with the local schema's columns, which the hosted table
  doesn't have, so they fail there ([steam-library.md](steam-library.md), "Known gap").
  The demo account's library is loaded by `scripts/seed_demo.py --hosted` instead.
- **Concurrency above about 10 users (REQ040).** Each pipeline step opens its own
  database connection, and Supabase's session pooler allows 15 clients. So 1 search
  in 20 failed at 10 concurrent users. One user is well inside the 10 s limit. Fix: a
  shared connection pool (TM11-182).
- **Latency was measured without the LLM.** The TM11-90 numbers used the offline
  ranking, so the LLM call's time isn't in them. `scripts/demo_preflight.py` times one
  real search against the deployed API.
- **Offline ranking quality.** Without an LLM key, or when every provider fails,
  picks come back in retrieval order with a reason that quotes the request. It's a
  designed fallback (TM11-72), but the picks are weaker.
- **Local and hosted schemas differ.** The local and CI database is an older slice
  with no platforms or critic scores, so locally the detail panel shows "Unavailable"
  for both. Hosted is unaffected.
- **Feedback exclusion window.** A game marked Not interested or Already played is
  excluded while it's among the user's newest 200 reactions.
- **Session edge case.** If a refreshed session is still refused by the API, the user
  is told to sign in again, but isn't signed out automatically.
- **Render cold start.** The free plan sleeps after about 15 idle minutes and takes
  about a minute to wake. Open `/api/health` before a demo.

## Lessons learned

These are team-level. Each member's own lessons are in their section.

- **Small tickets with real acceptance criteria made reviews fast.** One ticket, one
  PR, with the ACs checked off in the PR body, let a reviewer answer "is it done?"
  without a meeting.
- **Merging is a queue.** With strict up-to-date checks, every merge sends the other
  open PRs back through CI. Merging four PRs back to back in Sprint 12 meant four
  rounds of branch updates and CI runs. Merging as soon as a PR is approved, not at
  the end of the sprint, keeps that short.
- **Measure under load, not only one request at a time.** TM11-68 timed each stage and
  everything looked fast. Only the load test showed the connection limit.
- **Schedule security debt early.** Every route on `main` acted as one demo user until
  TM11-131 merged on Dec 3, two days before the presentation. The gap was filed in
  Sprint 5 but kept losing to feature work.
- **Keep one schema.** The local and hosted schemas named the games key differently
  (`id` and `game_id`), and that only showed up late, in a review. The same split is
  why library imports still can't write to hosted.

## Member sections

Each member owns and writes their own section.

### Diego Maldonado

**Owned:** CI (TM11-18), email and Google sign-in and sessions (TM11-24, 26, 27),
account deletion (TM11-31), the Steam owned-games client and library view (TM11-46,
50), CSV import (TM11-55), batch embeddings and search filters (TM11-39, 43),
deduplication tests (TM11-59), library refresh (TM11-60), query history (TM11-64),
per-stage latency (TM11-68), the hallucination guard (TM11-71), loading and error
states (TM11-76, 77), ownership badges and purchase links (TM11-80, 81), and in
Sprint 12 JWT verification (TM11-131), the load test (TM11-90) and this report.
Scrum master for Sprint 12.

**Went well:** writing tests first kept the bigger changes safe to merge. TM11-131
touched every user route and merged with the whole suite passing. Pulling the
CIS453 rainy-day scenarios straight into TM11-77 gave the error states copy that
matched the design.

**Would change:** I'd have pushed TM11-131 into an earlier sprint instead of letting
it wait behind features, and I'd have run a load test as soon as recommend worked
end to end, not in the last week.

### Fred Joseph

**Owned:** in Sprint 1, the application shell and routing (TM11-23); in Sprint 2, the
privacy policy screen with registration consent (TM11-28) and the profile dashboard
(TM11-29). Platform availability mapping (TM11-36) and saving linked accounts with their
link state (TM11-45). Matching imported titles to catalogue games (TM11-48) and title
normalisation for cross-platform matching (TM11-57). Manual title entry (TM11-54),
disconnecting a platform and clearing its games (TM11-61), and the per-game embedding
documents (TM11-38). On recommendations: the ownership filter before ranking (TM11-66),
the natural-language search box with example prompts (TM11-74) and the result cards
with explanations (TM11-75). The History page (TM11-84), and in Sprint 12 its paging
(TM11-85), filters and Run again (TM11-87), the accessibility pass on the discovery flow
(TM11-99), the retrospective metrics (TM11-97) and the as-built SysML/UML models
(TM11-92). Also the coding conventions (TM11-115) and the midterm's Documentation and
Wow Factor sections (TM11-141). Scrum master for Sprints 4, 8 and EC.

**Went well:** building title matching once and building it carefully. The matcher and
the normalised ownership key from TM11-48 and TM11-57 ended up under six services: Steam
sync, CSV import, Xbox import, deduplication, the LLM's guard against made-up titles and
the query parser. Filtering owned games before ranking (TM11-66) instead of after meant
the LLM could never pick a game the player owns, and the refill kept three results even
for players with big libraries. Reviews caught real bugs in my work too: a stale list on
the History page after a re-run (TM11-87), fixed with tests before it merged. The
accessibility audit found three problems that the automated scan missed and only showed
up with a keyboard.

**Would change:** I'd re-estimate a story as soon as it grows. TM11-61 and TM11-54 were
both 5 points and took 21 and 16.5 hours, the two biggest overruns in the project, because
each hid work that only showed up once I started. Splitting them on day one would have
shown the real cost in the sprint plan (see [RETROSPECTIVE.md](RETROSPECTIVE.md)). I'd
also have moved the Sprint 2 privacy screen into the Next.js registration flow when the
app shell replaced the static prototypes. It stayed as `privacy.html`, so REQ041 is only
partly met. And I'd check open PRs for overlapping files before starting, which would
have saved the rebases on TM11-85.

### Maceo Morgan

**Owned:** in Sprint 1, the core database schema from the CIS453 structure diagram
(TM11-17) and the metadata prototype (TM11-32); in Sprint 2, row-level security on the
user-scoped tables (TM11-30) and structured logging with error tracking (TM11-20). The
catalogue ingestion job with its validation and run reports (TM11-34, 35). On the
library side: the idempotent owned-games upsert (TM11-47), library sorting, search and
paging (TM11-51), the linked accounts page (TM11-52) and Xbox import (TM11-56). The
test harness and seeded demo data (TM11-88), the API contracts for the frontend
(TM11-21) and the owned-game filter (TM11-58) behind REQ007. On recommendation quality:
the 20-prompt benchmark (TM11-63), the retrieval evaluation against it (TM11-67),
rebuilding the hosted catalogue without RAWG (TM11-159) and the LLM ranking prompt and
response parsing (TM11-69). The UI overhaul (TM11-142) and the game detail panel
(TM11-78). Feedback actions and their storage (TM11-82, 83). In Sprint 12:
feedback-weighted retrieval (TM11-86), the end-to-end test of the demo path (TM11-89),
the demo script and fallback recording (TM11-94) and the final bug bash (TM11-96). Scrum
master for Sprints 2, 6 and 10.

**Went well:** building the seeded demo account early. The TM11-88 harness from Sprint 6
ended up under nearly everything that came after: the seeded-database CI job, the
end-to-end test, the demo recording and the morning-of preflight all start from it.
Fixing the benchmark before tuning anything meant ranking changes were judged against
the same 20 prompts, not against whichever query looked good that day. Reviews earned
their time in the last sprint too. They caught a stale cache that brought rejected games
back, a schema mismatch that broke library import locally, and a Settings page still
showing the mock user, all before the presentation.

**Would change:** I'd write the end-to-end test alongside the seeded data in Sprint 6,
not in the final sprint. Once it really ran an import, it found a bug in
`list_catalogue_games` that had been on `main` since TM11-54, hidden because every
local test reused seeded rows. I'd also keep the local schema in step with the hosted
one, since that gap is what hid it. And I'd get each PR onto `main` as soon as it's
approved: TM11-82's feedback buttons were merged into another feature branch and didn't
reach `main` until I noticed and opened #85, a sprint later.

### Noah Merhai

**Owned:** in Sprint 1, the Supabase dev and prod projects and their secret handling
(TM11-11), the vector-store decision (TM11-14, written up as ADR 0002) and the walking
skeleton, deployed web app and API end to end (TM11-19); in Sprint 2, the responsive layout
with its Playwright checks (TM11-25). The metadata client's rate limiting and retries
(TM11-33) and purchase-link enrichment (TM11-37). On the library side: Steam OpenID linking
(TM11-44), import progress (TM11-49) and Xbox account linking (TM11-53, ADR 0001). The
retrieval pipeline: the vector index and incremental re-embedding (TM11-40, 41),
semantic search (TM11-42), query parsing (TM11-62, 160) and hybrid retrieval (TM11-65).
Ranking quality and resilience: explanation quality (TM11-70, 166), retry and graceful
degradation (TM11-72), the response cache (TM11-73), and detail-panel retries with
page-view logging (TM11-79). In Sprint 12: the coverage gate (TM11-98), the deployment
runbook and demo reset (TM11-22), the scheduled catalogue refresh (TM11-100) and the final
security review (TM11-91), plus the hosted demo-reset guard (TM11-183) that came out of
reviewing #92. I also applied the five pending migrations to the hosted database and checked
them with `verify_rls.py`, and fixed live sign-in, which was redirecting to localhost because
of the Supabase Site URL. Scrum master for Sprints 3, 7 and 11.

**Course-template report:** the CIS454 final report template, filled in with the team's code
evidence, is in [final-report/GameGPT_Final_Report.pdf](final-report/GameGPT_Final_Report.pdf)
([.docx](final-report/GameGPT_Final_Report.docx)).

**Went well:** measuring before tuning. The retrieval benchmark pointed straight at the
query-parser gaps that TM11-160 closed, and per-stage timings told us where the 10-second
budget went. Reviews paid off too: they caught bugs before merge, such as an algorithm
mismatch that returned 500s in the JWT check and rejected games coming back in
feedback weighting. Dry-running the security migration on the hosted database, inside a
transaction that was rolled back, meant tightening the grants couldn't break the app.

**Would change:** I'd run the security review much earlier. The over-broad database grants
had been there since Sprint 1, and the hosted schema was missing three migrations that
nobody noticed until the final review. I'd also fill in each story's acceptance criteria at
planning rather than when opening the PR, and check open PRs for overlapping files before
starting, which would have avoided the rebase on TM11-79.

## Team review

Each member checks the whole report, then adds their name and the date here.

| Team member | Reviewed | Date |
|---|---|---|
| Diego Maldonado | Yes | 2026-12-03 |
| Fred Joseph | Yes | 2026-12-03 |
| Maceo Morgan | Yes | 2026-12-03 |
| Noah Merhai | Yes | 2026-12-04 |
