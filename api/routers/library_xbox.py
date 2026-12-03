"""POST /api/library/xbox: write an Xbox title history to the library (TM11-56, REQ014).

HTTP only: XboxImportService does the work. The caller is the web app's
POST /api/xbox/import, which signs the user in to Xbox and fetches the titles;
this route never talks to Microsoft.

  503  import_failed  the write failed and was rolled back; logged with the cause

The web route forwards the user's bearer token, so this acts as the verified
caller (TM11-131).
"""

from __future__ import annotations

import logging
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status

from api.auth import current_user_id
from api.models import XboxImportRequest, XboxImportResponse
from api.services.xbox_import import XboxImportService

router = APIRouter(tags=["library"])
log = logging.getLogger("gamegpt.library_xbox")

IMPORT_FAILED_MESSAGE = "Could not import the Xbox library. Your previous library is unchanged."


@router.post("/library/xbox", response_model=XboxImportResponse)
async def import_xbox_library(
    req: XboxImportRequest, user_id: UUID = Depends(current_user_id)
) -> XboxImportResponse:
    """Match the titles to the catalogue and upsert them as platform 'xbox'."""
    try:
        return await XboxImportService().import_titles(user_id, req.titles)
    except Exception as exc:
        log.exception("xbox import failed")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"error": "import_failed", "message": IMPORT_FAILED_MESSAGE},
        ) from exc
