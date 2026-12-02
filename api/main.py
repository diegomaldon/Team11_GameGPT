"""GameGPT API entrypoint.

Phase 0 ships fake `recommend`/`feedback` behind the real request models so a
public URL exists before any real logic. Later phases replace the router bodies
in place — the app factory, CORS, and health endpoint stay put.
"""

from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from api.auth import check_configuration
from api.config import get_settings
from api.observability import configure_logging, init_sentry
from api.observability import install as install_observability
from api.request_size import RequestSizeLimitMiddleware
from api.routers import errors, feedback, games, health, history, recommend, search

log = logging.getLogger("gamegpt.startup")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Warm the local embedding model in the background so the first real
    # recommend request doesn't pay the ~one-time model-load cost. Non-blocking:
    # boot and the health check return immediately.
    async def _warm() -> None:
        try:
            from api.services.embedding import EmbeddingService

            await EmbeddingService().embed_query("warmup")
            log.info("embedding model warmed")
        except Exception:  # pragma: no cover - best-effort
            pass

    asyncio.create_task(_warm())
    yield

try:  # Wired by Agent C in Phase 2; absent in the Phase 0 slice.
    from api.routers import library, library_csv, library_manual, library_xbox  # type: ignore
except Exception:  # pragma: no cover - Phase 0 has no library router yet
    library = library_csv = library_manual = library_xbox = None  # type: ignore


def create_app() -> FastAPI:
    # Before anything else: this module runs at import time, so a logging setup
    # placed after this point would miss every startup record.
    configure_logging()
    log.info("error sink: %s", "sentry" if init_sentry() else "structured logs")

    # TM11-131: production must be able to verify sign-ins before it serves anything.
    check_configuration()

    settings = get_settings()
    app = FastAPI(title="GameGPT API", version="0.1.0", lifespan=lifespan)

    # TM11-55: refuse oversized bodies before a route reads them into memory.
    # Added first so it sits innermost, next to the routes. The observability
    # middleware wraps `receive` in a task group; from outside it, the 413
    # raised mid-body would arrive wrapped and FastAPI would answer a generic
    # 400. Inside, the 413 still gets a request id and its CORS headers.
    app.add_middleware(RequestSizeLimitMiddleware)

    # Installed before CORS deliberately. Starlette's add_middleware inserts at
    # the front of the stack, so the *later* call ends up outermost — CORS wraps
    # this, which is what we want: a 500 still comes back with CORS headers, so
    # the browser can read the error instead of reporting an opaque network
    # failure. The request id is still set before any router runs.
    install_observability(app)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        # Lets the browser read the id off the response, show it to the user as
        # a "ref", and attach it to a client-error report.
        expose_headers=["x-request-id"],
    )

    app.include_router(health.router, prefix="/api")
    app.include_router(recommend.router, prefix="/api")
    app.include_router(search.router, prefix="/api")
    app.include_router(feedback.router, prefix="/api")
    app.include_router(history.router, prefix="/api")
    app.include_router(errors.router, prefix="/api")
    if library is not None:
        app.include_router(library.router, prefix="/api")
        app.include_router(library_csv.router, prefix="/api")
        app.include_router(library_manual.router, prefix="/api")
        app.include_router(library_xbox.router, prefix="/api")
    # After library_manual: its GET /api/games/search must match before
    # GET /api/games/{game_id} reads "search" as an id.
    app.include_router(games.router, prefix="/api")

    return app


app = create_app()
