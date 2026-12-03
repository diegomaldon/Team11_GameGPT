# TM11-94 demo walkthrough: recorded run

The fallback recording and step timings for [docs/DEMO_SCRIPT.md](../../../docs/DEMO_SCRIPT.md),
made with `npm run demo:record` (`web/demo/walkthrough.spec.ts`).

- **Recorded:** 2026-12-03 03:02 UTC, from `main` at `3b223cf` plus this branch
- **Stack:** the Next dev server and the FastAPI app on this laptop, with the real
  embedding model, on a local pgvector database seeded by `scripts/seed_demo.py --reset`
  and embedded by `scripts/embed_games.py` (167 games)
- **Ranking:** the offline fallback. No LLM key was set, so each reason opens by quoting
  the query. Re-record with `DEMO_LIVE_LLM=1` on a machine that has a key.
- **Query:** *a cozy farming game to play with friends*. Picks: Don't Starve Together,
  Valheim, Rust. Stardew Valley is in the demo library and was correctly left out.
- **Stability:** three takes in a row passed, each on a freshly reset account.

| Step | Ready in | Notes |
|---|---|---|
| 1. sign in | 0.51 s | Supabase answered by the spec |
| 2. library | 0.59 s | 7 games |
| 3. search | 1.31 s | 0.13 s from the click to the cards; the rest is typing. Server-Timing: parse 15 ms, embed 28 ms, retrieve 15 ms, filter 11 ms, rank 0.3 ms, total 70 ms |
| 4. open a pick | 0.04 s | a cache hit: Discover prefetches each pick's `GET /api/games/{id}` as the cards appear. Against hosted that GET takes about 2 s, so pause on the cards before opening one |
| 5. feedback | 0.11 s | Not interested on Rust, saved (201) |
| 6. history | 0.49 s | the new search is the newest entry |

Files:
- `walkthrough.webm`: the whole run with captions, 1280×720. Open it in Chrome, since
  QuickTime doesn't play WebM.
- `stills/`: one screenshot per step, for slides if the video won't play
- `timings.json`: what the spec measured
