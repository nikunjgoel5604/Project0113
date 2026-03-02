from fastapi import FastAPI, UploadFile, File, Request, Header
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel

import pandas as pd
import io
import os
import time
from datetime import datetime

# =====================================================
# IMPORTS — fixed for: uvicorn backend.main:app --reload
# =====================================================
from backend.eda_engine import perform_eda
from backend.db import init_db
from backend.models import (
    create_user, get_user_by_email, get_user_by_id,
    save_file_record, get_user_files,
    save_analysis, get_user_analyses
)
from backend.auth import hash_password, verify_password, create_token, decode_token


# =====================================================
# FASTAPI APP
# =====================================================
app = FastAPI()


# =====================================================
# STARTUP — init database tables
# =====================================================
@app.on_event("startup")
def startup_event():
    try:
        init_db()
    except Exception as e:
        print(f"⚠️  DB init skipped (no DB connected): {e}")


# =====================================================
# BASE DIRECTORY
# =====================================================
BASE_DIR = os.path.dirname(os.path.abspath(__file__))

app.mount(
    "/static",
    StaticFiles(directory=os.path.join(BASE_DIR, "static")),
    name="static"
)

templates = Jinja2Templates(
    directory=os.path.join(BASE_DIR, "templates")
)


# =====================================================
# HELPER — get user from Authorization header
# =====================================================
def get_current_user(authorization: str = None):
    """
    Reads 'Authorization: Bearer <token>' header.
    Returns user_id and email, or None if invalid.
    """
    if not authorization or not authorization.startswith("Bearer "):
        return None
    token = authorization.split(" ")[1]
    try:
        return decode_token(token)
    except Exception:
        return None


# =====================================================
# PERFORMANCE MONITOR
# =====================================================
class PerformanceMonitor:
    def __init__(self):
        self.metrics = {}
        self.start_time = None

    def start(self):
        self.start_time = time.time()

    def log_stage(self, stage_name, duration=None):
        if duration is None:
            duration = time.time() - self.start_time
        self.metrics[stage_name] = {
            "duration_ms": round(duration * 1000, 2),
            "timestamp": datetime.now().isoformat()
        }

    def get_total_time(self):
        if not self.start_time:
            return 0
        return round((time.time() - self.start_time) * 1000, 2)


# =====================================================
# REQUEST SCHEMAS
# =====================================================
class RegisterRequest(BaseModel):
    name:     str
    email:    str
    password: str

class LoginRequest(BaseModel):
    email:    str
    password: str


# =====================================================
# HOME ROUTE
# =====================================================
@app.get("/")
def home(request: Request):
    return templates.TemplateResponse("index.html", {"request": request})


# =====================================================
# AUTH — REGISTER
# =====================================================
@app.post("/register")
def register(body: RegisterRequest):
    hashed = hash_password(body.password)
    user_id = create_user(body.name, body.email, hashed)

    if user_id is None:
        return JSONResponse(
            status_code=400,
            content={"error": "Email already registered."}
        )

    token = create_token(user_id, body.email)
    return {"message": "Account created.", "token": token, "user_id": user_id}


# =====================================================
# AUTH — LOGIN
# =====================================================
@app.post("/login")
def login(body: LoginRequest):
    user = get_user_by_email(body.email)

    if not user or not verify_password(body.password, user["password"]):
        return JSONResponse(
            status_code=401,
            content={"error": "Invalid email or password."}
        )

    token = create_token(user["id"], user["email"])
    return {
        "message": "Login successful.",
        "token":   token,
        "user_id": user["id"],
        "name":    user["name"]
    }


# =====================================================
# AUTH — GET CURRENT USER INFO
# =====================================================
@app.get("/me")
def me(authorization: str = Header(default=None)):
    payload = get_current_user(authorization)
    if not payload:
        return JSONResponse(status_code=401, content={"error": "Unauthorized."})

    user = get_user_by_id(payload["user_id"])
    if not user:
        return JSONResponse(status_code=404, content={"error": "User not found."})

    return user


# =====================================================
# FILE UPLOAD + EDA (WITH DB SAVE)
# =====================================================
@app.post("/upload")
async def upload_file(
    file: UploadFile = File(...),
    authorization: str = Header(default=None)
):
    monitor = PerformanceMonitor()
    monitor.start()

    try:
        contents = await file.read()
        monitor.log_stage("file_read")

        if file.filename.lower().endswith(".csv"):
            df = pd.read_csv(io.BytesIO(contents))
        elif file.filename.lower().endswith(".xlsx"):
            df = pd.read_excel(io.BytesIO(contents))
        else:
            return JSONResponse(status_code=400, content={"error": "Unsupported file type"})

        monitor.log_stage("file_parse")

        eda_result = perform_eda(df)
        monitor.log_stage("eda_complete")

        eda_result["_performance_metrics"] = {
            "stages":          monitor.metrics,
            "total_time_ms":   monitor.get_total_time(),
            "file_size_bytes": len(contents),
            "file_name":       file.filename,
            "processed_at":    datetime.now().isoformat()
        }

        # ----- SAVE TO DB if user is logged in -----
        payload = get_current_user(authorization)
        if payload:
            user_id = payload["user_id"]
            file_ext = file.filename.rsplit(".", 1)[-1].lower()

            file_id = save_file_record(
                user_id   = user_id,
                file_name = file.filename,
                file_type = file_ext,
                file_size = len(contents)
            )

            # Extract summary stats for the DB
            rows = eda_result.get("overview", {}).get("rows", 0)
            cols = eda_result.get("overview", {}).get("cols", 0)
            missing_pct = eda_result.get("overview", {}).get("missing_pct", 0.0)

            save_analysis(
                file_id     = file_id,
                user_id     = user_id,
                rows        = rows,
                cols        = cols,
                missing_pct = missing_pct,
                summary_dict = {
                    "file_name": file.filename,
                    "rows":      rows,
                    "cols":      cols,
                    "missing_pct": missing_pct
                }
            )

            eda_result["_saved_to_db"] = True
            eda_result["_file_id"]     = file_id

        return eda_result

    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})


# =====================================================
# FILE HISTORY — get all files for logged-in user
# =====================================================
@app.get("/files/history")
def file_history(authorization: str = Header(default=None)):
    payload = get_current_user(authorization)
    if not payload:
        return JSONResponse(status_code=401, content={"error": "Unauthorized."})

    files = get_user_files(payload["user_id"])
    return {"files": files}


# =====================================================
# ANALYSIS HISTORY — all past EDA runs for user
# =====================================================
@app.get("/analyses/history")
def analysis_history(authorization: str = Header(default=None)):
    payload = get_current_user(authorization)
    if not payload:
        return JSONResponse(status_code=401, content={"error": "Unauthorized."})

    analyses = get_user_analyses(payload["user_id"])
    return {"analyses": analyses}


# =====================================================
# HEALTH CHECK
# =====================================================
@app.get("/health")
def health_check():
    return {
        "status":    "healthy",
        "timestamp": datetime.now().isoformat(),
        "service":   "EDA Engine",
        "version":   "3.0"
    }


# =====================================================
# STATS
# =====================================================
@app.get("/stats")
def get_stats():
    return {
        "api_version":       "2.0",
        "supported_formats": ["csv", "xlsx"],
        "max_file_size_mb":  100,
        "auth":              "JWT Bearer Token",
        "database":          "MySQL",
        "features": [
            "User Auth",
            "EDA Pipeline",
            "Missing Value Handling",
            "Outlier Detection",
            "Statistical Analysis",
            "Correlation Analysis",
            "Auto Insights",
            "File History"
        ]
    }


# =====================================================
# RUN (LOCAL ONLY)
# =====================================================
if __name__ == "__main__":
    import uvicorn
    port = int(os.environ.get("PORT", 8000))
    uvicorn.run("backend.main:app", host="0.0.0.0", port=port, reload=True)
