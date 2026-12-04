"""Load test for POST /api/recommend: concurrent users, timed end to end. TM11-90 · REQ040.

REQ040 gives a recommendation 10 seconds. TM11-68 timed each stage one request at a
time; this checks the ceiling still holds when several people search at once.

Each level runs `concurrency` simulated users. Each user sends one query, waits for
the answer, then sends the next, until the level's queries run out, so the API
always has exactly that many requests in flight. The client's clock gives the
end-to-end time (network, queueing and the pipeline); the Server-Timing header
(TM11-68) gives the time per stage.

Every query is unique, so the response cache (TM11-73) never answers and every
request runs the whole pipeline. A level passes when its p95 end-to-end time is
within 10 seconds and no request failed. scripts/load_test_recommend.py runs it.
"""

from __future__ import annotations

import asyncio
import time
from collections import Counter
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field

import httpx

from api.observability.latency_report import LatencyReport, percentile, summarise
from api.observability.stage_timings import SERVER_TIMING_HEADER, STAGES, TOTAL_BUDGET_MS

ENDPOINT = "/api/recommend"
CEILING_MS = TOTAL_BUDGET_MS
# A recommendation slower than 15 s counts as failed. The web client waits longer
# (RECOMMEND_TIMEOUT_MS, 45 s) only so a server that is still waking up can answer.
REQUEST_TIMEOUT_SECONDS = 15.0
NO_RESPONSE = "no response"
TOO_SLOW = f"over {REQUEST_TIMEOUT_SECONDS:.0f} s"


@dataclass(frozen=True)
class RequestResult:
    concurrency: int
    status: int | None  # None: timed out or the connection failed
    e2e_ms: float
    stages: dict[str, float] = field(default_factory=dict)

    @property
    def ok(self) -> bool:
        # httpx applies the timeout to each phase, not the whole request, so a 200 can
        # still arrive after the web client has given up.
        return self.status == 200 and self.e2e_ms <= REQUEST_TIMEOUT_SECONDS * 1000

    @property
    def is_cache_hit(self) -> bool:
        # A cached answer runs no stage, so it carries no stage times.
        return self.ok and not self.stages


@dataclass(frozen=True)
class LevelReport:
    concurrency: int
    requests: int
    ok: int
    errors: dict[str, int]
    cache_hits: int
    e2e_p50_ms: float
    e2e_p95_ms: float
    e2e_max_ms: float
    over_ceiling: int
    stage_report: LatencyReport

    @property
    def passes(self) -> bool:
        return not self.errors and self.e2e_p95_ms <= CEILING_MS


def parse_server_timing(header: str | None) -> dict[str, float]:
    """Stage times from a Server-Timing value. Empty when no stage ran (a cache hit)."""
    stages: dict[str, float] = {}
    for part in (header or "").split(","):
        name, _, params = part.strip().partition(";")
        for param in params.split(";"):
            key, _, value = param.strip().partition("=")
            if key == "dur":
                try:
                    stages[name] = float(value)
                except ValueError:
                    pass
    if not any(stage in stages for stage in STAGES):
        return {}
    return stages


def build_queries(prompts: Sequence[str], *, count: int, run_id: str) -> list[str]:
    """`count` queries cycling through `prompts`, each made unique so none is cached."""
    return [f"{prompts[i % len(prompts)]} (load test {run_id}-{i + 1})" for i in range(count)]


async def run_level(
    client: httpx.AsyncClient,
    queries: Sequence[str],
    *,
    concurrency: int,
    token: str | None = None,
    timeout_seconds: float = REQUEST_TIMEOUT_SECONDS,
    clock: Callable[[], float] = time.perf_counter,
) -> list[RequestResult]:
    """Send every query with `concurrency` users in flight; results in query order."""
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    results: list[RequestResult | None] = [None] * len(queries)
    next_index = iter(range(len(queries)))

    async def user() -> None:
        # The users share one iterator, so each query goes out exactly once.
        for i in next_index:
            started = clock()
            status, stages = await _send(client, queries[i], headers, timeout_seconds)
            results[i] = RequestResult(concurrency=concurrency, status=status,
                                       e2e_ms=(clock() - started) * 1000, stages=stages)

    await asyncio.gather(*(user() for _ in range(min(concurrency, len(queries)))))
    return [r for r in results if r is not None]


async def _send(
    client: httpx.AsyncClient, query: str, headers: dict[str, str], timeout_seconds: float
) -> tuple[int | None, dict[str, float]]:
    try:
        resp = await client.post(ENDPOINT, json={"query": query}, headers=headers,
                                 timeout=timeout_seconds)
    except httpx.HTTPError:
        return None, {}
    if resp.status_code != 200:
        return resp.status_code, {}
    return 200, parse_server_timing(resp.headers.get(SERVER_TIMING_HEADER))


def _error_label(result: RequestResult) -> str:
    if result.status is None:
        return NO_RESPONSE
    return TOO_SLOW if result.status == 200 else f"HTTP {result.status}"


def summarise_level(concurrency: int, results: Sequence[RequestResult]) -> LevelReport:
    """End-to-end percentiles over every request, stage percentiles over finished ones."""
    e2e = [r.e2e_ms for r in results]
    errors = Counter(_error_label(r) for r in results if not r.ok)
    timed = [r for r in results if r.ok and r.stages]
    entries = [{f"{stage}_ms": ms for stage, ms in r.stages.items()} for r in timed]
    return LevelReport(
        concurrency=concurrency,
        requests=len(results),
        ok=sum(r.ok for r in results),
        errors=dict(errors),
        cache_hits=sum(r.is_cache_hit for r in results),
        e2e_p50_ms=percentile(e2e, 50),
        e2e_p95_ms=percentile(e2e, 95),
        e2e_max_ms=max(e2e),
        over_ceiling=sum(ms > CEILING_MS for ms in e2e),
        stage_report=summarise(entries),
    )


def to_markdown(levels: Sequence[LevelReport], *, intro: str) -> str:
    ceiling_s = f"{CEILING_MS / 1000:.0f} second"
    rows = [
        f"| {lv.concurrency} | {lv.requests} | {lv.ok} | {sum(lv.errors.values())} | "
        f"{lv.cache_hits} | {_s(lv.e2e_p50_ms)} | {_s(lv.e2e_p95_ms)} | {_s(lv.e2e_max_ms)} | "
        f"{lv.over_ceiling} | {'PASS' if lv.passes else '**FAIL**'} |"
        for lv in levels
    ]
    overall = "PASS" if levels and all(lv.passes for lv in levels) else "FAIL"
    lines = [
        "# TM11-90 recommend load test (REQ040)",
        "",
        intro,
        "",
        f"**Result: {overall}** against the {ceiling_s} ceiling. A level passes when its "
        "p95 end-to-end time is within the ceiling and no request failed.",
        "",
        "| Concurrency | Requests | OK | Failed | Cache hits | p50 | p95 | Max | "
        f"Over {CEILING_MS / 1000:.0f} s | Verdict |",
        "|---|---|---|---|---|---|---|---|---|---|",
        *rows,
    ]
    for lv in levels:
        failed = ", ".join(f"{kind} {count}" for kind, count in lv.errors.items())
        lines += [
            "",
            f"## Concurrency {lv.concurrency}: time per stage",
            "",
            f"From the Server-Timing header of {lv.stage_report.runs} finished requests. "
            f"Failed: {failed or 'none'}.",
            "",
            "| Stage | p50 | p95 | p95 budget |",
            "|---|---|---|---|",
            *(f"| {s.stage} | {_ms(s.p50_ms)} | {_ms(s.p95_ms)} | {_ms(s.budget_ms)} |"
              for s in lv.stage_report.stages),
        ]
    return "\n".join(lines) + "\n"


def _s(ms: float) -> str:
    return f"{ms / 1000:.2f} s"


def _ms(ms: float | None) -> str:
    return "n/a" if ms is None else f"{ms:.0f} ms"
