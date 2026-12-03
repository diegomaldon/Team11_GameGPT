"""The demo's morning-of check, scripts/demo_preflight.py (TM11-94).

Offline: every request is answered by an httpx.MockTransport standing in for the
deployed API, so each verdict the script can give is pinned without a network.
"""

from __future__ import annotations

import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))

import demo_preflight as dp  # noqa: E402

API = "https://api.example.test"
LIBRARY = ["Stardew Valley", "Slay the Spire", "Hades", "Hollow Knight",
           "Half-Life 2", "Celeste", "Portal 2"]
LLM_PICKS = [
    {"rank": 1, "title": "Don't Starve Together", "reason": "Survive together, at your own pace."},
    {"rank": 2, "title": "Valheim", "reason": "Build a longhouse with friends."},
    {"rank": 3, "title": "Terraria", "reason": "Dig, build and farm side by side."},
]


def api(
    *,
    health: Callable[[], httpx.Response] | None = None,
    library: list[str] | None = None,
    library_status: int = 200,
    picks: list[dict[str, Any]] | None = None,
    notice: str | None = None,
    recommend_status: int = 200,
    history: list[dict[str, Any]] | None = None,
    seen: list[httpx.Request] | None = None,
    raw: dict[str, httpx.Response] | None = None,
) -> httpx.MockTransport:
    def handler(req: httpx.Request) -> httpx.Response:
        if seen is not None:
            seen.append(req)
        path = req.url.path
        if raw and path in raw:
            return raw[path]
        if path == "/api/health":
            return health() if health else httpx.Response(200, json={"status": "ok",
                                                                      "commit": "abc1234"})
        if path == "/api/library":
            items = [{"title": t} for t in (LIBRARY if library is None else library)]
            return httpx.Response(library_status, json={"items": items})
        if path == "/api/recommend":
            body = {"query_id": "q", "query": dp.DEMO_QUERY,
                    "recommendations": LLM_PICKS if picks is None else picks,
                    "notice": {"code": notice, "message": "m"} if notice else None}
            return httpx.Response(recommend_status, json=body,
                                  headers={"server-timing": "embed;dur=40, total;dur=2100"})
        if path == "/api/history":
            items = [{"query": "something cozy"}] if history is None else history
            return httpx.Response(200, json={"items": items})
        return httpx.Response(404)
    return httpx.MockTransport(handler)


def run(transport: httpx.MockTransport, token: str | None = None) -> dp.Report:
    with dp.make_client(API, token, transport) as client:
        return dp.run(client, API, now=datetime(2026, 12, 9, 13, 0, tzinfo=timezone.utc))


def statuses(report: dp.Report) -> dict[str, str]:
    return {c.name: c.status for c in report.checks}


def test_a_ready_demo_is_a_go():
    report = run(api())
    assert statuses(report) == {"wake": "PASS", "library": "PASS", "search": "PASS",
                                "search stages": "PASS", "history": "PASS"}
    assert report.verdict == "GO"
    assert report.ok


def test_the_report_names_the_commit_and_the_picks():
    text = run(api()).markdown()
    assert "`abc1234`" in text
    assert "Don't Starve Together, Valheim, Terraria" in text
    assert "**Verdict: GO**" in text


def test_the_token_is_sent_and_never_written_to_the_report():
    seen: list[httpx.Request] = []
    report = run(api(seen=seen), token="secret-demo-token")
    assert {r.headers.get("authorization") for r in seen} == {"Bearer secret-demo-token"}
    assert "secret-demo-token" not in report.markdown()


def test_without_a_token_no_authorization_header_is_sent():
    seen: list[httpx.Request] = []
    run(api(seen=seen))
    assert all("authorization" not in r.headers for r in seen)


def test_an_unauthorised_library_fails_and_says_which_variable_to_set():
    report = run(api(library_status=401))
    check = next(c for c in report.checks if c.name == "library")
    assert check.status == dp.FAIL
    assert dp.TOKEN_ENV in check.detail
    assert not report.ok


def test_a_refused_token_stops_before_search_and_history():
    # Search would only report a bare "HTTP 401", and it would add nothing.
    seen: list[httpx.Request] = []
    report = run(api(library_status=403, seen=seen))
    assert statuses(report) == {"wake": "PASS", "library": dp.FAIL,
                                "search, history": dp.SKIP}
    assert {r.url.path for r in seen} == {"/api/health", "/api/library"}
    assert report.verdict.startswith("FAIL")


HTML_200 = httpx.Response(200, text="<html>Service waking up</html>",
                          headers={"content-type": "text/html"})


@pytest.mark.parametrize("path, check", [("/api/library", "library"),
                                         ("/api/recommend", "search"),
                                         ("/api/history", "history")])
def test_a_non_json_200_fails_the_check_instead_of_crashing(path, check):
    report = run(api(raw={path: HTML_200}))
    found = next(c for c in report.checks if c.name == check)
    assert found.status == dp.FAIL
    assert "non-JSON response" in found.detail
    assert not report.ok


def test_a_json_200_that_is_not_an_object_fails_too():
    report = run(api(raw={"/api/history": httpx.Response(200, json=["not", "an", "object"])}))
    assert statuses(report)["history"] == dp.FAIL


def test_a_health_page_that_is_not_json_is_not_awake_yet():
    now = [0.0]

    def sleep(s: float) -> None:
        now[0] += s

    with dp.make_client(API, None, api(health=lambda: HTML_200)) as client:
        report = dp.Report(api=API, started_at="t")
        assert not dp.wake(client, report, budget_s=10, sleep=sleep, clock=lambda: now[0])
    assert report.checks[0].status == dp.FAIL
    assert "non-JSON response" in report.checks[0].detail


def test_a_library_without_the_owned_match_fails():
    report = run(api(library=["Celeste"]))
    assert statuses(report)["library"] == dp.FAIL
    assert "--hosted --reset" in report.checks[1].detail


def test_a_changed_library_still_runs_but_warns():
    report = run(api(library=[*LIBRARY, "Tetris Effect"]))
    assert statuses(report)["library"] == dp.WARN
    assert report.ok
    assert report.verdict == "GO, with warnings"


def test_recommending_an_owned_game_fails():
    owned = [{"rank": 1, "title": "Stardew Valley", "reason": "Farm."}]
    report = run(api(picks=owned))
    check = next(c for c in report.checks if c.name == "search")
    assert check.status == dp.FAIL
    assert "Stardew Valley" in check.detail


def test_no_picks_fails():
    assert statuses(run(api(picks=[], notice="all_owned")))["search"] == dp.FAIL


def test_a_failed_recommend_fails():
    assert statuses(run(api(recommend_status=502)))["search"] == dp.FAIL


def test_a_degraded_ranking_warns():
    report = run(api(notice="ranking_degraded"))
    check = next(c for c in report.checks if c.name == "search")
    assert check.status == dp.WARN
    assert "provider key" in check.detail


def test_the_offline_ranking_warns_that_no_llm_key_is_set():
    offline = [{"rank": i, "title": t, "reason": f'For "{dp.DEMO_QUERY}": {t} is a game.'}
               for i, t in enumerate(["Valheim", "Rust", "Terraria"], 1)]
    report = run(api(picks=offline))
    check = next(c for c in report.checks if c.name == "search")
    assert check.status == dp.WARN
    assert "offline fallback" in check.detail


@pytest.mark.parametrize("reasons, offline", [
    ([f'For "{dp.DEMO_QUERY}": x', f'For "{dp.DEMO_QUERY}": y'], True),
    ([f'For "{dp.DEMO_QUERY}": x', "A sentence of the model's own."], False),
    ([], False),
])
def test_offline_ranking_is_recognised_only_when_every_reason_quotes_the_query(reasons, offline):
    assert dp.looks_like_offline_ranking(dp.DEMO_QUERY, reasons) is offline


def test_a_search_over_ten_seconds_fails():
    ticks = iter([0.0, 10.5])
    with dp.make_client(API, None, api()) as client:
        report = dp.Report(api=API, started_at="t")
        dp.check_search(client, report, LIBRARY, clock=lambda: next(ticks))
    assert report.checks[0].status == dp.FAIL
    assert "10.5 s" in report.checks[0].detail


def test_a_search_that_times_out_fails_like_the_web_client():
    def handler(req: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("slow", request=req)
    with dp.make_client(API, None, httpx.MockTransport(handler)) as client:
        report = dp.Report(api=API, started_at="t")
        dp.check_search(client, report, LIBRARY)
    assert report.checks[0].status == dp.FAIL
    assert "15 s" in report.checks[0].detail


def test_an_empty_history_warns():
    assert statuses(run(api(history=[])))["history"] == dp.WARN


def test_wake_retries_a_sleeping_api_until_it_answers():
    answers = iter([httpx.Response(502), httpx.Response(503),
                    httpx.Response(200, json={"commit": "abc1234"})])
    now = [0.0]
    slept: list[float] = []

    def sleep(s: float) -> None:
        slept.append(s)
        now[0] += s

    with dp.make_client(API, None, api(health=lambda: next(answers))) as client:
        report = dp.Report(api=API, started_at="t")
        assert dp.wake(client, report, sleep=sleep, clock=lambda: now[0])
    assert slept == [5.0, 5.0]
    assert report.checks[0].status == dp.PASS
    assert "woke after 10 s" in report.checks[0].detail


def test_an_api_that_never_wakes_fails_and_skips_the_rest():
    now = [0.0]

    def sleep(s: float) -> None:
        now[0] += s

    def down() -> httpx.Response:
        raise httpx.ConnectError("refused")

    with dp.make_client(API, None, api(health=down)) as client:
        report = dp.Report(api=API, started_at="t")
        assert not dp.wake(client, report, budget_s=20, sleep=sleep, clock=lambda: now[0])
    assert report.checks[0].status == dp.FAIL
    assert "ConnectError" in report.checks[0].detail


def test_a_down_api_stops_after_the_wake_check(monkeypatch):
    monkeypatch.setattr(dp, "wake", lambda client, report: report.add("wake", dp.FAIL, "x")
                        or False)
    report = run(api())
    assert [c.name for c in report.checks] == ["wake"]
    assert report.verdict.startswith("FAIL")


def test_main_writes_the_report_and_exits_on_the_verdict(tmp_path, monkeypatch):
    out = tmp_path / "preflight.md"
    monkeypatch.setenv(dp.TOKEN_ENV, "t")
    real = dp.make_client
    monkeypatch.setattr(dp, "make_client", lambda a, t: real(a, t, api()))
    assert dp.main(["--api", API, "--out", str(out)]) == 0
    assert "**Verdict: GO**" in out.read_text()

    monkeypatch.setattr(dp, "make_client", lambda a, t: real(a, t, api(recommend_status=502)))
    assert dp.main(["--api", API]) == 1
