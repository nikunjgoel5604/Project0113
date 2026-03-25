# main_activity_patch.py
# =========================================================
# This file shows EXACTLY what to add to your existing main.py
# Copy-paste these additions — do NOT replace your main.py
# =========================================================

# ── STEP 1: Add these imports near the top of main.py ──────────────────────

# from activity_routes     import activity_router
# from activity_middleware import ActivityMiddleware

# ── STEP 2: Register middleware AFTER app is created ───────────────────────
# Add this line right after:
#   app = FastAPI(...)

# app.add_middleware(ActivityMiddleware)

# ── STEP 3: Mount the activity router ─────────────────────────────────────
# Add this line right after your existing:
#   app.include_router(simulation_router)

# app.include_router(activity_router)

# ── STEP 4: Update init_db() in database.py ────────────────────────────────
# Call init_activity_tables() inside init_db() to create the two new tables.
# OR just run activity_schema.sql directly against your database.

# ── STEP 5: Call record_login after successful auth ────────────────────────
# In your existing /auth/verify-otp route, AFTER creating the session token:
#
#   from activity_tracker import record_login as _activity_login
#   import secrets as _sec
#   activity_token = _sec.token_hex(32)
#   try:
#       _activity_login(body.login_id, activity_token, ip_address=None, user_agent=None)
#   except Exception:
#       pass  # never let activity tracking break auth
#
# Return activity_token in the response so the frontend can store it:
#   return {
#       ...existing fields...,
#       "activity_token": activity_token,   # ← add this
#   }

# ── STEP 6: Call record_logout in /auth/logout ─────────────────────────────
# In your existing /auth/logout route:
#
#   from activity_tracker import record_logout as _activity_logout
#   # Get activity_token from request body or header, then:
#   try:
#       if activity_token:
#           _activity_logout(activity_token)
#   except Exception:
#       pass

# ══════════════════════════════════════════════════════════════════════════════
# FULL UPDATED main.py SECTION (drop-in for the relevant block)
# ══════════════════════════════════════════════════════════════════════════════

MAIN_PY_IMPORTS_ADDITION = """
# ── Activity Tracking (v1.0) ──────────────────────────────────────────────────
from activity_routes     import activity_router
from activity_middleware import ActivityMiddleware
"""

MAIN_PY_MIDDLEWARE_ADDITION = """
# After: app.add_middleware(CORSMiddleware, ...)
app.add_middleware(ActivityMiddleware)
"""

MAIN_PY_ROUTER_ADDITION = """
# After: app.include_router(simulation_router)
app.include_router(activity_router)
"""

# ── Updated /auth/verify-otp return  (just the return dict change) ──────────

VERIFY_OTP_RETURN_ADDITION = """
# In /auth/verify-otp, add activity token generation:

import secrets as _secrets
from activity_tracker import record_login as _act_login

activity_token = _secrets.token_hex(32)
try:
    _act_login(body.login_id, activity_token)
except Exception:
    activity_token = None   # never break auth flow

return {
    "token":          token,
    "login_id":       user["login_id"],
    "user_id":        user["login_id"],
    "full_name":      f"{user['first_name']} {user['last_name']}".strip(),
    "email":          user["email"],
    "activity_token": activity_token,   # ← NEW
}
"""

# ── Updated /auth/password-login return ─────────────────────────────────────

PASSWORD_LOGIN_RETURN_ADDITION = """
# In /auth/password-login, after token = make_session_token(...):

activity_token = _secrets.token_hex(32)
try:
    _act_login(user["login_id"], activity_token)
except Exception:
    activity_token = None

return {
    "token":          token,
    "login_id":       user["login_id"],
    "user_id":        user["login_id"],
    "full_name":      ...,
    "email":          user["email"],
    "activity_token": activity_token,   # ← NEW
}
"""

# ── Updated /auth/logout ─────────────────────────────────────────────────────

LOGOUT_ADDITION = """
class LogoutRequest(BaseModel):
    activity_token: Optional[str] = None   # Add to existing LogoutRequest or read from body

@app.post("/auth/logout")
def logout(body: LogoutRequest, authorization: Optional[str] = Header(None)):
    if authorization and authorization.startswith("Bearer "):
        db_execute("DELETE FROM sessions WHERE token = %s", (authorization[7:],))

    # ── NEW: close activity session ──
    if body and getattr(body, "activity_token", None):
        try:
            from activity_tracker import record_logout as _act_logout
            _act_logout(body.activity_token)
        except Exception:
            pass

    return {"message": "Logged out successfully"}
"""
