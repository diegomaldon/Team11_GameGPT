"""Health checks — the first thing a deploy pipeline hits.

`/api/health` answers without touching anything, so Render's health check never fails
because of the database. `/api/health/db` actually connects, and says why it can't,
without ever echoing the connection string: on the hosted app a missing or wrong
DATABASE_URL otherwise shows up only as a 503 from every search.
"""

from __future__ import annotations

import asyncio
import time

import psycopg
from fastapi import APIRouter
from fastapi.responses import JSONResponse
from psycopg.conninfo import conninfo_to_dict

from api.config import get_settings

router = APIRouter(tags=["health"])

DB_CONNECT_TIMEOUT_SECONDS = 5

HINTS = {
    "not_configured": "DATABASE_URL is not set on this host. Set it to the Supabase Session pooler URI.",
    "direct_host": (
        "DATABASE_URL uses the direct db.<project>.supabase.co host, which is IPv6-only and "
        "unreachable from Render. Use the Session pooler URI (Connect > Session pooler)."
    ),
    "invalid_url": "DATABASE_URL isn't a Postgres connection string (postgresql://...).",
    "host_not_found": "The database host name doesn't resolve. Check the host in DATABASE_URL.",
    "auth_failed": "The database rejected the user or password in DATABASE_URL.",
    "timeout": "The database didn't answer in time. Check the host and port in DATABASE_URL.",
    "unreachable": "Couldn't connect to the database.",
}


@router.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "commit": get_settings().git_commit}


def classify_url(url: str | None) -> str | None:
    """A problem visible in the URL alone, before connecting, or None."""
    if not url:
        return "not_configured"
    try:
        params = conninfo_to_dict(url)
    except psycopg.ProgrammingError:
        return "invalid_url"
    host = params.get("host") or ""
    if host.startswith("db.") and host.endswith(".supabase.co"):
        return "direct_host"
    return None


def classify_error(exc: BaseException) -> str:
    """The kind of connection failure, from psycopg's message. Never the message itself."""
    if isinstance(exc, (asyncio.TimeoutError, TimeoutError)):
        return "timeout"
    text = str(exc).lower()
    if "could not translate host name" in text or "name or service not known" in text or "nodename nor servname" in text:
        return "host_not_found"
    if "password authentication failed" in text or "authentication failed" in text:
        return "auth_failed"
    if "timeout" in text or "timed out" in text:
        return "timeout"
    return "unreachable"


async def probe(url: str) -> None:
    """Open one connection and run `select 1`. Raises on any failure."""
    conn = await asyncio.wait_for(
        psycopg.AsyncConnection.connect(url, connect_timeout=DB_CONNECT_TIMEOUT_SECONDS),
        timeout=DB_CONNECT_TIMEOUT_SECONDS + 1,
    )
    try:
        await conn.execute("select 1")
    finally:
        await conn.close()


def _failed(reason: str) -> JSONResponse:
    return JSONResponse(
        status_code=503,
        content={"status": "error", "database": reason, "hint": HINTS[reason]},
    )


@router.get("/health/db")
async def health_db():
    """Whether this API can reach its database, and if not, which setting to fix."""
    url = get_settings().database_url
    problem = classify_url(url)
    if problem:
        return _failed(problem)
    started = time.perf_counter()
    try:
        await probe(url)  # type: ignore[arg-type]  # classify_url ruled out None
    except Exception as exc:  # noqa: BLE001 - every failure is reported, none raised
        return _failed(classify_error(exc))
    return {"status": "ok", "database": "ok", "took_ms": round((time.perf_counter() - started) * 1000)}
