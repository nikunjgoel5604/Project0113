# ml_engine.py — Kore_data-ex  v1.0
# =========================================================
# ML/DL Recommendation + Training Engine
#
# MODELS SUPPORTED
# ─────────────────────────────────────────────────────────
# Machine Learning (Regression)
#   Linear, Ridge, Lasso, ElasticNet, Decision Tree,
#   Random Forest, Gradient Boosting, SVR, KNN
# Machine Learning (Classification)
#   Logistic Regression, Decision Tree, Random Forest,
#   Gradient Boosting, SVM, KNN, Naive Bayes
# Machine Learning (Clustering)
#   K-Means, DBSCAN
# Deep Learning (sklearn MLP — zero extra dependencies)
#   ANN Classifier, ANN Regressor
#
# PUBLIC API
# ─────────────────────────────────────────────────────────
#   recommend_models(df, target_col, task_hint) → dict
#   train_model(df, target_col, model_key, hyperparams, test_size) → dict
#   auto_train_best(df, target_col, task_hint) → dict
#   MODEL_REGISTRY  → used by GET /ml/models
# =========================================================

import logging
import warnings
warnings.filterwarnings("ignore")

import numpy  as np
import pandas as pd
from typing import Optional, Dict

logger = logging.getLogger(__name__)

try:
    from sklearn.model_selection import train_test_split, cross_val_score
    from sklearn.preprocessing   import StandardScaler, LabelEncoder
    from sklearn.impute          import SimpleImputer
    from sklearn.metrics         import (
        accuracy_score, f1_score, precision_score, recall_score,
        mean_squared_error, mean_absolute_error, r2_score,
        roc_auc_score, silhouette_score,
    )
    from sklearn.linear_model    import LinearRegression, Ridge, Lasso, ElasticNet, LogisticRegression
    from sklearn.tree            import DecisionTreeClassifier, DecisionTreeRegressor
    from sklearn.ensemble        import (
        RandomForestClassifier, RandomForestRegressor,
        GradientBoostingClassifier, GradientBoostingRegressor,
    )
    from sklearn.svm             import SVC, SVR
    from sklearn.neighbors       import KNeighborsClassifier, KNeighborsRegressor
    from sklearn.naive_bayes     import GaussianNB
    from sklearn.cluster         import KMeans, DBSCAN
    from sklearn.neural_network  import MLPClassifier, MLPRegressor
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
        "description":"Multi-layer perceptron. Learns complex non-linear patterns via backpropagation.",
        "best_for":["complex patterns","large datasets","non-linear relationships"],
        "limitations":["needs more data","black box","hyperparameter sensitive"],
        "hyperparams":{"hidden_layer_sizes":[100,50],"max_iter":500,"activation":"relu"},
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
        "description":"Multi-layer perceptron neural network. Learns complex feature interactions automatically.",
        "best_for":["complex patterns","large datasets","non-linear boundaries"],
        "limitations":["needs more data","black box"],
        "hyperparams":{"hidden_layer_sizes":[100,50],"max_iter":500,"activation":"relu"},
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

def analyse_dataset(df: pd.DataFrame, target_col: Optional[str] = None) -> dict:
    n_rows, n_cols = df.shape
    numeric_cols   = df.select_dtypes(include=np.number).columns.tolist()
    cat_cols       = df.select_dtypes(include="object").columns.tolist()
    task_type      = "clustering"
    n_classes      = 0
    class_names:list = []
    class_balance  = "balanced"

    if target_col and target_col in df.columns:
        series   = df[target_col].dropna()
        n_unique = series.nunique()
        dtype    = str(series.dtype)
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
    profile   = analyse_dataset(df, target_col)
    task_type = task_hint or profile["task_type"]
    candidates = {k: v for k, v in MODEL_REGISTRY.items() if task_type in v["task"]}
    scored = []

    for key, meta in candidates.items():
        score = 50; reasons = []; warnings = []

        if profile["is_large"]:
            if meta["speed"] == "fast":   score += 15; reasons.append("Fast algorithm handles large datasets efficiently")
            elif meta["speed"] == "slow": score -= 20; warnings.append("Can be slow on datasets with >10 k rows")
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
#  PREPROCESSING HELPER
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
            y  = le.fit_transform(y_raw.astype(str))
        else:
            num = pd.to_numeric(y_raw, errors="coerce")
            y   = num.fillna(num.median()).values

    # Drop high-cardinality strings (ID-like)
    for col in df.select_dtypes(include="object").columns:
        if df[col].nunique() / max(len(df), 1) > 0.9:
            df = df.drop(columns=[col])

    # Encode categoricals
    for col in df.select_dtypes(include="object").columns:
        enc = LabelEncoder()
        df[col] = enc.fit_transform(df[col].astype(str))

    # Impute
    imputer = SimpleImputer(strategy="median")
    X_arr   = imputer.fit_transform(df.values.astype(float))
    return X_arr, y, df.columns.tolist(), le


# ═══════════════════════════════════════════════════════════════════════════════
#  MODEL BUILDER
# ═══════════════════════════════════════════════════════════════════════════════

def _build_model(model_key, hp):
    hp = hp or {}
    hls = tuple(hp.get("hidden_layer_sizes", [100, 50])) if isinstance(hp.get("hidden_layer_sizes"), list) else hp.get("hidden_layer_sizes", (100, 50))
    builders = {
        "linear_regression":     lambda: LinearRegression(),
        "ridge":                 lambda: Ridge(alpha=hp.get("alpha",1.0)),
        "lasso":                 lambda: Lasso(alpha=hp.get("alpha",1.0), max_iter=5000),
        "elasticnet":            lambda: ElasticNet(alpha=hp.get("alpha",1.0), l1_ratio=hp.get("l1_ratio",0.5), max_iter=5000),
        "decision_tree_reg":     lambda: DecisionTreeRegressor(max_depth=hp.get("max_depth",5), random_state=42),
        "random_forest_reg":     lambda: RandomForestRegressor(n_estimators=int(hp.get("n_estimators",100)), max_depth=hp.get("max_depth",10), random_state=42, n_jobs=-1),
        "gradient_boosting_reg": lambda: GradientBoostingRegressor(n_estimators=int(hp.get("n_estimators",100)), learning_rate=hp.get("learning_rate",0.1), max_depth=int(hp.get("max_depth",3)), random_state=42),
        "svr":                   lambda: SVR(C=hp.get("C",1.0), kernel=hp.get("kernel","rbf")),
        "knn_reg":               lambda: KNeighborsRegressor(n_neighbors=int(hp.get("n_neighbors",5))),
        "ann_reg":               lambda: MLPRegressor(hidden_layer_sizes=hls, max_iter=int(hp.get("max_iter",500)), activation=hp.get("activation","relu"), random_state=42),
        "logistic_regression":   lambda: LogisticRegression(C=hp.get("C",1.0), max_iter=int(hp.get("max_iter",300)), random_state=42),
        "decision_tree_clf":     lambda: DecisionTreeClassifier(max_depth=hp.get("max_depth",5), criterion=hp.get("criterion","gini"), random_state=42),
        "random_forest_clf":     lambda: RandomForestClassifier(n_estimators=int(hp.get("n_estimators",100)), max_depth=hp.get("max_depth",10), criterion=hp.get("criterion","gini"), random_state=42, n_jobs=-1),
        "gradient_boosting_clf": lambda: GradientBoostingClassifier(n_estimators=int(hp.get("n_estimators",100)), learning_rate=hp.get("learning_rate",0.1), max_depth=int(hp.get("max_depth",3)), random_state=42),
        "svm_clf":               lambda: SVC(C=hp.get("C",1.0), kernel=hp.get("kernel","rbf"), probability=True, random_state=42),
        "knn_clf":               lambda: KNeighborsClassifier(n_neighbors=int(hp.get("n_neighbors",5))),
        "naive_bayes":           lambda: GaussianNB(),
        "ann_clf":               lambda: MLPClassifier(hidden_layer_sizes=hls, max_iter=int(hp.get("max_iter",500)), activation=hp.get("activation","relu"), random_state=42),
        "kmeans":                lambda: KMeans(n_clusters=int(hp.get("n_clusters",3)), random_state=42, n_init="auto"),
        "dbscan":                lambda: DBSCAN(eps=hp.get("eps",0.5), min_samples=int(hp.get("min_samples",5))),
    }
    if model_key not in builders:
        raise ValueError(f"Unknown model key: {model_key}")
    return builders[model_key]()


def _feature_importance(model, feature_names, X_train, y_train):
    try:
        if hasattr(model, "feature_importances_"):
            imp = model.feature_importances_
        elif hasattr(model, "coef_"):
            imp = np.abs(model.coef_).flatten()
            if len(imp) != len(feature_names):
                return []
        else:
            from sklearn.inspection import permutation_importance
            pi  = permutation_importance(model, X_train, y_train, n_repeats=5, random_state=42, n_jobs=-1)
            imp = pi.importances_mean
        return sorted(
            [{"feature": f, "importance": round(float(v), 6)} for f, v in zip(feature_names, imp)],
            key=lambda x: x["importance"], reverse=True,
        )[:20]
    except Exception:
        return []


# ═══════════════════════════════════════════════════════════════════════════════
#  TRAIN MODEL
# ═══════════════════════════════════════════════════════════════════════════════

def train_model(
    df:          pd.DataFrame,
    target_col:  Optional[str],
    model_key:   str,
    hyperparams: Optional[dict] = None,
    test_size:   float          = 0.2,
) -> dict:
    if not SKLEARN_OK:
        return {"error": "scikit-learn is not installed on this server."}

    try:
        meta      = MODEL_REGISTRY.get(model_key, {})
        task_type = (meta.get("task") or ["regression"])[0]
        hp        = hyperparams or meta.get("hyperparams", {})
        X, y, feature_names, le = _preprocess(df, target_col, task_type)
        scaler = StandardScaler()
        X_sc   = scaler.fit_transform(X)

        result: dict = {
            "model_key":  model_key,
            "model_name": meta.get("name", model_key),
            "category":   meta.get("category", "Machine Learning"),
            "task_type":  task_type,
            "n_features": len(feature_names),
            "error":      None,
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

        # ── Supervised ────────────────────────────────────────────────────────
        X_train, X_test, y_train, y_test = train_test_split(X_sc, y, test_size=test_size, random_state=42)
        model = _build_model(model_key, hp)
        model.fit(X_train, y_train)
        y_pred = model.predict(X_test)

        result["training_samples"] = len(X_train)
        result["test_samples"]     = len(X_test)

        # Cross-validation
        try:
            cv_n = min(5, max(2, len(X) // 20))
            cvs  = cross_val_score(model, X_sc, y, cv=cv_n,
                                   scoring="r2" if task_type == "regression" else "accuracy")
            result["cv_score"] = round(float(cvs.mean()), 4)
            result["cv_std"]   = round(float(cvs.std()), 4)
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

        # Sample predictions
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

        return result

    except Exception as exc:
        import traceback as _tb
        logger.error("[ml_engine] train_model error: %s", exc)
        return {"error": str(exc), "traceback": _tb.format_exc(limit=6)}


# ═══════════════════════════════════════════════════════════════════════════════
#  AUTO TRAIN BEST  (trains top-3 → returns best)
# ═══════════════════════════════════════════════════════════════════════════════

def auto_train_best(
    df:         pd.DataFrame,
    target_col: Optional[str],
    task_hint:  Optional[str] = None,
) -> dict:
    rec     = recommend_models(df, target_col, task_hint)
    top3    = rec["recommendations"][:3]
    task    = rec["task_type"]
    results = []

    for item in top3:
        r = train_model(df, target_col, item["model_key"])
        if not r.get("error"):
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
