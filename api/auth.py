"""Who is calling: verify the Supabase access token on user-data routes (TM11-131, REQ041).

The browser sends the user's Supabase access token as `Authorization: Bearer`.
`current_user_id` checks it and returns the user id; every route that reads or
writes a user's data depends on it.

Supabase signs tokens one of two ways, and both are accepted:
- asymmetric signing keys (ES256/RS256), checked against the project's public
  JWKS at `SUPABASE_URL/auth/v1/.well-known/jwks.json`
- the legacy shared secret (HS256), only when `SUPABASE_JWT_SECRET` is set

A token must be signed by one of those under the key's own algorithm, unexpired
(with 30 s of clock leeway), for the `authenticated` audience, from this
project's issuer, and carry a UUID `sub`. `SUPABASE_URL` is required whenever
verification is on, because the issuer comes from it.

With neither set (local dev and CI), routes act as `DEV_USER_ID` as before, and
startup logs `auth.dev_mode` so that is never silent. On Render that would let
anyone act as one user, so the app refuses to start there.
"""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable
from functools import lru_cache
from typing import Any
from uuid import UUID

import httpx
import jwt
from fastapi import HTTPException, Request, status
from starlette.concurrency import run_in_threadpool

from api.config import get_settings
from api.observability import context

log = logging.getLogger("gamegpt.auth")

AUDIENCE = "authenticated"
ASYMMETRIC_ALGORITHMS = ("ES256", "RS256")
LEEWAY_SECONDS = 30
JWKS_TIMEOUT_SECONDS = 5
# An unknown key id may mean Supabase rotated its keys, so it triggers a refresh,
# but at most this often: made-up ids must not turn into requests to Supabase.
JWKS_REFRESH_SECONDS = 60
# Refresh known keys this often too, so a revoked key stops working.
JWKS_MAX_AGE_SECONDS = 600
UNAUTHORIZED_MESSAGE = "Your session has ended. Sign in again to continue."
AUTH_UNAVAILABLE_MESSAGE = "We couldn't check your sign-in right now. Try again in a moment."


class AuthError(Exception):
    """The token is missing, malformed, expired or not signed by this project."""


class JwksKeys:
    """The project's signing keys by key id, fetched rarely and kept through an outage."""

    def __init__(
        self,
        url: str,
        *,
        fetch: Callable[[], dict[str, Any]] | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._url = url
        self._fetch = fetch or self._fetch_over_http
        self._clock = clock
        self._keys: dict[str, jwt.PyJWK] = {}
        # When the keys last arrived, and when we last asked for them. Kept apart so a
        # failed refresh still counts toward the refresh limit.
        self._fetched_at: float | None = None
        self._attempted_at: float | None = None
        self._lock = threading.Lock()

    def signing_key(self, kid: str | None) -> jwt.PyJWK:
        """The key for `kid`. Raises PyJWKClientError if the project has no such key,
        or PyJWKClientConnectionError if no keys could ever be fetched."""
        with self._lock:
            if self._due(kid):
                self._refresh()
            if not self._keys:
                # Still inside the refresh limit after a failed first fetch: that's the
                # outage continuing, not a bad token.
                raise jwt.PyJWKClientConnectionError("signing keys unavailable")
            key = self._keys.get(kid or "")
        if key is None:
            raise jwt.PyJWKClientError("no signing key matches the token's kid")
        return key

    def _due(self, kid: str | None) -> bool:
        if self._attempted_at is None:
            return True
        now = self._clock()
        if now - self._attempted_at <= JWKS_REFRESH_SECONDS:
            return False
        stale = self._fetched_at is None or now - self._fetched_at > JWKS_MAX_AGE_SECONDS
        return stale or kid not in self._keys

    def _refresh(self) -> None:
        self._attempted_at = self._clock()
        try:
            key_set = jwt.PyJWKSet.from_dict(self._fetch())
        except Exception as exc:
            if not self._keys:
                raise jwt.PyJWKClientConnectionError("signing keys unavailable") from exc
            # Keep accepting the keys we had: a short Supabase outage shouldn't sign
            # everyone out. The keys stay stale, so the next try is a minute away.
            log.warning("auth.jwks_refresh_failed", extra={"error_type": type(exc).__name__})
            return
        self._keys = {k.key_id: k for k in key_set.keys if k.key_id}
        self._fetched_at = self._attempted_at

    def _fetch_over_http(self) -> dict[str, Any]:
        resp = httpx.get(self._url, timeout=JWKS_TIMEOUT_SECONDS)
        resp.raise_for_status()
        return resp.json()


class TokenVerifier:
    """Checks a Supabase access token and returns its user id."""

    def __init__(
        self,
        *,
        supabase_url: str,
        jwt_secret: str | None,
        jwks: JwksKeys | None = None,
    ) -> None:
        base = supabase_url.rstrip("/")
        self._issuer = f"{base}/auth/v1"
        self._secret = jwt_secret
        self._jwks = jwks or JwksKeys(f"{self._issuer}/.well-known/jwks.json")

    def verify(self, token: str) -> UUID:
        """The token's user id. Raises AuthError for any token this project didn't issue."""
        try:
            header = jwt.get_unverified_header(token)
            key, algorithm = self._key_for(header)
            claims = jwt.decode(
                token,
                key,
                algorithms=[algorithm],
                audience=AUDIENCE,
                issuer=self._issuer,
                leeway=LEEWAY_SECONDS,
                options={"require": ["exp", "sub", "aud", "iss"]},
            )
            return UUID(str(claims["sub"]))
        except jwt.PyJWKClientConnectionError:
            raise  # Supabase unreachable: not the caller's fault (see current_user_id).
        except (jwt.PyJWTError, TypeError, ValueError) as exc:
            # Only the error type: the token itself is a credential.
            raise AuthError(type(exc).__name__) from None

    def _key_for(self, header: dict[str, Any]) -> tuple[Any, str]:
        algorithm = header.get("alg")
        if algorithm in ASYMMETRIC_ALGORITHMS:
            signing_key = self._jwks.signing_key(header.get("kid"))
            # The key decides the algorithm, never the token: an RS256 header naming
            # the EC key's id is refused here rather than reaching the crypto library.
            if signing_key.algorithm_name != algorithm:
                raise jwt.InvalidAlgorithmError("token algorithm doesn't match its key")
            return signing_key.key, algorithm
        if algorithm == "HS256" and self._secret:
            return self._secret, algorithm
        raise jwt.InvalidAlgorithmError("unexpected signing algorithm")


@lru_cache
def get_verifier() -> TokenVerifier | None:
    """The verifier built from env, or None in local dev with no Supabase keys."""
    settings = get_settings()
    if not settings.supabase_url:
        return None
    return TokenVerifier(
        supabase_url=settings.supabase_url, jwt_secret=settings.supabase_jwt_secret
    )


def check_configuration() -> None:
    """Refuse to start without a safe way to verify tokens; say so when there's none."""
    settings = get_settings()
    if settings.supabase_jwt_secret and not settings.supabase_url:
        raise RuntimeError(
            "SUPABASE_JWT_SECRET needs SUPABASE_URL too: the issuer is checked against it."
        )
    if get_verifier() is not None:
        return
    if settings.is_production:
        raise RuntimeError(
            "Set SUPABASE_URL so the API can verify sign-ins; "
            "production never falls back to DEV_USER_ID."
        )
    log.warning("auth.dev_mode", extra={"acting_as": settings.dev_user_id})


def dev_user_id() -> UUID:
    return UUID(get_settings().dev_user_id)


async def current_user_id(request: Request) -> UUID:
    """FastAPI dependency: the verified caller's user id, or a 401."""
    verifier = get_verifier()
    if verifier is None:
        user_id, source = dev_user_id(), "dev"
    else:
        user_id, source = await _verified_user(verifier, request), "jwt"
    # Logs from the route see the verified user; the access line reads request.state.
    context.user_id_var.set(str(user_id))
    context.auth_source_var.set(source)
    request.state.user_id = str(user_id)
    request.state.auth_source = source
    return user_id


async def _verified_user(verifier: TokenVerifier, request: Request) -> UUID:
    header = request.headers.get("authorization", "")
    scheme, _, token = header.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise _unauthorized()
    try:
        # A refresh of the signing keys blocks; keep it off the event loop.
        return await run_in_threadpool(verifier.verify, token.strip())
    except AuthError as exc:
        log.info("auth.rejected", extra={"reason": str(exc)})
        raise _unauthorized() from None
    except jwt.PyJWKClientConnectionError:
        log.warning("auth.jwks_unavailable")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"error": "auth_unavailable", "message": AUTH_UNAVAILABLE_MESSAGE},
        ) from None


def _unauthorized() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail={"error": "unauthorized", "message": UNAUTHORIZED_MESSAGE},
        headers={"WWW-Authenticate": "Bearer"},
    )
