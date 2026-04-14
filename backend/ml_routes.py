# ml_routes.py — Kore_data-ex  v1.0
# =========================================================
# FastAPI router for ML Studio
#
# MOUNT IN main.py  (add these 2 lines):
# ─────────────────────────────────────────────────────────
#   from ml_routes import ml_router
#   app.include_router(ml_router)
#   # Place after: app.include_router(activity_router)
#
# ENDPOINTS
# ─────────────────────────────────────────────────────────
#   GET  /ml/models      → full model registry (for UI dropdowns)
#   POST /ml/recommend   → AI recommendation ranked list
#   POST /ml/train       → train a specific model
#   POST /ml/auto        → train top-3, return best
# =========================================================

import logging
from typing import Optional

import pandas as pd
from fastapi          import APIRouter, Header, HTTPException
from pydantic         import BaseModel

from database  import db_fetchone
from ml_engine import MODEL_REGISTRY, recommend_models, train_model, auto_train_best

logger    = logging.getLogger(__name__)
ml_router = APIRouter(prefix="/ml", tags=["ML Studio"])


# ── Auth helper ────────────────────────────────────────────────────────────────

def _require_auth(authorization: Optional[str]) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing Authorization header")
    token = authorization[7:]
    user  = db_fetchone(
        "SELECT u.* FROM sessions s "
        "JOIN kore_users u ON u.login_id = s.login_id "
        "WHERE s.token = %s AND s.expires_at > NOW()",
        (token,),
    )
    if not user:
        raise HTTPException(status_code=401, detail="Token invalid or expired")
    return user


# ── Request models ─────────────────────────────────────────────────────────────

class RecommendRequest(BaseModel):
    data:       Optional[list] = None   # list of row-dicts from globalData.dataset_slices
    columns:    Optional[list] = None
    target_col: Optional[str]  = None
    task_hint:  Optional[str]  = None   # "classification"|"regression"|"clustering"


class TrainRequest(BaseModel):
    data:        Optional[list]  = None
    columns:     Optional[list]  = None
    target_col:  Optional[str]   = None
    model_key:   str             = "random_forest_clf"
    hyperparams: Optional[dict]  = None
    test_size:   float           = 0.2


class AutoTrainRequest(BaseModel):
    data:       Optional[list] = None
    columns:    Optional[list] = None
    target_col: Optional[str]  = None
    task_hint:  Optional[str]  = None


# ── DataFrame builder ──────────────────────────────────────────────────────────

def _make_df(data: Optional[list], columns: Optional[list]) -> pd.DataFrame:
    if not data:
        raise HTTPException(
            status_code=400,
            detail="No dataset provided. Upload and analyse a file in the EDA section first, then open ML Studio."
        )
    try:
        df = pd.DataFrame(data, columns=columns)
        for col in df.columns:
            df[col] = pd.to_numeric(df[col], errors="ignore")
        return df
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Could not parse dataset: {exc}")


# ── GET /ml/models ─────────────────────────────────────────────────────────────

@ml_router.get("/models")
def get_model_registry():
    """Return the full model registry so the frontend can build UI without hardcoding."""
    return {"models": MODEL_REGISTRY, "total": len(MODEL_REGISTRY)}


# ── POST /ml/recommend ─────────────────────────────────────────────────────────

@ml_router.post("/recommend")
def ml_recommend(body: RecommendRequest, authorization: Optional[str] = Header(None)):
    """
    Analyse the dataset and return AI-ranked model recommendations.
    Frontend passes the dataset as JSON rows (from globalData.dataset_slices.head['100']).
    """
    _require_auth(authorization)
    df  = _make_df(body.data, body.columns)
    rec = recommend_models(df, body.target_col, body.task_hint)

    # Serialise safely (remove non-JSON keys if any crept in)
    out_recs = []
    for r in rec["recommendations"]:
        out_recs.append({
            "rank":        r["rank"],
            "model_key":   r["model_key"],
            "name":        r["name"],
            "category":    r["category"],
            "task":        r["task"],
            "complexity":  r["complexity"],
            "speed":       r["speed"],
            "icon":        r["icon"],
            "description": r["description"],
            "best_for":    r["best_for"],
            "limitations": r["limitations"],
            "hyperparams": r["hyperparams"],
            "score":       r["score"],
            "reasons":     r["reasons"],
            "warnings":    r["warnings"],
        })

    return {
        "ok":              True,
        "dataset_profile": rec["dataset_profile"],
        "task_type":       rec["task_type"],
        "recommendations": out_recs,
        "auto_top_key":    rec["auto_top_key"],
        "explanation":     rec["explanation"],
    }


# ── POST /ml/train ─────────────────────────────────────────────────────────────

@ml_router.post("/train")
def ml_train(body: TrainRequest, authorization: Optional[str] = Header(None)):
    """
    Train a specific model and return metrics, feature importance, and sample predictions.
    """
    _require_auth(authorization)
    df     = _make_df(body.data, body.columns)
    result = train_model(df, body.target_col, body.model_key, body.hyperparams, body.test_size)

    if result.get("error"):
        raise HTTPException(status_code=500, detail=result["error"])

    return {"ok": True, **result}


# ── POST /ml/auto ──────────────────────────────────────────────────────────────

@ml_router.post("/auto")
def ml_auto(body: AutoTrainRequest, authorization: Optional[str] = Header(None)):
    """
    Train the top-3 recommended models and return the best result + comparison table.
    """
    _require_auth(authorization)
    df     = _make_df(body.data, body.columns)
    result = auto_train_best(df, body.target_col, body.task_hint)

    if result.get("error"):
        raise HTTPException(status_code=500, detail=result["error"])

    return {"ok": True, **result}
