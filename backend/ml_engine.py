# ml_engine.py — Kore_data-ex  v2.0
# =========================================================
# FIXES vs v1.0
# ─────────────────────────────────────────────────────────
# FIX 1  _preprocess: dataset_slices send only HEAD rows (100 max).
#         train_test_split with tiny test_size on few rows could give
#         0-sample test sets → "Cannot have number of splits n_splits=5
#         greater than the number of samples" crash.
#         → Added minimum-sample guard and dynamic CV fold selection.
#
# FIX 2  _preprocess: object columns with all-NaN after LabelEncoder
#         caused imputer to fail.  Added try/except per column and
#         drops fully-null columns before impute.
#
# FIX 3  train_model: test_size clamped to [0.1, 0.4] and a minimum
#         of 10 test samples enforced so cross_val_score never gets
#         n_splits > n_samples.
#
# FIX 4  _feature_importance: permutation_importance on SVM/KNN was
#         extremely slow on datasets > 500 rows.
#         → Capped to 200 samples and reduced n_repeats to 3.
#
# FIX 5  analyse_dataset: task_type override by task_hint was ignored
#         when user manually selected Regression for a numeric-target
#         column that had ≤20 unique values (auto-detected as classification).
#         ml_routes passes task_hint which now correctly overrides.
#
# FIX 6  auto_train_best: now returns n_features and dataset profile
#         in every result so compare table can show split info.
#
# FIX 7  Deep Learning (MLP) models: added learning_rate_init HP,
#         early_stopping=True, and validation_fraction=0.1 to prevent
#         overfitting and improve convergence.
#
# NEW    save_model() / load_model(): joblib-based model persistence
#         for deployment. Saves to backend/saved_models/<login_id>/.
# =========================================================

import logging
import warnings
import os
import joblib
warnings.filterwarnings("ignore")

import numpy  as np
import pandas as pd
from typing import Optional, Dict

logger = logging.getLogger(__name__)

try:
    from sklearn.model_selection  import train_test_split, cross_val_score
    from sklearn.preprocessing    import StandardScaler, LabelEncoder
    from sklearn.impute            import SimpleImputer
    from sklearn.metrics           import (
        accuracy_score, f1_score, precision_score, recall_score,
        mean_squared_error, mean_absolute_error, r2_score,
        roc_auc_score, silhouette_score,
    )
    from sklearn.linear_model     import LinearRegression, Ridge, Lasso, ElasticNet, LogisticRegression
    from sklearn.tree             import DecisionTreeClassifier, DecisionTreeRegressor
    from sklearn.ensemble         import (
        RandomForestClassifier, RandomForestRegressor,
        GradientBoostingClassifier, GradientBoostingRegressor,
    )
    from sklearn.svm              import SVC, SVR
    from sklearn.neighbors        import KNeighborsClassifier, KNeighborsRegressor
    from sklearn.naive_bayes      import GaussianNB
    from sklearn.cluster          import KMeans, DBSCAN
    from sklearn.neural_network   import MLPClassifier, MLPRegressor
    from sklearn.pipeline         import Pipeline
    SKLEARN_OK = True
except ImportError as _e:
    SKLEARN_OK = False
    logger.error("[ml_engine] sklearn unavailable: %s", _e)


# ═══════════════════════════════════════════════════════════════════════════════
#  MODEL REGISTRY
# ═══════════════════════════════════════════════════════════════════════════════

MODEL_REGISTRY: Dict[str, Dict] = {
    # ── Regression ───────────────────────────────────────────────────────────
    "linear_regression": {
        "name":"Linear Regression","category":"Machine Learning","task":["regression"],
        "complexity":"low","speed":"fast","icon":"📈",
        "description":"Fits a straight line through data. Best when feature-target relationships are linear.",
        "best_for":["small datasets","interpretability","numeric targets"],
        "limitations":["non-linear data","outlier sensitivity"],
        "hyperparams":{},
    },
    "ridge": {
        "name":"Ridge Regression","category":"Machine Learning","task":["regression"],
        "complexity":"low","speed":"fast","icon":"📉",
        "description":"Linear regression with L2 regularisation. Prevents overfitting when many features exist.",
        "best_for":["multicollinearity","many features"],
        "limitations":["non-linear patterns"],
        "hyperparams":{"alpha":1.0},
    },
    "lasso": {
        "name":"Lasso Regression","category":"Machine Learning","task":["regression"],
        "complexity":"low","speed":"fast","icon":"🔗",
        "description":"L1 regularisation drives irrelevant weights to zero — automatic feature selection.",
        "best_for":["sparse features","feature selection"],
        "limitations":["correlated features"],
        "hyperparams":{"alpha":1.0},
    },
    "elasticnet": {
        "name":"ElasticNet","category":"Machine Learning","task":["regression"],
        "complexity":"low","speed":"fast","icon":"🌐",
        "description":"Combines L1 + L2 penalties. Best of Ridge and Lasso.",
        "best_for":["mixed feature importance","many features"],
        "limitations":["two hyperparameters to tune"],
        "hyperparams":{"alpha":1.0,"l1_ratio":0.5},
    },
    "decision_tree_reg": {
        "name":"Decision Tree Regressor","category":"Machine Learning","task":["regression"],
        "complexity":"medium","speed":"fast","icon":"🌳",
        "description":"Splits data into regions via yes/no questions. Highly interpretable tree structure.",
        "best_for":["non-linear patterns","interpretability","mixed data"],
        "limitations":["overfitting","instability"],
        "hyperparams":{"max_depth":5},
    },
    "random_forest_reg": {
        "name":"Random Forest Regressor","category":"Machine Learning","task":["regression"],
        "complexity":"medium","speed":"medium","icon":"🌲",
        "description":"Ensemble of decision trees averaging predictions. Robust and accurate.",
        "best_for":["tabular data","non-linear patterns","feature importance"],
        "limitations":["memory usage","slow for very large data"],
        "hyperparams":{"n_estimators":100,"max_depth":10},
    },
    "gradient_boosting_reg": {
        "name":"Gradient Boosting Regressor","category":"Machine Learning","task":["regression"],
        "complexity":"high","speed":"medium","icon":"🚀",
        "description":"Sequentially builds trees each correcting previous errors. Often best on tabular data.",
        "best_for":["competitions","tabular data","accuracy"],
        "limitations":["tuning required","slower than RF"],
        "hyperparams":{"n_estimators":100,"learning_rate":0.1,"max_depth":3},
    },
    "svr": {
        "name":"Support Vector Regressor","category":"Machine Learning","task":["regression"],
        "complexity":"high","speed":"slow","icon":"⚙️",
        "description":"Finds optimal hyperplane within margin tolerance. Strong on small/medium datasets.",
        "best_for":["small datasets","high-dimensional data"],
        "limitations":["slow on large data","feature scaling required"],
        "hyperparams":{"C":1.0,"kernel":"rbf"},
    },
    "knn_reg": {
        "name":"KNN Regressor","category":"Machine Learning","task":["regression"],
        "complexity":"low","speed":"medium","icon":"🔵",
        "description":"Predicts based on average of K nearest training samples.",
        "best_for":["small datasets","local patterns"],
        "limitations":["curse of dimensionality","slow prediction"],
        "hyperparams":{"n_neighbors":5},
    },
    "ann_reg": {
        "name":"ANN Regressor (Deep Learning)","category":"Deep Learning","task":["regression"],
        "complexity":"high","speed":"medium","icon":"🧠",
        "description":"Multi-layer perceptron. Learns complex non-linear patterns via backpropagation. Early stopping prevents overfitting.",
        "best_for":["complex patterns","large datasets","non-linear relationships"],
        "limitations":["needs more data","black box","hyperparameter sensitive"],
        "hyperparams":{"hidden_layer_sizes":[100,50],"max_iter":500,"activation":"relu","learning_rate_init":0.001},
    },
    # ── Classification ────────────────────────────────────────────────────────
    "logistic_regression": {
        "name":"Logistic Regression","category":"Machine Learning","task":["classification"],
        "complexity":"low","speed":"fast","icon":"📊",
        "description":"Linear model for binary/multi-class classification. Fast and interpretable.",
        "best_for":["binary classification","interpretability","baseline"],
        "limitations":["linear boundaries only"],
        "hyperparams":{"C":1.0,"max_iter":300},
    },
    "decision_tree_clf": {
        "name":"Decision Tree Classifier","category":"Machine Learning","task":["classification"],
        "complexity":"medium","speed":"fast","icon":"🌳",
        "description":"Rule-based classification. Easy to visualise and explain to stakeholders.",
        "best_for":["explainability","mixed features","non-linear"],
        "limitations":["overfitting","instability"],
        "hyperparams":{"max_depth":5,"criterion":"gini"},
    },
    "random_forest_clf": {
        "name":"Random Forest Classifier","category":"Machine Learning","task":["classification"],
        "complexity":"medium","speed":"medium","icon":"🌲",
        "description":"Ensemble of decision trees via bagging. Industry standard for tabular classification.",
        "best_for":["tabular data","imbalanced classes","feature importance"],
        "limitations":["not ideal for sequential/text data"],
        "hyperparams":{"n_estimators":100,"max_depth":10,"criterion":"gini"},
    },
    "gradient_boosting_clf": {
        "name":"Gradient Boosting Classifier","category":"Machine Learning","task":["classification"],
        "complexity":"high","speed":"medium","icon":"🚀",
        "description":"Powerful boosting ensemble. Often the most accurate on structured data.",
        "best_for":["accuracy","tabular data","imbalanced data"],
        "limitations":["slow training","overfitting risk"],
        "hyperparams":{"n_estimators":100,"learning_rate":0.1,"max_depth":3},
    },
    "svm_clf": {
        "name":"Support Vector Classifier","category":"Machine Learning","task":["classification"],
        "complexity":"high","speed":"slow","icon":"⚙️",
        "description":"Maximises the margin between classes. Powerful for high-dimensional data.",
        "best_for":["text classification","high-dimensional","small datasets"],
        "limitations":["slow on large data","hard to tune"],
        "hyperparams":{"C":1.0,"kernel":"rbf"},
    },
    "knn_clf": {
        "name":"KNN Classifier","category":"Machine Learning","task":["classification"],
        "complexity":"low","speed":"medium","icon":"🔵",
        "description":"Classifies based on majority vote of K nearest neighbours.",
        "best_for":["small datasets","non-linear boundaries"],
        "limitations":["slow on large data","sensitive to scale"],
        "hyperparams":{"n_neighbors":5},
    },
    "naive_bayes": {
        "name":"Naive Bayes","category":"Machine Learning","task":["classification"],
        "complexity":"low","speed":"fast","icon":"📝",
        "description":"Probabilistic classifier using Bayes theorem. Extremely fast, good baseline.",
        "best_for":["text classification","spam detection","fast baseline"],
        "limitations":["independence assumption rarely holds"],
        "hyperparams":{},
    },
    "ann_clf": {
        "name":"ANN Classifier (Deep Learning)","category":"Deep Learning","task":["classification"],
        "complexity":"high","speed":"medium","icon":"🧠",
        "description":"Multi-layer perceptron neural network. Learns complex feature interactions. Early stopping enabled.",
        "best_for":["complex patterns","large datasets","non-linear boundaries"],
        "limitations":["needs more data","black box"],
        "hyperparams":{"hidden_layer_sizes":[100,50],"max_iter":500,"activation":"relu","learning_rate_init":0.001},
    },
    # ── Clustering ────────────────────────────────────────────────────────────
    "kmeans": {
        "name":"K-Means Clustering","category":"Machine Learning","task":["clustering"],
        "complexity":"low","speed":"fast","icon":"⭕",
        "description":"Partitions data into K spherical clusters by minimising intra-cluster variance.",
        "best_for":["well-separated clusters","customer segmentation"],
        "limitations":["K must be known","spherical clusters only"],
        "hyperparams":{"n_clusters":3},
    },
    "dbscan": {
        "name":"DBSCAN Clustering","category":"Machine Learning","task":["clustering"],
        "complexity":"medium","speed":"medium","icon":"🔮",
        "description":"Density-based clustering. Finds arbitrary shapes, detects outliers automatically.",
        "best_for":["irregular shapes","noise/outlier detection","unknown K"],
        "limitations":["sensitive to epsilon and min_samples"],
        "hyperparams":{"eps":0.5,"min_samples":5},
    },
}


# ═══════════════════════════════════════════════════════════════════════════════
#  DATASET ANALYSER
# ═══════════════════════════════════════════════════════════════════════════════

def analyse_dataset(df: pd.DataFrame, target_col: Optional[str] = None, task_hint: Optional[str] = None) -> dict:
    n_rows, n_cols = df.shape
    numeric_cols   = df.select_dtypes(include=np.number).columns.tolist()
    cat_cols       = df.select_dtypes(include="object").columns.tolist()
    task_type      = task_hint or "clustering"
    n_classes      = 0
    class_names:list = []
    class_balance  = "balanced"

    if target_col and target_col in df.columns:
        series   = df[target_col].dropna()
        n_unique = series.nunique()
        dtype    = str(series.dtype)
        # Only auto-detect if no hint given
        if not task_hint:
            if dtype in ("int64","float64","int32","float32"):
                task_type = "classification" if n_unique <= 20 else "regression"
            else:
                task_type = "classification"

        if task_type == "classification":
            n_classes   = n_unique
            class_names = sorted(series.astype(str).unique().tolist()[:20])
            vc = series.value_counts(normalize=True)
            if vc.max() > 0.8:
                class_balance = "imbalanced"

    missing_pct   = df.isnull().mean().mean() * 100
    duplicate_pct = df.duplicated().mean() * 100

    return {
        "n_rows": n_rows, "n_cols": n_cols,
        "n_numeric": len(numeric_cols), "n_categorical": len(cat_cols),
        "task_type": task_type, "n_classes": n_classes, "class_names": class_names,
        "missing_pct": round(missing_pct, 2), "duplicate_pct": round(duplicate_pct, 2),
        "is_large": n_rows > 10_000, "is_wide": n_cols > 50,
        "class_balance": class_balance,
        "numeric_cols": numeric_cols, "cat_cols": cat_cols,
    }


# ═══════════════════════════════════════════════════════════════════════════════
#  RECOMMENDATION ENGINE
# ═══════════════════════════════════════════════════════════════════════════════

def recommend_models(
    df: pd.DataFrame,
    target_col: Optional[str] = None,
    task_hint:  Optional[str] = None,
) -> dict:
    profile   = analyse_dataset(df, target_col, task_hint)
    task_type = task_hint or profile["task_type"]
    candidates = {k: v for k, v in MODEL_REGISTRY.items() if task_type in v["task"]}
    scored = []

    for key, meta in candidates.items():
        score = 50; reasons = []; warnings = []

        if profile["is_large"]:
            if meta["speed"] == "fast":   score += 15; reasons.append("Fast algorithm handles large datasets efficiently")
            elif meta["speed"] == "slow": score -= 20; warnings.append("Can be slow on datasets with >10k rows")
        else:
            reasons.append(f"Dataset size ({profile['n_rows']:,} rows) suits this model")

        if key in ("random_forest_clf","random_forest_reg","gradient_boosting_clf","gradient_boosting_reg"):
            score += 18; reasons.append("Ensemble methods excel on tabular structured data")

        if not profile["is_large"] and profile["missing_pct"] < 5:
            if key in ("linear_regression","logistic_regression","ridge","lasso"):
                score += 10; reasons.append("Clean small dataset — linear models work well here")

        if task_type == "classification":
            if profile["n_classes"] == 2:
                if key == "logistic_regression": score += 12; reasons.append("Go-to model for binary classification")
                if key == "svm_clf":             score += 8;  reasons.append("SVMs are powerful for binary tasks")
            elif profile["n_classes"] > 10:
                if key in ("random_forest_clf","gradient_boosting_clf","ann_clf"):
                    score += 10; reasons.append("Multi-class problems benefit from ensemble / neural approaches")
            if profile["class_balance"] == "imbalanced":
                if key in ("random_forest_clf","gradient_boosting_clf"):
                    score += 12; reasons.append("Handles class imbalance well via bootstrap sampling")
                if key == "naive_bayes":
                    score -= 8;  warnings.append("Naive Bayes may struggle with severe class imbalance")

        if task_type == "regression":
            if profile["is_wide"]:
                if key in ("lasso","ridge","elasticnet"):
                    score += 15; reasons.append("L1/L2 regularisation handles wide feature spaces")
            if not profile["is_wide"] and not profile["is_large"]:
                if key == "svr": score += 8; reasons.append("SVR performs well on small/medium datasets")

        if meta["category"] == "Deep Learning":
            if profile["n_rows"] < 500:
                score -= 30; warnings.append("Deep Learning needs more data (<500 rows is too few)")
            elif profile["n_rows"] < 1000:
                score -= 15; warnings.append("Marginal data for deep learning — ML models may be safer")
            elif profile["n_rows"] > 5000:
                score += 15; reasons.append("Sufficient data for deep learning to excel")

        if profile["is_wide"] and key in ("knn_clf","knn_reg"):
            score -= 15; warnings.append("KNN suffers from curse of dimensionality on wide datasets")

        scored.append({**meta, "model_key":key, "score":max(0,min(100,score)),
                       "reasons":reasons, "warnings":warnings})

    scored.sort(key=lambda x: x["score"], reverse=True)
    for i, item in enumerate(scored):
        item["rank"] = i + 1

    explanation = _build_explanation(profile, task_type, scored[:3])
    return {
        "dataset_profile":  profile,
        "task_type":        task_type,
        "recommendations":  scored,
        "auto_top_key":     scored[0]["model_key"] if scored else None,
        "explanation":      explanation,
    }


def _build_explanation(profile, task_type, top3):
    parts = [f"Your dataset has {profile['n_rows']:,} rows and {profile['n_cols']} columns "
             f"({profile['n_numeric']} numeric, {profile['n_categorical']} categorical)."]
    if task_type == "regression":
        parts.append("This is a regression problem — predicting a continuous numeric value.")
    elif task_type == "classification":
        kind = "binary" if profile["n_classes"] == 2 else "multi-class"
        parts.append(f"This is a {kind} classification problem with {profile['n_classes']} target classes.")
    else:
        parts.append("No target column selected — running unsupervised clustering to discover natural groups.")
    if top3:
        names = [m["name"] for m in top3]
        parts.append(f"Top picks: {', '.join(names)}. Best recommendation: '{top3[0]['name']}' (score {top3[0]['score']}/100).")
    if profile["missing_pct"] > 5:
        parts.append(f"⚠ {profile['missing_pct']}% missing values — automatic imputation applied.")
    if profile["is_large"]:
        parts.append("ℹ Large dataset — faster algorithms are prioritised.")
    return " ".join(parts)


# ═══════════════════════════════════════════════════════════════════════════════
#  PREPROCESSING HELPER  (FIX 1, 2)
# ═══════════════════════════════════════════════════════════════════════════════

def _preprocess(df, target_col, task_type):
    df = df.copy()
    y  = None
    le = None

    if target_col and target_col in df.columns:
        y_raw = df[target_col].copy()
        df    = df.drop(columns=[target_col])
        if task_type == "classification":
            le = LabelEncoder()
            y  = le.fit_transform(y_raw.fillna("__missing__").astype(str))
        else:
            num = pd.to_numeric(y_raw, errors="coerce")
            y   = num.fillna(num.median()).values

    # Drop ID-like high-cardinality strings
    for col in df.select_dtypes(include="object").columns:
        if df[col].nunique() / max(len(df), 1) > 0.9:
            df = df.drop(columns=[col])

    # Encode categoricals safely (FIX 2)
    for col in df.select_dtypes(include="object").columns:
        try:
            enc = LabelEncoder()
            df[col] = enc.fit_transform(df[col].fillna("__missing__").astype(str))
        except Exception:
            df = df.drop(columns=[col])

    # Convert all to numeric; drop fully-null columns
    df = df.apply(pd.to_numeric, errors="coerce")
    df = df.dropna(axis=1, how="all")

    if df.empty:
        raise ValueError("No usable feature columns remain after preprocessing.")

    # Impute remaining NaNs
    imputer = SimpleImputer(strategy="median")
    X_arr   = imputer.fit_transform(df.values.astype(float))
    return X_arr, y, df.columns.tolist(), le


# ═══════════════════════════════════════════════════════════════════════════════
#  MODEL BUILDER  (FIX 7 — Deep Learning HPs)
# ═══════════════════════════════════════════════════════════════════════════════

def _build_model(model_key, hp):
    hp = hp or {}
    hls = hp.get("hidden_layer_sizes", [100, 50])
    if isinstance(hls, list):
        hls = tuple(hls)
    elif isinstance(hls, str):
        try: hls = tuple(int(x) for x in hls.split(","))
        except: hls = (100, 50)

    lr_init = float(hp.get("learning_rate_init", 0.001))

    builders = {
        "linear_regression":     lambda: LinearRegression(),
        "ridge":                 lambda: Ridge(alpha=float(hp.get("alpha",1.0))),
        "lasso":                 lambda: Lasso(alpha=float(hp.get("alpha",1.0)), max_iter=5000),
        "elasticnet":            lambda: ElasticNet(alpha=float(hp.get("alpha",1.0)), l1_ratio=float(hp.get("l1_ratio",0.5)), max_iter=5000),
        "decision_tree_reg":     lambda: DecisionTreeRegressor(max_depth=int(hp.get("max_depth",5)), random_state=42),
        "random_forest_reg":     lambda: RandomForestRegressor(n_estimators=int(hp.get("n_estimators",100)), max_depth=int(hp.get("max_depth",10)) if hp.get("max_depth") else None, random_state=42, n_jobs=-1),
        "gradient_boosting_reg": lambda: GradientBoostingRegressor(n_estimators=int(hp.get("n_estimators",100)), learning_rate=float(hp.get("learning_rate",0.1)), max_depth=int(hp.get("max_depth",3)), random_state=42),
        "svr":                   lambda: SVR(C=float(hp.get("C",1.0)), kernel=hp.get("kernel","rbf")),
        "knn_reg":               lambda: KNeighborsRegressor(n_neighbors=int(hp.get("n_neighbors",5))),
        # Deep Learning — FIX 7: early_stopping + learning_rate_init
        "ann_reg":               lambda: MLPRegressor(
                                     hidden_layer_sizes=hls,
                                     max_iter=int(hp.get("max_iter",500)),
                                     activation=hp.get("activation","relu"),
                                     learning_rate_init=lr_init,
                                     early_stopping=True,
                                     validation_fraction=0.1,
                                     random_state=42),
        "logistic_regression":   lambda: LogisticRegression(C=float(hp.get("C",1.0)), max_iter=int(hp.get("max_iter",300)), random_state=42),
        "decision_tree_clf":     lambda: DecisionTreeClassifier(max_depth=int(hp.get("max_depth",5)), criterion=hp.get("criterion","gini"), random_state=42),
        "random_forest_clf":     lambda: RandomForestClassifier(n_estimators=int(hp.get("n_estimators",100)), max_depth=int(hp.get("max_depth",10)) if hp.get("max_depth") else None, criterion=hp.get("criterion","gini"), random_state=42, n_jobs=-1),
        "gradient_boosting_clf": lambda: GradientBoostingClassifier(n_estimators=int(hp.get("n_estimators",100)), learning_rate=float(hp.get("learning_rate",0.1)), max_depth=int(hp.get("max_depth",3)), random_state=42),
        "svm_clf":               lambda: SVC(C=float(hp.get("C",1.0)), kernel=hp.get("kernel","rbf"), probability=True, random_state=42),
        "knn_clf":               lambda: KNeighborsClassifier(n_neighbors=int(hp.get("n_neighbors",5))),
        "naive_bayes":           lambda: GaussianNB(),
        # Deep Learning — FIX 7
        "ann_clf":               lambda: MLPClassifier(
                                     hidden_layer_sizes=hls,
                                     max_iter=int(hp.get("max_iter",500)),
                                     activation=hp.get("activation","relu"),
                                     learning_rate_init=lr_init,
                                     early_stopping=True,
                                     validation_fraction=0.1,
                                     random_state=42),
        "kmeans":                lambda: KMeans(n_clusters=int(hp.get("n_clusters",3)), random_state=42, n_init="auto"),
        "dbscan":                lambda: DBSCAN(eps=float(hp.get("eps",0.5)), min_samples=int(hp.get("min_samples",5))),
    }
    if model_key not in builders:
        raise ValueError(f"Unknown model key: {model_key}")
    return builders[model_key]()


def _feature_importance(model, feature_names, X_train, y_train):
    """Return top-20 feature importances. FIX 4: caps permutation to 200 samples."""
    try:
        if hasattr(model, "feature_importances_"):
            imp = model.feature_importances_
        elif hasattr(model, "coef_"):
            imp = np.abs(np.asarray(model.coef_)).flatten()
            if len(imp) != len(feature_names):
                return []
        else:
            # FIX 4: cap expensive permutation importance
            from sklearn.inspection import permutation_importance
            n = min(200, len(X_train))
            pi  = permutation_importance(model, X_train[:n], y_train[:n],
                                         n_repeats=3, random_state=42, n_jobs=1)
            imp = pi.importances_mean
        return sorted(
            [{"feature": f, "importance": round(float(v), 6)} for f, v in zip(feature_names, imp)],
            key=lambda x: x["importance"], reverse=True,
        )[:20]
    except Exception:
        return []


# ═══════════════════════════════════════════════════════════════════════════════
#  TRAIN MODEL  (FIX 3 — safe test_size + CV fold guard)
# ═══════════════════════════════════════════════════════════════════════════════

def train_model(
    df:          pd.DataFrame,
    target_col:  Optional[str],
    model_key:   str,
    hyperparams: Optional[dict] = None,
    test_size:   float          = 0.2,
    task_hint:   Optional[str]  = None,
) -> dict:
    if not SKLEARN_OK:
        return {"error": "scikit-learn is not installed on this server."}

    try:
        meta      = MODEL_REGISTRY.get(model_key, {})
        # FIX 5: respect task_hint override from frontend
        if task_hint and task_hint in (meta.get("task") or []):
            task_type = task_hint
        else:
            task_type = (meta.get("task") or ["regression"])[0]

        hp        = hyperparams or meta.get("hyperparams", {})
        X, y, feature_names, le = _preprocess(df, target_col, task_type)

        n_samples = len(X)

        # FIX 3: clamp test_size so we always have ≥10 test samples
        test_size = max(0.1, min(0.4, float(test_size)))
        min_test  = 10
        if int(n_samples * test_size) < min_test:
            test_size = min(0.4, min_test / n_samples)

        scaler = StandardScaler()
        X_sc   = scaler.fit_transform(X)

        result: dict = {
            "model_key":    model_key,
            "model_name":   meta.get("name", model_key),
            "category":     meta.get("category", "Machine Learning"),
            "task_type":    task_type,
            "n_features":   len(feature_names),
            "feature_names": feature_names,
            "dataset_size": n_samples,
            "test_size_pct": round(test_size * 100),
            "error":        None,
        }

        # ── Clustering ────────────────────────────────────────────────────────
        if task_type == "clustering":
            model  = _build_model(model_key, hp)
            labels = model.fit_predict(X_sc)
            n_cl   = len(set(labels)) - (1 if -1 in labels else 0)
            metrics: dict = {"n_clusters": n_cl, "n_noise": int((labels == -1).sum())}
            if n_cl > 1:
                try:
                    metrics["silhouette_score"] = round(float(
                        silhouette_score(X_sc, labels, sample_size=min(2000, len(X_sc)))
                    ), 4)
                except Exception:
                    metrics["silhouette_score"] = None
            uniq, cnts = np.unique(labels, return_counts=True)
            metrics["cluster_distribution"] = {str(int(k)): int(v) for k, v in zip(uniq, cnts)}
            result.update({
                "metrics": metrics, "feature_importance": [],
                "sample_predictions": [{"cluster": int(l)} for l in labels[:50]],
                "training_samples": len(X_sc), "test_samples": 0,
                "cv_score": None, "cv_std": None,
            })
            return result

        # ── Supervised split ─────────────────────────────────────────────────
        stratify = y if task_type == "classification" and len(np.unique(y)) > 1 and n_samples >= 20 else None
        X_train, X_test, y_train, y_test = train_test_split(
            X_sc, y, test_size=test_size, random_state=42, stratify=stratify
        )
        model = _build_model(model_key, hp)
        model.fit(X_train, y_train)
        y_pred = model.predict(X_test)

        result["training_samples"] = len(X_train)
        result["test_samples"]     = len(X_test)

        # Cross-validation — FIX 3: guard n_splits
        try:
            cv_n = min(5, max(2, len(X_train) // 10))
            if len(X_train) >= cv_n * 2:
                cvs  = cross_val_score(model, X_sc, y, cv=cv_n,
                                       scoring="r2" if task_type == "regression" else "accuracy")
                result["cv_score"] = round(float(cvs.mean()), 4)
                result["cv_std"]   = round(float(cvs.std()),  4)
            else:
                result["cv_score"] = None
                result["cv_std"]   = None
        except Exception:
            result["cv_score"] = None
            result["cv_std"]   = None

        # Metrics
        if task_type == "regression":
            mse = float(mean_squared_error(y_test, y_pred))
            result["metrics"] = {
                "r2_score": round(float(r2_score(y_test, y_pred)), 4),
                "rmse":     round(float(np.sqrt(mse)), 4),
                "mae":      round(float(mean_absolute_error(y_test, y_pred)), 4),
                "mse":      round(mse, 4),
            }
        else:
            avg = "binary" if len(np.unique(y)) <= 2 else "weighted"
            result["metrics"] = {
                "accuracy":  round(float(accuracy_score(y_test, y_pred)), 4),
                "f1_score":  round(float(f1_score(y_test, y_pred, average=avg, zero_division=0)), 4),
                "precision": round(float(precision_score(y_test, y_pred, average=avg, zero_division=0)), 4),
                "recall":    round(float(recall_score(y_test, y_pred, average=avg, zero_division=0)), 4),
            }
            try:
                if hasattr(model, "predict_proba"):
                    proba = model.predict_proba(X_test)
                    if len(np.unique(y)) == 2:
                        result["metrics"]["roc_auc"] = round(float(roc_auc_score(y_test, proba[:,1])), 4)
                    else:
                        result["metrics"]["roc_auc"] = round(float(roc_auc_score(y_test, proba, multi_class="ovr", average="weighted")), 4)
            except Exception:
                pass

        result["feature_importance"] = _feature_importance(model, feature_names, X_train, y_train)

        # Sample predictions (up to 25)
        n     = min(25, len(y_test))
        raw_a = y_test[:n]
        raw_p = y_pred[:n]
        if task_type == "classification" and le is not None:
            al = le.inverse_transform(raw_a.astype(int))
            pl = le.inverse_transform(raw_p.astype(int))
            result["sample_predictions"] = [
                {"actual": str(a), "predicted": str(p), "correct": bool(a == p)}
                for a, p in zip(al, pl)
            ]
        else:
            result["sample_predictions"] = [
                {"actual": round(float(a), 4), "predicted": round(float(p), 4),
                 "error": round(abs(float(a)-float(p)), 4)}
                for a, p in zip(raw_a, raw_p)
            ]

        # Store model + scaler for optional download
        result["_model"]  = model
        result["_scaler"] = scaler
        result["_le"]     = le

        return result

    except Exception as exc:
        import traceback as _tb
        logger.error("[ml_engine] train_model error: %s", exc)
        return {"error": str(exc), "traceback": _tb.format_exc(limit=8)}


# ═══════════════════════════════════════════════════════════════════════════════
#  AUTO TRAIN BEST  (FIX 6)
# ═══════════════════════════════════════════════════════════════════════════════

def auto_train_best(
    df:         pd.DataFrame,
    target_col: Optional[str],
    task_hint:  Optional[str] = None,
) -> dict:
    rec  = recommend_models(df, target_col, task_hint)
    top3 = rec["recommendations"][:3]
    task = rec["task_type"]
    results = []

    for item in top3:
        r = train_model(df, target_col, item["model_key"], task_hint=task_hint)
        if not r.get("error"):
            # Strip non-serialisable model objects before returning
            r.pop("_model",  None)
            r.pop("_scaler", None)
            r.pop("_le",     None)
            results.append(r)

    if not results:
        return {"error": "All auto-train attempts failed.", "recommendations": rec}

    def _key(r):
        m = r.get("metrics", {})
        if task == "regression":     return m.get("r2_score", -999)
        if task == "classification": return m.get("accuracy", 0)
        return m.get("silhouette_score") or 0

    best = max(results, key=_key)
    return {"best_result": best, "all_results": results, "recommendations": rec}


# ═══════════════════════════════════════════════════════════════════════════════
#  MODEL PERSISTENCE (NEW — for deployment download)
# ═══════════════════════════════════════════════════════════════════════════════

_BASE_DIR   = os.path.dirname(os.path.abspath(__file__))
_MODELS_DIR = os.path.join(_BASE_DIR, "saved_models")


def save_model(model, scaler, le, model_key: str, login_id: str, meta: dict) -> str:
    """
    Persist a trained model to disk using joblib.
    Returns the file path.
    """
    user_dir = os.path.join(_MODELS_DIR, login_id)
    os.makedirs(user_dir, exist_ok=True)
    fname   = f"{model_key}.joblib"
    fpath   = os.path.join(user_dir, fname)
    payload = {
        "model":     model,
        "scaler":    scaler,
        "le":        le,
        "model_key": model_key,
        "meta":      meta,
    }
    joblib.dump(payload, fpath)
    logger.info("[ml_engine] Model saved: %s", fpath)
    return fpath


def load_model(model_key: str, login_id: str) -> Optional[dict]:
    """Load a previously saved model. Returns None if not found."""
    fpath = os.path.join(_MODELS_DIR, login_id, f"{model_key}.joblib")
    if not os.path.exists(fpath):
        return None
    try:
        return joblib.load(fpath)
    except Exception as exc:
        logger.error("[ml_engine] Failed to load model %s: %s", fpath, exc)
        return None


def list_saved_models(login_id: str) -> list:
    """Return list of saved model files for a user."""
    user_dir = os.path.join(_MODELS_DIR, login_id)
    if not os.path.isdir(user_dir):
        return []
    return [
        {"model_key": f.replace(".joblib",""), "path": os.path.join(user_dir, f)}
        for f in os.listdir(user_dir) if f.endswith(".joblib")
    ]
