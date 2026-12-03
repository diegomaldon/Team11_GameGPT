# Feedback-weighted retrieval: before and after (TM11-86)

- **Run:** 2026-12-02, `scripts/demo_feedback_weighting.py`
- **Database:** local pgvector (`pgvector/pgvector:pg16`, same image as CI),
  built with `scripts/seed_demo.py` (167-game catalogue and the demo account)
- **Embedding model:** `sentence-transformers/all-MiniLM-L6-v2` (real vectors,
  `embed_games.py --all`)
- **Account:** the seeded demo user (`DEV_USER_ID`)
- **Query:** `something fun to play this weekend`, top 10 from the hybrid
  retriever (TM11-65), before ownership filtering and LLM ranking
- **Raw output:** [tm11-86-feedback-weighting.json](tm11-86-feedback-weighting.json)

## Feedback

| | Reactions read | What they are |
|---|---|---|
| Before | 1 | seeded: `NOT_INTERESTED` on Dead Cells (Roguelike, Metroidvania) |
| After | 3 | plus `NOT_INTERESTED` on Enter the Gungeon (Roguelike, Shooter) and `WISHLISTED` on Coffee Talk (Visual Novel, Simulation; cozy, relaxing, story-rich) |

The two new reactions were stored with `repositories.insert_feedback`, the
same call `POST /api/feedback` makes, then deleted after the run.

## Results (AC2)

| # | Before | score | feedback | After | score | feedback |
|---|---|---|---|---|---|---|
| 1 | Golf With Your Friends | 0.4918 | +0.0000 | Golf With Your Friends | 0.4918 | +0.0000 |
| 2 | My Time at Portia | 0.4383 | +0.0000 | My Time at Portia | 0.4684 | +0.0301 |
| 3 | Fall Guys | 0.4223 | +0.0000 | Fall Guys | 0.4223 | +0.0000 |
| 4 | Grim Fandango Remastered | 0.4009 | +0.0000 | Grim Fandango Remastered | 0.4130 | +0.0121 |
| 5 | Deep Rock Galactic | 0.3969 | +0.0000 | **Stardew Valley** | 0.3973 | +0.0301 |
| 6 | Apex Legends | 0.3904 | −0.0060 | **Cozy Grove** | 0.3972 | +0.0422 |
| 7 | The Long Dark | 0.3821 | −0.0060 | **Unpacking** | 0.3940 | +0.0301 |
| 8 | Untitled Goose Game | 0.3791 | +0.0000 | Untitled Goose Game | 0.3912 | +0.0121 |
| 9 | Don't Starve Together | 0.3766 | +0.0000 | Night in the Woods | 0.3869 | +0.0121 |
| 10 | Night in the Woods | 0.3749 | +0.0000 | **Satisfactory** | 0.3845 | +0.0121 |

- **Up-weighting works.** Wishlisting one cozy simulation brought four games
  sharing its genres and tags into the top 10: Stardew Valley, Cozy Grove,
  Unpacking and Satisfactory.
- **Down-weighting works.** The second Not interested, on a roguelike shooter,
  pushed Deep Rock Galactic (Co-op, Shooter) out of the top 10. Apex Legends
  was already slightly lowered by the seeded Dead Cells reaction (a shared
  `fast-paced` tag) and dropped out too.
- **The rejected games stay out.** Dead Cells and Enter the Gungeon, both
  marked Not interested, are dropped from every search for this account
  (`test_the_seeded_not_interested_game_is_never_retrieved`). They weren't in
  this query's top 10 either way, so the tables are the same after the PR #84
  review change. A rerun reproduced the JSON byte for byte.
- **It's per user.** A fresh user id reads no feedback and gets the "before"
  list (`test_ac1_another_users_feedback_is_never_read`).

Stardew Valley is in the demo account's library. Retrieval doesn't know that;
the next stage (`DeduplicationService.filter_owned`, TM11-66) drops it before
the LLM sees anything.

## Bounded (AC3)

- The largest shift in the run is +0.042 (Cozy Grove), against top-10 scores
  spread from 0.37 to 0.49. The #1 game is unchanged.
- One reaction is capped at 0.15 × tanh(1/3) ≈ 0.048. Any amount of feedback is
  capped at 0.15. A game 0.20 ahead on similarity keeps its lead after one Not
  interested. Opposite reactions on the same attribute cancel. These are
  covered in `api/tests/test_feedback_weighting.py`.

## Reproduce

```
docker run -d --rm --name pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=gamegpt \
  -p 55432:5432 pgvector/pgvector:pg16
export DATABASE_URL=postgresql://postgres:postgres@localhost:55432/gamegpt
python scripts/seed_demo.py && python scripts/embed_games.py
python scripts/demo_feedback_weighting.py --json artifacts/sprint12/tm11-86-feedback-weighting.json
```

## Not verified here

- The hosted Supabase schema. The hosted `list_feedback_signals` SQL joins
  `recommendation_feedback → recommendations → games` on the hosted column
  names, but it was not run against the hosted project from this machine. The
  local schema is what CI and this run use.
