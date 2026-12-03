"""TM11-131 (REQ041): the API acts as the verified Supabase user, not a hard-coded one.

AC-1: every user-data route takes the user id from a verified Supabase JWT.
AC-2: a missing, expired or badly signed token gets a 401 with a safe message, and
      production never falls back to the dev user.
AC-3: the JWT secret and JWKS URL come from env and are never logged.
AC-4: valid, expired, wrong-signature and missing tokens are all tested offline.

Keys are generated per test run. The JWKS is a real key set served by a stub fetch,
so PyJWK parses it as it would Supabase's, and nothing here touches the network.
"""

from __future__ import annotations

import logging
import time
from uuid import UUID, uuid4

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from fastapi.testclient import TestClient

from api import auth
from api.auth import AuthError, JwksKeys, TokenVerifier

SUPABASE_URL = "https://example-ref.supabase.co"
ISSUER = f"{SUPABASE_URL}/auth/v1"
SECRET = "test-only-hs256-secret-0123456789abcdef"
USER = uuid4()

EC_KEY = ec.generate_private_key(ec.SECP256R1())
OTHER_EC_KEY = ec.generate_private_key(ec.SECP256R1())
RSA_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


def _jwk(algorithm, public_key, kid: str, alg: str) -> dict:
    jwk = algorithm.to_jwk(public_key, as_dict=True)
    jwk.update(kid=kid, alg=alg, use="sig")
    return jwk


# What Supabase serves at /auth/v1/.well-known/jwks.json, with an RSA key added so
# a token can name one key's id under the other key's algorithm.
JWKS = {"keys": [
    _jwk(jwt.algorithms.ECAlgorithm, EC_KEY.public_key(), "kid-1", "ES256"),
    _jwk(jwt.algorithms.RSAAlgorithm, RSA_KEY.public_key(), "kid-rsa", "RS256"),
]}


class _Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


class _Fetch:
    """Serves JWKS, counts the calls, and fails on request."""

    def __init__(self) -> None:
        self.calls = 0
        self.failing = False

    def __call__(self) -> dict:
        self.calls += 1
        if self.failing:
            raise OSError("supabase unreachable")
        return JWKS


def keys(fetch=None, clock=None) -> JwksKeys:
    return JwksKeys(f"{ISSUER}/.well-known/jwks.json", fetch=fetch or _Fetch(),
                    clock=clock or _Clock())


def _claims(**overrides) -> dict:
    now = int(time.time())
    claims = {"sub": str(USER), "aud": "authenticated", "iss": ISSUER,
              "iat": now, "exp": now + 600, "role": "authenticated"}
    claims.update(overrides)
    return {k: v for k, v in claims.items() if v is not None}


def es256(key=EC_KEY, kid: str = "kid-1", **claims) -> str:
    return jwt.encode(_claims(**claims), key, algorithm="ES256", headers={"kid": kid})


def rs256(kid: str = "kid-rsa", **claims) -> str:
    return jwt.encode(_claims(**claims), RSA_KEY, algorithm="RS256", headers={"kid": kid})


def hs256(secret: str = SECRET, **claims) -> str:
    return jwt.encode(_claims(**claims), secret, algorithm="HS256")


def verifier(*, secret: str | None = SECRET, jwks: JwksKeys | None = None) -> TokenVerifier:
    return TokenVerifier(supabase_url=SUPABASE_URL, jwt_secret=secret, jwks=jwks or keys())


# ── AC-4: the verifier on its own ───────────────────────────────────────────

def test_a_valid_asymmetric_token_gives_its_user():
    assert verifier().verify(es256()) == USER


def test_a_valid_rs256_token_gives_its_user():
    assert verifier().verify(rs256()) == USER


def test_a_valid_legacy_hs256_token_gives_its_user():
    assert verifier().verify(hs256()) == USER


def test_a_token_issued_a_few_seconds_ahead_of_our_clock_is_accepted():
    """Supabase's clock and ours drift; a fresh token mustn't bounce for that."""
    soon = int(time.time()) + 10
    assert verifier().verify(es256(iat=soon, nbf=soon)) == USER


@pytest.mark.parametrize(
    "token",
    [
        pytest.param(es256(exp=int(time.time()) - 60), id="expired"),
        pytest.param(es256(key=OTHER_EC_KEY), id="wrong-signature"),
        pytest.param(es256(kid="unknown"), id="unknown-key-id"),
        pytest.param(hs256(secret="someone-elses-secret-0123456789abcd"), id="wrong-secret"),
        pytest.param(es256(aud="anon"), id="wrong-audience"),
        pytest.param(es256(iss="https://evil.example/auth/v1"), id="wrong-issuer"),
        pytest.param(es256(sub="not-a-uuid"), id="sub-not-a-uuid"),
        pytest.param(es256(exp=None), id="no-expiry"),
        pytest.param(es256(sub=None), id="no-subject"),
        pytest.param(es256(iss=None), id="no-issuer"),
        pytest.param(hs256(iss="https://evil.example/auth/v1"), id="hs256-wrong-issuer"),
        pytest.param(es256(nbf=int(time.time()) + 300), id="not-yet-valid"),
        pytest.param(rs256(kid="kid-1"), id="rs256-header-on-the-ec-key"),
        pytest.param(es256(kid="kid-rsa"), id="es256-header-on-the-rsa-key"),
        pytest.param(jwt.encode(_claims(), None, algorithm="none"), id="alg-none"),
        pytest.param("not.a.jwt", id="garbage"),
        pytest.param("", id="empty"),
    ],
)
def test_a_bad_token_is_refused(token):
    with pytest.raises(AuthError):
        verifier().verify(token)


def test_an_hs256_token_is_refused_when_no_secret_is_configured():
    """Otherwise anyone could sign HS256 with a guessed or empty key."""
    with pytest.raises(AuthError):
        verifier(secret=None).verify(hs256())


# ── The signing keys: fetched rarely, and kept through an outage ────────────

def test_keys_are_fetched_once_and_reused():
    fetch = _Fetch()
    v = verifier(jwks=keys(fetch))
    v.verify(es256())
    v.verify(rs256())
    assert fetch.calls == 1


def test_unknown_key_ids_refetch_at_most_once_a_minute():
    """Otherwise a stream of made-up kids is a stream of requests to Supabase."""
    fetch, clock = _Fetch(), _Clock()
    v = verifier(jwks=keys(fetch, clock))
    v.verify(es256())
    for i in range(20):
        with pytest.raises(AuthError):
            v.verify(es256(kid=f"made-up-{i}"))
    assert fetch.calls == 1  # a set fetched just now already has any rotated key
    clock.now += auth.JWKS_REFRESH_SECONDS + 1
    for i in range(20):
        with pytest.raises(AuthError):
            v.verify(es256(kid=f"made-up-later-{i}"))
    assert fetch.calls == 2


def test_a_failed_refresh_keeps_the_last_good_keys():
    fetch, clock = _Fetch(), _Clock()
    v = verifier(jwks=keys(fetch, clock))
    v.verify(es256())
    fetch.failing = True
    clock.now += auth.JWKS_MAX_AGE_SECONDS + 1
    assert v.verify(es256()) == USER
    assert fetch.calls == 2


def test_no_keys_at_all_is_an_outage_not_a_bad_token():
    fetch = _Fetch()
    fetch.failing = True
    with pytest.raises(jwt.PyJWKClientConnectionError):
        verifier(jwks=keys(fetch)).verify(es256())


def test_a_cold_start_outage_stays_an_outage_until_the_keys_arrive():
    """A failed first fetch must not turn into 401s while the refresh limit holds."""
    fetch, clock = _Fetch(), _Clock()
    fetch.failing = True
    v = verifier(jwks=keys(fetch, clock))
    start = clock.now
    for seconds_later in (0, 1, 30, 59):
        clock.now = start + seconds_later
        with pytest.raises(jwt.PyJWKClientConnectionError):
            v.verify(es256())
    assert fetch.calls == 1  # still throttled: an outage doesn't hammer Supabase
    fetch.failing = False
    clock.now += auth.JWKS_REFRESH_SECONDS + 1
    assert v.verify(es256()) == USER
    assert fetch.calls == 2


def test_a_failed_refresh_is_retried_within_a_minute():
    fetch, clock = _Fetch(), _Clock()
    v = verifier(jwks=keys(fetch, clock))
    v.verify(es256())
    fetch.failing = True
    clock.now += auth.JWKS_MAX_AGE_SECONDS + 1
    v.verify(es256())
    assert fetch.calls == 2
    clock.now += auth.JWKS_REFRESH_SECONDS + 1
    v.verify(es256())
    assert fetch.calls == 3


def test_made_up_kids_during_an_outage_wait_for_the_refresh_limit():
    """A failed refresh must not leave every unknown kid free to call Supabase again."""
    fetch, clock = _Fetch(), _Clock()
    v = verifier(jwks=keys(fetch, clock))
    v.verify(es256())
    fetch.failing = True
    clock.now += auth.JWKS_MAX_AGE_SECONDS + 1
    v.verify(es256())
    assert fetch.calls == 2
    for i in range(20):
        clock.now += 0.1
        with pytest.raises(AuthError):
            v.verify(es256(kid=f"made-up-{i}"))
    assert fetch.calls == 2
    clock.now += auth.JWKS_REFRESH_SECONDS
    with pytest.raises(AuthError):
        v.verify(es256(kid="made-up-later"))
    assert fetch.calls == 3


def test_a_failed_check_never_logs_the_token_or_secret(caplog):
    token = es256(key=OTHER_EC_KEY)
    with caplog.at_level(logging.DEBUG), pytest.raises(AuthError):
        verifier().verify(token)
    assert token not in caplog.text and SECRET not in caplog.text


# ── AC-1 + AC-2 through the real app ────────────────────────────────────────

# Every route that reads or writes a user's data. Bodies don't matter: the auth
# check runs before the body is validated.
USER_ROUTES = [
    ("GET", "/api/library"),
    ("DELETE", "/api/library/platforms/steam"),
    ("POST", "/api/library/sync"),
    ("POST", "/api/library/sync/jobs"),
    ("GET", f"/api/library/sync/jobs/{uuid4()}"),
    ("POST", "/api/library/csv/preview"),
    ("POST", "/api/library/csv/commit"),
    ("POST", "/api/library/xbox"),
    ("POST", "/api/library/manual"),
    ("GET", "/api/history"),
    ("POST", "/api/recommend"),
    ("POST", "/api/feedback"),
    ("GET", f"/api/games/{uuid4()}"),
    ("POST", f"/api/games/{uuid4()}/views"),
]


@pytest.fixture
def client(monkeypatch):
    from api.main import create_app

    monkeypatch.setattr(auth, "get_verifier", verifier)
    return TestClient(create_app(), raise_server_exceptions=False)


@pytest.mark.parametrize(("method", "path"), USER_ROUTES)
def test_every_user_route_refuses_a_request_without_a_token(client, method, path):
    resp = client.request(method, path)
    assert resp.status_code == 401
    assert resp.json()["detail"]["error"] == "unauthorized"
    assert resp.headers["www-authenticate"] == "Bearer"


@pytest.mark.parametrize(("method", "path"), USER_ROUTES)
def test_every_user_route_refuses_an_expired_token(client, method, path):
    expired = es256(exp=int(time.time()) - 60)
    resp = client.request(method, path, headers={"Authorization": f"Bearer {expired}"})
    assert resp.status_code == 401


def test_unreachable_signing_keys_give_a_503_not_a_401(monkeypatch):
    """The user's session may be fine; don't tell them it ended."""
    from api.main import create_app

    fetch = _Fetch()
    fetch.failing = True
    monkeypatch.setattr(auth, "get_verifier", lambda: verifier(jwks=keys(fetch)))
    resp = TestClient(create_app()).get(
        "/api/history", headers={"Authorization": f"Bearer {es256()}"})
    assert resp.status_code == 503
    assert resp.json()["detail"]["error"] == "auth_unavailable"


def test_every_request_during_a_cold_start_outage_gets_a_503(monkeypatch):
    """One verifier serves every request, as in production."""
    from api.main import create_app

    fetch = _Fetch()
    fetch.failing = True
    shared = verifier(jwks=keys(fetch))
    monkeypatch.setattr(auth, "get_verifier", lambda: shared)
    client = TestClient(create_app())
    headers = {"Authorization": f"Bearer {es256()}"}
    assert [client.get("/api/history", headers=headers).status_code
            for _ in range(2)] == [503, 503]


def test_the_401_message_is_safe_to_show(client):
    token = es256(key=OTHER_EC_KEY)
    resp = client.get("/api/history", headers={"Authorization": f"Bearer {token}"})
    assert resp.json()["detail"]["message"] == auth.UNAUTHORIZED_MESSAGE
    assert token not in resp.text and "Traceback" not in resp.text


def test_a_route_reads_and_logs_as_the_verified_user(client, monkeypatch, caplog):
    from api.db import repositories

    seen: list[UUID] = []

    async def fake_history(user_id, **_filters):
        seen.append(user_id)
        return []

    monkeypatch.setattr(repositories, "list_query_history", fake_history)
    with caplog.at_level(logging.INFO, logger="gamegpt.request"):
        resp = client.get("/api/history", headers={"Authorization": f"Bearer {es256()}"})
    assert resp.status_code == 200
    assert seen == [USER]
    access = next(r for r in caplog.records if r.getMessage() == "request.complete")
    assert (access.user_id, access.auth) == (str(USER), "jwt")


@pytest.mark.parametrize(("method", "path"), [("GET", "/api/health"),
                                              ("POST", "/api/client-error")])
def test_public_routes_stay_open(client, method, path):
    resp = client.request(method, path, json={"message": "x"})
    assert resp.status_code != 401


# ── Dev mode and production ─────────────────────────────────────────────────

@pytest.fixture
def fresh_settings(monkeypatch):
    from api.config import get_settings

    for name in ("RENDER", "SUPABASE_URL", "SUPABASE_JWT_SECRET"):
        monkeypatch.delenv(name, raising=False)
    get_settings.cache_clear()
    auth.get_verifier.cache_clear()
    # create_app() replaces the root handlers, which would remove caplog's.
    monkeypatch.setattr("api.main.configure_logging", lambda: None)
    yield monkeypatch
    get_settings.cache_clear()
    auth.get_verifier.cache_clear()


def test_local_dev_without_keys_acts_as_the_dev_user(fresh_settings):
    from api.config import get_settings

    assert auth.get_verifier() is None
    assert auth.dev_user_id() == UUID(get_settings().dev_user_id)


def test_dev_mode_says_so_at_startup(fresh_settings, caplog):
    from api.main import create_app

    with caplog.at_level(logging.WARNING, logger="gamegpt.auth"):
        create_app()
    assert any(r.getMessage() == "auth.dev_mode" for r in caplog.records)


def test_a_secret_without_the_project_url_refuses_to_start(fresh_settings):
    """Without SUPABASE_URL there's no issuer to check, so HS256 would take any iss."""
    from api.main import create_app

    fresh_settings.setenv("SUPABASE_JWT_SECRET", SECRET)
    with pytest.raises(RuntimeError, match="SUPABASE_URL"):
        create_app()


def test_production_without_keys_refuses_to_start(fresh_settings):
    from api.main import create_app

    fresh_settings.setenv("RENDER", "true")
    with pytest.raises(RuntimeError, match="SUPABASE_URL"):
        create_app()


def test_keys_come_from_env(fresh_settings):
    fresh_settings.setenv("SUPABASE_URL", SUPABASE_URL + "/")
    fresh_settings.setenv("SUPABASE_JWT_SECRET", SECRET)
    built = auth.get_verifier()
    assert built is not None
    assert built.verify(hs256()) == USER


def test_startup_never_logs_the_secret(fresh_settings, caplog):
    from api.main import create_app

    fresh_settings.setenv("SUPABASE_URL", SUPABASE_URL)
    fresh_settings.setenv("SUPABASE_JWT_SECRET", SECRET)
    with caplog.at_level(logging.DEBUG):
        create_app()
    assert caplog.records, "startup logged nothing, so this check would prove nothing"
    assert SECRET not in caplog.text
    assert f"{SUPABASE_URL}/auth/v1/.well-known/jwks.json" not in caplog.text
