"""Per-request context, carried without threading it through every signature.

`contextvars` is the asyncio-safe equivalent of thread-locals: each request
handled by the event loop sees its own values, and a value set in the
middleware is visible to any `await`ed code below it. That is what lets
`logging_config.ContextFilter` stamp request_id and user_id onto log records
emitted by code that knows nothing about this module — including the
`log.info` / `log.exception` calls already in the routers and services.
"""

from __future__ import annotations

import uuid
from contextvars import ContextVar
from typing import Literal

# "jwt": verified by api.auth (TM11-131). "dev": local dev with no Supabase keys.
AuthSource = Literal["dev", "jwt", "anonymous"]

request_id_var: ContextVar[str | None] = ContextVar("request_id", default=None)
user_id_var: ContextVar[str | None] = ContextVar("user_id", default=None)
auth_source_var: ContextVar[str | None] = ContextVar("auth_source", default=None)


def new_request_id() -> str:
    return uuid.uuid4().hex


def current() -> dict[str, str | None]:
    return {
        "request_id": request_id_var.get(),
        "user_id": user_id_var.get(),
        "auth": auth_source_var.get(),
    }
