# =========================================================
# eda_engine.py  —  Industry-Level EDA Pipeline  v4.0
# =========================================================
#
# What this file does (end-to-end pipeline):
# -------------------------------------------
#   Step 1  : Safe JSON serialisation helper
#   Step 2  : Multi-format data loader
#             (CSV, Excel, JSON, Parquet, XML, Pickle,
#              HDF5, Feather, Text, SQL/SQLite, MySQL)
#   Step 3  : Basic EDA reporter  (shape, dtypes, describe)
#   Step 4  : Duplicate remover
#   Step 5  : IQR outlier detection  (flag only)
#   Step 6  : IQR outlier treatment  (Winsorisation / capping)
#   Step 7  : Column-category detector
#   Step 8  : Date-format detection & auto-parsing
#   Step 9  : Pre-cleaning snapshot  ("before" state)
#   Step 10 : Intelligent missing-value handler
#             - Drop columns  > 50 % missing
#             - Drop rows     if overall NaN rate < 5 %
#             - Numeric       skewness check:
#                 symmetric  (-0.5 < skew < 0.5)  -> mean
#                 skewed     (|skew| >= 0.5)        -> median
#             - Categorical                         -> mode
#             - Time-series (Date column present)   -> ffill/bfill
#             - Advanced sklearn SimpleImputer fallback
#   Step 11 : Extended statistical summary
#   Step 12 : Z-score anomaly detection
#   Step 13 : Data quality score  (0-100, Grade A/B/C/D)
#   Step 14 : Sklearn preprocessing pipeline builder
#   Step 15 : Boxplot data          (Chart.js ready)
#   Step 16 : Scatter-pair data     (Chart.js ready)
#   Step 17 : Smart auto-insights generator
#   Step 18 : Main perform_eda()  — called by FastAPI /upload
# =========================================================


# =========================================================
# 1  IMPORT LIBRARIES
# =========================================================
import logging
import sqlite3
from io       import StringIO
from datetime import datetime

import numpy  as np
import pandas as pd

# Sklearn — optional, used by build_preprocessing_pipeline()
# Gracefully handled if scikit-learn is not installed
try:
    from sklearn.compose         import ColumnTransformer
    from sklearn.impute          import SimpleImputer
    from sklearn.model_selection import train_test_split
    from sklearn.pipeline        import Pipeline
    from sklearn.preprocessing   import OneHotEncoder, StandardScaler
    SKLEARN_AVAILABLE = True
except ImportError:
    SKLEARN_AVAILABLE = False
    logger_placeholder = None  # logger defined below

# NOTE: matplotlib & seaborn are intentionally NOT imported here.
#       All visualisation is handled in the browser via Chart.js.
#       The functions below return JSON-safe data dicts instead
#       of rendering matplotlib figures.


# =========================================================
# 2  LOGGING CONFIGURATION  (industry standard)
# =========================================================
logging.basicConfig(
    level  = logging.INFO,
    format = "%(asctime)s - %(levelname)s - %(message)s",
)
logger = logging.getLogger(__name__)


# =========================================================
# 3  SAFE JSON SERIALISATION HELPER
# =========================================================
def clean_json(obj):
    """
    Recursively convert any nested Python / NumPy / Pandas
    object into a structure that json.dumps() can handle.

    Conversions applied
    -------------------
    np.ndarray              -> Python list
    np.integer / np.int64   -> int
    np.floating / np.float64 -> float  (NaN/Inf -> None)
    float with NaN / Inf    -> None
    bool                    -> bool
    pd.NA / pd.NaT / np.nan -> None
    everything else         -> returned unchanged
    """
    if isinstance(obj, dict):
        return {k: clean_json(v) for k, v in obj.items()}

    if isinstance(obj, list):
        return [clean_json(v) for v in obj]

    if isinstance(obj, np.ndarray):
        return obj.tolist()

    if isinstance(obj, (np.integer, np.int64)):
        return int(obj)

    if isinstance(obj, (np.floating, np.float64)):
        val = float(obj)
        return None if (np.isnan(val) or np.isinf(val)) else val

    if isinstance(obj, float):
        return None if (np.isnan(obj) or np.isinf(obj)) else obj

    if isinstance(obj, bool):
        return bool(obj)

    # Catch pd.NA, pd.NaT, np.nan etc.
    try:
        if pd.isna(obj):
            return None
    except Exception:
        pass

    return obj


# =========================================================
# 4  MULTI-FORMAT DATA LOADER
# =========================================================
def load_data(path, file_type="csv", **kwargs):
    """
    Load a dataset from any of the supported file formats.

    Supported file_type values
    --------------------------
    "csv"     -> pd.read_csv
    "excel"   -> pd.read_excel
    "json"    -> pd.read_json
    "parquet" -> pd.read_parquet
    "xml"     -> pd.read_xml
    "pickle"  -> pd.read_pickle
    "hdf"     -> pd.read_hdf
    "feather" -> pd.read_feather
    "text"    -> pd.read_csv with tab delimiter
    "sql"     -> pd.read_sql  (pass conn=<connection> in kwargs)

    SQL database examples
    ---------------------
    # SQLite
    conn = sqlite3.connect("database.db")
    df   = load_data("SELECT * FROM table_name", "sql", conn=conn)

    # MySQL  (requires pymysql)
    import pymysql
    conn = pymysql.connect(host="localhost", user="root",
                           password="password", database="mydb")
    df   = load_data("SELECT * FROM table_name", "sql", conn=conn)

    Parameters
    ----------
    path      : str   — file path or SQL query string
    file_type : str   — one of the supported values above
    **kwargs  : any   — forwarded to the pandas reader

    Returns
    -------
    pd.DataFrame
    """
    readers = {
        "csv"     : lambda: pd.read_csv(path, **kwargs),
        "excel"   : lambda: pd.read_excel(path, **kwargs),
        "json"    : lambda: pd.read_json(path, **kwargs),
        "parquet" : lambda: pd.read_parquet(path, **kwargs),
        "xml"     : lambda: pd.read_xml(path, **kwargs),
        "pickle"  : lambda: pd.read_pickle(path, **kwargs),
        "hdf"     : lambda: pd.read_hdf(path, **kwargs),
        "feather" : lambda: pd.read_feather(path, **kwargs),
        "text"    : lambda: pd.read_csv(path, delimiter="\t", **kwargs),
        "sql"     : lambda: pd.read_sql(path, kwargs.pop("conn"), **kwargs),
    }

    if file_type not in readers:
        raise ValueError(
            f"Unsupported file type '{file_type}'. "
            f"Supported: {list(readers.keys())}"
        )

    df = readers[file_type]()
    logger.info("Data loaded successfully — shape %s", df.shape)
    return df


# =========================================================
# 5  BASIC EDA REPORTER
# =========================================================
def basic_eda(df):
    """
    Print a quick human-readable EDA summary to stdout.
    Useful during development / Jupyter notebook sessions.

    Prints
    ------
    - Shape  (rows, cols)
    - Missing-value count per column
    - Duplicate row count
    - Data-type per column
    - Statistical summary  (df.describe())
    """
    logger.info("Running Basic EDA")

    print("=" * 55)
    print("SHAPE            :", df.shape)
    print("-" * 55)
    print("MISSING VALUES   :\n", df.isnull().sum())
    print("-" * 55)
    print("DUPLICATES       :", df.duplicated().sum())
    print("-" * 55)
    print("DATA TYPES       :\n", df.dtypes)
    print("-" * 55)
    print("STATISTICAL SUMMARY:\n", df.describe())
    print("=" * 55)


# =========================================================
# 6  DUPLICATE REMOVER
# =========================================================
def remove_duplicates(df):
    """
    Drop exact duplicate rows and log how many were removed.

    Returns the cleaned DataFrame.
    Always pass df.copy() from the caller if you need to keep
    the original DataFrame unchanged.
    """
    before  = len(df)
    df      = df.drop_duplicates()
    after   = len(df)
    removed = before - after

    pct = (removed / before * 100) if before else 0
    logger.info("Duplicates removed: %d  (%.2f %%)", removed, pct)
    return df


# =========================================================
# 7  OUTLIER DETECTION — IQR Method  (flag only, no removal)
# =========================================================
def detect_outliers(df, numeric_cols):
    """
    Detect outliers using the standard IQR fence method.

    Formula
    -------
        lower_fence = Q1 - 1.5 * IQR
        upper_fence = Q3 + 1.5 * IQR

    Points outside either fence are counted as outliers.
    This is identical to the fences drawn by seaborn's
    sns.boxplot()  —  no values are modified here.

    Use treat_outliers() if you want to cap the values.

    Returns
    -------
    dict — {column: {outliers_count, lower_bound, upper_bound,
                      Q1, Q3, IQR}}
    """
    outlier_report = {}

    for col in numeric_cols:
        series = df[col].dropna()
        if len(series) < 4:
            continue

        Q1         = series.quantile(0.25)
        Q3         = series.quantile(0.75)
        IQR        = Q3 - Q1
        lower      = Q1 - 1.5 * IQR
        upper      = Q3 + 1.5 * IQR
        n_outliers = int(((series < lower) | (series > upper)).sum())

        outlier_report[col] = {
            "outliers_count": n_outliers,
            "lower_bound"   : round(float(lower), 4),
            "upper_bound"   : round(float(upper), 4),
            "Q1"            : round(float(Q1),    4),
            "Q3"            : round(float(Q3),    4),
            "IQR"           : round(float(IQR),   4),
        }

    return outlier_report


# =========================================================
# 8  OUTLIER TREATMENT — IQR Capping (Winsorisation)
# =========================================================
def treat_outliers(df, numeric_cols):
    """
    Cap outlier values at the IQR fence boundaries.

    Strategy  (Winsorisation)
    -------------------------
    value < Q1 - 1.5*IQR  ->  replaced with  lower_fence
    value > Q3 + 1.5*IQR  ->  replaced with  upper_fence

    This preserves row count while eliminating extreme values.
    Always pass df.copy() to avoid mutating the original data.

    Equivalent to:  sns.boxplot(x=df['col'])  visual boundary capping.
    """
    for col in numeric_cols:
        Q1    = df[col].quantile(0.25)
        Q3    = df[col].quantile(0.75)
        IQR   = Q3 - Q1
        lower = Q1 - 1.5 * IQR
        upper = Q3 + 1.5 * IQR

        # np.where keeps valid values, replaces extremes with fence
        df[col] = np.where(df[col] < lower, lower, df[col])
        df[col] = np.where(df[col] > upper, upper, df[col])

    logger.info(
        "Outliers treated via IQR capping for %d columns",
        len(numeric_cols)
    )
    return df


# =========================================================
# 9  COLUMN-CATEGORY DETECTOR
# =========================================================
def get_col_category(series):
    """
    Classify a pandas Series as 'Numeric' or 'Categorical'.

    Decision rules  (applied in order)
    ------------------------------------
    1. Boolean dtype                          -> Categorical
    2. Native numeric dtype (int / float)     -> Numeric
    3. Object dtype where >= 70 % of values
       can be cast to numeric                 -> Numeric
    4. Everything else                        -> Categorical
    """
    if series.dtype == bool:
        return "Categorical"

    if pd.api.types.is_numeric_dtype(series):
        return "Numeric"

    if series.dtype == "object":
        converted = pd.to_numeric(series, errors="coerce")
        if converted.notna().sum() > len(series) * 0.7:
            return "Numeric"

    return "Categorical"


# =========================================================
# 10  DATE FORMAT DETECTION  &  AUTO-PARSING
# =========================================================

# All date / datetime patterns tried in order of real-world frequency.
# Extend this list to support custom regional formats.
DATE_FORMATS = [
    "%Y-%m-%d",           "%Y/%m/%d",           "%Y.%m.%d",
    "%d/%m/%Y",           "%d-%m-%Y",           "%d.%m.%Y",
    "%d/%m/%y",           "%d-%m-%y",
    "%m/%d/%Y",           "%m-%d-%Y",           "%m/%d/%y",
    "%d %b %Y",           "%d %B %Y",
    "%B %d, %Y",          "%b %d, %Y",
    "%d-%b-%Y",           "%d-%B-%Y",           "%d %b %y",
    "%Y-%m-%d %H:%M:%S",  "%d/%m/%Y %H:%M:%S",
    "%m/%d/%Y %H:%M:%S",  "%Y-%m-%dT%H:%M:%S",
]


def detect_date_format(series):
    """
    Probe the first 50 non-null values of a Series against every
    pattern in DATE_FORMATS.

    A format is accepted when it correctly parses >= 80 % of the
    sample without errors.

    Returns
    -------
    str   — the matched format string, e.g. "%Y-%m-%d"
    None  — if no pattern matches
    """
    sample = series.dropna().head(50).astype(str)

    for fmt in DATE_FORMATS:
        try:
            parsed = pd.to_datetime(sample, format=fmt, errors="coerce")
            if parsed.notna().sum() >= len(sample) * 0.8:
                return fmt
        except Exception:
            continue

    return None


def try_parse_dates(df):
    """
    Scan every object column and attempt conversion to datetime.

    A column is converted only when >= 60 % of its values parse
    successfully.  Falls back to pandas' own date-inference engine
    when no explicit format pattern is found.

    Equivalent to:  df['Date'] = pd.to_datetime(df['Date'])

    Returns
    -------
    df              — DataFrame with date columns converted
    detected_dates  — list of column names that were converted
    date_format_map — {col_name: format_string}
    """
    detected_dates  = []
    date_format_map = {}

    for col in df.columns:
        if df[col].dtype != "object":
            continue

        fmt = detect_date_format(df[col])
        if not fmt:
            continue

        try:
            parsed = pd.to_datetime(df[col], format=fmt, errors="coerce")
            if parsed.notna().sum() > len(df) * 0.6:
                df[col]              = parsed
                detected_dates.append(col)
                date_format_map[col] = fmt
                logger.info(
                    "Date column detected: '%s'  format: %s", col, fmt
                )
        except Exception:
            # Fallback — let pandas infer the format automatically
            try:
                parsed = pd.to_datetime(
                    df[col], infer_datetime_format=True, errors="coerce"
                )
                if parsed.notna().sum() > len(df) * 0.6:
                    df[col]              = parsed
                    detected_dates.append(col)
                    date_format_map[col] = "auto-detected"
            except Exception:
                pass

    return df, detected_dates, date_format_map


# =========================================================
# 11  PRE-CLEANING SNAPSHOT  ("before" state)
# =========================================================
def capture_before_snapshot(df):
    """
    Record the state of every column BEFORE any cleaning.

    The frontend uses this snapshot to render a
    "before vs after" comparison panel.

    Stored per column
    -----------------
    col_type      — Numeric | Categorical
    missing_count — raw NaN count
    missing_pct   — % of rows that are NaN
    fill_value    — value that *will* be used to fill NaN
    fill_strategy — human-readable description of planned fill
    total_rows    — row count at snapshot time
    vc_before     — top-10 value counts  {str: int}
    """
    snapshot   = {}
    total_rows = len(df)

    for col in df.columns:
        missing_count = int(df[col].isnull().sum())
        col_category  = get_col_category(df[col])
        fill_value    = None
        fill_strategy = "No Action Needed"

        # --- Numeric: decide mean vs median using skewness ------
        if col_category == "Numeric":
            num_series = (
                pd.to_numeric(df[col], errors="coerce")
                if df[col].dtype == "object"
                else df[col]
            )
            if missing_count > 0:
                skewness = num_series.skew()

                if -0.5 < skewness < 0.5:
                    # Symmetric distribution — use mean
                    val = num_series.mean()
                    if val is not None and not np.isnan(float(val)):
                        fill_value    = round(float(val), 4)
                        fill_strategy = (
                            f"Fill {missing_count} missing with "
                            f"Mean = {fill_value}  "
                            f"[symmetric skew={skewness:.2f}]"
                        )
                    else:
                        fill_strategy = "Mean is NaN — cannot fill"
                else:
                    # Skewed distribution — median is more robust
                    val = num_series.median()
                    if val is not None and not np.isnan(float(val)):
                        fill_value    = round(float(val), 4)
                        fill_strategy = (
                            f"Fill {missing_count} missing with "
                            f"Median = {fill_value}  "
                            f"[skewed skew={skewness:.2f}]"
                        )
                    else:
                        fill_strategy = "Median is NaN — cannot fill"

        # --- Categorical: plan mode fill ------------------------
        elif col_category == "Categorical":
            if missing_count > 0:
                mode_vals = df[col].dropna().mode()
                if len(mode_vals) > 0:
                    fill_value    = str(mode_vals[0])
                    fill_strategy = (
                        f"Fill {missing_count} missing with "
                        f"Mode = '{fill_value}'"
                    )
                else:
                    fill_strategy = "No mode found — cannot fill"

        # --- Value counts before cleaning -----------------------
        try:
            if df[col].dtype == "object":
                vc_before = (
                    df[col].str.strip()
                    .value_counts(dropna=False)
                    .head(10)
                    .to_dict()
                )
            else:
                vc_before = (
                    df[col].value_counts(dropna=False).head(10).to_dict()
                )
        except Exception:
            vc_before = {}

        vc_before = {str(k): int(v) for k, v in vc_before.items()}

        snapshot[col] = {
            "col_type"     : col_category,
            "missing_count": missing_count,
            "missing_pct"  : (
                round((missing_count / total_rows) * 100, 2)
                if total_rows > 0 else 0
            ),
            "fill_value"   : str(fill_value) if fill_value is not None else None,
            "fill_strategy": fill_strategy,
            "total_rows"   : total_rows,
            "vc_before"    : vc_before,
        }

    return snapshot


# =========================================================
# 12  INTELLIGENT MISSING-VALUE HANDLER
# =========================================================
def handle_missing_values(df):
    """
    Clean missing values using industry-standard, skewness-aware logic.

    Stage 1 — Structural cleanup
    ----------------------------
    a) Drop columns where > 50 % of values are missing
       (too many missing to be reliably imputed)
    b) Drop rows when the overall NaN rate across the
       entire DataFrame is < 5 %
       (very few missing — safest to simply remove those rows)

    Stage 2 — Column-by-column imputation
    --------------------------------------
    NUMERIC columns
        Check skewness of the column:
          Symmetric  (-0.5 < skew < 0.5)  ->  fill with Mean
          Skewed     (|skew| >= 0.5)       ->  fill with Median
          (median is resistant to extreme values in skewed data)

        Fallback: sklearn SimpleImputer(strategy='mean') applied
        after the per-column pass as a safety net.

    CATEGORICAL columns
        1. Strip leading / trailing whitespace from all values
        2. Convert empty strings -> NaN so fillna() catches them
        3. Fill NaN with Mode  (most frequent non-null value)

        Fallback: sklearn SimpleImputer(strategy='most_frequent')
        applied after the per-column pass.

    Stage 3 — Time-series guard
    ---------------------------
    If a 'Date' / 'date' / 'DATE' column is present, the whole
    DataFrame is sorted by that column, then:
        forward-filled  (propagate last known value forward)
        backward-filled (propagate next known value backward)
    This handles gaps in time-ordered data that the per-column
    pass may leave behind.

    Returns
    -------
    df              — cleaned DataFrame  (no inplace mutations)
    handling_report — per-column dict with before / after stats
    before_snapshot — raw pre-cleaning snapshot dict
    """
    before_snapshot = capture_before_snapshot(df)
    handling_report = {}
    total_rows      = len(df)
    total_cols      = len(df.columns)

    logger.info("Starting missing-value handling ...")

    # ----------------------------------------------------------
    # STAGE 1a — Drop columns with > 50 % missing values
    # ----------------------------------------------------------
    missing_percent = df.isnull().sum() / total_rows
    cols_to_drop    = missing_percent[missing_percent > 0.5].index.tolist()

    if cols_to_drop:
        logger.info(
            "Dropping %d column(s) with >50 %% missing: %s",
            len(cols_to_drop), cols_to_drop
        )
        df = df.drop(columns=cols_to_drop)

    # ----------------------------------------------------------
    # STAGE 1b — Drop rows when overall NaN rate < 5 %
    # ----------------------------------------------------------
    overall_missing_rate = (
        df.isnull().sum().sum() / (df.shape[0] * df.shape[1])
        if df.shape[0] * df.shape[1] > 0 else 0
    )
    if overall_missing_rate < 0.05 and df.isnull().sum().sum() > 0:
        logger.info(
            "Very few missing values (%.2f %%) — dropping affected rows",
            overall_missing_rate * 100
        )
        df = df.dropna()

    # ----------------------------------------------------------
    # STAGE 2 — Per-column imputation
    # ----------------------------------------------------------
    for col in df.columns:
        missing_before = int(df[col].isnull().sum())
        method         = "No Missing"

        # Auto-cast object columns that are actually numeric
        if df[col].dtype == "object":
            converted = pd.to_numeric(df[col], errors="coerce")
            if converted.notna().sum() > len(df) * 0.7:
                df[col] = converted
                logger.info("  Column '%s' cast object -> numeric", col)

        # ---- NUMERIC: skewness-aware fill --------------------
        if pd.api.types.is_numeric_dtype(df[col]):
            if missing_before > 0:
                skewness = df[col].skew()

                if -0.5 < skewness < 0.5:
                    # Symmetric distribution -> mean
                    fill_val = df[col].mean()
                    if not np.isnan(fill_val):
                        fill_val = round(float(fill_val), 4)
                        df[col]  = df[col].fillna(fill_val)
                        method   = (
                            f"Filled with Mean ({fill_val})"
                            f"  [symmetric skew={skewness:.2f}]"
                        )
                        logger.info("  [Numeric] '%s': %s", col, method)
                    else:
                        method = "Mean is NaN — Left Empty"
                else:
                    # Skewed distribution -> median (more robust)
                    fill_val = df[col].median()
                    if not np.isnan(fill_val):
                        fill_val = round(float(fill_val), 4)
                        df[col]  = df[col].fillna(fill_val)
                        method   = (
                            f"Filled with Median ({fill_val})"
                            f"  [skewed skew={skewness:.2f}]"
                        )
                        logger.info("  [Numeric] '%s': %s", col, method)
                    else:
                        method = "Median is NaN — Left Empty"

        # ---- CATEGORICAL: mode fill --------------------------
        elif df[col].dtype == "object":
            # Preserve real NaN; strip whitespace on non-null values
            df[col] = df[col].where(
                df[col].isnull(),
                df[col].astype(str).str.strip()
            )
            # Treat empty strings as NaN so fillna() catches them
            df[col] = df[col].replace("", np.nan)

            if missing_before > 0:
                mode_series = df[col].dropna().mode()
                if len(mode_series) > 0:
                    mode_value = str(mode_series[0])
                    df[col]    = df[col].fillna(mode_value)
                    method     = f"Filled with Mode ('{mode_value}')"
                    logger.info("  [Categorical] '%s': %s", col, method)
                else:
                    method = "No Mode Found — Left Empty"

        missing_after = int(df[col].isnull().sum())

        # Value counts AFTER cleaning (top-10 for comparison panel)
        try:
            vc_after = (
                df[col].value_counts(dropna=False).head(10).to_dict()
            )
        except Exception:
            vc_after = {}
        vc_after = {str(k): int(v) for k, v in vc_after.items()}

        # Only record columns still present in df
        snap = before_snapshot.get(col, {})
        handling_report[col] = {
            "missing_before": missing_before,
            "missing_after" : missing_after,
            "method"        : method,
            "col_type"      : snap.get("col_type",      "Unknown"),
            "fill_value"    : snap.get("fill_value",    None),
            "fill_strategy" : snap.get("fill_strategy", "—"),
            "missing_pct"   : snap.get("missing_pct",   0),
            "vc_before"     : snap.get("vc_before",     {}),
            "vc_after"      : vc_after,
        }

    # ----------------------------------------------------------
    # STAGE 2b — Final NaN sweep (no sklearn dependency)
    # ----------------------------------------------------------
    # Catch any remaining NaN values with simple pandas fillna
    for col in df.select_dtypes(include=np.number).columns:
        if df[col].isnull().any():
            df[col] = df[col].fillna(df[col].median())
    for col in df.select_dtypes(include="object").columns:
        if df[col].isnull().any():
            mode_vals = df[col].mode()
            if len(mode_vals) > 0:
                df[col] = df[col].fillna(mode_vals[0])

    # ----------------------------------------------------------
    # STAGE 3 — Time-series guard: ffill then bfill
    # ----------------------------------------------------------
    date_col = next(
        (c for c in ["Date", "date", "DATE"] if c in df.columns), None
    )
    if date_col:
        try:
            df = df.sort_values(date_col)
            df = df.ffill()   # Forward fill (propagate last known value)
            df = df.bfill()   # Backward fill (propagate next known value)
            logger.info(
                "Time-series detected ('%s') — applied ffill -> bfill",
                date_col
            )
        except Exception as exc:
            logger.warning("Time-series fill failed: %s", exc)

    logger.info("Missing-value handling complete.")
    return df, handling_report, before_snapshot


# =========================================================
# 13  EXTENDED STATISTICAL SUMMARY
# =========================================================
def statistical_summary(df, numeric_cols):
    """
    Compute extended descriptive statistics per numeric column.

    Returns everything df.describe() gives PLUS:
        variance  — measure of spread  (std²)
        range     — max - min
        skewness  — symmetry of the distribution
        kurtosis  — tail heaviness relative to a normal distribution
        cv        — coefficient of variation = (std / |mean|) × 100
                    (None when mean == 0, to avoid division-by-zero)

    Equivalent to running df.describe() + df.skew() + df.kurtosis()
    in one pass.

    Returns
    -------
    dict — {column: {mean, median, std, variance, min, max,
                      range, 25%, 75%, skewness, kurtosis, cv}}
    """
    if not numeric_cols:
        return {}

    summary = {}

    for col in numeric_cols:
        try:
            s        = df[col]
            mean_val = float(s.mean())
            std_val  = float(s.std())
            min_val  = float(s.min())
            max_val  = float(s.max())

            summary[col] = {
                "mean"    : round(mean_val,                  4),
                "median"  : round(float(s.median()),         4),
                "std"     : round(std_val,                   4),
                "variance": round(float(s.var()),            4),
                "min"     : round(min_val,                   4),
                "max"     : round(max_val,                   4),
                "range"   : round(max_val - min_val,         4),
                "25%"     : round(float(s.quantile(0.25)),   4),
                "75%"     : round(float(s.quantile(0.75)),   4),
                "skewness": round(float(s.skew()),           4),
                "kurtosis": round(float(s.kurtosis()),       4),
                # CV is expressed as a percentage
                "cv"      : (
                    round(abs(std_val / mean_val) * 100, 2)
                    if mean_val != 0 else None
                ),
            }
        except Exception as exc:
            logger.warning("Stats failed for '%s': %s", col, exc)

    return summary


# =========================================================
# 14  Z-SCORE ANOMALY DETECTION
# =========================================================
def detect_anomalies(df, numeric_cols):
    """
    Flag data points as anomalies using the Z-score method.

    Rule
    ----
    A point is anomalous when  |Z| > 3
    (more than 3 standard deviations from the column mean).

    Columns with zero standard deviation (constant columns)
    are skipped to avoid division-by-zero.

    Returns
    -------
    dict — {column: {anomalous_count, anomalous_pct,
                      mean, std, threshold}}
    """
    anomalies = {}

    for col in numeric_cols:
        try:
            series = df[col].dropna()
            if len(series) < 3:
                continue

            mean = series.mean()
            std  = series.std()

            if std == 0:
                continue  # Constant column — skip

            z_scores        = np.abs((series - mean) / std)
            anomalous_count = int((z_scores > 3).sum())

            if anomalous_count > 0:
                anomalies[col] = {
                    "anomalous_count": anomalous_count,
                    "anomalous_pct"  : round(
                        (anomalous_count / len(series)) * 100, 2
                    ),
                    "mean"      : round(float(mean), 4),
                    "std"       : round(float(std),  4),
                    "threshold" : 3,
                }
        except Exception as exc:
            logger.warning(
                "Anomaly detection failed for '%s': %s", col, exc
            )

    return anomalies


# =========================================================
# 15  DATA QUALITY SCORE  (0 – 100,  Grade A / B / C / D)
# =========================================================
def calculate_data_quality_score(df, missing_handling_report, duplicates):
    """
    Score the overall data quality on a 0 – 100 scale.

    Deduction rules
    ---------------
    Missing values   — up to  -30 pts
                       (proportional to % of cells that were missing)
    Duplicate rows   — up to  -15 pts
                       (proportional to % of rows that were duplicates)
    Constant columns —        - 5 pts per column with only 1 unique value
                       (zero information content)

    Grade bands
    -----------
    A  ≥ 90     excellent
    B  ≥ 75     good
    C  ≥ 60     fair
    D  < 60     poor

    Returns
    -------
    float — rounded score in [0, 100]
    """
    score      = 100.0
    total_rows = len(df)
    total_cols = len(df.columns)

    if total_rows == 0:
        return 0.0

    # Missing-value penalty (max -30)
    total_cells   = total_rows * total_cols
    total_missing = sum(
        v["missing_before"] for v in missing_handling_report.values()
    )
    missing_pct = (total_missing / total_cells) * 100 if total_cells > 0 else 0
    score      -= min(missing_pct, 30)

    # Duplicate-row penalty (max -15)
    dup_pct = (duplicates / total_rows) * 100
    score  -= min(dup_pct, 15)

    # Constant-column penalty (-5 each)
    for col in df.columns:
        if df[col].nunique() == 1:
            score -= 5

    return round(max(score, 0.0), 2)


# =========================================================
# 16  SKLEARN PREPROCESSING PIPELINE BUILDER
# =========================================================
def build_preprocessing_pipeline(df, target_column):
    if not SKLEARN_AVAILABLE:
        raise ImportError("scikit-learn is required for build_preprocessing_pipeline(). "
                          "Install it with: pip install scikit-learn")

    """
    Build a production-ready sklearn preprocessing pipeline and
    split the data 80 / 20 into train / test sets.

    Sub-pipelines
    -------------
    Numeric     : SimpleImputer(strategy='median')
                  -> StandardScaler

    Categorical : SimpleImputer(strategy='most_frequent')
                  -> OneHotEncoder(handle_unknown='ignore')

    Both are combined into a single ColumnTransformer so all
    transformations are applied in one fit_transform() call,
    which completely prevents data leakage between train / test.

    Usage example
    -------------
    preprocessor, X_train, X_test, y_train, y_test = \
        build_preprocessing_pipeline(df, target_column="price")

    full_pipeline = Pipeline(steps=[
        ('preprocessor', preprocessor),
        ('model',        RandomForestRegressor()),
    ])
    full_pipeline.fit(X_train, y_train)

    Parameters
    ----------
    df            — cleaned DataFrame
    target_column — name of the label / target column

    Returns
    -------
    preprocessor                    — ColumnTransformer (not yet fitted)
    X_train, X_test, y_train, y_test
    """
    X = df.drop(columns=[target_column])
    y = df[target_column]

    numerical_cols   = X.select_dtypes(include=["int64", "float64"]).columns
    categorical_cols = X.select_dtypes(include=["object", "category"]).columns

    # Numeric sub-pipeline
    numeric_pipeline = Pipeline(steps=[
        ("imputer", SimpleImputer(strategy="median")),
        ("scaler",  StandardScaler()),
    ])

    # Categorical sub-pipeline
    categorical_pipeline = Pipeline(steps=[
        ("imputer", SimpleImputer(strategy="most_frequent")),
        ("encoder", OneHotEncoder(handle_unknown="ignore")),
    ])

    # Merge both into one ColumnTransformer
    preprocessor = ColumnTransformer(transformers=[
        ("num", numeric_pipeline,     numerical_cols),
        ("cat", categorical_pipeline, categorical_cols),
    ])

    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.2, random_state=42
    )

    logger.info(
        "Preprocessing pipeline built — train: %d / test: %d rows",
        len(X_train), len(X_test),
    )

    return preprocessor, X_train, X_test, y_train, y_test


# =========================================================
# 17  BOXPLOT DATA  — Chart.js ready
# =========================================================
def compute_boxplot_data(df, numeric_cols):
    """
    Compute whisker / box / outlier coordinates for Chart.js.

    The whisker tips are set to the innermost actual data points
    that still fall within the IQR fence — identical to
    seaborn's  sns.boxplot()  behaviour.

    Returns
    -------
    dict — {column: {min, q1, median, mean, q3, max,
                      outliers (list, capped at 100 pts)}}
    """
    boxplots = {}

    for col in numeric_cols:
        try:
            series = df[col].dropna()
            if len(series) < 4:
                continue

            Q1    = float(series.quantile(0.25))
            Q3    = float(series.quantile(0.75))
            IQR   = Q3 - Q1
            lower = Q1 - 1.5 * IQR
            upper = Q3 + 1.5 * IQR

            # Whisker tips = innermost actual non-outlier points
            whisker_lo  = float(series[series >= lower].min())
            whisker_hi  = float(series[series <= upper].max())
            outlier_pts = series[(series < lower) | (series > upper)].tolist()

            boxplots[col] = {
                "min"    : round(whisker_lo,             4),
                "q1"     : round(Q1,                     4),
                "median" : round(float(series.median()), 4),
                "mean"   : round(float(series.mean()),   4),
                "q3"     : round(Q3,                     4),
                "max"    : round(whisker_hi,             4),
                # Cap at 100 to keep JSON payload size manageable
                "outliers": [round(float(v), 4) for v in outlier_pts[:100]],
            }
        except Exception as exc:
            logger.warning("Boxplot failed for '%s': %s", col, exc)

    return boxplots


# =========================================================
# 18  SCATTER PAIRS  — top correlated (Chart.js ready)
# =========================================================
def compute_scatter_pairs(df, numeric_cols, correlation, top_n=4):
    """
    Find the top-N most correlated column pairs and return
    sampled scatter-plot coordinates.

    Equivalent to:
        sns.scatterplot(x='ColumnA', y='ColumnB', data=df)
        pd.pivot_table / df.corr() to rank pair strength.

    Parameters
    ----------
    df           — cleaned DataFrame
    numeric_cols — list of numeric column names
    correlation  — Pearson correlation dict (from df.corr().to_dict())
    top_n        — number of pairs to return  (default 4)

    Returns
    -------
    list of dicts — [{x_col, y_col, corr,
                       points: [{x, y}, ...]  (max 300 per pair)}]
    """
    if len(numeric_cols) < 2:
        return []

    # Build (|corr|, col1, col2, raw_corr) for all unique pairs
    corr_pairs = []
    for i, c1 in enumerate(numeric_cols):
        for c2 in numeric_cols[i + 1:]:
            val = correlation.get(c1, {}).get(c2, 0) or 0
            corr_pairs.append((abs(float(val)), c1, c2, float(val)))

    # Sort descending by absolute correlation
    corr_pairs.sort(reverse=True)

    pairs = []
    seen  = set()

    for _, c1, c2, val in corr_pairs[:top_n]:
        key = f"{c1}|{c2}"
        if key in seen:
            continue
        seen.add(key)

        pts = df[[c1, c2]].dropna().head(300)
        pairs.append({
            "x_col" : c1,
            "y_col" : c2,
            "corr"  : round(val, 4),
            "points": [
                {"x": round(float(r[c1]), 4), "y": round(float(r[c2]), 4)}
                for _, r in pts.iterrows()
            ],
        })

    return pairs


# =========================================================
# 19  SMART AUTO-INSIGHTS GENERATOR
# =========================================================
def generate_insights(
    df,
    numeric_cols,
    categorical_cols,
    datetime_cols,
    handling_report,
    outlier_report,
    duplicates,
    date_format_map,
    anomalies     = None,
    quality_score = None,
):
    """
    Generate a human-readable list of insight strings from the
    full EDA results.

    Checks performed
    ----------------
    - Dataset shape  (rows × cols)
    - Data quality score + grade
    - Column type breakdown  (numeric / categorical / datetime)
    - Duplicate row count
    - Missing-value summary  (count + worst column)
    - IQR outlier columns    (count + worst column)
    - Z-score anomaly columns
    - Heavily skewed numeric columns  (|skew| > 1.5)
    - High-cardinality categorical columns  (likely ID columns)
    - Constant columns  (zero information content)

    Returns
    -------
    list of str
    """
    insights   = []
    rows, cols = df.shape
    anomalies  = anomalies or {}

    # Dataset shape
    insights.append(f"Dataset: {rows:,} rows × {cols} columns")

    # Quality score + grade
    if quality_score is not None:
        grade = (
            "A" if quality_score >= 90 else
            "B" if quality_score >= 75 else
            "C" if quality_score >= 60 else
            "D"
        )
        insights.append(
            f"Data Quality Score: {quality_score:.1f}/100  (Grade {grade})"
        )

    # Numeric columns
    if numeric_cols:
        num_str = ", ".join(numeric_cols[:5])
        if len(numeric_cols) > 5:
            num_str += f", +{len(numeric_cols) - 5} more"
        insights.append(
            f"{len(numeric_cols)} numeric column(s): {num_str}"
        )

    # Categorical columns
    if categorical_cols:
        cat_str = ", ".join(categorical_cols[:5])
        if len(categorical_cols) > 5:
            cat_str += f", +{len(categorical_cols) - 5} more"
        insights.append(
            f"{len(categorical_cols)} categorical column(s): {cat_str}"
        )

    # DateTime columns
    if datetime_cols:
        insights.append(
            f"{len(datetime_cols)} datetime column(s) detected: "
            + ", ".join(datetime_cols)
        )
    else:
        insights.append("No date/time columns detected")

    # Duplicates
    if duplicates > 0:
        pct = round((duplicates / rows) * 100, 1) if rows > 0 else 0
        insights.append(
            f"Found {duplicates:,} duplicate rows ({pct} % of dataset)"
        )
    else:
        insights.append("No duplicate rows found")

    # Missing values
    missing_cols = [
        (c, v["missing_before"])
        for c, v in handling_report.items()
        if v["missing_before"] > 0
    ]
    if missing_cols:
        worst = max(missing_cols, key=lambda x: x[1])
        insights.append(
            f"{len(missing_cols)} column(s) had missing values "
            f"(worst: '{worst[0]}' with {worst[1]:,} missing)"
        )
    else:
        insights.append("Dataset is clean — no missing values!")

    # IQR outliers
    if outlier_report:
        outlier_cols = [
            c for c, v in outlier_report.items()
            if v["outliers_count"] > 0
        ]
        if outlier_cols:
            worst_out = max(
                outlier_cols,
                key=lambda c: outlier_report[c]["outliers_count"],
            )
            insights.append(
                f"IQR outliers in {len(outlier_cols)} column(s) — "
                f"worst: '{worst_out}' "
                f"({outlier_report[worst_out]['outliers_count']:,} pts)"
            )

    # Z-score anomalies
    if anomalies:
        anom_cols = list(anomalies.keys())
        insights.append(
            f"Z-score anomalies (|Z|>3) in {len(anom_cols)} column(s): "
            + ", ".join(anom_cols[:4])
        )

    # Skewness check  (|skew| > 1.5 = heavily skewed)
    for col in numeric_cols:
        try:
            skew = float(df[col].skew())
            if abs(skew) > 1.5:
                direction = "right (+)" if skew > 0 else "left (−)"
                insights.append(
                    f"'{col}' is heavily skewed {direction}  "
                    f"skew={skew:.2f}"
                )
        except Exception:
            pass

    # High-cardinality categorical  (likely ID columns)
    for col in categorical_cols:
        n_unique = df[col].nunique()
        if n_unique > rows * 0.8 and rows > 0:
            insights.append(
                f"'{col}' has very high cardinality "
                f"({n_unique:,} unique values) — likely an ID column"
            )

    # Constant columns  (zero information)
    for col in df.columns:
        if df[col].nunique() == 1:
            insights.append(
                f"'{col}' has only 1 unique value — adds no information"
            )

    return insights


# =========================================================
# 20  MAIN EDA FUNCTION  —  perform_eda()
# =========================================================
def perform_eda(df):
    """
    End-to-end EDA pipeline called by the FastAPI /upload
    endpoint after the user uploads a CSV or XLSX file.

    Pipeline steps
    --------------
     1.  Capture df.info() string for the Structure panel
     2.  Capture nunique() counts before any cleaning
     3.  Detect & auto-parse datetime columns
     4.  Handle missing values  (skewness-aware + drop rules)
     5.  Classify column types  (post-cleaning)
     6.  Extended statistical summary
     7.  IQR outlier detection
     8.  Value counts for categorical columns  (top 50)
     9.  Histogram data for numeric columns    (20 bins)
    10.  Pearson correlation matrix
    11.  Count duplicate rows
    12.  Build 10-row dataset preview
    13.  Boxplot whisker / IQR / outlier data
    14.  Scatter data for top-4 correlated pairs
    15.  Data quality score  (0 – 100)
    16.  Z-score anomaly detection
    17.  Smart auto-insights generation

    Returns
    -------
    dict — JSON-safe result dictionary consumed by the
           frontend JavaScript renderers.
    """
    if df is None or len(df) == 0:
        return {"error": "Empty DataFrame"}

    df            = df.copy()
    rows, columns = df.shape
    logger.info("EDA started — %d rows × %d columns", rows, columns)

    # Step 1 — Capture df.info() string for the Structure panel
    buffer      = StringIO()
    df.info(buf=buffer)
    info_string = buffer.getvalue()

    # Step 2 — Unique-value counts captured BEFORE any cleaning
    nunique_data = df.nunique().to_dict()

    # Step 3 — Detect and convert datetime columns
    #          Equivalent to:  df['Date'] = pd.to_datetime(df['Date'])
    df, detected_dates, date_format_map = try_parse_dates(df)

    # Step 4 — Handle missing values
    #          Drop cols (>50% missing), drop rows (<5% overall),
    #          then skewness-aware imputation + sklearn fallback + ffill/bfill
    df, handling_report, before_snapshot = handle_missing_values(df)

    # Step 5 — Classify column types after cleaning
    #          Equivalent to:  df.select_dtypes(...)
    numeric_cols     = df.select_dtypes(include=np.number).columns.tolist()
    categorical_cols = df.select_dtypes(include="object").columns.tolist()
    datetime_cols    = df.select_dtypes(include="datetime").columns.tolist()

    # Step 6 — Extended statistical summary
    #          Equivalent to:  df.describe() + skew + kurtosis + CV
    stats = statistical_summary(df, numeric_cols)

    # Step 7 — IQR outlier detection
    #          Same boundaries as:  sns.boxplot(x=df['col'])
    outlier_report = detect_outliers(df, numeric_cols)

    # Step 8 — Top-50 value counts per categorical column
    #          Equivalent to:  df['col'].value_counts()
    value_counts = {}
    for col in categorical_cols:
        try:
            value_counts[col] = (
                df[col].astype(str).value_counts().head(50).to_dict()
            )
        except Exception:
            value_counts[col] = {}

    # Step 9 — Histogram data (20 bins per numeric column)
    #          Equivalent to:  plt.hist(df['col'])  /  df.hist()
    histograms = {}
    for col in numeric_cols:
        values = df[col].dropna()
        if len(values) > 0:
            counts, bins = np.histogram(values, bins=20)
            histograms[col] = {
                "bins"  : bins[:-1].tolist(),
                "counts": counts.tolist(),
            }

    # Step 10 — Pearson correlation matrix
    #           Equivalent to:  df.corr() / sns.heatmap(df.corr(), annot=True)
    correlation = {}
    numeric_df  = df.select_dtypes(include=np.number)
    if len(numeric_df.columns) >= 2:
        correlation = numeric_df.corr().fillna(0).to_dict()

    # Step 11 — Count exact duplicate rows
    #           Equivalent to:  df.duplicated().sum()
    duplicates = int(df.duplicated().sum())

    # Step 12 — 10-row preview for the Data Preview panel
    #           Equivalent to:  df.head()
    preview = df.head(10).to_dict(orient="records")

    # Step 13 — Boxplot whisker / box / outlier coordinates
    #           Equivalent to:  sns.boxplot(x=df['col'])
    boxplots = compute_boxplot_data(df, numeric_cols)

    # Step 14 — Scatter data for top-4 most correlated pairs
    #           Equivalent to:  sns.scatterplot(x='A', y='B', data=df)
    scatter_pairs = compute_scatter_pairs(
        df, numeric_cols, correlation, top_n=4
    )

    # Step 15 — Overall data quality score (0–100)
    quality_score = calculate_data_quality_score(
        df, handling_report, duplicates
    )

    # Step 16 — Z-score anomaly detection  (|Z| > 3)
    anomalies = detect_anomalies(df, numeric_cols)

    # Step 17 — Smart auto-insights
    insights = generate_insights(
        df, numeric_cols, categorical_cols, datetime_cols,
        handling_report, outlier_report, duplicates, date_format_map,
        anomalies     = anomalies,
        quality_score = quality_score,
    )

    logger.info("EDA complete — quality score: %.1f", quality_score)

    # ----------------------------------------------------------
    # Assemble the full JSON-safe result dictionary
    # ----------------------------------------------------------
    result = {

        # Overview panel — shape + column type lists
        "overview": {
            "rows"               : rows,
            "columns"            : columns,
            "numeric_columns"    : numeric_cols,
            "categorical_columns": categorical_cols,
            "datetime_columns"   : datetime_cols,
            "date_formats"       : date_format_map,
        },

        # Structure panel — df.info() + nunique
        "dataset_info": info_string,
        "nunique"      : nunique_data,

        # Data Quality panel — before / after cleaning report
        "missing_handling_process": handling_report,

        # Quality metrics
        "data_quality": {
            "duplicates"   : duplicates,
            "outliers"     : outlier_report,
            "quality_score": quality_score,
            "anomalies"    : anomalies,
        },

        # Analytics panels
        "statistics"  : stats,
        "value_counts": value_counts,
        "preview"     : preview,

        # Chart data for all frontend Chart.js renderers
        "visualization": {
            "histograms"   : histograms,     # 20-bin histogram per numeric col
            "boxplots"     : boxplots,        # IQR whisker + outlier pts
            "scatter_pairs": scatter_pairs,   # top-4 correlated pairs (max 300 pts each)
        },

        # Correlation heatmap
        "advanced_visualization": {
            "correlation": correlation,       # Pearson matrix — sns.heatmap equivalent
        },

        # Insights list + ISO timestamp
        "insights"    : insights,
        "generated_at": datetime.now().isoformat(),
    }

    return clean_json(result)
