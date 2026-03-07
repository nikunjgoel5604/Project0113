# main.py
# SAVE THIS FILE AT: PROJECT0113/main.py  (ROOT — not inside backend/)
# Run with: python main.py

from fastapi import FastAPI, UploadFile, File, Request, HTTPException, Header
from fastapi.responses import JSONResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from contextlib import asynccontextmanager
from pydantic import BaseModel
import pandas as pd, io, os, time, hashlib, secrets
from datetime import datetime, timedelta
from typing import Optional
from database import init_db, db_fetchone, db_fetchall, db_execute
from backend.eda_engine import perform_eda


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    yield


app = FastAPI(lifespan=lifespan)

BASE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "backend")
app.mount("/static", StaticFiles(directory=os.path.join(BASE_DIR, "static")), name="static")
templates = Jinja2Templates(directory=os.path.join(BASE_DIR, "templates"))


# ═══════════════════════════════════════════
# HELPERS
# ═══════════════════════════════════════════

def hash_password(p: str) -> str:
    return hashlib.sha256(p.encode()).hexdigest()


def make_session_token(user_id: str) -> str:
    token   = secrets.token_hex(32)
    expires = datetime.now() + timedelta(days=30)
    db_execute(
        "INSERT INTO sessions (token, user_id, expires_at) VALUES (%s, %s, %s)",
        (token, user_id, expires)
    )
    return token


def get_user_from_token(token: str):
    return db_fetchone(
        "SELECT u.* FROM sessions s JOIN users u ON u.user_id = s.user_id "
        "WHERE s.token = %s AND s.expires_at > NOW()",
        (token,)
    )


# ═══════════════════════════════════════════
# REQUEST MODELS
# ═══════════════════════════════════════════

class RegisterRequest(BaseModel):
    full_name: str
    email:     str
    password:  str


class LoginRequest(BaseModel):
    email:    str
    password: str


# ═══════════════════════════════════════════
# PERFORMANCE MONITOR
# ═══════════════════════════════════════════

class PerformanceMonitor:
    def __init__(self):
        self.metrics    = {}
        self.start_time = None

    def start(self):
        self.start_time = time.time()

    def log_stage(self, stage_name: str, duration: float = None):
        if duration is None:
            duration = time.time() - self.start_time
        self.metrics[stage_name] = {
            "duration_ms": round(duration * 1000, 2),
            "timestamp":   datetime.now().isoformat()
        }

    def get_total_time(self) -> float:
        return round((time.time() - self.start_time) * 1000, 2) if self.start_time else 0


# ═══════════════════════════════════════════
# PAGE ROUTES
# ═══════════════════════════════════════════

@app.get("/", response_class=HTMLResponse)
def root(request: Request):
    return templates.TemplateResponse("index.html", {"request": request})


@app.get("/home", response_class=HTMLResponse)
def home(request: Request):
    return templates.TemplateResponse("home.html", {"request": request})


# ═══════════════════════════════════════════
# AUTH ROUTES
# ═══════════════════════════════════════════

@app.post("/auth/register")
def register(body: RegisterRequest):
    email = body.email.strip().lower()
    if not email or "@" not in email:
        raise HTTPException(status_code=400, detail="Invalid email")
    if len(body.password) < 6:
        raise HTTPException(status_code=400, detail="Password min 6 chars")
    if not body.full_name.strip():
        raise HTTPException(status_code=400, detail="Name required")
    if db_fetchone("SELECT user_id FROM users WHERE email = %s", (email,)):
        raise HTTPException(status_code=400, detail="Email already registered")

    user_id = secrets.token_hex(8)
    db_execute(
        "INSERT INTO users (user_id, full_name, email, password_hash) VALUES (%s, %s, %s, %s)",
        (user_id, body.full_name.strip(), email, hash_password(body.password))
    )
    return {
        "access_token": make_session_token(user_id),
        "user_id":      user_id,
        "full_name":    body.full_name.strip(),
        "email":        email
    }


@app.post("/auth/login")
def login(body: LoginRequest):
    email = body.email.strip().lower()
    user  = db_fetchone("SELECT * FROM users WHERE email = %s", (email,))
    if not user or user["password_hash"] != hash_password(body.password):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    db_execute(
        "UPDATE users SET last_login = NOW() WHERE user_id = %s",
        (user["user_id"],)
    )
    return {
        "access_token": make_session_token(user["user_id"]),
        "user_id":      user["user_id"],
        "full_name":    user["full_name"],
        "email":        user["email"]
    }


@app.post("/auth/logout")
def logout(authorization: Optional[str] = Header(None)):
    if authorization and authorization.startswith("Bearer "):
        db_execute(
            "DELETE FROM sessions WHERE token = %s",
            (authorization[7:],)
        )
    return {"message": "Logged out"}


@app.get("/auth/verify")
def verify(authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="No token")
    user = get_user_from_token(authorization[7:])
    if not user:
        raise HTTPException(status_code=401, detail="Token invalid or expired")
    return {
        "valid":     True,
        "user_id":   user["user_id"],
        "full_name": user["full_name"],
        "email":     user["email"]
    }


@app.get("/me")
def me(authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Not authenticated")
    user = get_user_from_token(authorization[7:])
    if not user:
        raise HTTPException(status_code=401, detail="Invalid session")
    return {
        "user_id":    user["user_id"],
        "full_name":  user["full_name"],
        "email":      user["email"],
        "created_at": str(user["created_at"])
    }


@app.get("/my-files")
def my_files(authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Not authenticated")
    user = get_user_from_token(authorization[7:])
    if not user:
        raise HTTPException(status_code=401, detail="Invalid session")
    files = db_fetchall(
        "SELECT id, file_name, file_type, file_size_kb, row_count, col_count, uploaded_at "
        "FROM uploaded_files WHERE user_id = %s ORDER BY uploaded_at DESC",
        (user["user_id"],)
    )
    for f in files:
        f["uploaded_at"] = str(f["uploaded_at"])
    return {"files": files, "total": len(files)}


# ═══════════════════════════════════════════
# UPLOAD & EDA ROUTE
# ═══════════════════════════════════════════

@app.post("/upload")
async def upload_file(
    file:          UploadFile          = File(...),
    authorization: Optional[str]       = Header(None)
):
    monitor = PerformanceMonitor()
    monitor.start()

    try:
        contents = await file.read()
        monitor.log_stage("file_read")

        fname = file.filename.lower() if file.filename else ""

        if fname.endswith(".csv"):
            df = pd.read_csv(io.BytesIO(contents))
        elif fname.endswith((".xlsx", ".xls")):
            df = pd.read_excel(io.BytesIO(contents))
        else:
            # FIX: JSONResponse must receive status_code as keyword argument
            return JSONResponse(
                status_code=400,
                content={"error": "Use CSV or Excel"}
            )

        monitor.log_stage("file_parse")
        eda_result = perform_eda(df)
        monitor.log_stage("eda_complete")

        # Save file record to DB if user is logged in
        if authorization and authorization.startswith("Bearer "):
            user = get_user_from_token(authorization[7:])
            if user:
                # Guard against filenames with no extension
                parts   = fname.rsplit(".", 1)
                ext     = parts[-1] if len(parts) == 2 else "unknown"
                size_kb = round(len(contents) / 1024, 2)
                rows    = eda_result.get("overview", {}).get("rows",    None)
                cols    = eda_result.get("overview", {}).get("columns", None)
                db_execute(
                    "INSERT INTO uploaded_files "
                    "(user_id, file_name, file_type, file_size_kb, row_count, col_count) "
                    "VALUES (%s, %s, %s, %s, %s, %s)",
                    (user["user_id"], file.filename, ext, size_kb, rows, cols)
                )

        eda_result["_performance_metrics"] = {
            "stages":          monitor.metrics,
            "total_time_ms":   monitor.get_total_time(),
            "file_size_bytes": len(contents),
            "file_name":       file.filename,
            "processed_at":    datetime.now().isoformat()
        }
        return eda_result

    except Exception as e:
        # FIX: JSONResponse must receive status_code as keyword argument
        return JSONResponse(
            status_code=500,
            content={"error": str(e)}
        )


# ═══════════════════════════════════════════
# UTILITY ROUTES
# ═══════════════════════════════════════════

@app.get("/health")
def health():
    return {
        "status":    "healthy",
        "version":   "3.0",
        "db":        "MySQL",
        "timestamp": datetime.now().isoformat()
    }


@app.get("/stats")
def stats():
    uc = db_fetchone("SELECT COUNT(*) AS cnt FROM users")
    fc = db_fetchone("SELECT COUNT(*) AS cnt FROM uploaded_files")
    return {
        "total_users":   uc["cnt"] if uc else 0,
        "total_uploads": fc["cnt"] if fc else 0
    }


# ═══════════════════════════════════════════
# ENTRY POINT
# ═══════════════════════════════════════════

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=int(os.environ.get("PORT", 8000)),
        reload=True
    )
