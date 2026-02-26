from fastapi import FastAPI, UploadFile, File, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates

import pandas as pd
import io
import os
import time
from datetime import datetime

# =====================================================
# SMART IMPORT (Works Local + Render)
# =====================================================
try:
    from backend.eda_engine import perform_eda  # Render
except:
    from eda_engine import perform_eda  # Local


# =====================================================
# FASTAPI APP
# =====================================================
app = FastAPI()


# =====================================================
# BASE DIRECTORY
# =====================================================
BASE_DIR = os.path.dirname(os.path.abspath(__file__))


# =====================================================
# STATIC FILES (CSS / JS)
# =====================================================
app.mount(
    "/static",
    StaticFiles(directory=os.path.join(BASE_DIR, "static")),
    name="static"
)


# =====================================================
# TEMPLATES
# =====================================================
templates = Jinja2Templates(
    directory=os.path.join(BASE_DIR, "templates")
)


# =====================================================
# PERFORMANCE MONITORING (ADDON)
# =====================================================
class PerformanceMonitor:
    """Track EDA pipeline performance metrics"""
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
# HOME ROUTE
# =====================================================
@app.get("/")
def home(request: Request):
    return templates.TemplateResponse(
        "index.html",
        {"request": request}
    )


# =====================================================
# FILE UPLOAD + EDA (WITH PERFORMANCE TRACKING)
# =====================================================
@app.post("/upload")
async def upload_file(file: UploadFile = File(...)):

    monitor = PerformanceMonitor()
    monitor.start()

    try:
        contents = await file.read()
        monitor.log_stage("file_read")

        # ---------- CSV ----------
        if file.filename.lower().endswith(".csv"):
            df = pd.read_csv(io.BytesIO(contents))

        # ---------- EXCEL ----------
        elif file.filename.lower().endswith(".xlsx"):
            df = pd.read_excel(io.BytesIO(contents))

        else:
            return JSONResponse(
                status_code=400,
                content={"error": "Unsupported file type"}
            )

        monitor.log_stage("file_parse")

        # ---------- RUN EDA ----------
        eda_result = perform_eda(df)
        monitor.log_stage("eda_complete")

        # ✨ ADDON: Add performance metrics to response
        eda_result["_performance_metrics"] = {
            "stages": monitor.metrics,
            "total_time_ms": monitor.get_total_time(),
            "file_size_bytes": len(contents),
            "file_name": file.filename,
            "processed_at": datetime.now().isoformat()
        }

        return eda_result

    except Exception as e:
        return JSONResponse(
            status_code=500,
            content={"error": str(e)}
        )


# =====================================================
# HEALTH CHECK ENDPOINT (ADDON)
# =====================================================
@app.get("/health")
def health_check():
    """Health check endpoint for monitoring"""
    return {
        "status": "healthy",
        "timestamp": datetime.now().isoformat(),
        "service": "EDA Engine",
        "version": "2.0"
    }


# =====================================================
# STATS ENDPOINT (ADDON)
# =====================================================
@app.get("/stats")
def get_stats():
    """Return system statistics"""
    return {
        "api_version": "1.0",
        "supported_formats": ["csv", "xlsx"],
        "max_file_size_mb": 100,
        "features": [
            "EDA Pipeline",
            "Missing Value Handling",
            "Outlier Detection",
            "Statistical Analysis",
            "Correlation Analysis",
            "Auto Insights"
        ]
    }


# =====================================================
# RUN (LOCAL ONLY)
# =====================================================
if __name__ == "__main__":
    import uvicorn
    port = int(os.environ.get("PORT", 8000))
    uvicorn.run(
        "backend.main:app",
        host="0.0.0.0",
        port=port,
        reload=True
    )
