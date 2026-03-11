# =========================================================
# eda_engine.py  —  Industry-Level EDA Pipeline  v4.3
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
#   Step 8  : Fake-missing standardiser
#             ("", "NA", "N/A", "null", "None", "-" → NaN)
#   Step 9  : Fully-empty column dropper  (100 % NaN)
#   Step 10 : Date-format detection & auto-parsing
#   Step 11 : Date sequence validator & auto-filler
#             (detects D/M/Y frequency, fills gaps automatically)
#   Step 12 : Pre-cleaning snapshot  ("before" state)
#   Step 13 : Intelligent missing-value handler  v2
#             NUMERICAL  (threshold-aware):
#               < 5 % missing  → drop rows
#               ≥ 5 % missing  → skewness check:
#                 symmetric  (-0.5 < skew < 0.5)  → mean
#                 skewed     (|skew| ≥ 0.5)        → median
#               adds  col_was_missing  indicator column
#             CATEGORICAL  (threshold-aware):
#               < 5 % missing  → mode fill
#               ≥ 5 % missing  → "Unknown" fill
#               adds  col_was_missing  indicator column
#             Drop columns  > 50 % missing  (pre-pass)
#             Drop rows     if overall NaN rate < 5 %  (pre-pass)
#             Time-series guard  → ffill / bfill
#   Step 14 : Extended statistical summary
#   Step 15 : Z-score anomaly detection
#   Step 16 : Data quality score  (0-100, Grade A/B/C/D)
#   Step 17 : Sklearn preprocessing pipeline builder
#   Step 18 : Boxplot data          (Chart.js ready)
#   Step 19 : Scatter-pair data     (Chart.js ready)
#   Step 20 : Smart auto-insights generator
#   Step 21 : Full dataset builder  (pd.option_context style —
#             no truncation, pre-sliced at 25/50/75/100 %
#             for head, tail, missing filters)
#   Step 22 : Main perform_eda()  — called by FastAPI /upload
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
# 8  FAKE-MISSING VALUE STANDARDISER
# =========================================================
def standardize_missing_values(df):
    """
    Convert all common "fake missing" representations to real np.nan
    BEFORE any imputation or type-detection runs.

    Without this step, values like "" or "NA" are treated as valid
    strings and will never be caught by df.isnull().

    Patterns replaced → np.nan
    --------------------------
    ""   " "  "  "           — empty / whitespace-only strings
    "NA" "N/A" "na" "n/a"   — common spreadsheet conventions
    "NULL" "null"            — SQL-style nulls
    "None" "none"            — Python repr of None
    "-"  "--"  "?"           — placeholder dashes / question marks
    "NaN" "nan" "NAN"        — string representations of NaN

    Equivalent to:
        df.replace(missing_patterns, np.nan)

    Returns
    -------
    df — DataFrame with all fake-missing values converted to NaN
    """
    missing_patterns = [
        "", " ", "  ",
        "NA", "N/A", "na", "n/a", "Na",
        "NULL", "null", "Null",
        "None", "none",
        "NaN", "nan", "NAN",
        "-", "--", "---", "?",
    ]

    df = df.replace(missing_patterns, np.nan)
    logger.info("Fake-missing values standardised to NaN.")
    return df


# =========================================================
# 9  FULLY-EMPTY COLUMN DROPPER
# =========================================================
def drop_fully_empty_columns(df):
    """
    Drop columns where 100 % of values are NaN.

    Decision table
    --------------
    Missing ratio = 100 %  →  Drop column  (zero information)
    Missing ratio >  70 %  →  Log warning  (kept but flagged)
    Missing ratio ≤  70 %  →  Keep & impute in later step

    This runs BEFORE the main imputation pass so the
    downstream handlers never see fully-empty columns.

    Returns
    -------
    df            — DataFrame with fully-empty columns removed
    dropped_cols  — list[str] of column names that were dropped
    """
    empty_cols   = df.columns[df.isna().all()].tolist()
    warn_cols    = df.columns[df.isna().mean() > 0.7].tolist()

    if empty_cols:
        logger.info(
            "Dropping %d fully-empty column(s): %s",
            len(empty_cols), empty_cols
        )
        df = df.drop(columns=empty_cols)

    if warn_cols:
        for col in warn_cols:
            if col not in empty_cols:
                pct = df[col].isna().mean() * 100
                logger.warning(
                    "  Column '%s' is %.1f %% empty — consider dropping.",
                    col, pct
                )

    return df, empty_cols


# =========================================================
# 10  DATE SEQUENCE VALIDATOR & AUTO-FILLER
# =========================================================
def detect_frequency(date_series):
    """
    Detect the dominant time frequency of a datetime Series.

    Method
    ------
    Sort → compute day-diffs between consecutive dates →
    take the most common diff → classify.

    Returns
    -------
    "D"   — daily   (diff == 1 day)
    "M"   — monthly (diff 28–31 days)
    "Y"   — yearly  (diff 365–366 days)
    None  — unknown / insufficient data
    """
    date_series = date_series.sort_values().dropna()
    if len(date_series) < 3:
        return None

    diffs = date_series.diff().dropna()

    # FIX 6: Guard against empty diffs to prevent IndexError
    if len(diffs) == 0:
        return None

    most_common_diff = diffs.value_counts().index[0]
    days             = most_common_diff.days

    if days == 1:
        return "D"
    elif 28 <= days <= 31:
        return "M"
    elif 365 <= days <= 366:
        return "Y"
    return None


def fill_missing_sequence(df, date_col, mode="sequence"):
    """
    Detect and fill missing date gaps in a datetime column.

    In the web context the mode is always "sequence" (automatic)
    because there is no interactive prompt available.

    mode options
    ------------
    "keep"       — return df unchanged
    "sequence"   — reindex to full date range, NaN-fill new rows
    "full_range" — same as "sequence" (alias)

    After reindexing, new rows will contain NaN in all other
    columns.  The caller should apply ffill / bfill afterwards.

    Returns
    -------
    df            — DataFrame with gaps filled (or unchanged)
    freq          — detected frequency string ("D"/"M"/"Y"/None)
    gaps_filled   — number of new rows inserted
    """
    df   = df.sort_values(date_col).reset_index(drop=True)
    freq = detect_frequency(df[date_col])

    if freq is None:
        logger.warning(
            "Could not detect date frequency for '%s' — skipping gap fill.",
            date_col
        )
        return df, None, 0

    logger.info(
        "Date column '%s' — detected frequency: %s", date_col, freq
    )

    if mode == "keep":
        return df, freq, 0

    start_date = df[date_col].min()
    end_date   = df[date_col].max()
    full_range = pd.date_range(start=start_date, end=end_date, freq=freq)
    original_n = len(df)

    df = df.set_index(date_col)
    df = df.reindex(full_range)
    df.index.name = date_col
    df = df.reset_index()

    gaps_filled = len(df) - original_n

    if gaps_filled > 0:
        logger.info(
            "Filled %d missing date gap(s) in '%s'.", gaps_filled, date_col
        )

    return df, freq, gaps_filled


# =========================================================
# 11  DATE FORMAT DETECTION  &  AUTO-PARSING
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
            # FIX 2: Removed deprecated infer_datetime_format=True parameter
            # (removed in pandas 2.2). Now uses plain pd.to_datetime()
            # which auto-infers format by default in pandas 2.x.
            try:
                parsed = pd.to_datetime(df[col], errors="coerce")
                if parsed.notna().sum() > len(df) * 0.6:
                    df[col]              = parsed
                    detected_dates.append(col)
                    date_format_map[col] = "auto-detected"
            except Exception:
                pass

    return df, detected_dates, date_format_map


# =========================================================
# 13  PRE-CLEANING SNAPSHOT  ("before" state)
# =========================================================
def capture_before_snapshot(df):
    """
    Record the state of every column BEFORE any cleaning.

    The frontend uses this snapshot to render a
    "before vs after" comparison panel.

    Stored per column
    -----------------
    col_type        — Numeric | Categorical
    missing_count   — raw NaN count
    missing_pct     — % of rows that are NaN
    missing_ratio   — fraction 0-1  (for threshold checks)
    skewness        — float (Numeric cols only, else None)
    fill_value      — value that *will* be used to fill NaN
    fill_strategy   — human-readable description of planned fill
    strategy_reason — why that strategy was chosen
    will_drop_rows  — bool  (True when missing_ratio < 0.05)
    indicator_col   — name of the _was_missing indicator column
                      that will be added  (or None)
    total_rows      — row count at snapshot time
    vc_before       — top-10 value counts  {str: int}
    sample_missing_rows — up to 5 row indices that are missing
    """
    snapshot   = {}
    total_rows = len(df)
    THRESHOLD  = 0.05   # 5 % threshold (matches handler)

    for col in df.columns:
        missing_count = int(df[col].isnull().sum())
        col_category  = get_col_category(df[col])
        missing_ratio = missing_count / total_rows if total_rows > 0 else 0
        fill_value    = None
        fill_strategy = "No Action Needed"
        strategy_reason = "Column has no missing values"
        skewness_val  = None
        will_drop_rows = False
        indicator_col  = None

        # ── NUMERIC ──────────────────────────────────────────
        if col_category == "Numeric":
            num_series = (
                pd.to_numeric(df[col], errors="coerce")
                if df[col].dtype == "object"
                else df[col]
            )
            if missing_count > 0:
                try:
                    skewness_val = round(float(num_series.skew()), 4)
                except Exception:
                    skewness_val = None

                if missing_ratio < THRESHOLD:
                    # Very few missing → drop those rows
                    will_drop_rows  = True
                    fill_strategy   = f"Drop {missing_count} rows (missing < 5 %)"
                    strategy_reason = (
                        f"Missing ratio {missing_ratio:.2%} < 5 % threshold → "
                        f"safest to drop {missing_count} rows"
                    )
                else:
                    # Enough missing to warrant imputation
                    indicator_col = col + "_was_missing"
                    if skewness_val is not None and -0.5 < skewness_val < 0.5:
                        val = num_series.mean()
                        if val is not None and not np.isnan(float(val)):
                            fill_value      = round(float(val), 4)
                            fill_strategy   = (
                                f"Fill {missing_count} missing with "
                                f"Mean = {fill_value}"
                            )
                            strategy_reason = (
                                f"Symmetric distribution "
                                f"(skew = {skewness_val}) → Mean is appropriate"
                            )
                    else:
                        val = num_series.median()
                        if val is not None and not np.isnan(float(val)):
                            fill_value      = round(float(val), 4)
                            fill_strategy   = (
                                f"Fill {missing_count} missing with "
                                f"Median = {fill_value}"
                            )
                            strategy_reason = (
                                f"Skewed distribution "
                                f"(skew = {skewness_val}) → "
                                f"Median is more robust than Mean"
                            )

        # ── CATEGORICAL ───────────────────────────────────────
        elif col_category == "Categorical":
            if missing_count > 0:
                indicator_col = col + "_was_missing"
                if missing_ratio < THRESHOLD:
                    mode_vals = df[col].dropna().mode()
                    if len(mode_vals) > 0:
                        fill_value      = str(mode_vals[0])
                        fill_strategy   = (
                            f"Fill {missing_count} missing with "
                            f"Mode = '{fill_value}'"
                        )
                        strategy_reason = (
                            f"Missing ratio {missing_ratio:.2%} < 5 % → "
                            f"Mode fill is appropriate"
                        )
                    else:
                        fill_strategy   = "No mode found — fill with 'Unknown'"
                        fill_value      = "Unknown"
                        strategy_reason = "No dominant category found"
                else:
                    # High missing → fill with "Unknown"
                    fill_value      = "Unknown"
                    fill_strategy   = (
                        f"Fill {missing_count} missing with 'Unknown'"
                    )
                    strategy_reason = (
                        f"Missing ratio {missing_ratio:.2%} ≥ 5 % → "
                        f"'Unknown' is safer than propagating mode"
                    )

        # ── Value counts before cleaning ──────────────────────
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

        # ── Sample row indices that are missing ───────────────
        try:
            sample_missing = df.index[df[col].isnull()].tolist()[:5]
            sample_missing = [int(i) for i in sample_missing]
        except Exception:
            sample_missing = []

        snapshot[col] = {
            "col_type"          : col_category,
            "missing_count"     : missing_count,
            "missing_pct"       : round(missing_ratio * 100, 2),
            "missing_ratio"     : round(missing_ratio, 6),
            "skewness"          : skewness_val,
            "fill_value"        : str(fill_value) if fill_value is not None else None,
            "fill_strategy"     : fill_strategy,
            "strategy_reason"   : strategy_reason,
            "will_drop_rows"    : will_drop_rows,
            "indicator_col"     : indicator_col,
            "total_rows"        : total_rows,
            "vc_before"         : vc_before,
            "sample_missing_rows": sample_missing,
        }

    return snapshot


# =========================================================
# 14  INTELLIGENT MISSING-VALUE HANDLER  v2  (Industry Grade)
# =========================================================

MISSING_THRESHOLD = 0.05   # 5 % — global threshold used by handler + snapshot


def handle_numerical_missing(df, threshold=MISSING_THRESHOLD):
    """
    Handle missing values in NUMERICAL columns only.

    Industry-standard logic
    -----------------------
    For each numeric column with missing values:

    1.  Compute missing_ratio  =  NaN count / total rows

    2.  missing_ratio < threshold  (< 5 %)
        →  Drop the affected rows
           (so few missing that removal is safest)

    3.  missing_ratio ≥ threshold  (≥ 5 %)
        →  Add  col + "_was_missing"  indicator column  (0/1)
           →  Check distribution skewness:
               |skew| < 0.5  (symmetric)  →  fill with Mean
               |skew| ≥ 0.5  (skewed)     →  fill with Median

    Returns
    -------
    df             — cleaned DataFrame
    numeric_report — per-column action log  {col: {action, fill_val,
                      strategy, skewness, missing_ratio, indicator_added}}
    """
    numeric_report = {}

    numeric_cols = df.select_dtypes(include=np.number).columns.tolist()

    for col in numeric_cols:
        # IMPROVEMENT 5: Skip auto-generated indicator columns
        if col.endswith("_was_missing"):
            continue

        missing_ratio = df[col].isna().mean()

        if missing_ratio == 0:
            numeric_report[col] = {
                "action"          : "No Missing",
                "fill_val"        : None,
                "strategy"        : "No action needed",
                "skewness"        : None,
                "missing_ratio"   : 0.0,
                "indicator_added" : False,
            }
            continue

        logger.info(
            "  [Numeric] '%s' — missing ratio: %.2f %%",
            col, missing_ratio * 100
        )

        if missing_ratio < threshold:
            # Very small missing — drop rows
            rows_before = len(df)
            df = df.dropna(subset=[col])
            rows_dropped = rows_before - len(df)
            numeric_report[col] = {
                "action"          : f"Dropped {rows_dropped} rows (missing < {threshold:.0%})",
                "fill_val"        : None,
                "strategy"        : "Drop rows",
                "skewness"        : None,
                "missing_ratio"   : round(float(missing_ratio), 6),
                "indicator_added" : False,
            }
            logger.info("  [Numeric] '%s': dropped %d rows", col, rows_dropped)

        else:
            # Add missing indicator column before imputing
            indicator_name             = col + "_was_missing"
            df[indicator_name]         = df[col].isna().astype(int)

            # Choose strategy based on skewness
            skew_value = float(df[col].skew())

            if abs(skew_value) < 0.5:
                fill_value = round(float(df[col].mean()), 4)
                strategy   = "Mean"
            else:
                fill_value = round(float(df[col].median()), 4)
                strategy   = "Median"

            df[col] = df[col].fillna(fill_value)

            numeric_report[col] = {
                "action"          : f"Filled {int(missing_ratio * len(df))} NaN with {strategy} = {fill_value}",
                "fill_val"        : fill_value,
                "strategy"        : strategy,
                "skewness"        : round(skew_value, 4),
                "missing_ratio"   : round(float(missing_ratio), 6),
                "indicator_added" : True,
                "indicator_col"   : indicator_name,
            }
            logger.info(
                "  [Numeric] '%s': imputed with %s (%s)  skew=%.2f",
                col, strategy, fill_value, skew_value
            )

    return df, numeric_report


def handle_categorical_missing(df, threshold=MISSING_THRESHOLD):
    """
    Handle missing values in CATEGORICAL (string/object) columns only.

    Industry-standard logic
    -----------------------
    For each categorical column with missing values:

    1.  Strip whitespace from all non-null values
    2.  Compute missing_ratio  =  NaN count / total rows
    3.  Add  col + "_was_missing"  indicator column  (0/1)

    4.  missing_ratio < threshold  (< 5 %)
        →  Fill with Mode  (most frequent value)

    5.  missing_ratio ≥ threshold  (≥ 5 %)
        →  Fill with "Unknown"
           (mode propagation at high-missingness is unreliable)

    Returns
    -------
    df                — cleaned DataFrame
    categorical_report — per-column action log
    """
    categorical_report = {}

    cat_cols = df.select_dtypes(include="object").columns.tolist()

    for col in cat_cols:
        # IMPROVEMENT 5: Skip auto-generated indicator columns
        if col.endswith("_was_missing"):
            continue

        # Step 1: Strip whitespace
        df[col] = df[col].where(
            df[col].isnull(),
            df[col].astype(str).str.strip()
        )
        # Normalise empty strings → NaN
        df[col] = df[col].replace("", np.nan)

        missing_ratio = df[col].isna().mean()

        if missing_ratio == 0:
            categorical_report[col] = {
                "action"          : "No Missing",
                "fill_val"        : None,
                "strategy"        : "No action needed",
                "missing_ratio"   : 0.0,
                "indicator_added" : False,
            }
            continue

        logger.info(
            "  [Categorical] '%s' — missing ratio: %.2f %%",
            col, missing_ratio * 100
        )

        # Add missing indicator column
        indicator_name    = col + "_was_missing"
        df[indicator_name] = df[col].isna().astype(int)

        if missing_ratio < threshold:
            # Low missing → use Mode
            mode_vals = df[col].mode(dropna=True)
            if len(mode_vals) > 0:
                fill_value = str(mode_vals[0])
                strategy   = "Mode"
            else:
                fill_value = "Unknown"
                strategy   = "Unknown (no mode found)"
        else:
            # High missing → use "Unknown"
            fill_value = "Unknown"
            strategy   = "Unknown"

        df[col] = df[col].fillna(fill_value)

        categorical_report[col] = {
            "action"          : f"Filled {int(missing_ratio * len(df))} NaN with {strategy} = '{fill_value}'",
            "fill_val"        : fill_value,
            "strategy"        : strategy,
            "missing_ratio"   : round(float(missing_ratio), 6),
            "indicator_added" : True,
            "indicator_col"   : indicator_name,
        }
        logger.info(
            "  [Categorical] '%s': imputed with %s ('%s')",
            col, strategy, fill_value
        )

    return df, categorical_report


def handle_missing_values(df, already_standardized=False):
    """
    Master missing-value pipeline — called by perform_eda().

    Full pipeline order  (matches industry best practice)
    ------------------------------------------------------
    Step 0 : Standardise fake-missing values  ("NA", "", "-" → NaN)
             Skipped if already_standardized=True to avoid double-pass.
    Step 1 : Drop 100 %-empty columns
    Step 2 : Drop columns with > 50 % missing
    Step 3 : Numerical missing handler  (threshold-aware + skewness)
    Step 4 : Categorical missing handler (threshold-aware + mode/Unknown)
    Step 5 : Final NaN sweep  (safety net — catches edge cases)
    Step 6 : Time-series guard  (ffill → bfill on date-ordered data)

    Parameters
    ----------
    df                   — DataFrame to clean
    already_standardized — set True when perform_eda() has already
                           called standardize_missing_values() to
                           FIX 4: avoid a redundant second pass.

    Returns
    -------
    df              — fully cleaned DataFrame
    handling_report — rich per-column dict consumed by frontend panels:
        missing_before    int   — NaN count before cleaning
        missing_after     int   — NaN count after cleaning
        method            str   — human-readable action taken
        col_type          str   — "Numeric" | "Categorical"
        fill_value        str   — actual value used to fill NaN
        fill_strategy     str   — strategy description
        strategy_reason   str   — WHY that strategy was chosen
        missing_pct       float — % missing before cleaning
        missing_ratio     float — fraction missing before cleaning
        skewness          float — skewness value (Numeric only)
        indicator_col     str   — name of _was_missing column (or None)
        vc_before         dict  — top-10 value counts BEFORE
        vc_after          dict  — top-10 value counts AFTER
        sample_missing_rows list — up to 5 row indices with NaN
    before_snapshot — raw snapshot dict  (retained for compatibility)
    """
    # ----------------------------------------------------------
    # Step 0 — Standardise fake-missing values
    # FIX 4: Guard against double-standardisation when perform_eda()
    #         has already called standardize_missing_values() at Step 3.
    # ----------------------------------------------------------
    if not already_standardized:
        df = standardize_missing_values(df)

    # ----------------------------------------------------------
    # Take BEFORE snapshot AFTER standardising (captures true NaN)
    # ----------------------------------------------------------
    before_snapshot = capture_before_snapshot(df)

    handling_report = {}
    logger.info("Starting missing-value handling pipeline ...")

    # ----------------------------------------------------------
    # Step 1 — Drop 100 %-empty columns
    # FIX 5: perform_eda() already called drop_fully_empty_columns()
    #         so this internal call uses the result but does NOT
    #         overwrite the dropped_empty_cols returned to perform_eda().
    # ----------------------------------------------------------
    df, _dropped_empty_internal = drop_fully_empty_columns(df)

    # ----------------------------------------------------------
    # Step 2 — Drop columns with > 50 % missing values
    # ----------------------------------------------------------
    total_rows      = len(df)
    missing_percent = df.isnull().sum() / total_rows
    cols_to_drop    = missing_percent[missing_percent > 0.5].index.tolist()
    # Exclude already-dropped columns
    cols_to_drop    = [c for c in cols_to_drop if c in df.columns]

    if cols_to_drop:
        logger.info(
            "Dropping %d column(s) with >50 %% missing: %s",
            len(cols_to_drop), cols_to_drop
        )
        df = df.drop(columns=cols_to_drop)

    # ----------------------------------------------------------
    # Step 3 — Auto-cast object columns that are actually numeric
    # ----------------------------------------------------------
    for col in df.select_dtypes(include="object").columns:
        # IMPROVEMENT 5: Skip indicator columns
        if col.endswith("_was_missing"):
            continue
        converted = pd.to_numeric(df[col], errors="coerce")
        if converted.notna().sum() > len(df) * 0.7:
            df[col] = converted
            logger.info("  Column '%s' cast object -> numeric", col)

    # ----------------------------------------------------------
    # Step 4 — Numerical missing handler
    # ----------------------------------------------------------
    df, numeric_report = handle_numerical_missing(df, threshold=MISSING_THRESHOLD)

    # ----------------------------------------------------------
    # Step 5 — Categorical missing handler
    # ----------------------------------------------------------
    df, categorical_report = handle_categorical_missing(df, threshold=MISSING_THRESHOLD)

    # ----------------------------------------------------------
    # Step 6 — Final NaN sweep  (safety net)
    # ----------------------------------------------------------
    for col in df.select_dtypes(include=np.number).columns:
        if col.endswith("_was_missing"):
            continue
        if df[col].isnull().any():
            df[col] = df[col].fillna(df[col].median())
    for col in df.select_dtypes(include="object").columns:
        if col.endswith("_was_missing"):
            continue
        if df[col].isnull().any():
            mode_vals = df[col].mode()
            if len(mode_vals) > 0:
                df[col] = df[col].fillna(mode_vals[0])

    # ----------------------------------------------------------
    # Step 7 — Time-series guard: sort → ffill → bfill
    # ----------------------------------------------------------
    date_col = next(
        (c for c in ["Date", "date", "DATE"] if c in df.columns), None
    )
    if date_col:
        try:
            df = df.sort_values(date_col)
            df = df.ffill()
            df = df.bfill()
            logger.info(
                "Time-series detected ('%s') — applied ffill -> bfill",
                date_col
            )
        except Exception as exc:
            logger.warning("Time-series fill failed: %s", exc)

    # ----------------------------------------------------------
    # Build unified handling_report for all columns
    # ----------------------------------------------------------
    all_sub_reports = {**numeric_report, **categorical_report}

    for col in before_snapshot:
        snap       = before_snapshot[col]
        sub        = all_sub_reports.get(col, {})
        col_action = sub.get("action", "No Missing")

        # Value counts AFTER cleaning
        try:
            vc_after = df[col].value_counts(dropna=False).head(10).to_dict()
        except Exception:
            vc_after = {}
        vc_after = {str(k): int(v) for k, v in vc_after.items()} if col in df.columns else {}

        missing_after = int(df[col].isnull().sum()) if col in df.columns else 0

        # Build rich strategy_reason for frontend "Handling" panel
        col_type      = snap.get("col_type", "Unknown")
        missing_ratio = snap.get("missing_ratio", 0)
        skewness      = snap.get("skewness", None)
        fill_val      = snap.get("fill_value", None)
        fill_strat    = snap.get("fill_strategy", "—")
        strategy_rsn  = snap.get("strategy_reason", "—")

        handling_report[col] = {
            # ── Core fields (used by existing table + panels) ──
            "missing_before"  : snap.get("missing_count", 0),
            "missing_after"   : missing_after,
            "method"          : col_action,
            "col_type"        : col_type,
            "fill_value"      : fill_val,
            "fill_strategy"   : fill_strat,
            "missing_pct"     : snap.get("missing_pct", 0),
            "vc_before"       : snap.get("vc_before", {}),
            "vc_after"        : vc_after,
            # ── Rich fields (used by new detailed panels) ──────
            "missing_ratio"   : missing_ratio,
            "skewness"        : skewness,
            "strategy_reason" : strategy_rsn,
            "indicator_col"   : snap.get("indicator_col", None),
            "will_drop_rows"  : snap.get("will_drop_rows", False),
            "sample_missing_rows": snap.get("sample_missing_rows", []),
            # ── Sub-report detail ──────────────────────────────
            "impute_strategy" : sub.get("strategy", "No action"),
            "indicator_added" : sub.get("indicator_added", False),
        }

    logger.info("Missing-value handling pipeline complete.")
    return df, handling_report, before_snapshot


# =========================================================
# 13  EXTENDED STATISTICAL SUMMARY
# =========================================================
def statistical_summary(df, numeric_cols):
    """
    Compute extended descriptive statistics per numeric column.

    Returns everything df.describe() gives PLUS:
        variance      — measure of spread  (std²)
        range         — max - min
        skewness      — symmetry of the distribution
        kurtosis      — tail heaviness relative to a normal distribution
        cv            — coefficient of variation = (std / |mean|) × 100
                        (None when mean == 0, to avoid division-by-zero)
        missing_count — number of NaN values in this column
        non_null_count — number of valid (non-NaN) values

    Equivalent to running df.describe() + df.skew() + df.kurtosis()
    in one pass.

    Returns
    -------
    dict — {column: {mean, median, std, variance, min, max,
                      range, 25%, 75%, skewness, kurtosis, cv,
                      missing_count, non_null_count}}
    """
    if not numeric_cols:
        return {}

    summary = {}

    for col in numeric_cols:
        # IMPROVEMENT 5: Skip indicator columns from stats summary
        if col.endswith("_was_missing"):
            continue
        try:
            s        = df[col]
            mean_val = float(s.mean())
            std_val  = float(s.std())
            min_val  = float(s.min())
            max_val  = float(s.max())

            # IMPROVEMENT 3: Added missing_count and non_null_count
            missing_count  = int(s.isnull().sum())
            non_null_count = int(s.notna().sum())

            summary[col] = {
                "mean"          : round(mean_val,                  4),
                "median"        : round(float(s.median()),         4),
                "std"           : round(std_val,                   4),
                "variance"      : round(float(s.var()),            4),
                "min"           : round(min_val,                   4),
                "max"           : round(max_val,                   4),
                "range"         : round(max_val - min_val,         4),
                "25%"           : round(float(s.quantile(0.25)),   4),
                "75%"           : round(float(s.quantile(0.75)),   4),
                "skewness"      : round(float(s.skew()),           4),
                "kurtosis"      : round(float(s.kurtosis()),       4),
                # CV is expressed as a percentage
                "cv"            : (
                    round(abs(std_val / mean_val) * 100, 2)
                    if mean_val != 0 else None
                ),
                # IMPROVEMENT 3: New fields for frontend cross-reference
                "missing_count" : missing_count,
                "non_null_count": non_null_count,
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
                      mean, std, threshold,
                      sample_indices (up to 5 row indices)}}
    """
    anomalies = {}

    for col in numeric_cols:
        # IMPROVEMENT 5: Skip indicator columns
        if col.endswith("_was_missing"):
            continue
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
                # IMPROVEMENT 4: Include up to 5 sample row indices
                #                 so frontend can highlight them in View Dataset
                sample_idx = z_scores[z_scores > 3].index.tolist()[:5]
                sample_idx = [int(i) for i in sample_idx]

                anomalies[col] = {
                    "anomalous_count" : anomalous_count,
                    "anomalous_pct"   : round(
                        (anomalous_count / len(series)) * 100, 2
                    ),
                    "mean"            : round(float(mean), 4),
                    "std"             : round(float(std),  4),
                    "threshold"       : 3,
                    "sample_indices"  : sample_idx,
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
        if col.endswith("_was_missing"):
            continue
        if df[col].nunique() == 1:
            score -= 5

    return round(max(score, 0.0), 2)


# =========================================================
# 16  SKLEARN PREPROCESSING PIPELINE BUILDER
# =========================================================
def build_preprocessing_pipeline(df, target_column):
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

    Raises
    ------
    ImportError — if scikit-learn is not installed
    """
    # FIX 1: Moved the ImportError guard AFTER the docstring so the
    #         docstring is the first statement in the function body.
    #         Previously the guard was before the docstring, making
    #         the docstring invisible to help() and IDEs.
    if not SKLEARN_AVAILABLE:
        raise ImportError(
            "scikit-learn is required for build_preprocessing_pipeline(). "
            "Install it with: pip install scikit-learn"
        )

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
        # IMPROVEMENT 5: Skip indicator columns
        if col.endswith("_was_missing"):
            continue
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
# 19  FULL DATASET BUILDER  —  pd.option_context style
# =========================================================
def build_dataset_slices(df, handling_report):
    """
    Build pre-sliced views of the full dataset for the
    "View Dataset" panel in the frontend.

    Mirrors the pandas no-truncation pattern:

        with pd.option_context(
            'display.max_rows',    None,
            'display.max_columns', None,
            'display.max_colwidth', None,
        ):
            display(df)

    Four percentage slices are pre-computed for both
    df.head() and df.tail() so the browser can switch
    between them instantly without re-requesting the server.

    Head slices  (top of dataset)
    ------------------------------
    100%  df.head(n)          — all rows
     75%  df.head(int(n*0.75))
     50%  df.head(int(n*0.50))
     25%  df.head(int(n*0.25))

    Tail slices  (bottom of dataset)
    ---------------------------------
    100%  df.tail(n)          — all rows
     75%  df.tail(int(n*0.75))  i.e. last 75 % of rows
     50%  df.tail(int(n*0.50))
     25%  df.tail(int(n*0.25))

    Missing slice
    -------------
    Rows where ANY cell is null / NaN / empty — equivalent to:
        df[df.isnull().any(axis=1)]

    Cell serialisation
    ------------------
    - All values are passed through clean_json() for type safety.
    - Null / NaN cells are kept as Python None (-> JSON null)
      so the frontend can highlight them in red.
    - String values retain their full width (no truncation).

    Parameters
    ----------
    df               — cleaned DataFrame  (post-imputation)
    handling_report  — used to compute missing_cols_count

    Returns
    -------
    dict with keys:
        head        — {100, 75, 50, 25}  each is list[dict]
        tail        — {100, 75, 50, 25}  each is list[dict]
        missing     — list[dict]  rows with ≥ 1 null
        total_rows  — int
        total_cols  — int
        col_names   — list[str]
        missing_cols_count — int  (columns that had missing values)
    """
    logger.info("Building dataset slices for View Dataset panel ...")

    n    = len(df)
    cols = df.columns.tolist()

    # ----------------------------------------------------------
    # Serialise the whole DataFrame once with None for NaN
    # (mirrors pd.option_context max_colwidth=None — no truncation)
    # ----------------------------------------------------------
    df_safe = df.copy()
    # Replace NaN / NaT / pd.NA with None for clean JSON output
    df_safe = df_safe.where(df_safe.notna(), other=None)

    # Convert datetime columns to ISO string for JSON compat
    for col in df_safe.select_dtypes(include="datetime").columns:
        df_safe[col] = df_safe[col].dt.strftime("%Y-%m-%d %H:%M:%S")

    all_records = df_safe.to_dict(orient="records")

    # ----------------------------------------------------------
    # Head slices  (apply clean_json to each record for safety)
    # ----------------------------------------------------------
    head_slices = {
        "100": [clean_json(r) for r in all_records],
        "75" : [clean_json(r) for r in all_records[:max(1, int(n * 0.75))]],
        "50" : [clean_json(r) for r in all_records[:max(1, int(n * 0.50))]],
        "25" : [clean_json(r) for r in all_records[:max(1, int(n * 0.25))]],
    }

    # ----------------------------------------------------------
    # Tail slices  (last X% of dataset)
    # ----------------------------------------------------------
    tail_slices = {
        "100": [clean_json(r) for r in all_records],
        "75" : [clean_json(r) for r in all_records[max(0, int(n * 0.25)):]],
        "50" : [clean_json(r) for r in all_records[max(0, int(n * 0.50)):]],
        "25" : [clean_json(r) for r in all_records[max(0, int(n * 0.75)):]],
    }

    # ----------------------------------------------------------
    # Missing slice  — df[df.isnull().any(axis=1)]
    # ----------------------------------------------------------
    # Re-check on original df (before df_safe replacement)
    missing_mask    = df.isnull().any(axis=1)
    missing_records = [
        clean_json(all_records[i])
        for i, flag in enumerate(missing_mask)
        if flag
    ]

    # Number of columns that originally had at least one missing value
    missing_cols_count = sum(
        1 for v in handling_report.values()
        if v.get("missing_before", 0) > 0
    )

    logger.info(
        "Dataset slices built — %d rows, %d cols, %d missing rows",
        n, len(cols), len(missing_records),
    )

    return {
        "head"              : head_slices,
        "tail"              : tail_slices,
        "missing"           : missing_records,
        "total_rows"        : n,
        "total_cols"        : len(cols),
        "col_names"         : cols,
        "missing_cols_count": missing_cols_count,
    }


# =========================================================
# 20  SMART AUTO-INSIGHTS GENERATOR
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
    correlation   = None,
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
    - Strongest correlation pair  (IMPROVEMENT 2)

    Parameters
    ----------
    correlation — Pearson correlation dict  (optional, new in v4.3)

    Returns
    -------
    list of str
    """
    insights   = []
    rows, cols = df.shape
    anomalies  = anomalies  or {}
    correlation = correlation or {}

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
        if col.endswith("_was_missing"):
            continue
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
        if col.endswith("_was_missing"):
            continue
        n_unique = df[col].nunique()
        if n_unique > rows * 0.8 and rows > 0:
            insights.append(
                f"'{col}' has very high cardinality "
                f"({n_unique:,} unique values) — likely an ID column"
            )

    # Constant columns  (zero information)
    for col in df.columns:
        if col.endswith("_was_missing"):
            continue
        if df[col].nunique() == 1:
            insights.append(
                f"'{col}' has only 1 unique value — adds no information"
            )

    # IMPROVEMENT 2: Strongest correlation pair insight
    best_corr_val  = 0.0
    best_corr_pair = None
    seen_pairs     = set()
    for c1 in numeric_cols:
        if c1.endswith("_was_missing"):
            continue
        for c2 in numeric_cols:
            if c2.endswith("_was_missing") or c1 == c2:
                continue
            key = tuple(sorted([c1, c2]))
            if key in seen_pairs:
                continue
            seen_pairs.add(key)
            val = abs(float(correlation.get(c1, {}).get(c2, 0) or 0))
            if val > best_corr_val:
                best_corr_val  = val
                best_corr_pair = (c1, c2, float(correlation.get(c1, {}).get(c2, 0) or 0))

    if best_corr_pair and best_corr_val >= 0.3:
        c1, c2, raw = best_corr_pair
        direction   = "positive" if raw > 0 else "negative"
        insights.append(
            f"Strongest correlation: '{c1}' ↔ '{c2}' = {raw:.2f} ({direction})"
        )

    return insights


# =========================================================
# 22  MISSING ANALYSIS BUILDER  — feeds the 3 frontend panels
# =========================================================
def _build_missing_analysis(before_snapshot, handling_report, df_clean):
    """
    Build the three data structures consumed by the frontend
    Missing Value Analysis panels:

        📋 BEFORE Cleaning     — every column/row with missing values
        ⚙️  HANDLING Strategy  — per-column decision logic (why + what)
        ✅ AFTER  Cleaning     — before → handling → after comparison

    Returns
    -------
    dict with keys:
        before      — list of column-level missing summaries
        handling    — list of per-column strategy objects (Numeric + Cat)
        after       — list of before/handling/after comparison objects
        totals      — summary counts for header chips
    """
    total_rows = list(before_snapshot.values())[0]["total_rows"] if before_snapshot else 0

    # ──────────────────────────────────────────────────────────
    # BEFORE — all columns that had missing values
    # ──────────────────────────────────────────────────────────
    before_list = []
    total_missing_cells   = 0
    total_missing_columns = 0

    for col, snap in before_snapshot.items():
        mc = snap.get("missing_count", 0)
        if mc == 0:
            continue
        total_missing_cells   += mc
        total_missing_columns += 1
        pct = snap.get("missing_pct", 0)

        before_list.append({
            "col"          : col,
            "col_type"     : snap.get("col_type", "Unknown"),
            "missing_count": mc,
            "missing_pct"  : pct,
            "missing_ratio": snap.get("missing_ratio", 0),
            "total_rows"   : total_rows,
            # Top-5 non-null sample values
            "sample_values": [
                k for k in snap.get("vc_before", {}).keys()
                if k not in ("nan", "NaN", "None", "")
            ][:5],
            # Row indices that were missing (up to 5)
            "sample_missing_rows": snap.get("sample_missing_rows", []),
        })

    # Sort by most missing first
    before_list.sort(key=lambda x: x["missing_count"], reverse=True)

    # ──────────────────────────────────────────────────────────
    # HANDLING — per-column strategy explanation
    # ──────────────────────────────────────────────────────────
    handling_numeric     = []
    handling_categorical = []

    for col, snap in before_snapshot.items():
        mc = snap.get("missing_count", 0)
        if mc == 0:
            continue

        col_type      = snap.get("col_type", "Unknown")
        strategy      = snap.get("fill_strategy", "—")
        reason        = snap.get("strategy_reason", "—")
        fill_val      = snap.get("fill_value", None)
        skewness      = snap.get("skewness", None)
        will_drop     = snap.get("will_drop_rows", False)
        indicator     = snap.get("indicator_col", None)
        missing_ratio = snap.get("missing_ratio", 0)

        entry = {
            "col"           : col,
            "col_type"      : col_type,
            "missing_count" : mc,
            "missing_pct"   : snap.get("missing_pct", 0),
            "missing_ratio" : missing_ratio,
            "threshold_pct" : 5.0,
            "strategy"      : strategy,
            "reason"        : reason,
            "fill_value"    : fill_val,
            "will_drop_rows": will_drop,
            "indicator_col" : indicator,
            # Skewness info (Numeric only)
            "skewness"      : skewness,
            "skew_direction": (
                "symmetric (|skew| < 0.5) → Mean"
                if skewness is not None and abs(skewness) < 0.5
                else "skewed (|skew| ≥ 0.5) → Median"
                if skewness is not None
                else None
            ),
        }

        if col_type == "Numeric":
            handling_numeric.append(entry)
        else:
            handling_categorical.append(entry)

    # ──────────────────────────────────────────────────────────
    # AFTER — before → handling → after comparison per column
    # ──────────────────────────────────────────────────────────
    after_list = []

    for col, snap in before_snapshot.items():
        mc_before = snap.get("missing_count", 0)
        if mc_before == 0:
            continue

        report     = handling_report.get(col, {})
        mc_after   = report.get("missing_after", 0)
        fixed      = mc_before > 0 and mc_after == 0
        method_str = report.get("method", "—")

        after_list.append({
            "col"           : col,
            "col_type"      : snap.get("col_type", "Unknown"),
            # ── BEFORE ──────────────────────────────────────
            "before_count"  : mc_before,
            "before_pct"    : snap.get("missing_pct", 0),
            "vc_before"     : snap.get("vc_before", {}),
            # ── HANDLING ────────────────────────────────────
            "strategy"      : snap.get("fill_strategy", "—"),
            "reason"        : snap.get("strategy_reason", "—"),
            "fill_value"    : snap.get("fill_value", None),
            "indicator_col" : snap.get("indicator_col", None),
            # ── AFTER ───────────────────────────────────────
            "after_count"   : mc_after,
            "after_pct"     : round((mc_after / total_rows * 100), 2) if total_rows > 0 else 0,
            "vc_after"      : report.get("vc_after", {}),
            "method"        : method_str,
            "is_fixed"      : fixed,
            "status"        : "✔ Fixed" if fixed else ("⚠ Remaining" if mc_after > 0 else "✔ Clean"),
        })

    after_list.sort(key=lambda x: x["before_count"], reverse=True)

    return {
        "before"  : before_list,
        "handling": {
            "numeric"    : handling_numeric,
            "categorical": handling_categorical,
        },
        "after"   : after_list,
        "totals"  : {
            "missing_columns": total_missing_columns,
            "missing_cells"  : total_missing_cells,
            "total_rows"     : total_rows,
            "total_cols"     : len(before_snapshot),
        },
    }


# =========================================================
# 23  MAIN EDA FUNCTION  —  perform_eda()
# =========================================================
def perform_eda(df):
    """
    End-to-end EDA pipeline called by the FastAPI /upload
    endpoint after the user uploads a CSV or XLSX file.

    Pipeline steps
    --------------
     1.  Capture df.info() string for the Structure panel
     2.  Capture nunique() counts before any cleaning
     3.  Standardise fake-missing values  ("", "NA", "-" → NaN)
     4.  Drop 100 %-empty columns
     5.  Detect & auto-parse datetime columns
     6.  Fill missing date sequence gaps  (daily/monthly/yearly)
     7.  Handle all missing values  (full industry pipeline)
         Passes already_standardized=True to avoid double-pass.
     8.  Classify column types  (post-cleaning)
     9.  Extended statistical summary
    10.  IQR outlier detection
    11.  Value counts for categorical columns  (top 50)
    12.  Histogram data for numeric columns    (20 bins)
    13.  Pearson correlation matrix
    14.  Count duplicate rows
    15.  Build 10-row dataset preview  (legacy — small panels)
    16.  Boxplot whisker / IQR / outlier data
    17.  Scatter data for top-4 correlated pairs
    18.  Data quality score  (0 – 100)
    19.  Z-score anomaly detection
    20.  Smart auto-insights generation
    21.  Full dataset slices  (head/tail/missing at 25/50/75/100%)
         Mirrors:
           with pd.option_context(
               'display.max_rows',    None,
               'display.max_columns', None,
               'display.max_colwidth', None,
           ): display(df)
    22.  Rich missing-value analysis  (3-panel: before/handling/after)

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

    # Step 1 — Capture df.info() string BEFORE any cleaning
    buffer      = StringIO()
    df.info(buf=buffer)
    info_string = buffer.getvalue()

    # Step 2 — Unique-value counts captured BEFORE any cleaning
    nunique_data = df.nunique().to_dict()

    # Step 3 — Standardise fake-missing values first
    #          Converts "", "NA", "N/A", "null", "-", "?" → np.nan
    #          Must run BEFORE date parsing or imputation
    #          FIX 4: We pass already_standardized=True to handle_missing_values()
    #          below so it does NOT call standardize_missing_values() a second time.
    df = standardize_missing_values(df)

    # Step 4 — Drop 100 %-empty columns (zero information, keep rest)
    #          FIX 5: Store the dropped_empty_cols here for the result dict.
    #                 handle_missing_values() will call drop_fully_empty_columns()
    #                 again internally but the result from THAT call is discarded.
    df, dropped_empty_cols = drop_fully_empty_columns(df)

    # Step 5 — Detect and convert datetime columns
    #          Equivalent to:  df['Date'] = pd.to_datetime(df['Date'])
    df, detected_dates, date_format_map = try_parse_dates(df)

    # Step 6 — Fill missing date sequence gaps (daily/monthly/yearly)
    #          Detects frequency → reindexes → fills gaps automatically
    date_gap_report = {}
    for date_col in detected_dates:
        df, freq, gaps_filled = fill_missing_sequence(df, date_col, mode="sequence")
        date_gap_report[date_col] = {
            "frequency"  : freq,
            "gaps_filled": gaps_filled,
        }

    # Step 7 — Handle all missing values (full industry pipeline)
    #          Numerical: threshold-aware + skewness → mean/median
    #          Categorical: threshold-aware → mode / "Unknown"
    #          Adds _was_missing indicator columns
    #          Final NaN sweep + time-series ffill/bfill guard
    #          FIX 4: already_standardized=True prevents double standardisation
    df, handling_report, before_snapshot = handle_missing_values(
        df, already_standardized=True
    )

    # Step 8 — Classify column types after cleaning
    #          Equivalent to:  df.select_dtypes(...)
    numeric_cols     = df.select_dtypes(include=np.number).columns.tolist()
    categorical_cols = df.select_dtypes(include="object").columns.tolist()
    datetime_cols    = df.select_dtypes(include="datetime").columns.tolist()

    # Filter out _was_missing indicator columns from user-facing lists
    numeric_cols_clean     = [c for c in numeric_cols     if not c.endswith("_was_missing")]
    categorical_cols_clean = [c for c in categorical_cols if not c.endswith("_was_missing")]

    # Step 9 — Extended statistical summary
    #          Equivalent to:  df.describe() + skew + kurtosis + CV
    stats = statistical_summary(df, numeric_cols)

    # Step 10 — IQR outlier detection
    #           Same boundaries as:  sns.boxplot(x=df['col'])
    outlier_report = detect_outliers(df, numeric_cols_clean)

    # Step 11 — Top-50 value counts per categorical column
    #           Equivalent to:  df['col'].value_counts()
    value_counts = {}
    for col in categorical_cols_clean:
        try:
            value_counts[col] = (
                df[col].astype(str).value_counts().head(50).to_dict()
            )
        except Exception:
            value_counts[col] = {}

    # Step 12 — Histogram data (20 bins per numeric column)
    #           Equivalent to:  plt.hist(df['col'])  /  df.hist()
    histograms = {}
    for col in numeric_cols_clean:
        values = df[col].dropna()
        if len(values) > 0:
            counts, bins = np.histogram(values, bins=20)
            histograms[col] = {
                "bins"  : bins[:-1].tolist(),
                "counts": counts.tolist(),
            }

    # Step 13 — Pearson correlation matrix
    #           Equivalent to:  df.corr() / sns.heatmap(df.corr(), annot=True)
    correlation = {}
    numeric_df  = df[numeric_cols_clean].select_dtypes(include=np.number)
    if len(numeric_df.columns) >= 2:
        correlation = numeric_df.corr().fillna(0).to_dict()

    # Step 14 — Count exact duplicate rows
    #           Equivalent to:  df.duplicated().sum()
    duplicates = int(df.duplicated().sum())

    # Step 15 — 10-row legacy preview  (used by other frontend panels)
    #           Equivalent to:  df.head(10)
    preview = df.head(10).to_dict(orient="records")

    # Step 16 — Boxplot whisker / box / outlier coordinates
    #           Equivalent to:  sns.boxplot(x=df['col'])
    boxplots = compute_boxplot_data(df, numeric_cols_clean)

    # Step 17 — Scatter data for top-4 most correlated pairs
    #           Equivalent to:  sns.scatterplot(x='A', y='B', data=df)
    scatter_pairs = compute_scatter_pairs(
        df, numeric_cols_clean, correlation, top_n=4
    )

    # Step 18 — Overall data quality score (0–100)
    quality_score = calculate_data_quality_score(
        df, handling_report, duplicates
    )

    # Step 19 — Z-score anomaly detection  (|Z| > 3)
    anomalies = detect_anomalies(df, numeric_cols_clean)

    # Step 20 — Smart auto-insights
    #           IMPROVEMENT 2: Pass correlation dict so strongest pair is reported
    insights = generate_insights(
        df, numeric_cols_clean, categorical_cols_clean, datetime_cols,
        handling_report, outlier_report, duplicates, date_format_map,
        anomalies    = anomalies,
        quality_score= quality_score,
        correlation  = correlation,
    )

    # Step 21 — Full dataset slices for the "View Dataset" panel
    #
    #   Mirrors pandas no-truncation pattern:
    #     with pd.option_context('display.max_rows', None,
    #         'display.max_columns', None, 'display.max_colwidth', None):
    #         display(df)
    #
    dataset_slices = build_dataset_slices(df, handling_report)

    # Step 22 — Build rich missing_analysis for the 3-panel frontend view
    #           (BEFORE / HANDLING STRATEGY / AFTER)
    missing_analysis = _build_missing_analysis(
        before_snapshot, handling_report, df
    )

    logger.info("EDA complete — quality score: %.1f", quality_score)

    # ----------------------------------------------------------
    # Assemble the full JSON-safe result dictionary
    # ----------------------------------------------------------
    result = {

        # ── Overview panel ────────────────────────────────────
        "overview": {
            "rows"               : rows,
            "columns"            : columns,
            "numeric_columns"    : numeric_cols_clean,
            "categorical_columns": categorical_cols_clean,
            "datetime_columns"   : datetime_cols,
            "date_formats"       : date_format_map,
        },

        # ── Structure panel ───────────────────────────────────
        "dataset_info": info_string,
        "nunique"      : nunique_data,

        # ── Data Quality panel ────────────────────────────────
        "missing_handling_process": handling_report,

        # ── Rich missing-value analysis (3-panel: before/handling/after) ──
        # Used by the new frontend renderMissingBefore /
        # renderMissingHandling / renderMissingAfter functions.
        "missing_analysis": missing_analysis,

        "data_quality": {
            "duplicates"      : duplicates,
            "outliers"        : outlier_report,
            "quality_score"   : quality_score,
            "anomalies"       : anomalies,
            "dropped_empty_cols": dropped_empty_cols,
            "date_gap_report" : date_gap_report,
        },

        # ── Analytics panels ──────────────────────────────────
        "statistics"  : stats,
        "value_counts": value_counts,

        # ── Legacy 10-row preview (used by small panels) ──────
        "preview": preview,

        # ── View Dataset panel ────────────────────────────────
        "dataset_slices": dataset_slices,

        # ── Chart data ────────────────────────────────────────
        "visualization": {
            "histograms"   : histograms,
            "boxplots"     : boxplots,
            "scatter_pairs": scatter_pairs,
        },

        # ── Correlation heatmap ───────────────────────────────
        "advanced_visualization": {
            "correlation": correlation,
        },

        # ── Insights + timestamp ──────────────────────────────
        "insights"    : insights,
        "generated_at": datetime.now().isoformat(),
    }

    return clean_json(result)
