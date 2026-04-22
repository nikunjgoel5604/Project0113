# ml_routes.py — Kore_data-ex  ML Studio API  v3.0
# ═══════════════════════════════════════════════════════════════════════════════
# FIXES vs v2.0 (user's version)
# ─────────────────────────────────────────────────────────
# FIX 1  Added /ml/predict endpoint (was missing — prediction form broken)
# FIX 2  Added /ml/report  endpoint (was missing — report generation broken)
# FIX 3  save_model() now also writes to ml_training_history DB table
# FIX 4  /ml/auto returns eda_score properly threaded through
# FIX 5  All endpoints use consistent auth helper
# FIX 6  Added /ml/history — user's past training runs from DB
# FIX 7  Added /ml/delete/{model_key} — remove saved model
#
# ENDPOINTS
# ─────────────────────────────────────────────────────────
#   GET  /ml/models             → full model registry
#   POST /ml/recommend          → ranked recommendations (EDA-aware)
#   POST /ml/train              → train + metrics + save to disk + DB
#   POST /ml/auto               → auto train top-3, return best + compare
#   POST /ml/predict            → run inference on new rows
#   POST /ml/report             → generate structured JSON report
#   GET  /ml/saved              → list saved models for user
#   GET  /ml/history            → training history from DB
#   GET  /ml/download/{key}     → download .joblib file
#   DELETE /ml/delete/{key}     → delete saved model
# ═══════════════════════════════════════════════════════════════════════════════

import json
import logging
import os
from datetime import datetime
from typing   import Any, Dict, List, Optional

import pandas as pd
from fastapi          import APIRouter, Header, HTTPException
from fastapi.responses import FileResponse
from pydantic         import BaseModel, validator

from database  import db_execute, db_fetchall, db_fetchone
from ml_engine import (
    MODEL_REGISTRY,
    recommend_models,
    train_model,
    auto_train_best,
    generate_report,
    predict_new,
    save_model,
    load_model,
    list_saved_models,
    delete_saved_model,
    _model_dir,
)

logger    = logging.getLogger(__name__)
ml_router = APIRouter(prefix="/ml", tags=["ML Studio"])


# ─── Auth helper ─────────────────────────────────────────────────────────────

def _require_auth(authorization: Optional[str]) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing Authorization header")
    token = authorization[7:]
    user  = db_fetchone(
        "SELECT u.* FROM sessions s JOIN kore_users u ON u.login_id = s.login_id "
        "WHERE s.token = %s AND s.expires_at > NOW()", (token,)
    )
    if not user:
        raise HTTPException(status_code=401, detail="Token invalid or expired")
    return user


# ─── Pydantic schemas ─────────────────────────────────────────────────────────

class MLDataset(BaseModel):
    """Common dataset payload sent from ml.js _payload()."""
    data:       List[Dict[str, Any]]
    columns:    List[str]
    target_col: Optional[str]  = None
    task_hint:  Optional[str]  = None   # classification | regression | clustering
    eda_score:  Optional[float] = None  # 0-100 from EDA Accuracy panel

    @validator("task_hint")
    def valid_task(cls, v):
        if v not in {None, "classification", "regression", "clustering"}:
            raise ValueError("task_hint must be classification|regression|clustering")
        return v

    def to_df(self) -> pd.DataFrame:
        if not self.data:
            raise HTTPException(status_code=400, detail="Dataset 'data' is empty. Upload a file first.")
        df = pd.DataFrame(self.data, columns=self.columns if self.columns else None)
        if df.empty:
            raise HTTPException(status_code=400, detail="Dataset is empty after parsing.")
        # Remove internal prefix keys added by eda.js
        for col in [c for c in df.columns if str(c).startswith("_")]:
            df = df.drop(columns=[col])
        # Coerce obvious numerics
        for col in df.columns:
            df[col] = pd.to_numeric(df[col], errors="ignore")
        return df


class TrainRequest(MLDataset):
    model_key:   str
    hyperparams: Optional[Dict[str, Any]] = None
    test_size:   float = 0.2
    stratify:    bool  = True

    @validator("test_size")
    def clamp(cls, v):
        return max(0.05, min(0.40, float(v)))


class PredictRequest(BaseModel):
    model_b64:     str  = ""
    scaler_b64:    str  = ""
    le_b64:        str  = ""
    feature_names: List[str]
    rows:          List[Dict[str, Any]]


class ReportRequest(BaseModel):
    train_result:    dict
    dataset_profile: Optional[dict] = None


# ─── DB persistence helper ────────────────────────────────────────────────────

def _persist_training_run(login_id: str, result: dict, file_path: Optional[str] = None) -> int:
    """Write one row to ml_training_history. Returns inserted id (0 on failure)."""
    m = result.get("metrics", {})
    try:
        task = result.get("task_type", "")
        primary = (
            m.get("r2_score")   if task == "regression"     else
            m.get("accuracy")   if task == "classification" else
            m.get("silhouette_score")
        )
        row_id = db_execute(
            """INSERT INTO ml_training_history
               (login_id, model_key, model_name, category, task_type, target_col,
                n_features, n_rows_train, n_rows_test, test_size, eda_score,
                primary_metric, f1_score, precision_score, recall_score, roc_auc,
                rmse, mae, r2_score, cv_score, cv_std, hyperparams,
                model_file_path, deploy_ready, grade)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
            (
                login_id,
                result.get("model_key",""),
                result.get("model_name",""),
                result.get("category","Machine Learning"),
                task,
                result.get("target_col"),
                result.get("n_features"),
                result.get("training_samples"),
                result.get("test_samples"),
                result.get("test_size", 0.2),
                result.get("eda_score"),
                primary,
                m.get("f1_score"),
                m.get("precision"),
                m.get("recall"),
                m.get("roc_auc"),
                m.get("rmse"),
                m.get("mae"),
                m.get("r2_score"),
                result.get("cv_score"),
                result.get("cv_std"),
                json.dumps(result.get("hyperparams", {})),
                file_path,
                int(result.get("deploy_ready", False)),
                result.get("grade"),
            )
        )
        return row_id or 0
    except Exception as exc:
        logger.warning("[ml_routes] DB persist failed: %s", exc)
        return 0


# ═══════════════════════════════════════════════════════════════════════════════
#  GET /ml/models
# ═══════════════════════════════════════════════════════════════════════════════

@ml_router.get("/models")
def get_model_registry(authorization: Optional[str] = Header(None)):
    """Full model registry — used by ml.js to build the manual model browser."""
    _require_auth(authorization)
    models = []
    for key, meta in MODEL_REGISTRY.items():
        models.append({k: v for k, v in meta.items() if k not in ("min_rows", "eda_score_min")} | {"model_key": key})
    return {"models": models, "total": len(models)}


# ═══════════════════════════════════════════════════════════════════════════════
#  POST /ml/recommend
# ═══════════════════════════════════════════════════════════════════════════════

@ml_router.post("/recommend")
def ml_recommend(body: MLDataset, authorization: Optional[str] = Header(None)):
    """
    Analyse dataset + EDA score → ranked model recommendations.
    eda_score gates which models are suggested (higher = more powerful models unlocked).
    """
    _require_auth(authorization)
    try:
        df  = body.to_df()
        rec = recommend_models(df, body.target_col, body.task_hint, body.eda_score)
        return {"ok": True, **rec, "timestamp": datetime.now().isoformat()}
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("[ml/recommend] %s", exc)
        raise HTTPException(status_code=500, detail=f"Recommendation failed: {exc}")


# ═══════════════════════════════════════════════════════════════════════════════
#  POST /ml/train
# ═══════════════════════════════════════════════════════════════════════════════

@ml_router.post("/train")
def ml_train(body: TrainRequest, authorization: Optional[str] = Header(None)):
    """
    Train a model. Returns:
      - Full metrics (accuracy / R² / F1 / precision / recall / ROC-AUC / RMSE / MAE)
      - Feature importance list
      - Confusion matrix (classification)
      - ROC curve data (classification)
      - Learning curve data
      - Pred vs Actual scatter (regression)
      - Sample predictions
      - model_b64 / scaler_b64 / le_b64 for client-side prediction
      - Model saved to disk → download_url
      - Row inserted into ml_training_history
    """
    user = _require_auth(authorization)
    if body.model_key not in MODEL_REGISTRY:
        raise HTTPException(status_code=400, detail=f"Unknown model_key: '{body.model_key}'")
    try:
        df     = body.to_df()
        result = train_model(
            df, body.target_col, body.model_key,
            body.hyperparams, body.test_size, body.stratify, body.eda_score,
        )
        if result.get("error"):
            raise HTTPException(status_code=422, detail=result["error"])

        # Compute deploy_ready + grade and embed in result
        rpt = generate_report(result, {"n_rows": len(df), "n_cols": len(df.columns)})
        result["deploy_ready"] = rpt["deploy_ready"]
        result["grade"]        = rpt["grade"]

        # Save model to disk
        file_path = None
        try:
            meta      = MODEL_REGISTRY.get(body.model_key, {})
            file_path = save_model(
                model         = result.pop("_model",  None),
                scaler        = result.pop("_scaler", None),
                le            = result.pop("_le",     None),
                model_key     = body.model_key,
                login_id      = user["login_id"],
                meta          = meta,
                feature_names = result.get("feature_names", []),
                primary_metric = (
                    result.get("metrics", {}).get("accuracy") or
                    result.get("metrics", {}).get("r2_score")
                ),
            )
            result["model_saved"]    = True
            result["download_url"]   = f"/ml/download/{body.model_key}"
        except Exception as save_err:
            logger.warning("[ml/train] Save failed: %s", save_err)
            result.pop("_model",  None)
            result.pop("_scaler", None)
            result.pop("_le",     None)
            result["model_saved"] = False

        # Persist training run to DB
        history_id = _persist_training_run(user["login_id"], result, file_path)
        result["history_id"] = history_id

        return {"ok": True, **result}

    except HTTPException:
        raise
    except Exception as exc:
        logger.error("[ml/train] %s", exc)
        raise HTTPException(status_code=500, detail=f"Training failed: {exc}")


# ═══════════════════════════════════════════════════════════════════════════════
#  POST /ml/auto
# ═══════════════════════════════════════════════════════════════════════════════

@ml_router.post("/auto")
def ml_auto(body: MLDataset, authorization: Optional[str] = Header(None)):
    """
    Auto-train top-3 recommended models.
    Returns best_result + all_results (for comparison table) + recommendations.
    """
    user = _require_auth(authorization)
    try:
        df     = body.to_df()
        result = auto_train_best(df, body.target_col, body.task_hint, body.eda_score)
        if result.get("error"):
            raise HTTPException(status_code=422, detail=result["error"])

        # Persist best result
        best = result.get("best_result", {})
        if best and not best.get("error"):
            _persist_training_run(user["login_id"], best)

        return {"ok": True, **result}
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("[ml/auto] %s", exc)
        raise HTTPException(status_code=500, detail=f"Auto-train failed: {exc}")


# ═══════════════════════════════════════════════════════════════════════════════
#  POST /ml/predict  (FIX 1 — was missing)
# ═══════════════════════════════════════════════════════════════════════════════

@ml_router.post("/predict")
def ml_predict(body: PredictRequest, authorization: Optional[str] = Header(None)):
    """
    Run inference on new rows using a previously trained model.
    Accepts base64 model blobs returned by /ml/train.
    """
    _require_auth(authorization)
    if not body.rows:
        raise HTTPException(status_code=400, detail="No rows provided for prediction.")
    if not body.feature_names:
        raise HTTPException(status_code=400, detail="feature_names required.")

    result = predict_new(
        body.model_b64, body.scaler_b64, body.le_b64,
        body.feature_names, body.rows,
    )
    if result.get("error"):
        raise HTTPException(status_code=500, detail=result["error"])
    return {"ok": True, **result}


# ═══════════════════════════════════════════════════════════════════════════════
#  POST /ml/report  (FIX 2 — was missing)
# ═══════════════════════════════════════════════════════════════════════════════

@ml_router.post("/report")
def ml_report(body: ReportRequest, authorization: Optional[str] = Header(None)):
    """
    Generate structured JSON report from a training result.
    Frontend renders this as a downloadable HTML report.
    """
    _require_auth(authorization)
    try:
        rpt = generate_report(body.train_result, body.dataset_profile or {})
        return {"ok": True, "report": rpt, "generated_at": datetime.now().isoformat()}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Report generation failed: {exc}")


# ═══════════════════════════════════════════════════════════════════════════════
#  GET /ml/saved
# ═══════════════════════════════════════════════════════════════════════════════

@ml_router.get("/saved")
def ml_saved(authorization: Optional[str] = Header(None)):
    """List all saved models for the authenticated user."""
    user  = _require_auth(authorization)
    saved = list_saved_models(user["login_id"])
    return {"ok": True, "saved_models": saved, "total": len(saved)}


# ═══════════════════════════════════════════════════════════════════════════════
#  GET /ml/history  (FIX 6 — new)
# ═══════════════════════════════════════════════════════════════════════════════

@ml_router.get("/history")
def ml_history(
    limit:         int            = 20,
    authorization: Optional[str]  = Header(None),
):
    """Return past training runs from ml_training_history DB table."""
    user = _require_auth(authorization)
    rows = db_fetchall(
        """SELECT id, model_key, model_name, category, task_type, target_col,
                  primary_metric, f1_score, rmse, r2_score, cv_score,
                  eda_score, deploy_ready, grade, trained_at
           FROM ml_training_history
           WHERE login_id = %s
           ORDER BY trained_at DESC
           LIMIT %s""",
        (user["login_id"], min(limit, 100)),
    )
    for r in rows:
        r["trained_at"]   = str(r["trained_at"])
        r["deploy_ready"] = bool(r["deploy_ready"])
    return {"ok": True, "history": rows, "total": len(rows)}


# ═══════════════════════════════════════════════════════════════════════════════
#  GET /ml/download/{model_key}
# ═══════════════════════════════════════════════════════════════════════════════

@ml_router.get("/download/{model_key}")
def ml_download(model_key: str, authorization: Optional[str] = Header(None)):
    """Download the saved model bundle as a .joblib file."""
    user  = _require_auth(authorization)
    d     = _model_dir(user["login_id"])
    files = sorted(d.glob(f"{model_key}_*.joblib"), reverse=True)
    if not files:
        raise HTTPException(
            status_code=404,
            detail=f"No saved model '{model_key}'. Train the model first."
        )
    fpath = files[0]
    return FileResponse(
        path       = str(fpath),
        filename   = f"kore_{model_key}_{user['login_id']}.joblib",
        media_type = "application/octet-stream",
    )


# ═══════════════════════════════════════════════════════════════════════════════
#  DELETE /ml/delete/{model_key}  (FIX 7 — new)
# ═══════════════════════════════════════════════════════════════════════════════

@ml_router.delete("/delete/{model_key}")
def ml_delete(model_key: str, authorization: Optional[str] = Header(None)):
    """Delete all saved files for this model key."""
    user    = _require_auth(authorization)
    deleted = delete_saved_model(model_key, user["login_id"])
    if not deleted:
        raise HTTPException(status_code=404, detail=f"No model '{model_key}' found to delete.")
    return {"ok": True, "message": f"Model '{model_key}' deleted."}
