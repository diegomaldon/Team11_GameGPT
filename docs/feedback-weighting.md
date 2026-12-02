# Feedback-weighted retrieval

TM11-86, the learning half of REQ038. TM11-83 stores a player's feedback on
each recommendation. This feeds it back into their next search.

Code: `api/services/feedback_weighting.py`, applied in
`api/services/hybrid_retrieval.py` (`merge_and_score`) and loaded by
`api/routers/recommend.py`. Evidence:
[artifacts/sprint12/tm11-86-feedback-weighting.md](../artifacts/sprint12/tm11-86-feedback-weighting.md).

## What each reaction does

| Feedback | Signal | Effect on other games sharing its genres and tags | The game itself |
|---|---|---|---|
| `NOT_INTERESTED` | −1 | lowered | never recommended again |
| `WISHLISTED` | +1 | raised | can come back |
| `ALREADY_PLAYED` | 0 | none (having played a game doesn't say whether they liked it) | never recommended again |
| legacy thumbs `vote` with no type | not read | none | can come back |

The reacted-to game is removed outright rather than penalised. A penalty of
at most 0.048 left a close match at #1 (PR #84 review: X at 0.80 against Y at
0.74 stayed first). Excluded games are dropped with the games the query itself
rules out, before scoring, so a refill can't bring them back either.

Only the user's own feedback is read: on the hosted schema through
`recommendation_feedback.user_id`, locally through the query they own. The 200
most recent reactions count (`PROFILE_LIMIT`), so older taste fades out.

## The formula

For each genre and tag the user has reacted to:

```
net(attr)      = Σ signal over the reacted-to games that carry attr
affinity(attr) = tanh(net / 3)                                  in (−1, 1)
```

For each candidate the hybrid retriever scores:

```
overlap(kind)  = Σ affinity(attr) over the candidate's attrs of that kind
                 ÷ number of attrs of that kind it has
adjustment     = 0.15 × mean(overlap(genres), overlap(tags))
score          = hybrid score (TM11-65, 0..1) + adjustment
```

The cut to `k` comes after the adjustment, so a game just outside the top 20
can move in, and one just inside can move out. Genre and tag names are compared
case-insensitively.

## Why one reaction can't dominate (AC3)

Three bounds, each tested in `api/tests/test_feedback_weighting.py`:

1. **tanh saturation.** One reaction takes an attribute to tanh(1/3) ≈ 0.32,
   two agreeing reactions to 0.58, three to 0.76. No amount of feedback goes
   past 1. A single reaction therefore moves a score by at most
   0.15 × 0.32 ≈ **0.048**.
2. **Share of the candidate's own attributes.** A game sharing one tag out of
   four moves a quarter as much as one sharing all four.
3. **A hard cap.** `MAX_ADJUSTMENT = 0.15`, against hybrid scores that spread
   roughly 0.35–0.50 across a top 10. Similarity and the query's own signals
   still lead. A game 0.20 ahead on similarity stays ahead after one Not
   interested.

Opposing reactions cancel. A game that is both Simulation and Roguelike, for a
user who wishlisted a simulation and dismissed a roguelike, doesn't move.

## Caching and failure

The recommend cache (TM11-73) keys on the profile's fingerprint as well as the
library's, so feedback changes the very next answer for the same query.
Excluded games are part of the fingerprint, so an Already played, which moves
no weights, still misses the cache.

The profile is read at the same time as the library fingerprint, and timed on
its own. Every recommend logs `recommend.feedback_profile` with `feedback_ms`
and the reaction, genre, tag and excluded counts. `recommend.cache`'s
`lookup_ms` stays the fingerprint read alone. The read retries once, not
twice, because it's optional. If it still fails, the route logs
`recommend.feedback_unavailable` and recommends unweighted. Feedback never
fails a recommend.

Both schemas' SQL is pinned by faked-cursor tests in
`api/tests/test_feedback_weighting.py`. The hosted query hasn't run against the
hosted project, and a failure would only show as that warning.

## Tuning

`SATURATION`, `MAX_ADJUSTMENT` and `PROFILE_LIMIT` are module constants. To
see their effect on the seeded account:

```
python scripts/seed_demo.py && python scripts/embed_games.py
python scripts/demo_feedback_weighting.py --query "..." --k 10
```

## Not done here

- Not tuned against the TM11-63 benchmark. The benchmark has no feedback
  history to score against, so the constants are set from the bounds above.
- Developer, platform and description text are not weighted. Only genres and
  tags are.
- Every tag counts the same. One reaction moves every game sharing a broad
  tag such as `singleplayer` by up to 0.048, the same as a distinctive one like
  `deckbuilder`. That's within the bound, but an IDF-style weight (rarer tags
  count more) would make the signal sharper.
