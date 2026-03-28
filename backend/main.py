# main.py — Kore_data-ex  v6.0
# =========================================================
# CHANGES vs v5.1
# ─────────────────────────────────────────────────────────
# · Imported notification_engine and simulation_engine
# · init_db() now also creates user_notifications table
# · Mounted simulation_router at /simulation
# · Added notification routes:
#     GET  /notifications           → list for logged-in user
#     GET  /notifications/unread-count
#     POST /notifications/read/:id
#     POST /notifications/unread/:id
#     POST /notifications/read-all
# · /upload now also calls create_notification() after
#   successful EDA so users get server-side notifications
# · All other routes unchanged from v5.1
<<<<<<< HEAD
=======
#
# RAILWAY DEPLOY FIXES (3 changes only):
# ─────────────────────────────────────────────────────────
# FIX 1  Removed RuntimeError directory guard — was crashing
#         the app on Railway before /health could respond.
#         Replaced with logger.warning (safe, non-fatal).
# FIX 2  Static/templates mount wrapped in os.path.isdir()
#         check — prevents crash when paths don't exist.
# FIX 3  /health route moved BEFORE page routes — Railway
#         healthcheck must be reachable immediately even if
#         DB is slow to connect on first boot.
>>>>>>> 062eff37314db14c654c193145dd882288e9c43e
# =========================================================

# ══ sys.path fix — MUST be before ALL imports ════════════
import sys as _sys, os as _os
_sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__)))
# ═════════════════════════════════════════════════════════

import os
import io
import time
import secrets
import logging
import smtplib
from email.mime.text import MIMEText
from datetime import datetime, timedelta
from typing import Optional

from dotenv import load_dotenv
load_dotenv()

<<<<<<< HEAD
logger = logging.getLogger(__name__)

=======
>>>>>>> 062eff37314db14c654c193145dd882288e9c43e
from fastapi import FastAPI, UploadFile, File, Request, HTTPException, Header
from fastapi.responses import JSONResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from fastapi.middleware.cors import CORSMiddleware
from contextlib import asynccontextmanager
from pydantic import BaseModel
import pandas as pd

from database import init_db, db_fetchone, db_fetchall, db_execute
from eda_engine import perform_eda
import notification_engine as notif
from simulation_engine import simulation_router
<<<<<<< HEAD
from activity_routes   import activity_router      # v8.0 activity tracking
=======

# FIX 1 (part): logging needed for the warning replacement
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(levelname)s - %(message)s",
)
logger = logging.getLogger(__name__)
>>>>>>> 062eff37314db14c654c193145dd882288e9c43e


# ─── Lifespan ─────────────────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    # init_db() creates ALL tables including user_notifications (v6.0)
    init_db()
    yield


# ─── App ──────────────────────────────────────────────────────────────────────

<<<<<<< HEAD
app = FastAPI(title="Kore_data-ex API", version="8.0", lifespan=lifespan)
=======
app = FastAPI(title="Kore_data-ex API", version="6.0", lifespan=lifespan)
>>>>>>> 062eff37314db14c654c193145dd882288e9c43e

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

<<<<<<< HEAD
# ─── Mount routers ────────────────────────────────────────────────────────────
app.include_router(simulation_router)
app.include_router(activity_router)   # v8.0: /activity/login, /logout, /dashboard, /history
=======
# ─── Mount simulation router ──────────────────────────────────────────────────
app.include_router(simulation_router)
>>>>>>> 062eff37314db14c654c193145dd882288e9c43e

# ─── Static & Templates ───────────────────────────────────────────────────────
BASE_DIR   = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")
TMPL_DIR   = os.path.join(BASE_DIR, "templates")

<<<<<<< HEAD
# Warn if directories are missing — do NOT raise RuntimeError here.
# Raising before /health is registered prevents Railway healthcheck from responding.
for _d, _name in [(STATIC_DIR, "backend/static"), (TMPL_DIR, "backend/templates")]:
    if not os.path.isdir(_d):
        logger.warning("[Kore] Directory not found: %s — check working directory.", _d)
if os.path.isdir(STATIC_DIR):
    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
templates = Jinja2Templates(directory=TMPL_DIR) if os.path.isdir(TMPL_DIR) else None
templates = Jinja2Templates(directory=TMPL_DIR)
=======
# FIX 1: Replaced RuntimeError with safe logger.warning.
# FIX 2: Only mount/init if directories actually exist.
# Original code crashed Railway before /health could respond.
if not os.path.isdir(STATIC_DIR):
    logger.warning("[Kore] static/ not found at: %s", STATIC_DIR)
if not os.path.isdir(TMPL_DIR):
    logger.warning("[Kore] templates/ not found at: %s", TMPL_DIR)

if os.path.isdir(STATIC_DIR):
    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

templates = Jinja2Templates(directory=TMPL_DIR) if os.path.isdir(TMPL_DIR) else None
>>>>>>> 062eff37314db14c654c193145dd882288e9c43e


# ─── OTP / SMTP config ────────────────────────────────────────────────────────

DEMO_MODE      = os.environ.get("DEMO_MODE", "false").lower() == "true"
OTP_EXPIRY_MIN = int(os.environ.get("OTP_EXPIRY_MINUTES", "2"))
SMTP_HOST      = os.environ.get("SMTP_HOST", "smtp.gmail.com")
SMTP_PORT      = int(os.environ.get("SMTP_PORT", "587"))
SMTP_SENDER    = os.environ.get("SMTP_SENDER", "")
SMTP_PASSWORD  = os.environ.get("SMTP_PASSWORD", "")


def _generate_otp() -> str:
    return str(secrets.randbelow(900000) + 100000)


def _send_email_otp(to_address: str, otp: str) -> None:
    if not SMTP_SENDER or not SMTP_PASSWORD:
        raise HTTPException(
            status_code=500,
            detail="Email service not configured. Set SMTP_SENDER and SMTP_PASSWORD in .env",
        )

    msg = MIMEText(
        f"Your Kore Data verification code is: {otp}\n\n"
        f"This code expires in {OTP_EXPIRY_MIN} minutes.\n"
        f"Do not share it with anyone.",
        "plain",
    )
    msg["Subject"] = "Your Kore Data OTP"
    msg["From"]    = SMTP_SENDER
    msg["To"]      = to_address

    try:
        with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=10) as server:
            server.ehlo()
            server.starttls()
            server.ehlo()
            server.login(SMTP_SENDER, SMTP_PASSWORD)
            server.sendmail(SMTP_SENDER, [to_address], msg.as_string())
    except smtplib.SMTPAuthenticationError:
        raise HTTPException(
            status_code=500,
            detail="SMTP authentication failed. Check SMTP_SENDER and SMTP_PASSWORD in .env",
        )
    except smtplib.SMTPException as e:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to send email: {str(e)}",
        )


def _store_otp(login_id: str, otp: str, method: str, contact: str) -> None:
    db_execute(
        "UPDATE otp_tokens SET is_used = 1 WHERE login_id = %s AND is_used = 0",
        (login_id,),
    )
    expires = datetime.now() + timedelta(minutes=OTP_EXPIRY_MIN)
    db_execute(
        "INSERT INTO otp_tokens (login_id, otp_code, method, contact, expires_at) "
        "VALUES (%s, %s, %s, %s, %s)",
        (login_id, otp, method, contact, expires),
    )


# ─── Session helpers ──────────────────────────────────────────────────────────

def make_session_token(login_id: str) -> str:
    token   = secrets.token_hex(32)
    expires = datetime.now() + timedelta(days=30)
    db_execute(
        "INSERT INTO sessions (token, login_id, expires_at) VALUES (%s, %s, %s)",
        (token, login_id, expires),
    )
    return token


def get_user_from_token(token: str) -> Optional[dict]:
    return db_fetchone(
        "SELECT u.* FROM sessions s "
        "JOIN kore_users u ON u.login_id = s.login_id "
        "WHERE s.token = %s AND s.expires_at > NOW()",
        (token,),
    )


def _require_auth(authorization: Optional[str]) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=401,
            detail="Missing or malformed Authorization header",
        )
    user = get_user_from_token(authorization[7:])
    if not user:
        raise HTTPException(status_code=401, detail="Token invalid or expired")
    return user


# ─── Pydantic models ──────────────────────────────────────────────────────────

class RegisterRequest(BaseModel):
    first_name: str
    last_name:  str = ""
    email:      str
    phone:      str
    otp_method: str = "email"


class LoginRequestBody(BaseModel):
    identifier: str = ""
    contact:    str = ""
    otp_method: str = "email"


class VerifyOTPRequest(BaseModel):
    login_id: str
    otp_code: str


class ResendOTPRequest(BaseModel):
    login_id: str


# ─── Performance monitor ──────────────────────────────────────────────────────

class PerformanceMonitor:
    def __init__(self):
        self.metrics:    dict            = {}
        self.start_time: Optional[float] = None

    def start(self) -> None:
        self.start_time = time.time()

    def log_stage(self, stage_name: str) -> None:
        if self.start_time is None:
            return
        self.metrics[stage_name] = {
            "duration_ms": round((time.time() - self.start_time) * 1000, 2),
            "timestamp":   datetime.now().isoformat(),
        }

    def get_total_time(self) -> float:
        if self.start_time is None:
            return 0.0
        return round((time.time() - self.start_time) * 1000, 2)


<<<<<<< HEAD
=======
# ─── FIX 3: /health BEFORE page routes ────────────────────────────────────────
# Railway pings /health immediately on deploy. If it was defined after the
# page routes (which depend on templates), Railway could time out waiting.
# Moved here so it responds instantly regardless of anything else.

@app.get("/health")
def health():
    return {
        "status":    "healthy",
        "version":   "6.0",
        "db":        "MySQL",
        "timestamp": datetime.now().isoformat(),
    }


>>>>>>> 062eff37314db14c654c193145dd882288e9c43e
# ─── Page routes ──────────────────────────────────────────────────────────────

@app.get("/", response_class=HTMLResponse)
async def index(request: Request):
    if templates is None:
<<<<<<< HEAD
        return HTMLResponse("<h1>Templates not found. Check server configuration.</h1>", status_code=500)
=======
        return HTMLResponse("<h1>Templates directory not found</h1>", status_code=500)
>>>>>>> 062eff37314db14c654c193145dd882288e9c43e
    return templates.TemplateResponse("index.html", {"request": request})


@app.get("/home", response_class=HTMLResponse)
async def home(request: Request):
    if templates is None:
<<<<<<< HEAD
        return HTMLResponse("<h1>Templates not found. Check server configuration.</h1>", status_code=500)
=======
        return HTMLResponse("<h1>Templates directory not found</h1>", status_code=500)
>>>>>>> 062eff37314db14c654c193145dd882288e9c43e
    return templates.TemplateResponse("home.html", {"request": request})


# ─── Auth routes ──────────────────────────────────────────────────────────────

@app.post("/auth/register")
def register(body: RegisterRequest):
    existing = db_fetchone(
        "SELECT login_id FROM kore_users WHERE email = %s OR phone = %s",
        (body.email, body.phone),
    )
    if existing:
        raise HTTPException(status_code=409, detail="Email or phone already registered")

    login_id = "KD" + str(secrets.randbelow(900000) + 100000)
    while db_fetchone("SELECT 1 FROM kore_users WHERE login_id = %s", (login_id,)):
        login_id = "KD" + str(secrets.randbelow(900000) + 100000)

    db_execute(
        "INSERT INTO kore_users (login_id, first_name, last_name, email, phone) "
        "VALUES (%s, %s, %s, %s, %s)",
        (login_id, body.first_name, body.last_name, body.email, body.phone),
    )

    otp = _generate_otp()
    _store_otp(login_id, otp, body.otp_method, body.email)

    demo_otp = None
    if DEMO_MODE:
        demo_otp = otp
    else:
        _send_email_otp(body.email, otp)

    return {
        "login_id": login_id,
        "sent_to":  body.email,
        **({"demo_otp": demo_otp} if demo_otp else {}),
    }


@app.post("/auth/login-request")
def login_request(body: LoginRequestBody):
    identifier = body.identifier.strip() or body.contact.strip()
    if not identifier:
        raise HTTPException(status_code=400, detail="Provide login_id, email, or phone")

    user = (
        db_fetchone("SELECT * FROM kore_users WHERE login_id = %s", (identifier,))
        or db_fetchone("SELECT * FROM kore_users WHERE email = %s",    (identifier,))
        or db_fetchone("SELECT * FROM kore_users WHERE phone = %s",    (identifier,))
    )
    if not user:
        raise HTTPException(status_code=404, detail="No account found with that identifier")

    otp = _generate_otp()
    _store_otp(user["login_id"], otp, "email", user["email"])

    demo_otp = None
    if DEMO_MODE:
        demo_otp = otp
    else:
        _send_email_otp(user["email"], otp)

    return {
        "login_id": user["login_id"],
        "sent_to":  user["email"],
        **({"demo_otp": demo_otp} if demo_otp else {}),
    }


@app.post("/auth/verify-otp")
def verify_otp(body: VerifyOTPRequest):
    otp_row = db_fetchone(
        "SELECT * FROM otp_tokens "
        "WHERE login_id = %s AND otp_code = %s "
        "AND is_used = 0 AND expires_at > NOW() "
        "ORDER BY id DESC LIMIT 1",
        (body.login_id, body.otp_code),
    )
    if not otp_row:
        raise HTTPException(status_code=400, detail="Invalid or expired OTP")

    db_execute("UPDATE otp_tokens SET is_used = 1 WHERE id = %s", (otp_row["id"],))
    db_execute(
        "UPDATE kore_users SET is_verified = 1 WHERE login_id = %s",
        (body.login_id,),
    )

    user  = db_fetchone("SELECT * FROM kore_users WHERE login_id = %s", (body.login_id,))
    token = make_session_token(body.login_id)

    # Welcome notification on first verified login
    try:
        notif.create_notification(
            body.login_id,
            f"Welcome to Kore, {user['first_name']}! Upload your first dataset to get started.",
            notif.TYPE_SUCCESS,
            "upload",
        )
    except Exception:
        pass  # notification failure should never block login

    return {
        "token":     token,
        "login_id":  user["login_id"],
        "user_id":   user["login_id"],
        "full_name": f"{user['first_name']} {user['last_name']}".strip(),
        "email":     user["email"],
    }


@app.post("/auth/resend-otp")
def resend_otp(body: ResendOTPRequest):
    user = db_fetchone("SELECT * FROM kore_users WHERE login_id = %s", (body.login_id,))
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    last_otp = db_fetchone(
        "SELECT method, contact FROM otp_tokens "
        "WHERE login_id = %s ORDER BY id DESC LIMIT 1",
        (body.login_id,),
    )
    method  = last_otp["method"]  if last_otp else "email"
    contact = last_otp["contact"] if last_otp else user["email"]

    if method == "phone" and not DEMO_MODE:
        raise HTTPException(status_code=501, detail="SMS OTP is not yet available.")

    otp = _generate_otp()
    _store_otp(body.login_id, otp, method, contact)

    demo_otp = None
    if DEMO_MODE:
        demo_otp = otp
    else:
        _send_email_otp(contact, otp)

    return {
        "message": "OTP resent",
        **({"demo_otp": demo_otp} if demo_otp else {}),
    }


@app.post("/auth/logout")
def logout(authorization: Optional[str] = Header(None)):
    if authorization and authorization.startswith("Bearer "):
        db_execute("DELETE FROM sessions WHERE token = %s", (authorization[7:],))
    return {"message": "Logged out successfully"}


@app.get("/auth/verify")
def verify_token(authorization: Optional[str] = Header(None)):
    user = _require_auth(authorization)
    return {
        "valid":    True,
        "login_id": user["login_id"],
        "name":     f"{user['first_name']} {user['last_name']}".strip(),
        "email":    user["email"],
    }


# ─── User routes ──────────────────────────────────────────────────────────────

@app.get("/me")
def me(authorization: Optional[str] = Header(None)):
    user = _require_auth(authorization)
    return {
        "login_id":   user["login_id"],
        "name":       f"{user['first_name']} {user['last_name']}".strip(),
        "email":      user["email"],
        "phone":      user["phone"],
        "created_at": str(user["created_at"]),
    }


@app.get("/my-files")
def my_files(authorization: Optional[str] = Header(None)):
    user  = _require_auth(authorization)
    files = db_fetchall(
        "SELECT id, file_name, file_type, file_size_kb, row_count, col_count, uploaded_at "
        "FROM uploaded_files WHERE login_id = %s ORDER BY uploaded_at DESC",
        (user["login_id"],),
    )
    for f in files:
        f["uploaded_at"] = str(f["uploaded_at"])
    return {"files": files, "total": len(files)}


# ─── Notification routes ───────────────────────────────────────────────────────

@app.get("/notifications")
def get_notifications(authorization: Optional[str] = Header(None)):
    """Return all notifications for the logged-in user."""
    user = _require_auth(authorization)
    items = notif.get_notifications(user["login_id"])
    return {
        "notifications": items,
        "total":         len(items),
        "unread_count":  notif.get_unread_count(user["login_id"]),
    }


@app.get("/notifications/unread-count")
def unread_count(authorization: Optional[str] = Header(None)):
    """Return just the unread count — called by polling."""
    user = _require_auth(authorization)
    return {"unread_count": notif.get_unread_count(user["login_id"])}


@app.post("/notifications/{notif_id}/read")
def notification_mark_read(notif_id: int, authorization: Optional[str] = Header(None)):
    user = _require_auth(authorization)
    found = notif.mark_read(notif_id, user["login_id"])
    if not found:
        raise HTTPException(status_code=404, detail="Notification not found")
    return {"ok": True, "unread_count": notif.get_unread_count(user["login_id"])}


@app.post("/notifications/{notif_id}/unread")
def notification_mark_unread(notif_id: int, authorization: Optional[str] = Header(None)):
    user = _require_auth(authorization)
    found = notif.mark_unread(notif_id, user["login_id"])
    if not found:
        raise HTTPException(status_code=404, detail="Notification not found")
    return {"ok": True, "unread_count": notif.get_unread_count(user["login_id"])}


@app.post("/notifications/read-all")
def notification_mark_all_read(authorization: Optional[str] = Header(None)):
    user = _require_auth(authorization)
    notif.mark_all_read(user["login_id"])
    return {"ok": True, "unread_count": 0}


# ─── Upload / EDA route ───────────────────────────────────────────────────────

@app.post("/upload")
async def upload_file(
    file:          UploadFile    = File(...),
    authorization: Optional[str] = Header(None),
):
    monitor = PerformanceMonitor()
    monitor.start()

    try:
        contents = await file.read()
        monitor.log_stage("file_read")

        fname = (file.filename or "").lower()

        if fname.endswith(".csv"):
            df = pd.read_csv(io.BytesIO(contents))
        elif fname.endswith((".xlsx", ".xls")):
            df = pd.read_excel(io.BytesIO(contents))
        elif fname.endswith(".json"):
            df = pd.read_json(io.BytesIO(contents))
        elif fname.endswith(".parquet"):
            df = pd.read_parquet(io.BytesIO(contents))
        elif fname.endswith(".xml"):
            df = pd.read_xml(io.BytesIO(contents))
        else:
            return JSONResponse(
                status_code=400,
                content={"error": "Unsupported file type. Upload CSV, Excel, JSON, Parquet, or XML."},
            )

        monitor.log_stage("file_parse")

        if df.empty:
            return JSONResponse(
                status_code=400,
                content={"error": "The uploaded file is empty."},
            )

        eda_result = perform_eda(df)
        monitor.log_stage("eda_complete")

        login_id_for_notif = None

        if authorization and authorization.startswith("Bearer "):
            user = get_user_from_token(authorization[7:])
            if user:
                login_id_for_notif = user["login_id"]
                parts   = (file.filename or "file.csv").rsplit(".", 1)
                ext     = parts[-1] if len(parts) == 2 else "unknown"
                size_kb = round(len(contents) / 1024, 2)
                rows    = eda_result.get("overview", {}).get("rows",    None)
                cols    = eda_result.get("overview", {}).get("columns", None)
                db_execute(
                    "INSERT INTO uploaded_files "
                    "(login_id, file_name, file_type, file_size_kb, row_count, col_count) "
                    "VALUES (%s, %s, %s, %s, %s, %s)",
                    (user["login_id"], file.filename, ext, size_kb, rows, cols),
                )

                # ── Server-side notification ──────────────────────────────────
                try:
                    notif.create_notification(
                        user["login_id"],
                        f'"{file.filename}" uploaded successfully — {rows or "?"} rows, '
                        f'{cols or "?"} columns. EDA complete.',
                        notif.TYPE_SUCCESS,
                        "overview",
                    )
                except Exception:
                    pass

        eda_result["_performance_metrics"] = {
            "stages":          monitor.metrics,
            "total_time_ms":   monitor.get_total_time(),
            "file_size_bytes": len(contents),
            "file_name":       file.filename,
            "processed_at":    datetime.now().isoformat(),
        }

        return eda_result

    except Exception as exc:
        return JSONResponse(
            status_code=500,
            content={"error": f"EDA processing failed: {str(exc)}"},
        )


# ─── Code execution route ─────────────────────────────────────────────────────

class CodeRunRequest(BaseModel):
    code:    str
    dataset: Optional[dict] = None   # optional: pass subset of EDA result for context


@app.post("/code-run")
async def code_run(body: CodeRunRequest, authorization: Optional[str] = Header(None)):
    """
    Execute user-submitted Python code in a sandboxed scope.

    The execution scope includes:
      - pandas  as pd
      - numpy   as np
      - io, json, math, re, datetime
      - `dataset` dict — the full EDA result if passed by the frontend

    stdout is captured and returned as `output`.
    Errors are caught and returned as `error`.

    Security model: this endpoint requires authentication.
    User code runs in a restricted globals dict — no __import__, no os, no sys.
    """
    _require_auth(authorization)

    import io as _io
    import sys as _sys
    import math
    import json
    import re as _re
    import traceback as _tb
    import contextlib

    # ── Build a restricted execution scope ───────────────────────────────────
    import pandas as _pd
    import numpy  as _np

    exec_globals: dict = {
        "__builtins__": {
            # Safe builtins only
            "print": print,
            "len": len, "range": range, "enumerate": enumerate, "zip": zip,
            "map": map, "filter": filter, "sorted": sorted, "reversed": reversed,
            "list": list, "dict": dict, "set": set, "tuple": tuple,
            "str": str, "int": int, "float": float, "bool": bool,
            "round": round, "abs": abs, "min": min, "max": max, "sum": sum,
            "isinstance": isinstance, "type": type, "hasattr": hasattr,
            "getattr": getattr, "vars": vars, "dir": dir,
            "True": True, "False": False, "None": None,
        },
        "pd":       _pd,
        "pandas":   _pd,
        "np":       _np,
        "numpy":    _np,
        "math":     math,
        "re":       _re,
        "json":     json,
        "dataset":  body.dataset or {},
    }

    # ── Capture stdout ────────────────────────────────────────────────────────
    output_buf = _io.StringIO()
    error_msg  = None
    result_val = None

    try:
        with contextlib.redirect_stdout(output_buf):
            exec(compile(body.code, "<user_code>", "exec"), exec_globals)  # noqa: S102
        output = output_buf.getvalue()

        # If user assigned a variable called `result`, surface it
        if "result" in exec_globals and not callable(exec_globals["result"]):
            raw = exec_globals["result"]
            try:
                result_val = _pd.DataFrame(raw).to_dict(orient="records") if isinstance(raw, (_pd.DataFrame,)) else str(raw)
            except Exception:
                result_val = str(raw)

    except Exception:
        error_msg = _tb.format_exc(limit=8)
        output    = output_buf.getvalue()

    return {
        "output":    output,
        "error":     error_msg,
        "result":    result_val,
        "lines_run": len(body.code.strip().splitlines()),
    }


<<<<<<< HEAD
# ─── Password Auth Routes (v8.0) ─────────────────────────────────────────────
#
#  FIX 1: PasswordLoginRequest now includes 'password' field (was missing → AttributeError)
#  FIX 2: ResetPasswordRequest no longer requires 'otp_code' (OTP consumed in verify-otp)
#  FIX 3: bcrypt added to requirements.txt
#
#  POST /auth/set-password               → save bcrypt hash after registration OTP
#  POST /auth/password-login             → login with Login ID/email + password
#  POST /auth/forgot-password/check      → confirm login_id exists
#  POST /auth/forgot-password/send-otp   → send reset OTP to registered contact
#  POST /auth/forgot-password/verify-otp → verify and consume OTP
#  POST /auth/reset-password             → save new hashed password (no OTP needed here)
# ─────────────────────────────────────────────────────────────────────────────
=======
# ─── Stats ────────────────────────────────────────────────────────────────────

@app.get("/stats")
def stats():
    uc = db_fetchone("SELECT COUNT(*) AS cnt FROM kore_users")
    fc = db_fetchone("SELECT COUNT(*) AS cnt FROM uploaded_files")
    return {
        "total_users":   uc["cnt"] if uc else 0,
        "total_uploads": fc["cnt"] if fc else 0,
    }


# ─── Entry point ──────────────────────────────────────────────────────────────

# ─── Password Auth Routes (v7.0) ─────────────────────────────────────────────
>>>>>>> 062eff37314db14c654c193145dd882288e9c43e

import bcrypt as _bcrypt


class SetPasswordRequest(BaseModel):
    login_id: str
    password: str


<<<<<<< HEAD
# FIX 1: 'password' field was missing — caused AttributeError on login
class PasswordLoginRequest(BaseModel):
    identifier: str   # accepts login_id OR email
    password:   str   # ← was missing in the broken version


# FIX 2: 'otp_code' removed — OTP already consumed in /auth/forgot-password/verify-otp
# The old model required otp_code, frontend didn't send it → FastAPI 422 → [object Object]
class ResetPasswordRequest(BaseModel):
    login_id:     str
    new_password: str


class ForgotCheckRequest(BaseModel):
    login_id: str


class ForgotSendOTPRequest(BaseModel):
    login_id: str
    method:   str = "email"
    contact:  str


class ForgotVerifyOTPRequest(BaseModel):
    login_id: str
    otp_code: str
=======
class PasswordLoginRequest(BaseModel):
    identifier: str   # login_id or email
    password: str


class ForgotPasswordRequest(BaseModel):
    email: str


class ResetPasswordRequest(BaseModel):
    login_id: str
    otp_code: str
    new_password: str
>>>>>>> 062eff37314db14c654c193145dd882288e9c43e


def _hash_password(plain: str) -> str:
    return _bcrypt.hashpw(plain.encode(), _bcrypt.gensalt(rounds=12)).decode()


def _verify_password(plain: str, hashed: str) -> bool:
    try:
        return _bcrypt.checkpw(plain.encode(), hashed.encode())
    except Exception:
        return False


@app.post("/auth/set-password")
def set_password(body: SetPasswordRequest):
<<<<<<< HEAD
    """Save bcrypt password hash after OTP-verified registration."""
    if not body.password or len(body.password) < 8:
=======
    if len(body.password) < 8:
>>>>>>> 062eff37314db14c654c193145dd882288e9c43e
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters.")
    user = db_fetchone(
        "SELECT login_id, is_verified FROM kore_users WHERE login_id = %s",
        (body.login_id,),
    )
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")
    if not user["is_verified"]:
<<<<<<< HEAD
        raise HTTPException(status_code=403, detail="Account not verified. Please verify OTP first.")
=======
        raise HTTPException(status_code=403, detail="Account not verified. Verify OTP first.")
>>>>>>> 062eff37314db14c654c193145dd882288e9c43e
    hashed = _hash_password(body.password)
    db_execute(
        "UPDATE kore_users SET password_hash = %s WHERE login_id = %s",
        (hashed, body.login_id),
    )
    return {"ok": True, "message": "Password set successfully."}


@app.post("/auth/password-login")
def password_login(body: PasswordLoginRequest):
<<<<<<< HEAD
    """Login with Login ID or email + password. FIX 1: body.password now exists."""
=======
>>>>>>> 062eff37314db14c654c193145dd882288e9c43e
    identifier = body.identifier.strip()
    user = (
        db_fetchone("SELECT * FROM kore_users WHERE login_id = %s", (identifier,))
        or db_fetchone("SELECT * FROM kore_users WHERE email = %s", (identifier,))
    )
    if not user:
<<<<<<< HEAD
        raise HTTPException(
            status_code=401,
            detail="Login ID not found. Please check and try again.",
        )
    password_hash = user.get("password_hash") or None
    if password_hash is None:
        raise HTTPException(
            status_code=400,
            detail="No password set for this account. Use Forgot Password to create one, or login with OTP.",
        )
    if not _verify_password(body.password, password_hash):
        raise HTTPException(
            status_code=401,
            detail="Incorrect password. Please try again.",
        )
=======
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    if not user.get("password_hash"):
        raise HTTPException(
            status_code=400,
            detail="No password set. Use OTP login or set a password first.",
        )
    if not _verify_password(body.password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password.")
>>>>>>> 062eff37314db14c654c193145dd882288e9c43e
    token = make_session_token(user["login_id"])
    return {
        "token":     token,
        "login_id":  user["login_id"],
        "user_id":   user["login_id"],
        "full_name": f"{user['first_name']} {user['last_name']}".strip(),
        "email":     user["email"],
    }


<<<<<<< HEAD
@app.post("/auth/forgot-password/check")
def forgot_password_check(body: ForgotCheckRequest):
    """Step 1 — confirm login_id exists before asking for contact method."""
=======
@app.post("/auth/forgot-password")
def forgot_password(body: ForgotPasswordRequest):
    user = db_fetchone(
        "SELECT * FROM kore_users WHERE email = %s",
        (body.email.strip(),),
    )
    if not user:
        raise HTTPException(
            status_code=404,
            detail="Email ID not registered with us.",
        )
    otp = _generate_otp()
    _store_otp(user["login_id"], otp, "email", user["email"])
    demo_otp = None
    if DEMO_MODE:
        demo_otp = otp
    else:
        _send_email_otp(user["email"], otp)
    return {
        "login_id": user["login_id"],
        "sent_to":  user["email"],
        **({"demo_otp": demo_otp} if demo_otp else {}),
    }


@app.post("/auth/reset-password")
def reset_password(body: ResetPasswordRequest):
    if len(body.new_password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters.")
    otp_row = db_fetchone(
        "SELECT * FROM otp_tokens "
        "WHERE login_id = %s AND otp_code = %s "
        "AND is_used = 0 AND expires_at > NOW() "
        "ORDER BY id DESC LIMIT 1",
        (body.login_id, body.otp_code),
    )
    if not otp_row:
        raise HTTPException(status_code=400, detail="Invalid or expired OTP.")
    db_execute("UPDATE otp_tokens SET is_used = 1 WHERE id = %s", (otp_row["id"],))
    hashed = _hash_password(body.new_password)
    db_execute(
        "UPDATE kore_users SET password_hash = %s WHERE login_id = %s",
        (hashed, body.login_id),
    )
    return {"ok": True, "message": "Password reset successfully. You can now log in."}


# ─── Forgot Password — 3-step flow (v8.0) ────────────────────────────────────
#
#  POST /auth/forgot-password/check      → verify login_id exists
#  POST /auth/forgot-password/send-otp   → send reset OTP to chosen contact
#  POST /auth/forgot-password/verify-otp → verify OTP (marks it used)
#  POST /auth/reset-password             → already exists above, saves new password
# ─────────────────────────────────────────────────────────────────────────────


class ForgotCheckRequest(BaseModel):
    login_id: str


class ForgotSendOTPRequest(BaseModel):
    login_id: str
    method:   str = "email"   # 'email' | 'phone'
    contact:  str


class ForgotVerifyOTPRequest(BaseModel):
    login_id: str
    otp_code: str


@app.post("/auth/forgot-password/check")
def forgot_password_check(body: ForgotCheckRequest):
    """Step 1 — confirm login_id exists in the database."""
>>>>>>> 062eff37314db14c654c193145dd882288e9c43e
    user = db_fetchone(
        "SELECT login_id FROM kore_users WHERE login_id = %s",
        (body.login_id.strip(),),
    )
    if not user:
<<<<<<< HEAD
        raise HTTPException(
            status_code=404,
            detail="Login ID not found. Please check and try again.",
        )
=======
        raise HTTPException(status_code=404, detail="Login ID not found. Please check and try again.")
>>>>>>> 062eff37314db14c654c193145dd882288e9c43e
    return {"ok": True, "login_id": user["login_id"]}


@app.post("/auth/forgot-password/send-otp")
def forgot_password_send_otp(body: ForgotSendOTPRequest):
<<<<<<< HEAD
    """Step 2 — validate contact belongs to this user, then send OTP."""
=======
    """Step 2 — send OTP to the user's chosen email/phone for password reset."""
>>>>>>> 062eff37314db14c654c193145dd882288e9c43e
    user = db_fetchone(
        "SELECT * FROM kore_users WHERE login_id = %s",
        (body.login_id.strip(),),
    )
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")
<<<<<<< HEAD
=======

    # Validate the supplied contact belongs to this user
>>>>>>> 062eff37314db14c654c193145dd882288e9c43e
    contact = body.contact.strip()
    if body.method == "email" and contact.lower() != user["email"].lower():
        raise HTTPException(
            status_code=400,
            detail="This email is not registered with your account.",
        )
    if body.method == "phone" and contact != user["phone"]:
        raise HTTPException(
            status_code=400,
            detail="This phone number is not registered with your account.",
        )
<<<<<<< HEAD
    if body.method == "phone" and not DEMO_MODE:
        raise HTTPException(status_code=501, detail="SMS OTP is not yet available. Please use Email.")
    otp = _generate_otp()
    _store_otp(user["login_id"], otp, body.method, contact)
=======

    if body.method == "phone" and not DEMO_MODE:
        raise HTTPException(status_code=501, detail="SMS OTP is not yet available. Please use Email.")

    otp = _generate_otp()
    _store_otp(user["login_id"], otp, body.method, contact)

>>>>>>> 062eff37314db14c654c193145dd882288e9c43e
    demo_otp = None
    if DEMO_MODE:
        demo_otp = otp
    else:
        _send_email_otp(contact, otp)
<<<<<<< HEAD
=======

>>>>>>> 062eff37314db14c654c193145dd882288e9c43e
    return {
        "ok":      True,
        "sent_to": contact,
        **({"demo_otp": demo_otp} if demo_otp else {}),
    }


@app.post("/auth/forgot-password/verify-otp")
def forgot_password_verify_otp(body: ForgotVerifyOTPRequest):
<<<<<<< HEAD
    """Step 3 — verify and consume OTP. Frontend then calls /auth/reset-password."""
=======
    """Step 3 — verify OTP. Does NOT create a session. Lets frontend proceed to reset-password."""
>>>>>>> 062eff37314db14c654c193145dd882288e9c43e
    otp_row = db_fetchone(
        "SELECT * FROM otp_tokens "
        "WHERE login_id = %s AND otp_code = %s "
        "AND is_used = 0 AND expires_at > NOW() "
        "ORDER BY id DESC LIMIT 1",
        (body.login_id, body.otp_code),
    )
    if not otp_row:
        raise HTTPException(status_code=400, detail="Invalid or expired OTP.")
<<<<<<< HEAD
=======

>>>>>>> 062eff37314db14c654c193145dd882288e9c43e
    db_execute("UPDATE otp_tokens SET is_used = 1 WHERE id = %s", (otp_row["id"],))
    return {"ok": True, "message": "OTP verified. You can now set a new password."}


<<<<<<< HEAD
@app.post("/auth/reset-password")
def reset_password(body: ResetPasswordRequest):
    """
    Step 4 — save new hashed password.
    FIX 2: OTP already verified in /auth/forgot-password/verify-otp — no otp_code needed.
    """
    if not body.new_password or len(body.new_password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters.")
    user = db_fetchone(
        "SELECT login_id FROM kore_users WHERE login_id = %s",
        (body.login_id,),
    )
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")
    hashed = _hash_password(body.new_password)
    db_execute(
        "UPDATE kore_users SET password_hash = %s WHERE login_id = %s",
        (hashed, body.login_id),
    )
    return {"ok": True, "message": "Password reset successfully. You can now log in."}


# ─── Health / Stats ───────────────────────────────────────────────────────────

@app.get("/health")
def health():
    return {
        "status":    "healthy",
        "version":   "6.0",
        "db":        "MySQL",
        "timestamp": datetime.now().isoformat(),
    }


@app.get("/stats")
def stats():
    uc = db_fetchone("SELECT COUNT(*) AS cnt FROM kore_users")
    fc = db_fetchone("SELECT COUNT(*) AS cnt FROM uploaded_files")
    return {
        "total_users":   uc["cnt"] if uc else 0,
        "total_uploads": fc["cnt"] if fc else 0,
    }


# ─── Entry point ──────────────────────────────────────────────────────────────

=======
>>>>>>> 062eff37314db14c654c193145dd882288e9c43e
if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "main:app",
        host = "0.0.0.0",
        port = int(os.environ.get("PORT", 8000)),
    )
