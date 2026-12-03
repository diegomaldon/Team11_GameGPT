# TM11-96 final bug bash and triage

Week 15's bug bash. Each team member runs the critical demo path, files what they
find here, and each finding is triaged as **fix now** (before the presentation) or
**known issue** (documented in the final report and left). The known issues for the
report are at the end, ready to paste into `docs/FINAL_REPORT.md`.

- [How to run it](#how-to-run-it)
- [Who ran it](#who-ran-it)
- [Findings and triage](#findings-and-triage)
- [Known issues for the final report](#known-issues-for-the-final-report)

## How to run it

Run both parts, then add your row to [Who ran it](#who-ran-it) and anything new to
[Findings](#findings-and-triage), even if you aren't sure it's a bug.

**1. The automated path.** One of these, on a local seeded database (RUNBOOK
[Full local setup](../../docs/RUNBOOK.md#full-local-setup)):
- `cd web && npm run demo:record` (TM11-94, [DEMO_SCRIPT.md](../../docs/DEMO_SCRIPT.md#re-recording-the-fallback-video)):
  sign in, library, search, detail, feedback, History, in a real browser on the real API
- the TM11-89 critical-path E2E, once #86 merges (`docs/E2E.md`)

**2. The path by hand, on the deployed app** (the Vercel URL), as the demo account or
your own:

| # | Do | Check |
|---|---|---|
| 1 | Register a new account. Leave the display name empty | You land on Discover. The header shows your name or email, never someone else's |
| 2 | Sign out, then sign in with Google | You're back on Discover with your Google name |
| 3 | Settings → link Steam, or import a CSV | The library fills in and says when it last synced |
| 4 | Search for something you'd play, then for a game you own | 3 picks, each with a reason. Nothing you own is recommended |
| 5 | Open a pick's details | Score, platforms, tags, why it fits, and working store links |
| 6 | Mark a pick Not interested, then run the same search again | Saved. On the second search that game is gone (needs TM11-86) |
| 7 | History | The searches are there, newest first, and their games open |
| 8 | Repeat 4 and 7 at 375 px wide (phone, or dev tools) | Nothing is cut off and there's no sideways scroll |
| 9 | Refresh on each page, and leave a tab open for over an hour, then use it | Still signed in, no errors |

## Who ran it

| Team member | Date | Automated path | By hand, deployed | New findings |
|---|---|---|---|---|
| Maceo Morgan | 2026-12-03 | `demo:record`: passed 3 takes in a row on a freshly reset account | not yet: to do on the deployed app before the presentation | B1–B3, B8, B9 |
| Diego Maldonado | | | | |
| Fred Joseph | | | | |
| Noah Merhai | | | | |

## Findings and triage

Found in the run above, plus this sprint's PR reviews, which are where most of the
week-15 bugs were caught. **Fix now** means it is fixed in the named PR, which has to
merge before the presentation. **Known issue** means it is documented and left.

| ID | Finding | Where | Found by | Triage | Fix / ticket | Status |
|---|---|---|---|---|---|---|
| B1 | A user who registers without a display name sees the mock name "Alex Rivera" in the header, next to their own email | `web/components/AppShell.tsx` | Maceo, demo recording | **Fix now** | this PR: the header falls back to the email's local part (`lib/auth/displayName.ts`, 5 tests) | fixed here |
| B2 | A game marked Not interested comes back on the next identical search (Rust, twice, in the recording's History) | `main`, before TM11-86 | Maceo, demo recording; Noah on #84 | **Fix now** | TM11-86, #84 (approved) | merge #84 |
| B3 | Once the feedback read fails, recommend can serve a cached answer from before the feedback, bringing a rejected game back | `api/routers/recommend.py` on #84 | Diego, #84 review | **Fix now** | TM11-86, #84: skip the cache when the profile read fails | to do on #84 |
| B4 | After a failed first JWKS fetch, every valid token gets 401 for 60 s, and the web tells signed-in users their session ended | `api/auth.py:95` on #83 | Maceo, #83 review | **Fix now** | TM11-131, #83 | changes requested |
| B5 | Vercel's production build of `main` fails: generated API types missing on a clean clone, and Next 15.1.3 is blocked for CVE-2025-66478 | `web/package.json` | Diego, #89 | **Fix now** | #89 (approved) | merge #89 |
| B6 | At 10 concurrent searches, 1 in 20 fails with a 502: every pipeline step opens its own DB connection, and Supabase's session pooler allows 15 | `api/db/pool.py` | Diego, TM11-90 load test | Known issue | TM11-182 (shared connection pool) | backlog |
| B7 | CSV and Xbox import fail on the local and CI schema: `list_catalogue_games` selects `game_id`, which only the hosted schema has (local calls it `games.id`) | `api/db/repositories.py:457` | Diego, #86 review | Known issue (hosted is fine) | TM11-89, #86, if time allows | open |
| B8 | On the local schema the detail panel shows Platforms and Critic score as "Unavailable", while the card shows a Steam badge | `_GAME_DETAIL_SQL["legacy"]` | Maceo, demo recording | Known issue (local only) | none: the local slice has no such columns | documented |
| B9 | Without an LLM key, ranking is retrieval order with a quoted-query reason, so "a cozy farming game" ranks Rust third | `api/services/llm.py` deterministic ranker | Maceo, demo recording | Known issue | `demo_preflight.py` warns when Render has no LLM key (TM11-94) | mitigated |
| B10 | A Not interested or Already played game is excluded only while it's among the user's newest 200 reactions | `feedback_weighting.PROFILE_LIMIT` | Noah, #84 review | Known issue | reworded in #84's docs | documented |
| B11 | If the session refresh works but the retried request still gets 401 (B4, or a wrong `SUPABASE_URL` on Render), the user stays signed in and only sees "Sign in again" | `web/lib/api/client.ts` on #83 | Noah and Maceo, #83 reviews | Known issue | follow-up after #83 | open |
| B12 | The REQ040 load-test numbers were measured with the offline ranking, so they don't include LLM time | `artifacts/sprint12/tm11-90-load-test.md` | Maceo, #87 review | Known issue | rerun TM11-90 with a key | open |
| B13 | The free Render plan sleeps after ~15 idle minutes, and the first request then takes about a minute | Render | known since TM11-22 | Known issue | `demo_preflight.py` wakes it the morning of (TM11-94) | mitigated |

**Triage rule.** Fix now if the demo path can hit it, or if it's a security or
data-correctness bug and its fix is already in review. Anything else is a known
issue if it has a workaround or only affects local development, load beyond the
demo, or a stretch feature.

## Known issues for the final report

Paste-ready for `docs/FINAL_REPORT.md` (TM11-93). Each one is left on purpose and has
a workaround or a filed fix.

- **Concurrency above about 10 users (REQ040).** Each pipeline step opens its own
  database connection, and Supabase's session pooler allows 15 clients. So 1 search
  in 20 failed at 10 concurrent users. One user, which is how the app is demoed, is
  well inside the 10 s limit. Fix: a shared connection pool (TM11-182).
- **Latency was measured without the LLM.** The TM11-90 numbers used the offline
  ranking, so the LLM call's time isn't in them. The morning-of preflight times one
  real search against the deployed API (TM11-94).
- **Offline ranking quality.** Without an LLM key, or when every provider fails,
  picks come back in retrieval order with a reason that quotes the request. It's a
  designed fallback (TM11-72), but the picks are weaker.
- **Local and hosted schemas differ.** The local and CI database is an older slice:
  no platforms or critic scores (the detail panel shows "Unavailable"), and the games
  key is `id`, not `game_id`, which breaks CSV and Xbox import locally. Hosted is
  unaffected.
- **Feedback exclusion window.** A game marked Not interested or Already played is
  excluded while it's among the user's newest 200 reactions.
- **Session edge case.** If a refreshed session is still refused by the API, the user
  is told to sign in again, but isn't signed out automatically.
- **Render cold start.** The free plan sleeps after about 15 idle minutes and takes
  about a minute to wake.
