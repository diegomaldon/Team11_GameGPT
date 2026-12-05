# GameGPT — Runbook

Operating guide: full local setup, seeding, tests, troubleshooting, and
deployment, rollback and the demo reset. For the architecture see [ARCHITECTURE.md](ARCHITECTURE.md).

## Contents
- [Prerequisites](#prerequisites)
- [Full local setup](#full-local-setup)
- [Running the servers](#running-the-servers)
- [Seeding & embeddings](#seeding--embeddings)
- [Enabling real LLM (Gemini/Anthropic)](#enabling-real-llm)
- [Tests](#tests)
- [Troubleshooting](#troubleshooting)
- [Deployment](#deployment): deploy, roll back, reset the demo account

---

## Prerequisites

- **Python 3.11+** (3.12 recommended)
- **Node 18+** and npm
- **Docker** (for local Postgres + pgvector)
- ~500 MB disk for `sentence-transformers` + torch (CPU) + the model weights

No API keys are required to run the slice. A `GEMINI_API_KEY` unlocks real
LLM-written recommendations.

---

## Full local setup

```bash
# 0. Config
cp .env.example .env

# 1. Postgres (pgvector)
docker run -d --name gamegpt-pg -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=gamegpt -p 5433:5432 pgvector/pgvector:pg16
export DATABASE_URL="postgresql://postgres:postgres@localhost:5433/gamegpt"

# 2. Python deps
python -m venv .venv
. .venv/Scripts/activate            # Windows Git Bash
# source .venv/bin/activate         # macOS/Linux
pip install -r api/requirements.txt

# 3. Schema + catalogue + demo account (TM11-88), then embed the catalogue
python scripts/seed_demo.py
python scripts/embed_games.py       # local model; downloads ~90 MB on first run
```

Everything is idempotent, so it is safe to rerun. `seed_demo.py` applies the
local migrations itself, so there is no `psql` step. To set up only the
catalogue, `python scripts/seed_games.py` still works on its own (RAWG if keyed).

---

## Running the servers

**API** (from repo root, venv active, `DATABASE_URL` set):
```bash
python -m api.run                   # → http://localhost:8000
```
- The embedding model warms in the background on startup; the first `/api/recommend`
  is ~7s, then fast.
- `HOST`/`PORT` env vars override the bind address (default `0.0.0.0:8000`).

**Web** (separate terminal):
```bash
cd web && npm install && npm run dev  # → http://localhost:3000
```
Set `NEXT_PUBLIC_API_URL` if the API isn't on `http://localhost:8000`.

**Health check:** `curl http://localhost:8000/api/health` → `{"status":"ok",...}`.

---

## Seeding & embeddings

| Script | What it does | Idempotency |
|--------|--------------|-------------|
| `scripts/seed_games.py` | Inserts ~150 games from `scripts/fixtures/games.json` (or RAWG if `RAWG_API_KEY` set) | Upserts on `steam_appid`; re-run = updates, no dupes |
| `scripts/ingest_games.py` + `catalogue_source.py` | Loads the hosted `public.games` from the seed fixture, no RAWG ([TM11-159](#rebuilding-the-hosted-catalogue-without-rawg-tm11-159)) | Upserts on `steam_appid`; identical rows skipped |
| `scripts/steam_catalogue.py` | Grows the hosted catalogue to 1000 games from Steam's most-owned ranking ([TM11-159](#growing-the-hosted-catalogue-to-1000-games-tm11-159)) | Cached; the load is idempotent |
| `scripts/verify_catalogue.py` | Read-only check of the hosted catalogue: size, duplicates, embeddings, benchmark titles | Read-only |
| `scripts/embed_games.py` | Embeds each game's document ([template](embedding-documents.md)) → `embedding` column | Only embeds `NULL` rows; `--all` re-embeds everything |
| `scripts/refresh_catalogue.py` | Weekly incremental refresh: re-checks the stalest Steam games, adds new ranked ones, re-embeds only what changed ([TM11-100](#scheduled-catalogue-refresh-tm11-100)) | Upserts skip identical rows; one run at a time |
| `scripts/embed_catalogue.py` | Embeds the Supabase catalogue into `game_embeddings` in batches (TM11-39) | Only games with no vector from the model; `--all` re-embeds everything |
| `scripts/seed_demo.py` | Local schema, the fixture catalogue, and the demo account: linked Steam account, 7-game library, 3 queries with recommendations, 5 votes (TM11-88). `--hosted` resets only the hosted demo account ([TM11-22](#resetting-the-demo-account-tm11-22)) | Fixed keys and upserts; `--reset` wipes the account first, `--check` only verifies |
| `supabase/seed.sql` | 5 `owned_games` for the dev user (superseded by `seed_demo.py`) | `ON CONFLICT DO NOTHING` |

**Re-embed after changing the model** (dimension or `EMBEDDING_MODEL`):
```bash
python scripts/embed_games.py --all
```
Existing vectors made by a different model are incompatible — `--all` regenerates
them. If you also changed the dimension, run migration `0002` (or recreate the DB).

### Rebuilding the hosted catalogue without RAWG (TM11-159)

RAWG is down, so the hosted `public.games` is loaded from the committed seed
catalogue, `scripts/fixtures/games.json` (167 games, every TM11-63 benchmark
title), enriched from Steam's public store data. `scripts/catalogue_source.py`
maps it into the rows `ingest_games.py` expects, keyed on `steam_appid`. No API
key is needed.

The Steam details are cached in `.cache/catalogue/steam_appdetails.json`, so
the load itself never calls Steam. The cache is **gitignored** (about 1.3 MB with
the 1000-game data), so a fresh clone has to build it first, about 1.6s per app
to stay under Steam's rate limit. For the seed games only:

```bash
python scripts/steam_store.py              # fetch app ids the cache lacks (~5 min from empty)
python scripts/steam_store.py --refresh    # re-fetch all of them
cd scripts && python -m unittest test_steam_store   # fails if an app id names another game
```

`steam_store.py` also writes the seed games' Steam names to the committed
`scripts/fixtures/steam_seed_names.json`. That small file is what CI checks the
fixture's app ids against; commit it when it changes. Without a cache, the load
stops and says which script to run.

This writes to the shared hosted database. Agree the run with the team first,
and use the **service_role** connection string (`games` is write-restricted by
RLS). Keep `DATABASE_URL` in `.env` only; never paste it into a command line.

```bash
pip install "psycopg[binary]"                        # once; ingest + verify need it
set -a; source .env; set +a                          # DATABASE_URL = hosted, service_role

# 0. Before: note the current state, so the run can be compared against it
python scripts/verify_catalogue.py                   # expect FAIL now (about 16 games)

# 1. Rehearse without touching the database: expect 167 valid, 0 rejected
python scripts/ingest_games.py --source-func catalogue_source:fetch_steam_enriched_catalogue \
    --source steam-seed --target 167 --dry-run --run-id steam-seed-dry-run

# 2. Load the hosted catalogue
python scripts/ingest_games.py --source-func catalogue_source:fetch_steam_enriched_catalogue \
    --source steam-seed --target 167 --run-id steam-seed-01

# 3. Run it again: expect inserted=0 updated=0 unchanged=167 (idempotent)
python scripts/ingest_games.py --source-func catalogue_source:fetch_steam_enriched_catalogue \
    --source steam-seed --target 167 --run-id steam-seed-02

# 4. Embed the new games so search and recommend can return them
python scripts/embed_catalogue.py

# 5. Check: size, duplicates, embeddings, benchmark titles. Exit 0 = all pass
python scripts/verify_catalogue.py
```

- **Reports:** `artifacts/ingestion/<run id>/ingestion_run.md` (counts, duration,
  `rejects.jsonl` with a reason per rejected row), the embedding report under
  `artifacts/embeddings/`, and `artifacts/sprint9/tm11-159-catalogue-check.md`.
- **Idempotent:** the upsert is `ON CONFLICT (steam_appid)` and skips a row whose
  values are identical, so a re-run touches nothing and doesn't churn
  `updated_at` or invalidate embeddings.
- **Rows already there:** the RAWG-era games have a `rawg_id` and no
  `steam_appid`, so they would not hit that conflict. Before each upsert the
  job gives a same-titled row with no `steam_appid` (trimmed, case-insensitive)
  this game's app id, so the seed game updates that row in place and keeps
  its `game_id`, `rawg_id` and library links. Its data columns are replaced by
  the seed + Steam values (so its `XBOX` platform and RAWG tags go), and its
  vector is re-embedded. The run report counts these as **Adopted by title**.
  A RAWG game with no seed counterpart is left as it is.
- **What's loaded:** from the fixture, title, description, genres, tags, release
  date and review score (0–1 scaled to 0–100); from Steam, `critic_score`
  (Metacritic, when Steam has one), publishers, developers, `header_image_url`
  and its categories appended to tags; plus `steam_appid`,
  `available_platforms = {STEAM}` and the Steam store link. Steam doesn't report
  Xbox or Epic availability, so none is claimed; the benchmark's Xbox and Epic
  prompts still need that from another source.
- **App ids:** ten fixture games pointed at other Steam apps (Dinkum's was
  Timberborn's) and Owlboy's didn't exist; TM11-159 corrected them.
  `test_steam_store` compares every Steam name in `steam_seed_names.json` with
  its fixture title, so a wrong id fails CI.
- **Rejected rows:** an entry with no Steam app id, a blank title or a bad score
  is rejected, logged with its reason and written to `rejects.jsonl`; the rest
  still load. Exit code 2 means fewer than `--target` games loaded.
- **Undo:** the load only inserts or updates `games`; it never deletes. To back
  out a bad run, restore from the Supabase daily backup (Database → Backups).

### Growing the hosted catalogue to 1000 games (TM11-159)

`scripts/steam_catalogue.py` adds Steam's most-owned games, in SteamSpy's rank
order, after the 167 seed games until the catalogue holds 1000. Each new game
gets its description, genres, release date, developers, publishers, Metacritic
score and header image from Steam's store data, its tags from SteamSpy's user
tags (highest-voted first) plus Steam's categories, and a `review_score` from
the share of positive Steam reviews (when it has 50+). No key is needed.

```bash
# 1. Fill the caches in .cache/catalogue/ (steamspy_ranking.json, steamspy_tags.json,
#    steam_appdetails.json; gitignored). Fetches the seed games' details too, so it
#    works from an empty cache on a fresh clone. Slow: Steam and SteamSpy are
#    rate-limited, so about 3s per app, ~45 minutes from empty. Safe to stop and
#    rerun; it resumes.
python scripts/steam_catalogue.py --target 1000

# 2-5. Same as the rebuild above, with the larger source and target
python scripts/ingest_games.py --source-func steam_catalogue:fetch_top_steam_catalogue \
    --source steam-top --limit 1000 --target 1000 --dry-run --run-id steam-top-dry-run
python scripts/ingest_games.py --source-func steam_catalogue:fetch_top_steam_catalogue \
    --source steam-top --limit 1000 --target 1000 --run-id steam-top-01
python scripts/ingest_games.py --source-func steam_catalogue:fetch_top_steam_catalogue \
    --source steam-top --limit 1000 --target 1000 --run-id steam-top-02   # expect unchanged=1000
python scripts/embed_catalogue.py
python scripts/verify_catalogue.py --min-games 1000
```

- **Seed games come first and keep their curated text;** a ranked app already in
  the seed fixture is not loaded twice.
- **Skipped apps** are logged and listed with a reason in
  `artifacts/ingestion/steam-catalogue-skips.json`: not a game (DLC, software,
  soundtrack), adult-only (Steam content descriptors 3 and 4), no description,
  unknown to Steam, or a title already in the catalogue.
- **Idempotent:** the load reads only the caches, so re-running it from the same
  cache changes nothing. Re-running step 1 later only fetches apps the cache
  lacks. A cache rebuilt elsewhere (or a newer SteamSpy ranking) can hold newer
  Steam data, so a load from it may report some rows as updated; that is the
  catalogue being refreshed, not duplicated.
- Steam store names are used as titles (for example "Counter-Strike 2"), so a
  RAWG-era row is only adopted when its title matches exactly.

### Embedding the Supabase catalogue (TM11-39)

`embed_games.py` above fills the old `games.embedding` column of the local
`0001_init.sql` slice. The hosted catalogue (`public.games`, filled by
`ingest_games.py`) is embedded into its own table, `public.game_embeddings`, by
`embed_catalogue.py`. Run migration `20261017120000_game_embeddings.sql` first.

```bash
# DATABASE_URL = the Supabase connection string (service role), in .env only
python scripts/embed_catalogue.py                  # new and changed games only
python scripts/embed_catalogue.py --batch-size 64
python scripts/embed_catalogue.py --all            # re-embed every game, e.g. for a new model
```

- **One row per game per model:** model, dimensions, the vector, a SHA-256 of
  the exact text embedded, and its token count. A check keeps `dimensions`
  equal to the vector's real size.
- **Batches and retry:** each batch is tried 3 times, then skipped. Its games
  are listed in the report, and the rest of the catalogue still gets embedded.
- **Resumable:** every batch is saved as soon as it's done. After a failure or
  Ctrl-C, run the same command again; it only picks up games that still need one.
- **Only changed games (TM11-41):** each run hashes the text a game would be
  embedded from and compares it to the stored `document_hash`. A match is skipped,
  so a catalogue refresh only re-embeds the games whose title, description,
  genres or tags changed. The summary and report count `new`, `changed` and
  `unchanged_skipped`.
- **Versioned template (TM11-38):** the text is built by a documented template,
  [docs/embedding-documents.md](embedding-documents.md). Every row stores the
  `template_version` it was embedded with, and a row from an older version
  counts as changed, so bumping the version re-embeds everything without
  `--all`. Run migration `20261020130000_game_embeddings_template_version.sql`
  first.
- **Counted:** each batch logs the running token total and cost (the local
  model is free; an unknown model logs `unknown`). The run ends by counting the
  catalogue against the stored vectors.
- **Report:** `artifacts/embeddings/<run id>/embedding_report.json`. Exit code 0
  means every game has a vector, 1 means some are missing (rerun), and 2 means
  `DATABASE_URL` isn't set.
- **Truncation:** all-MiniLM-L6-v2 reads the first 256 tokens. Longer documents
  are still embedded, from their start, and counted as `truncated_count`.
- `EMBEDDING_STUB=1` stores hash vectors under the model `stub/sha256-hash`, so
  they never mix with real ones.

**Vector index (TM11-40).** Migration `20261018120000_game_embeddings_hnsw_index.sql`
adds the HNSW index for all-MiniLM-L6-v2 rows. It can run before or after the first
embed. To check recall, latency and index size after embedding:

```bash
python scripts/eval_vector_index.py              # writes artifacts/sprint6/tm11-40-vector-index.md
python scripts/eval_vector_index.py --repeats 20
```

It needs the real model (it refuses `EMBEDDING_STUB=1`) and the hosted schema. Exit
code 1 means the index is missing or a `(game_id, model)` row is duplicated.

Both this script and the latency check below score the TM11-63 benchmark, 20 prompts
in `api/fixtures/query_benchmark.json`, each sent with its own platform and genre
filters. See [query-benchmark.md](query-benchmark.md) before changing a prompt.

**Search latency (TM11-42).** To time `POST /api/search` end to end on a warm model,
on either schema:

```bash
python scripts/eval_search_latency.py            # writes artifacts/sprint7/tm11-42-search-latency.md
python scripts/eval_search_latency.py --repeats 20 --k 10
```

It sends requests to the app in-process, so the network hop to a host is not
counted. Exit code 1 means the warm p95 is 1 second or more.

**Recommend latency by stage (TM11-68).** To time parse, embed, retrieve, filter and
rank over the same 20 prompts, without saving anything to the query history:

```bash
python scripts/eval_recommend_latency.py         # writes artifacts/sprint9/tm11-68-recommend-latency.md
```

Without an LLM key, rank times the offline fallback. For deployed numbers, run the
weekly check over the Render logs (`python scripts/latency_report.py render-logs.txt`).
[OBSERVABILITY.md](OBSERVABILITY.md#recommend-latency-by-stage--tm11-68) has the
budgets and what to do with the result.

---

### Scheduled catalogue refresh (TM11-100)

`.github/workflows/catalogue-refresh.yml` runs `scripts/refresh_catalogue.py` every
Monday at 07:00 UTC (02:00 or 03:00 in New York). You can also start it by hand from
Actions → Catalogue refresh → **Run workflow**, with your own batch sizes. Each run:

1. **Picks** the 100 stalest Steam games, by `games.metadata_checked_at` with the oldest
   first, and up to 25 games from SteamSpy's top-100 ranking that aren't in the catalogue
   yet. Seed-fixture games are never refreshed, because their text is curated.
2. **Fetches** each one from Steam and SteamSpy, paced the way `steam_catalogue.py` is.
   That's about 3 s a game, so roughly 6 minutes for the default batch.
3. **Upserts** them through `ingest_games.py`. An identical row is left untouched, so only
   real changes count as updates. A game Steam no longer lists as a game is counted as
   **gone** and left in place.
4. **Re-embeds** with `EmbeddingPipeline`. It skips every game whose document still hashes
   the same, so only new and changed games get a new vector.
5. **Records** the run in `public.catalogue_refresh_runs`: status, the trigger, and how
   many games were checked, new, inserted, updated, unchanged, gone or failed, plus how
   many were embedded.

**Run history:**
- the job's summary has this run's counts and the last 5 runs
- `python scripts/refresh_catalogue.py --history` prints the same, read-only
- you can also query the table in the Supabase SQL Editor

**Safe alongside user traffic:**
- Only one run at a time: the workflow has a concurrency group, and the script takes a
  Postgres advisory lock, which covers runs started by hand too.
- A run never touches more than the batch.
- Every write is a short upsert, committed in batches.
- `PGOPTIONS` caps lock waits at 5 s and statements at 60 s, so the job fails rather
  than block a user's query.

**Setup, once:**
1. Run `supabase/migrations/20261202120000_catalogue_refresh_runs.sql` in the Supabase
   SQL Editor.
2. Add the repository secret `CATALOGUE_DATABASE_URL`: the Session pooler URI for a
   role that can write `public.games`. Until it's set, the scheduled run stops at its
   first step with a warning, not a failure.

By hand: `python scripts/refresh_catalogue.py [--batch N] [--new N] [--skip-embed]`.
Exit codes:
- 0: the run succeeded, or another run holds the lock
- 1: the run failed (still recorded)
- 2: no `DATABASE_URL`

---

## Enabling real LLM

Embeddings are always local (no key). For real LLM ranking, put a key in `.env`:

```bash
# .env
GEMINI_API_KEY=your-key
GEMINI_MODEL=gemini-3.6-flash        # optional; this is the default
```
Priority is **Gemini → Anthropic → deterministic stub**. `.env` is loaded
automatically; restart the API to pick up changes. Verify:
```bash
curl -s -X POST http://localhost:8000/api/recommend \
  -H "Content-Type: application/json" -d '{"query":"cozy game"}'
# with a key: reasons are the model's own sentences. Without one (deterministic
# stub) each reason starts "For \"cozy game\": …" and quotes the description (TM11-166)
```

---

## Tests

```bash
. .venv/Scripts/activate
python -m pytest api/tests -q
```
- **Without a reachable DB:** the DB-backed tests skip (`test_db_backed.py`,
  `test_seeded_demo_db.py`); everything else runs offline.
- **With `DATABASE_URL` set to a local DB:** `test_seeded_demo_db.py` seeds the
  demo account itself, then reads it back through the API. CI runs the same
  tests in its **Seeded DB tests** job. See the README,
  [Demo data & test harness](../README.md#demo-data--test-harness).
- Tests never hit the network: LLM tests construct services with no keys, and
  embedding tests use the deterministic stub. Set `EMBEDDING_STUB=1` to guarantee
  no model load during tests.

---

## Troubleshooting

**`psycopg … ProactorEventLoop` error / recommend returns 503 on Windows**
Run the API with `python -m api.run` (or `uvicorn api.main:app --reload`), not a
plain `uvicorn`. Windows needs the SelectorEventLoop for psycopg async; `api.run`
sets it. Linux/macOS are unaffected.

**`missing "=" after "https://…supabase.co"` / DB won't connect**
`DATABASE_URL` must be a **Postgres DSN**, not a Supabase HTTPS project URL:
```
# ✅ local docker
DATABASE_URL=postgresql://postgres:postgres@localhost:5433/gamegpt
# ✅ Supabase (Project Settings → Database → Connection string → URI)
DATABASE_URL=postgresql://postgres:<password>@db.<ref>.supabase.co:5432/postgres
# ❌ not a DSN
DATABASE_URL=https://<ref>.supabase.co
```

**Recommendations are irrelevant / reasons look templated**
You're in offline LLM mode (no `GEMINI_API_KEY`) — ordering is by vector
similarity and reasons are synthesized. Add a key (see above). Also confirm
embeddings used the real model: the seed step must not print
`No sentence-transformers model found…` (that means `EMBEDDING_MODEL` points at a
non-HF name — set it to `sentence-transformers/all-MiniLM-L6-v2` and re-embed).

**Gemini returns 404 / 503**
- 404 "no longer available to new users" → the model id is deprecated for your
  key. Use `gemini-3.6-flash` (default) or list models:
  `GET https://generativelanguage.googleapis.com/v1beta/models?key=…`.
- 503 → transient overload (e.g. the `gemini-flash-latest` alias). `LLMService`
  retries once then falls back to the deterministic ranker.

**`.env` values aren't taking effect**
`.env` is loaded by `api/config.py`. Real environment variables **override**
`.env` (e.g. an exported `DATABASE_URL` wins). `.env` is git-ignored.

**First recommend is slow (~18s)**
Cold model load. The startup warm-up reduces this to ~7s; if you disabled it or
query during boot, the first call pays the load once, then stays warm.

---

## Deployment

Deploy, rollback and demo reset for the hosted environment (TM11-22). The configs are
committed. The web app is live on Vercel at https://team11-gamegpt.vercel.app, showing
sample data (`NEXT_PUBLIC_USE_FIXTURES=1`) until the Render API is provisioned. Render
and Vercel both auto-deploy from `main` once connected, so **merging to `main` deploys**.

### What runs where
| Piece | Host | Config | Deploys |
|-------|------|--------|---------|
| API (FastAPI) | Render web service `gamegpt-api` | `render.yaml` | every push to `main` |
| Web (Next.js) | Vercel, root directory `web` | `web/vercel.json` | every push to `main`; PRs get preview URLs |
| Database | Supabase project (hosted schema) | `supabase/migrations/2026*.sql` | by hand, in the SQL Editor |

### Environment variables
Set these in each dashboard. None are committed (`sync: false` in `render.yaml`).

| Where | Variable | Notes |
|-------|----------|-------|
| Render | `DATABASE_URL` | the Supabase **Session pooler** URI (Connect → Session pooler). The direct `db.<project>.supabase.co` host is IPv6-only, so it fails from Render and from most laptops with `getaddrinfo failed` |
| Render | `SUPABASE_URL` | **required** (TM11-131): the same value as Vercel's `NEXT_PUBLIC_SUPABASE_URL`. The API verifies sign-ins against it and refuses to start without it |
| Render | `SUPABASE_JWT_SECRET` | optional, legacy HS256 only. Our project signs with ES256, so leave it unset |
| Render | `GEMINI_API_KEY` | optional. Without it the API uses `ANTHROPIC_API_KEY`, and without that the deterministic stub |
| Render | `CORS_ORIGINS` | the Vercel production URL, comma-separated if there's more than one |
| Render | `STEAM_API_KEY`, `SENTRY_DSN` | optional |
| Vercel | `NEXT_PUBLIC_API_URL`, `API_URL` | the Render URL |
| Vercel | `NEXT_PUBLIC_USE_FIXTURES` | `1` shows sample data while there's no hosted API. Remove it once `NEXT_PUBLIC_API_URL` is set, then redeploy |
| Vercel | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase → Project Settings → API |
| Vercel | `STEAM_LINK_SECRET`, `XBOX_CLIENT_ID`, `XBOX_CLIENT_SECRET` | server-only, so never prefix these with `NEXT_PUBLIC_` |

### Deploying
1. **Database first**, if the PR adds a migration. Run it in the Supabase SQL Editor
   *before* merging. Otherwise the new code reaches a schema that isn't there yet. Every
   migration is guarded and safe to rerun. For example, TM11-83's feedback migration had
   to land before its API, or feedback would return 503.
2. **Merge the PR** once CI is green. Render and Vercel pick up `main` within a few
   minutes.
3. **Check it's live:**
   ```bash
   curl -s https://<render-url>/api/health        # {"status":"ok","commit":"<sha>"}
   curl -s https://<render-url>/api/health/db     # {"status":"ok","database":"ok",...}
   ```
   `commit` should be the merge commit's sha, because Render sets `RENDER_GIT_COMMIT`.
   `/api/health` never touches the database, so check `/api/health/db` too. If it answers
   503, its `database` field names the problem, and `hint` says which setting to fix (for
   example `direct_host`: `DATABASE_URL` is the IPv6-only direct host, not the Session
   pooler). Then open the Vercel URL, sign in as the demo account and run one search.
4. **Before a live demo:** the full checklist, walkthrough and fallbacks are in
   [DEMO_SCRIPT.md](DEMO_SCRIPT.md) (TM11-94). In short:
   - The free Render plan sleeps after ~15 minutes idle and takes about a minute to wake.
     Hit `/api/health` a few minutes ahead, or change `plan` to `starter` in `render.yaml`.
   - The API runs the embedding model in process, so give it a few hundred MB of memory.

First-time setup only:
- **Render:** New → Blueprint → this repo. `render.yaml` is read automatically, and the
  health check is `/api/health`.
- **Vercel:** import the repo and set **Root Directory** to `web`. A variable change
  only applies to the next build, so redeploy after changing one.
- **Supabase sign-in:** in Authentication → URL Configuration, set **Site URL** to
  `https://team11-gamegpt.vercel.app` and add the redirect URLs
  `https://team11-gamegpt.vercel.app/**`, `https://*-team11-game-gpt.vercel.app/**`
  (PR previews) and `http://localhost:3000/**`.
- **Supabase:**
  1. Run every `2026*.sql` migration, in filename order. Don't run `0001_init.sql` or
     `0002_embedding_dim_384.sql`; those build the local slice only.
  2. Load the catalogue with
     [Rebuilding the hosted catalogue without RAWG](#rebuilding-the-hosted-catalogue-without-rawg-tm11-159).
  3. Embed it with [Embedding the Supabase catalogue](#embedding-the-supabase-catalogue-tm11-39).

### Rolling back
Roll the host back first to stop the damage. Then revert the change on `main`, or the
next merge ships it again.

| Piece | Roll back | Then |
|-------|-----------|------|
| API | Render → `gamegpt-api` → **Deploys** → the last good deploy → **Rollback**. This turns auto-deploy off; turn it back on (Settings → Auto-Deploy) once the revert is on `main` | open a PR with `git revert <sha>`, and check `/api/health` reports the good commit |
| Web | Vercel → **Deployments** → the last good Production deployment → **⋯ → Promote to Production** (Instant Rollback). Afterwards new deployments no longer get the production domain; promote the revert's deployment, or undo the rollback, to resume | the same revert PR; Vercel deploys it as usual |
| Database | Migrations are forward-only. Write a new guarded migration that undoes the change, and run it in the SQL Editor | If data was lost, restore from Supabase **Database → Backups** (what's kept depends on the plan). Before a risky migration, dump the tables it touches: `pg_dump "$DATABASE_URL" -t public.<table> > before.sql` |
| Demo data | `python scripts/seed_demo.py --hosted --reset --yes` | `--hosted --check` exits 0 |

Rolling back the API or web leaves the database alone. That's safe as long as the newer
schema contains everything the older code uses. Every migration so far is written that
way: it adds columns and tables and never drops them.

### Resetting the demo account (TM11-22)
One command puts the hosted demo account back to a known state, for example after a
rehearsal or someone's testing:

```bash
# .env: DATABASE_URL = the Session pooler URI, DEV_USER_ID = the demo user's id
python scripts/seed_demo.py --hosted --check          # read-only: prints the target account's email
python scripts/seed_demo.py --hosted --reset --yes    # only once that email is the demo account
python scripts/seed_demo.py --hosted --check          # exit 0 = complete
```

`--reset` first deletes `DEV_USER_ID`'s queries, then its owned games and linked accounts.
Deleting the queries also removes their recommendations and feedback. It then writes
these back:
- a linked Steam account
- the 7-game library
- 3 past searches, a day apart, with 3 recommendations each
- 5 feedback rows: a thumbs-up becomes `WISHLISTED` and a thumbs-down `NOT_INTERESTED`

Without `--reset`, the same rows are upserted in place, so a rerun adds nothing.

It never touches another user's rows, the schema, or the catalogue (that's TM11-159's).
It doesn't create the user either, because hosted users belong to Supabase Auth. It also
refuses to write without `--hosted`, and `--hosted` refuses a local database.

It also prints the target account's email before doing anything, and won't write without
`--yes`. Every signed-up user has a `public.users` row, so a wrong `DEV_USER_ID` in your
`.env` would otherwise rewrite a real account. Check the printed email first. The reset also
clears feedback the demo account left on other users' recommendations.

The demo user has to exist before the first reset:
1. Sign up in the web app with the team's demo email.
2. Copy its user id from Supabase → Authentication → Users.
3. Set that id as `DEV_USER_ID` in your `.env`, so the reset targets it. Render doesn't need it: since
   TM11-131 the API acts as whoever signs in, so sign in to the demo as this account.

Without that user, the script exits 2 and says so. If a demo game is missing from the
hosted catalogue, it's left out and named in the output, and `--check` then exits 1.
Load the catalogue first to fix that.

Locally, `python scripts/seed_demo.py --reset` does the same and also builds the schema
and the fixture catalogue. See [Seeding & embeddings](#seeding--embeddings).
