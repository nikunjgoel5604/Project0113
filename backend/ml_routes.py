# ml_routes.py — Kore_data-ex  ML Studio API  v2.0
# ═══════════════════════════════════════════════════════════════════════════════
# Endpoints:
#   POST /ml/recommend       → model recommendations + dataset profile
#   POST /ml/train           → train a single model, return metrics
#   POST /ml/auto            → auto-train top-3, return best + compare
#   GET  /ml/models          → full model registry (for frontend browsing)
#   POST /ml/save            → save trained model to disk (joblib)
#   GET  /ml/saved           → list saved models for current user
#   GET  /ml/download/{key}  → download saved model as .joblib file
# ═══════════════════════════════════════════════════════════════════════════════

import logging
import os
from typing import Any, Dict, List, Optional

import pandas as pd
from fastapi import APIRouter, Header, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, validator

from ml_engine import (
    MODEL_REGISTRY, recommend_models, train_model, auto_train_best,
    save_model, load_model, list_saved_models,
)

logger     = logging.getLogger(__name__)
ml_router  = APIRouter(prefix="/ml", tags=["ML Studio"])

# ── Auth helper (mirrors main.py) ────────────────────────────────────────────

def _require_auth(authorization: Optional[str]) -> dict:
    from database import db_fetchone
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


# ── Pydantic request schemas ─────────────────────────────────────────────────

class MLPayload(BaseModel):
    """Common dataset payload sent from ml.js _buildPayload()."""
    data:       List[Dict[str, Any]]
    columns:    List[str]
    target_col: Optional[str] = None
    task_hint:  Optional[str] = None   # classification | regression | clustering

    @validator("task_hint")
    def valid_task(cls, v):
        allowed = {"classification", "regression", "clustering", None}
        if v not in allowed:
            raise ValueError(f"task_hint must be one of {allowed}")
        return v

    def to_df(self) -> pd.DataFrame:
        if not self.data:
            raise HTTPException(status_code=400, detail="Dataset 'data' is empty")
        df = pd.DataFrame(self.data, columns=self.columns)
        if df.empty:
            raise HTTPException(status_code=400, detail="Dataset is empty after conversion")
        return df


class TrainPayload(MLPayload):
    model_key:   str
    hyperparams: Optional[Dict[str, Any]] = None
    test_size:   float = 0.2

    @validator("test_size")
    def clamp_test_size(cls, v):
        return max(0.1, min(0.4, float(v)))


class SavePayload(BaseModel):
    model_key: str
    # The actual model object is server-side; this just triggers the save
    # of the last trained model for this session.


# ═══════════════════════════════════════════════════════════════════════════════
#  GET /ml/models — full model registry
# ═══════════════════════════════════════════════════════════════════════════════

@ml_router.get("/models")
def get_models(authorization: Optional[str] = Header(None)):
    """Return the full model registry for frontend browsing."""
    _require_auth(authorization)
    # Strip non-serialisable keys; return clean list
    result = []
    for key, meta in MODEL_REGISTRY.items():
        result.append({**meta, "model_key": key})
    return {"models": result, "count": len(result)}


# ═══════════════════════════════════════════════════════════════════════════════
#  POST /ml/recommend
# ═══════════════════════════════════════════════════════════════════════════════

@ml_router.post("/recommend")
def recommend(body: MLPayload, authorization: Optional[str] = Header(None)):
    """
    Analyse the dataset and return ranked model recommendations.
    """
    _require_auth(authorization)
    try:
        df  = body.to_df()
        rec = recommend_models(df, body.target_col, body.task_hint)
        return rec
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("[ml/recommend] %s", exc)
        raise HTTPException(status_code=500, detail=f"Recommendation failed: {exc}")


# ═══════════════════════════════════════════════════════════════════════════════
#  POST /ml/train
# ═══════════════════════════════════════════════════════════════════════════════

@ml_router.post("/train")
def train(body: TrainPayload, authorization: Optional[str] = Header(None)):
    """
    Train a single model and return full metrics, feature importance,
    sample predictions, and optional model-save token.
    """
    user = _require_auth(authorization)
    try:
        df = body.to_df()

        if body.model_key not in MODEL_REGISTRY:
            raise HTTPException(status_code=400, detail=f"Unknown model key: {body.model_key!r}")

        result = train_model(
            df          = df,
            target_col  = body.target_col,
            model_key   = body.model_key,
            hyperparams = body.hyperparams,
            test_size   = body.test_size,
            task_hint   = body.task_hint,
        )

        if result.get("error"):
            raise HTTPException(status_code=422, detail=result["error"])

        # Save model to disk automatically
        try:
            meta   = MODEL_REGISTRY.get(body.model_key, {})
            fpath  = save_model(
                result.pop("_model",  None),
                result.pop("_scaler", None),
                result.pop("_le",     None),
                body.model_key,
                user["login_id"],
                meta,
            )
            result["saved_path"]    = fpath
            result["download_url"]  = f"/ml/download/{body.model_key}"
            result["model_saved"]   = True
        except Exception as save_err:
            logger.warning("[ml/train] Model save failed: %s", save_err)
            result.pop("_model",  None)
            result.pop("_scaler", None)
            result.pop("_le",     None)
            result["model_saved"] = False

        return result

    except HTTPException:
        raise
    except Exception as exc:
        logger.error("[ml/train] %s", exc)
        raise HTTPException(status_code=500, detail=f"Training failed: {exc}")


# ═══════════════════════════════════════════════════════════════════════════════
#  POST /ml/auto
# ═══════════════════════════════════════════════════════════════════════════════

@ml_router.post("/auto")
def auto_train(body: MLPayload, authorization: Optional[str] = Header(None)):
    """
    Auto-recommend + train top-3 models, return best and comparison table.
    """
    _require_auth(authorization)
    try:
        df     = body.to_df()
        result = auto_train_best(df, body.target_col, body.task_hint)
        if result.get("error"):
            raise HTTPException(status_code=422, detail=result["error"])
        return result
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("[ml/auto] %s", exc)
        raise HTTPException(status_code=500, detail=f"Auto-train failed: {exc}")


# ═══════════════════════════════════════════════════════════════════════════════
#  GET /ml/saved — list saved models for user
# ═══════════════════════════════════════════════════════════════════════════════

@ml_router.get("/saved")
def get_saved_models(authorization: Optional[str] = Header(None)):
    """List all saved models for the authenticated user."""
    user  = _require_auth(authorization)
    saved = list_saved_models(user["login_id"])
    return {"saved_models": saved, "count": len(saved)}


# ═══════════════════════════════════════════════════════════════════════════════
#  GET /ml/download/{model_key} — download model file
# ═══════════════════════════════════════════════════════════════════════════════

@ml_router.get("/download/{model_key}")
def download_model(model_key: str, authorization: Optional[str] = Header(None)):
    """
    Download the trained model as a .joblib file.
    Load it in Python with: payload = joblib.load('model.joblib')
    Then: model=payload['model'], scaler=payload['scaler']
    """
    user  = _require_auth(authorization)
    saved = load_model(model_key, user["login_id"])
    if not saved:
        raise HTTPException(
            status_code=404,
            detail=f"No saved model '{model_key}' found. Train the model first."
        )
    fpath = os.path.join(
        os.path.dirname(os.path.abspath(__file__)),
        "saved_models", user["login_id"], f"{model_key}.joblib"
    )
    return FileResponse(
        path        = fpath,
        filename    = f"kore_{model_key}_{user['login_id']}.joblib",
        media_type  = "application/octet-stream",
    )
