"""The recommend load test: concurrent users, end-to-end and per-stage times. TM11-90 · REQ040.

Offline: the API is an httpx.MockTransport, so no server, database or model is needed.

Run: `pytest api/tests/test_load_test.py -v`
"""

from __future__ import annotations

import asyncio
import importlib.util
from pathlib import Path

import httpx
import pytest

from api.observability.load_test import (
    CEILING_MS,
    RequestResult,
    build_queries,
    parse_server_timing,
    run_level,
    summarise_level,
    to_markdown,
)

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "load_test_recommend.py"
TIMING = "parse;dur=3.0, embed;dur=40.5, retrieve;dur=80.0, filter;dur=9.0, rank;dur=2100.0, " \
         "total;dur=2232.5"


def result(e2e_ms: float, *, status: int | None = 200, stages: dict | None = None,
           concurrency: int = 5) -> RequestResult:
    if stages is None:
        stages = {"parse": 3.0, "rank": e2e_ms - 3.0, "total": e2e_ms}
    return RequestResult(concurrency=concurrency, status=status, e2e_ms=e2e_ms, stages=stages)


# ── Server-Timing ───────────────────────────────────────────────────────────

def test_server_timing_is_read_into_stage_times():
    stages = parse_server_timing(TIMING)
    assert stages == {"parse": 3.0, "embed": 40.5, "retrieve": 80.0, "filter": 9.0,
                      "rank": 2100.0, "total": 2232.5}


@pytest.mark.parametrize("header", [None, "", "total;dur=0", "garbage", "rank;desc=x",
                                    "rank;dur=abc"])
def test_cache_hits_and_unreadable_headers_give_no_stage_times(header):
    # A cache hit runs no stage, so the router sends only `total;dur=0`.
    assert parse_server_timing(header) == {}


# ── Queries ─────────────────────────────────────────────────────────────────

def test_every_query_is_unique_so_the_response_cache_never_answers():
    queries = build_queries(["cozy farming", "hard shooters"], count=5, run_id="r1")
    assert len(queries) == 5
    assert len({q.casefold() for q in queries}) == 5
    assert queries[0].startswith("cozy farming") and queries[1].startswith("hard shooters")


def test_two_runs_never_share_a_query():
    first = build_queries(["cozy farming"], count=3, run_id="a")
    second = build_queries(["cozy farming"], count=3, run_id="b")
    assert not set(first) & set(second)


# ── Driving the API ─────────────────────────────────────────────────────────

class FakeApi:
    """Answers POST /api/recommend after a short wait and counts requests in flight."""

    def __init__(self, *, status: int = 200, raise_exc: Exception | None = None) -> None:
        self.status = status
        self.raise_exc = raise_exc
        self.in_flight = 0
        self.max_in_flight = 0
        self.requests: list[httpx.Request] = []

    async def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        self.in_flight += 1
        self.max_in_flight = max(self.max_in_flight, self.in_flight)
        try:
            await asyncio.sleep(0.01)
            if self.raise_exc:
                raise self.raise_exc
            return httpx.Response(self.status, headers={"Server-Timing": TIMING},
                                  json={"recommendations": []})
        finally:
            self.in_flight -= 1


def client_for(api: FakeApi) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.MockTransport(api), base_url="http://test")


@pytest.mark.asyncio
async def test_level_keeps_the_stated_number_of_requests_in_flight():
    api = FakeApi()
    async with client_for(api) as client:
        results = await run_level(client, [f"q{i}" for i in range(12)], concurrency=4)
    assert len(results) == 12
    assert api.max_in_flight == 4
    assert all(r.status == 200 and r.concurrency == 4 for r in results)
    assert results[0].stages["rank"] == 2100.0
    assert all(r.e2e_ms > 0 for r in results)


@pytest.mark.asyncio
async def test_each_query_is_sent_once_to_the_recommend_endpoint():
    api = FakeApi()
    async with client_for(api) as client:
        await run_level(client, ["a", "b", "c"], concurrency=2)
    assert sorted(r.url.path for r in api.requests) == ["/api/recommend"] * 3
    assert sorted(httpx.Response(200, content=r.content).json()["query"]
                  for r in api.requests) == ["a", "b", "c"]


@pytest.mark.asyncio
async def test_token_is_sent_as_a_bearer_header():
    api = FakeApi()
    async with client_for(api) as client:
        await run_level(client, ["a"], concurrency=1, token="tok-123")
    assert api.requests[0].headers["authorization"] == "Bearer tok-123"


@pytest.mark.asyncio
async def test_no_token_sends_no_authorization_header():
    api = FakeApi()
    async with client_for(api) as client:
        await run_level(client, ["a"], concurrency=1)
    assert "authorization" not in api.requests[0].headers


@pytest.mark.asyncio
async def test_a_timeout_is_recorded_as_a_failed_request_not_a_crash():
    api = FakeApi(raise_exc=httpx.ReadTimeout("slow"))
    async with client_for(api) as client:
        results = await run_level(client, ["a", "b"], concurrency=2)
    assert [r.status for r in results] == [None, None]
    assert all(not r.ok for r in results)


@pytest.mark.asyncio
async def test_an_error_status_is_kept_with_no_stage_times():
    api = FakeApi(status=502)
    async with client_for(api) as client:
        results = await run_level(client, ["a"], concurrency=1)
    assert results[0].status == 502
    assert results[0].stages == {}


# ── Summary and verdict ─────────────────────────────────────────────────────

def test_level_passes_when_p95_is_inside_ten_seconds_and_nothing_failed():
    level = summarise_level(5, [result(ms) for ms in (2000, 2500, 3000, 4000, 9000)])
    assert level.requests == 5 and level.ok == 5
    assert level.e2e_p50_ms == 3000 and level.e2e_p95_ms == 9000
    assert level.over_ceiling == 0
    assert level.passes


def test_level_fails_when_p95_is_over_ten_seconds():
    level = summarise_level(10, [result(ms) for ms in [2000] * 18 + [10_500, 12_000]])
    assert level.e2e_p95_ms == 10_500
    assert level.over_ceiling == 2
    assert not level.passes


def test_a_200_slower_than_the_client_timeout_counts_as_failed():
    # httpx's 15 s applies to each phase, so a slow 200 can arrive after the web gave up.
    slow = result(15_001)
    assert not slow.ok
    level = summarise_level(1, [result(2000), slow])
    assert level.errors == {"over 15 s": 1}
    assert not level.passes


def test_level_fails_when_any_request_fails_even_if_the_rest_are_fast():
    level = summarise_level(5, [result(2000)] * 19 + [result(15_000, status=None, stages={})])
    assert level.errors == {"no response": 1}
    assert not level.passes


def test_stage_percentiles_come_from_the_server_timing_of_finished_requests():
    results = [result(1000, stages={"parse": 2.0, "embed": 30.0, "retrieve": 70.0,
                                    "filter": 8.0, "rank": 800.0, "total": 910.0})] * 4
    results.append(result(50, status=502, stages={}))
    level = summarise_level(5, results)
    rank = next(s for s in level.stage_report.stages if s.stage == "rank")
    assert rank.p50_ms == 800.0 and rank.runs == 4
    assert level.errors == {"HTTP 502": 1}


def test_cache_hits_are_counted_and_kept_out_of_stage_percentiles():
    hit = result(40, stages={})
    level = summarise_level(1, [hit, result(2000)])
    assert level.cache_hits == 1
    total = next(s for s in level.stage_report.stages if s.stage == "total")
    assert total.runs == 1


def test_markdown_states_pass_or_fail_against_the_ceiling_plainly():
    passing = summarise_level(1, [result(2000)])
    failing = summarise_level(10, [result(12_000)])
    text = to_markdown([passing, failing], intro="Run on a laptop.")
    assert f"{CEILING_MS / 1000:.0f} second" in text
    assert "| 1 | 1 | 1 | 0 |" in text
    assert "PASS" in text and "FAIL" in text
    assert "Run on a laptop." in text
    assert "Concurrency 10" in text


# ── The CLI ─────────────────────────────────────────────────────────────────

def load_script():
    spec = importlib.util.spec_from_file_location("load_test_recommend", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_cli_reads_levels_and_keeps_the_token_out_of_argv(monkeypatch):
    script = load_script()
    args = script.parse_args(["--levels", "1,5,10", "--per-level", "20"])
    assert args.levels == [1, 5, 10] and args.per_level == 20
    monkeypatch.setenv("GAMEGPT_LOAD_TOKEN", "tok")
    assert script.token_from_env() == "tok"
    monkeypatch.delenv("GAMEGPT_LOAD_TOKEN")
    assert script.token_from_env() is None


@pytest.mark.parametrize("levels", ["0", "1,-2", "a"])
def test_cli_rejects_bad_levels(levels):
    script = load_script()
    with pytest.raises(SystemExit):
        script.parse_args(["--levels", levels])


@pytest.mark.parametrize("per_level", ["0", "-1"])
def test_cli_rejects_a_level_with_no_requests(per_level):
    script = load_script()
    with pytest.raises(SystemExit):
        script.parse_args(["--per-level", per_level])


def test_artifacts_land_in_the_repo_whatever_the_working_directory():
    script = load_script()
    assert script.ARTIFACT_DIR == SCRIPT.parents[1] / "artifacts" / "sprint12"


def test_report_intro_says_rank_may_be_the_offline_fallback():
    script = load_script()
    intro = script.describe_run(script.parse_args([]), "abc1234")
    assert "offline fallback" in intro and "rank" in intro
