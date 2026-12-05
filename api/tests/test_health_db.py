"""GET /api/health/db: says whether the API reaches its database, and which setting to
fix when it doesn't, without ever echoing the connection string.

On Render the API's /api/health stayed green while every search returned 503: the
database was unreachable and nothing said why. Offline: the probe is faked.
"""

from __future__ import annotations

import asyncio

import psycopg
import pytest
from fastapi.testclient import TestClient

from api.config import get_settings
from api.main import create_app
from api.routers import health

SECRET = "sup3rs3cr3t"
POOLER = f"postgresql://postgres.abcdefghij:{SECRET}@aws-1-us-east-1.pooler.supabase.com:5432/postgres"
DIRECT = f"postgresql://postgres:{SECRET}@db.abcdefghij.supabase.co:5432/postgres"


@pytest.fixture
def client_with(monkeypatch):
    def make(url: str | None):
        if url is None:
            monkeypatch.delenv("DATABASE_URL", raising=False)
        else:
            monkeypatch.setenv("DATABASE_URL", url)
        get_settings.cache_clear()
        return TestClient(create_app())

    yield make
    get_settings.cache_clear()


def _fake_probe(monkeypatch, error: BaseException | None = None):
    calls = []

    async def probe(url):
        calls.append(url)
        if error is not None:
            raise error

    monkeypatch.setattr(health, "probe", probe)
    return calls


def test_reachable_database_is_ok(client_with, monkeypatch):
    calls = _fake_probe(monkeypatch)

    res = client_with(POOLER).get("/api/health/db")

    assert res.status_code == 200
    assert res.json()["database"] == "ok"
    assert calls == [POOLER]


def test_missing_url_says_to_set_it(client_with, monkeypatch):
    calls = _fake_probe(monkeypatch)

    res = client_with(None).get("/api/health/db")

    assert res.status_code == 503
    assert res.json()["database"] == "not_configured"
    assert "Session pooler" in res.json()["hint"]
    assert calls == []


def test_direct_supabase_host_is_named_without_connecting(client_with, monkeypatch):
    calls = _fake_probe(monkeypatch)

    res = client_with(DIRECT).get("/api/health/db")

    assert res.status_code == 503
    assert res.json()["database"] == "direct_host"
    assert calls == []


def test_a_url_that_isnt_a_connection_string(client_with, monkeypatch):
    _fake_probe(monkeypatch)

    res = client_with("https://abcdefghij.supabase.co").get("/api/health/db")

    assert res.status_code == 503
    assert res.json()["database"] == "invalid_url"


@pytest.mark.parametrize(
    ("error", "reason"),
    [
        (psycopg.OperationalError('could not translate host name "x" to address'), "host_not_found"),
        (psycopg.OperationalError(f'password authentication failed for user "postgres" {SECRET}'), "auth_failed"),
        (asyncio.TimeoutError(), "timeout"),
        (psycopg.OperationalError("connection timeout expired"), "timeout"),
        (psycopg.OperationalError("server closed the connection unexpectedly"), "unreachable"),
    ],
)
def test_connection_failures_are_classified(client_with, monkeypatch, error, reason):
    _fake_probe(monkeypatch, error)

    res = client_with(POOLER).get("/api/health/db")

    assert res.status_code == 503
    assert res.json()["database"] == reason


@pytest.mark.parametrize("url", [POOLER, DIRECT])
def test_the_url_and_password_never_appear_in_the_response(client_with, monkeypatch, url):
    _fake_probe(monkeypatch, psycopg.OperationalError(f"failed for {url}"))

    body = client_with(url).get("/api/health/db").text

    assert SECRET not in body
    assert "abcdefghij" not in body


def test_plain_health_still_never_touches_the_database(client_with, monkeypatch):
    calls = _fake_probe(monkeypatch, RuntimeError("must not be called"))

    res = client_with(DIRECT).get("/api/health")

    assert res.status_code == 200
    assert calls == []


def test_probe_closes_the_connection_after_select_1(monkeypatch):
    seen = []

    class FakeConn:
        async def execute(self, sql):
            seen.append(sql)

        async def close(self):
            seen.append("closed")

    async def connect(url, **kw):
        seen.append(kw["connect_timeout"])
        return FakeConn()

    monkeypatch.setattr(psycopg.AsyncConnection, "connect", connect)

    asyncio.run(health.probe(POOLER))

    assert seen == [health.DB_CONNECT_TIMEOUT_SECONDS, "select 1", "closed"]
