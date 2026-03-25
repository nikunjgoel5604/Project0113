# activity_middleware.py — Kore_data-ex Activity Tracking  v1.0
# =========================================================
# Starlette middleware that:
#   1. Intercepts every authenticated request
#   2. Updates last_seen_at on the user's daily_activity row
#      (acts as a passive heartbeat so even non-JS clients
#       get their last_seen recorded)
#   3. Skips paths that don't need tracking:
#      /health, /static, /docs, /openapi.json
#
# This is a lightweight secondary tracking layer.
# The primary tracking is via explicit /activity/login and
# /activity/logout calls from the frontend.
#
# Mount in main.py:
#   from activity_middleware import ActivityMiddleware
#   app.add_middleware(ActivityMiddleware)
# =========================================================

import logging
from datetime import datetime, date

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests        import Request
from starlette.responses       import Response

logger = logging.getLogger(__name__)

# Paths that should never trigger activity recording
_SKIP_PREFIXES = (
    "/health", "/static", "/docs", "/openapi.json",
    "/redoc", "/favicon",
)


class ActivityMiddleware(BaseHTTPMiddleware):
    """
    Passive last-seen tracker.
    On every authenticated GET/POST it updates last_seen_at
    in daily_activity if a valid Bearer token is present.
    """

    async def dispatch(self, request: Request, call_next) -> Response:
        response = await call_next(request)

        # Skip non-data paths
        path = request.url.path
        if any(path.startswith(p) for p in _SKIP_PREFIXES):
            return response

        # Only track authenticated requests
        auth = request.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            return response

        token = auth[7:]
        try:
            self._update_last_seen(token)
        except Exception as exc:
            # Never let middleware errors affect the response
            logger.debug("[ActivityMiddleware] update failed: %s", exc)

        return response

    @staticmethod
    def _update_last_seen(token: str) -> None:
        """
        Touch last_seen_at for the user owning this session token.
        Uses the main auth sessions table to find login_id, then
        updates daily_activity.
        """
        from database import db_fetchone, get_connection
        row = db_fetchone(
            "SELECT login_id FROM sessions "
            "WHERE token = %s AND expires_at > NOW() LIMIT 1",
            (token,),
        )
        if not row:
            return

        login_id = row["login_id"]
        today    = date.today()

        conn = get_connection()
        cur  = conn.cursor()
        try:
            cur.execute(
                "UPDATE daily_activity SET last_seen_at = %s "
                "WHERE login_id = %s AND activity_date = %s",
                (datetime.now(), login_id, today),
            )
        finally:
            cur.close()
            conn.close()
