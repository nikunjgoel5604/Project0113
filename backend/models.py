import json
from backend.db import get_connection


# =====================================================
# USER QUERIES
# =====================================================

def create_user(name, email, hashed_password):
    """Insert a new user. Returns user id or None if email exists."""
    conn = get_connection()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "INSERT INTO users (name, email, password) VALUES (%s, %s, %s)",
                (name, email, hashed_password)
            )
        conn.commit()
        return cur.lastrowid
    except Exception:
        # duplicate email → return None
        return None
    finally:
        conn.close()


def get_user_by_email(email):
    """Return user row dict or None."""
    conn = get_connection()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM users WHERE email = %s", (email,))
            return cur.fetchone()
    finally:
        conn.close()


def get_user_by_id(user_id):
    """Return user row dict or None."""
    conn = get_connection()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT id, name, email, created_at FROM users WHERE id = %s", (user_id,))
            return cur.fetchone()
    finally:
        conn.close()


# =====================================================
# FILE QUERIES
# =====================================================

def save_file_record(user_id, file_name, file_type, file_size):
    """Insert a file record. Returns the new file id."""
    conn = get_connection()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "INSERT INTO files (user_id, file_name, file_type, file_size) VALUES (%s, %s, %s, %s)",
                (user_id, file_name, file_type, file_size)
            )
        conn.commit()
        return cur.lastrowid
    finally:
        conn.close()


def get_user_files(user_id):
    """Return list of all file records for a user."""
    conn = get_connection()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT * FROM files WHERE user_id = %s ORDER BY uploaded_at DESC",
                (user_id,)
            )
            return cur.fetchall()
    finally:
        conn.close()


# =====================================================
# ANALYSIS RESULTS QUERIES
# =====================================================

def save_analysis(file_id, user_id, rows, cols, missing_pct, summary_dict):
    """Save EDA result summary to DB. summary_dict is stored as JSON string."""
    conn = get_connection()
    try:
        with conn.cursor() as cur:
            cur.execute(
                """INSERT INTO analysis_results
                   (file_id, user_id, rows_count, cols_count, missing_pct, summary)
                   VALUES (%s, %s, %s, %s, %s, %s)""",
                (file_id, user_id, rows, cols, missing_pct, json.dumps(summary_dict))
            )
        conn.commit()
        return cur.lastrowid
    finally:
        conn.close()


def get_analysis_by_file(file_id):
    """Return the latest analysis result for a file."""
    conn = get_connection()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT * FROM analysis_results WHERE file_id = %s ORDER BY created_at DESC LIMIT 1",
                (file_id,)
            )
            row = cur.fetchone()
            if row and row.get("summary"):
                row["summary"] = json.loads(row["summary"])
            return row
    finally:
        conn.close()


def get_user_analyses(user_id):
    """Return all analyses for a user with file name joined."""
    conn = get_connection()
    try:
        with conn.cursor() as cur:
            cur.execute(
                """SELECT ar.id, ar.file_id, ar.rows_count, ar.cols_count,
                          ar.missing_pct, ar.created_at, f.file_name
                   FROM analysis_results ar
                   JOIN files f ON ar.file_id = f.id
                   WHERE ar.user_id = %s
                   ORDER BY ar.created_at DESC""",
                (user_id,)
            )
            return cur.fetchall()
    finally:
        conn.close()
