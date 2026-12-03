# TM11-90 recommend load test (REQ040)

Run 2026-12-02T22:38:26+00:00 against `http://localhost:8000` (API commit `3b223cf`), 20 requests per level after one warm-up request. Each query is a benchmark prompt made unique, so the response cache never answered. Rank uses the LLM, or its offline fallback when the API has no LLM key; a rank time of a few milliseconds means the fallback ran. Produced by `scripts/load_test_recommend.py`.

No LLM key was set for this run, so rank (1–2 ms) is the offline fallback. A real Gemini rank adds its own time on top of these numbers.

**Result: FAIL** against the 10 second ceiling. A level passes when its p95 end-to-end time is within the ceiling and no request failed.

| Concurrency | Requests | OK | Failed | Cache hits | p50 | p95 | Max | Over 10 s | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 20 | 20 | 0 | 0 | 2.94 s | 3.22 s | 3.39 s | 0 | PASS |
| 5 | 20 | 20 | 0 | 0 | 2.78 s | 3.27 s | 3.33 s | 0 | PASS |
| 10 | 20 | 19 | 1 | 0 | 2.86 s | 3.27 s | 3.40 s | 0 | **FAIL** |

## Concurrency 1: time per stage

From the Server-Timing header of 20 finished requests. Failed: none.

| Stage | p50 | p95 | p95 budget |
|---|---|---|---|
| parse | 1 ms | 2 ms | 250 ms |
| embed | 75 ms | 123 ms | 250 ms |
| retrieve | 993 ms | 1184 ms | 750 ms |
| filter | 873 ms | 1066 ms | 500 ms |
| rank | 1 ms | 2 ms | 7500 ms |
| total | 2019 ms | 2225 ms | 10000 ms |

## Concurrency 5: time per stage

From the Server-Timing header of 20 finished requests. Failed: none.

| Stage | p50 | p95 | p95 budget |
|---|---|---|---|
| parse | 0 ms | 1 ms | 250 ms |
| embed | 37 ms | 98 ms | 250 ms |
| retrieve | 980 ms | 1444 ms | 750 ms |
| filter | 856 ms | 952 ms | 500 ms |
| rank | 0 ms | 1 ms | 7500 ms |
| total | 1888 ms | 2377 ms | 10000 ms |

## Concurrency 10: time per stage

From the Server-Timing header of 19 finished requests. Failed: HTTP 502 1.

| Stage | p50 | p95 | p95 budget |
|---|---|---|---|
| parse | 1 ms | 2 ms | 250 ms |
| embed | 75 ms | 133 ms | 250 ms |
| retrieve | 975 ms | 1053 ms | 750 ms |
| filter | 888 ms | 946 ms | 500 ms |
| rank | 0 ms | 1 ms | 7500 ms |
| total | 1933 ms | 2082 ms | 10000 ms |
