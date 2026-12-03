"""The morning-of check for the live demo (TM11-94).

Run it against the deployed API an hour or so before presenting, after the demo
account has been reset (docs/DEMO_SCRIPT.md, "The morning of"). It walks the same
path the script does and says plainly whether the demo is safe to run live:

  1. wake     GET /api/health until it answers. The free Render plan sleeps after
              ~15 idle minutes and takes about a minute to wake, so this is also
              what keeps it awake for the demo.
  2. library  GET /api/library: the demo account's seeded library is there.
  3. search   POST /api/recommend with the demo query: it answers inside the 10 s
              requirement (REQ040), with picks, none of them owned, and ranked by
              the LLM rather than the offline fallback.
  4. history  GET /api/history: the past searches the script shows are there.

Each check is PASS, WARN (the demo still works, but something to know) or FAIL
(switch to the fallback in DEMO_SCRIPT.md). Exit code 0 means no FAIL. If the API
refuses the token at the library check, search and history are skipped: they would
only fail the same way.

The search is a real one: it calls the LLM and saves a history row on the demo
account, where it reads as the morning's rehearsal.

Usage (from the repo root):
    python scripts/demo_preflight.py --api https://<render-url>
    python scripts/demo_preflight.py --api http://localhost:8000 --out preflight.md

Once TM11-131 is deployed every route needs the demo account's access token. Put
it in GAMEGPT_DEMO_TOKEN (read from the environment, so it stays out of shell
history and out of the report). DEMO_SCRIPT.md says where to copy it from. It
expires after about an hour.
"""

from __future__ import annotations

import argparse
import os
import sys
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable

import httpx

DEMO_QUERY = "a cozy farming game to play with friends"
# The seeded library (scripts/seed_demo.py, DEMO_LIBRARY). The query above is meant
# to match this one, so the demo can show an owned game being left out.
OWNED_MATCH = "Stardew Valley"
EXPECTED_LIBRARY_SIZE = 7
LATENCY_LIMIT_S = 10.0     # REQ040
CLIENT_GIVES_UP_S = 15.0   # web/lib/api/client.ts
WAKE_BUDGET_S = 120.0
TOKEN_ENV = "GAMEGPT_DEMO_TOKEN"

PASS, WARN, FAIL = "PASS", "WARN", "FAIL"
SKIP = "SKIP"  # not run, because an earlier check already failed


@dataclass
class Check:
    name: str
    status: str
    detail: str


@dataclass
class Report:
    api: str
    started_at: str
    checks: list[Check] = field(default_factory=list)
    # Set when the API refused the token. The checks after it would fail the same way.
    auth_refused: bool = False

    def add(self, name: str, status: str, detail: str) -> None:
        self.checks.append(Check(name, status, detail))

    @property
    def verdict(self) -> str:
        statuses = {c.status for c in self.checks}
        if FAIL in statuses:
            return "FAIL: use the fallback in docs/DEMO_SCRIPT.md"
        if WARN in statuses:
            return "GO, with warnings"
        return "GO"

    @property
    def ok(self) -> bool:
        return all(c.status != FAIL for c in self.checks)

    def markdown(self) -> str:
        lines = [
            "# Demo preflight (TM11-94)",
            "",
            f"Run {self.started_at} against `{self.api}`.",
            "",
            f"**Verdict: {self.verdict}**",
            "",
            "| Check | Result | Detail |",
            "|---|---|---|",
        ]
        lines += [f"| {c.name} | {c.status} | {c.detail} |" for c in self.checks]
        return "\n".join(lines) + "\n"


def looks_like_offline_ranking(query: str, reasons: list[str]) -> bool:
    """True when every reason is the deterministic fallback's, which opens by quoting
    the query (api/services/llm.py, TM11-166). The LLM writes its own sentences."""
    opener = f'For "{query}"'
    return bool(reasons) and all((r or "").startswith(opener) for r in reasons)


def _json_object(res: httpx.Response) -> dict[str, Any] | None:
    """The body as a JSON object, or None when it isn't one. A proxy or a wake page can
    answer 200 with HTML, and a traceback there would hide the fallback guidance."""
    try:
        body = res.json()
    except ValueError:
        return None
    return body if isinstance(body, dict) else None


def wake(client: httpx.Client, report: Report, *, budget_s: float = WAKE_BUDGET_S,
         sleep: Callable[[float], None] = time.sleep,
         clock: Callable[[], float] = time.monotonic) -> bool:
    started = clock()
    last_error = "no response"
    while True:
        try:
            res = client.get("/api/health", timeout=15.0)
            body = _json_object(res) if res.status_code == 200 else None
            if body is not None:
                commit = body.get("commit") or "unknown"
                waited = clock() - started
                note = f"; woke after {waited:.0f} s" if waited >= 5 else ""
                report.add("wake", PASS, f"healthy, commit `{commit}`{note}")
                return True
            last_error = ("non-JSON response" if res.status_code == 200
                          else f"HTTP {res.status_code}")
        except httpx.HTTPError as exc:
            last_error = type(exc).__name__
        if clock() - started >= budget_s:
            report.add("wake", FAIL, f"no healthy answer in {budget_s:.0f} s ({last_error})")
            return False
        sleep(5.0)


def _auth_failed(res: httpx.Response) -> bool:
    return res.status_code in (401, 403)


def check_library(client: httpx.Client, report: Report) -> list[str] | None:
    try:
        res = client.get("/api/library", timeout=15.0)
    except httpx.HTTPError as exc:
        report.add("library", FAIL, f"no response ({type(exc).__name__})")
        return None
    if _auth_failed(res):
        report.auth_refused = True
        report.add("library", FAIL, f"HTTP {res.status_code}: set {TOKEN_ENV} to the demo "
                   "account's access token, copied within the hour")
        return None
    if res.status_code != 200:
        report.add("library", FAIL, f"HTTP {res.status_code}")
        return None
    body = _json_object(res)
    if body is None:
        report.add("library", FAIL, "non-JSON response")
        return None
    titles = [i.get("title", "") for i in body.get("items") or []]
    if OWNED_MATCH not in titles:
        report.add("library", FAIL, f"{len(titles)} games, no {OWNED_MATCH}: reset the demo "
                   "account (seed_demo.py --hosted --reset)")
    elif len(titles) != EXPECTED_LIBRARY_SIZE:
        report.add("library", WARN, f"{len(titles)} games, expected {EXPECTED_LIBRARY_SIZE}: "
                   "someone changed the demo library; reset it to match the script")
    else:
        report.add("library", PASS, f"{len(titles)} games, {OWNED_MATCH} among them")
    return titles


def check_search(client: httpx.Client, report: Report, library: list[str] | None,
                 *, clock: Callable[[], float] = time.perf_counter) -> None:
    started = clock()
    try:
        res = client.post("/api/recommend", json={"query": DEMO_QUERY},
                          timeout=CLIENT_GIVES_UP_S)
    except httpx.TimeoutException:
        report.add("search", FAIL, f"no answer in {CLIENT_GIVES_UP_S:.0f} s, when the web "
                   "client gives up")
        return
    except httpx.HTTPError as exc:
        report.add("search", FAIL, f"no response ({type(exc).__name__})")
        return
    elapsed = clock() - started
    if res.status_code != 200:
        report.add("search", FAIL, f"HTTP {res.status_code} after {elapsed:.1f} s")
        return
    parsed = _json_object(res)
    if parsed is None:
        report.add("search", FAIL, f"non-JSON response after {elapsed:.1f} s")
        return
    body: dict[str, Any] = parsed
    picks = body.get("recommendations") or []
    titles = [p.get("title", "") for p in picks]
    notice = (body.get("notice") or {}).get("code")
    owned = sorted(set(titles) & set(library or []))
    took = f"{elapsed:.1f} s"
    if not picks:
        report.add("search", FAIL, f"no picks ({notice or 'no notice'}) in {took}")
    elif owned:
        report.add("search", FAIL, f"recommended owned games: {', '.join(owned)}")
    elif elapsed > LATENCY_LIMIT_S:
        report.add("search", FAIL, f"{took}, over the {LATENCY_LIMIT_S:.0f} s requirement")
    elif notice == "ranking_degraded":
        report.add("search", WARN, f"{took}; the LLM failed and the offline ranking answered. "
                   "Check the provider key and quota on Render")
    elif looks_like_offline_ranking(DEMO_QUERY, [p.get("reason", "") for p in picks]):
        report.add("search", WARN, f"{took}; ranked by the offline fallback, so no LLM key "
                   "is set on Render. The reasons will quote the query")
    else:
        report.add("search", PASS, f"{took}: {', '.join(titles)}")
    timing = res.headers.get("server-timing")
    if timing:
        report.add("search stages", PASS, f"`{timing}`")


def check_history(client: httpx.Client, report: Report) -> None:
    try:
        res = client.get("/api/history", timeout=15.0)
    except httpx.HTTPError as exc:
        report.add("history", FAIL, f"no response ({type(exc).__name__})")
        return
    if res.status_code != 200:
        report.add("history", FAIL, f"HTTP {res.status_code}")
        return
    body = _json_object(res)
    if body is None:
        report.add("history", FAIL, "non-JSON response")
        return
    items = body.get("items") or []
    if not items:
        report.add("history", WARN, "empty: the script's History step will have nothing "
                   "to show. Reset the demo account")
    else:
        report.add("history", PASS, f"{len(items)} searches, newest \"{items[0].get('query')}\"")


def run(client: httpx.Client, api: str, *, now: datetime | None = None) -> Report:
    report = Report(api=api, started_at=(now or datetime.now(timezone.utc)).isoformat(
        timespec="seconds"))
    if not wake(client, report):
        return report
    library = check_library(client, report)
    if report.auth_refused:
        report.add("search, history", SKIP, "not run: the API refused the token")
        return report
    check_search(client, report, library)
    check_history(client, report)
    return report


def make_client(api: str, token: str | None,
                transport: httpx.BaseTransport | None = None) -> httpx.Client:
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    return httpx.Client(base_url=api.rstrip("/"), headers=headers, transport=transport)


def _parse_args(argv: list[str] | None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--api", required=True, help="the API's base URL, e.g. https://<render-url>")
    p.add_argument("--out", help="also write the report as markdown to this file")
    return p.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = _parse_args(argv)
    token = os.environ.get(TOKEN_ENV) or None
    with make_client(args.api, token) as client:
        report = run(client, args.api)
    text = report.markdown()
    print(text)
    if args.out:
        with open(args.out, "w", encoding="utf-8") as fh:
            fh.write(text)
    return 0 if report.ok else 1


if __name__ == "__main__":
    sys.exit(main())
