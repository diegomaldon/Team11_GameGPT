# GameGPT demo script (TM11-94)

The live walkthrough for the final presentation, the checks to run the morning of,
and what to do when something fails on the day. The path is the one TM11-89's
end-to-end test covers: sign in, library, search, a pick's detail, feedback, History.

- [Before the day](#before-the-day)
- [The morning of](#the-morning-of)
- [The walkthrough](#the-walkthrough)
- [If something fails](#if-something-fails)
- [Re-recording the fallback video](#re-recording-the-fallback-video)

## Before the day

- **The demo account exists on hosted Supabase**, and its id is `DEV_USER_ID` in the
  laptop's `.env`, which is what `seed_demo.py` resets. See
  [RUNBOOK.md, Resetting the demo account](RUNBOOK.md#resetting-the-demo-account-tm11-22).
  Render doesn't need `DEV_USER_ID`: since TM11-131 the API verifies the signed-in
  user's token and acts as that user, so sign in to the demo as this account.
- **The presenting laptop can run the stack locally** (RUNBOOK
  [Full local setup](RUNBOOK.md#full-local-setup)). That's the second fallback below, and
  it's no help if it's set up for the first time on the day.
- **The recording is on the laptop**, not only in the repo:
  `artifacts/sprint12/tm11-94-demo/walkthrough.webm`. QuickTime can't play `.webm`, so
  open it in Chrome (drag it into a tab) and check it plays full screen.
- **Rehearse once end to end with the script below**, timing it against the target column.

## The morning of

Run these an hour or so before presenting, in order. Each has to come back clean.

```bash
# 1. Put the hosted demo account back to the seeded state (the library, 3 past
#    searches and 5 feedback rows). The reset rewrites whichever account DEV_USER_ID
#    names, so look before writing:
python scripts/seed_demo.py --hosted --check        # read-only; prints the target's email
#    Stop unless the printed email is the demo account's. Then:
python scripts/seed_demo.py --hosted --reset --yes  # refuses to write without --yes
python scripts/seed_demo.py --hosted --check        # exit 0 = complete

# 2. Walk the demo path against the deployed API. This also wakes Render, which
#    sleeps after ~15 idle minutes. Every route needs a signed-in user (TM11-131),
#    so export the demo account's access token first (how to get it is below the block).
export GAMEGPT_DEMO_TOKEN=...
python scripts/demo_preflight.py --api https://<render-url> \
  --out artifacts/sprint12/tm11-94-preflight.md
```

**Getting the token.** Sign in as the demo account on the Vercel URL, open dev tools
→ Application → Local Storage → the site, and copy `access_token` out of the
`sb-<ref>-auth-token` entry's JSON. Supabase access tokens expire after about an hour,
so copy it right after signing in and run the preflight straight away. A token that
has expired shows up as a library FAIL with HTTP 401, and the preflight stops there.

`demo_preflight.py` checks, against the deployed API:

| Check | Passes when | If it fails |
|---|---|---|
| wake | `/api/health` answers within 2 minutes | Render is down: see [If something fails](#if-something-fails) |
| library | the demo library has its 7 games, Stardew Valley among them | rerun step 1. On HTTP 401 or 403, copy a fresh token |
| search | the demo query answers within 10 s (REQ040) with picks, none of them owned | use the fallbacks |
| history | the past searches are there | rerun step 1 |

A check that gets a page that isn't JSON (a proxy, or Render's wake page) fails with
"non-JSON response" instead of crashing. It warns, without failing, if the search was ranked by the offline fallback instead
of the LLM. The demo still works then, but every reason opens by quoting the query.
Check `GEMINI_API_KEY` or `ANTHROPIC_API_KEY` on Render. Its search is a real one,
so it adds one search to the demo account's History, which reads as the morning's
rehearsal.

Then, in the browser you will present from:
- open the Vercel URL, sign in as the demo account, and leave the tab on Discover
- turn on Do Not Disturb, close other tabs, and zoom the browser to 110–125% so the
  back of the room can read it
- keep a second tab with the recording open, ready to switch to

**Sign-off.** Whoever ran the checks fills this in, and commits the preflight report.

| Date | Ran by | seed `--check` | Preflight verdict | Search time |
|---|---|---|---|---|
| | | | | |

## The walkthrough

About five minutes, in six steps. "Target" is how long to spend on the step while
talking; "Measured" is how long the app took to be ready in the recorded run (local
API on a seeded database, offline ranking, so no LLM time: see the note below the
table).

| # | Do | Say | Target | Measured |
|---|---|---|---|---|
| 0 | Title slide | GameGPT finds games you don't own yet from a plain-words description, and explains each pick | 0:30 | – |
| 1 | Sign in as the demo account (already signed in from the morning: start on Discover) | Email and Google sign-in through Supabase. The session survives a refresh | 0:20 | 0.5 s |
| 2 | **Library** | The library came from linking Steam: 7 games with playtime. Point at **Stardew Valley**, it matters in a moment. Steam, Xbox, CSV and manual entry all land here | 0:40 | 0.6 s |
| 3 | **Discover**: type *a cozy farming game to play with friends*, press Find games | It embeds the request, retrieves similar games with pgvector, drops everything owned, and the LLM ranks three and says why. Stardew Valley is the obvious answer, and it's left out because it's already owned (REQ007) | 1:30 | 0.1 s after the click (1.3 s with typing) |
| 4 | Let the cards sit for a beat while you read one reason aloud, then open the first pick's details | Score, developer, genres and tags, why it fits, and where to buy | 0:40 | < 0.1 s, from Discover's prefetch (see below) |
| 5 | On the third pick, press **Not interested**, then Save | Feedback is stored per pick and feeds back into retrieval (TM11-86) | 0:40 | 0.1 s |
| 6 | **History** | Every search is kept with the games it found, newest first. Open any game from here | 0:30 | 0.5 s |
| 7 | Closing slide | What's measured: the latency results (TM11-90) and the test counts from the final report | 0:30 | – |

**Search time on the day.** The recorded search took 70 ms on the server, because
the local database is on the laptop and ranking ran offline. Against the deployed API
expect about 3 s: the TM11-90 load test measured p50 2.9 s and p95 3.2 s for one user,
most of it the hosted database's connections. A real LLM call adds to that. The
preflight's search time is the number to expect, so say it out loud while the
spinner runs: "under ten seconds is a requirement, and this one usually takes about
N".

**Opening a pick.** The detail panel loads `GET /api/games/{id}`, and Discover starts
that request as soon as the cards appear. Locally it was already done by the click,
so the measured time is a cache hit. Against hosted, each of those requests takes
about 2 s, so opening a pick the instant the cards land can briefly show the loading
skeleton. Reading one reason out first covers it.

The measured column comes from `artifacts/sprint12/tm11-94-demo/timings.json`. The run's
picks were Don't Starve Together, Valheim and Rust. With the LLM ranking they may
differ, so don't name them in advance.

## If something fails

Work down the list. Each step is quicker to switch to than the one after it.

| What you see | Do this | What still works |
|---|---|---|
| The first search spins for a long time | Render was asleep. Keep talking through step 3. It wakes in about a minute, and the next search is normal | everything, after the wait |
| A notice says the ranking is degraded | Nothing: the LLM failed and the offline ranking answered (TM11-72). Say so. It's a designed fallback | everything; reasons quote the query |
| Errors from the API (502, "Couldn't reach GameGPT") | Switch to the laptop's local stack: start Postgres, `uvicorn api.main:app` and `npm run dev` (RUNBOOK [Running the servers](RUNBOOK.md#running-the-servers)), sign in at `localhost:3000` | everything, on local data |
| The local stack won't start either | Restart the web app with `NEXT_PUBLIC_USE_FIXTURES=1 npm run dev`. Every API call is answered with canned data, so no API is needed. Sign-in still goes through Supabase | the whole UI, with fixture games |
| Supabase is down too (can't sign in) | **Play the recording**: `artifacts/sprint12/tm11-94-demo/walkthrough.webm` in Chrome. It runs about 20 seconds with captions; pause on each step and narrate. If it won't play, use the stills in `stills/` as slides | the story, on video |

Whatever happens, finish on the closing slide: the measured numbers don't depend on
the live demo.

## Re-recording the fallback video

`web/demo/walkthrough.spec.ts` plays steps 1–6 in a real browser against the real
stack and records it. It needs a seeded local database. It refuses anything that
isn't localhost, because the run writes a search and a feedback row to the demo
account.

```bash
# From the repo root: a throwaway seeded database
docker run -d --name gamegpt-demo-pg -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=gamegpt -p 5434:5432 pgvector/pgvector:pg16
export DATABASE_URL=postgresql://postgres:postgres@localhost:5434/gamegpt
python scripts/seed_demo.py --reset
python scripts/embed_games.py

# Record (about 30 s, plus the servers' start-up)
cd web
DEMO_PYTHON="$(cd .. && pwd)/.venv/bin/python" npm run demo:record
#   DEMO_LIVE_LLM=1   rank with GEMINI_API_KEY / ANTHROPIC_API_KEY from ../.env
#   DEMO_PAUSE_MS=3000  hold each screen longer (default 2000)
```

The run writes `web/test-results-demo/`: the video under the test's folder, one still
per step in `stills/`, and `demo-timings.json`. Copy them to
`artifacts/sprint12/tm11-94-demo/` to replace the committed ones. Run
`seed_demo.py --reset` between takes, or History fills with repeats of the demo query.

The committed recording was made without an LLM key, so its reasons are the offline
ranking's. Re-record with `DEMO_LIVE_LLM=1` on a machine with a key before the
presentation, so the fallback looks like the real thing.
