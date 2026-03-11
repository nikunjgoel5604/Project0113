# database.py
# Production-ready for Local (.env) + Railway MySQL

import os
import mysql.connector
from mysql.connector import Error, pooling
from dotenv import load_dotenv

load_dotenv()

# ── Read each variable individually and safely ──────────────────────────────
def _get_host() -> str:
    return os.environ.get("MYSQLHOST") or os.environ.get("DB_HOST") or "localhost"

def _get_port() -> int:
    raw = os.environ.get("MYSQLPORT") or os.environ.get("DB_PORT") or "3306"
    try:
        return int(str(raw).strip())
    except ValueError:
        return 3306

def _get_database() -> str:
    return os.environ.get("MYSQLDATABASE") or os.environ.get("DB_NAME") or "kore_data"

def _get_user() -> str:
    return os.environ.get("MYSQLUSER") or os.environ.get("DB_USER") or "root"

def _get_password() -> str:
    return os.environ.get("MYSQLPASSWORD") or os.environ.get("DB_PASS") or ""

# ── Build config dict cleanly ────────────────────────────────────────────────
DB_CONFIG = {
    "host":               _get_host(),
    "port":               _get_port(),
    "database":           _get_database(),
    "user":               _get_user(),
    "password":           _get_password(),
    "charset":            "utf8mb4",
    "autocommit":         True,
    "connection_timeout": 10
}

# Debug print so you can confirm values in Railway deploy logs.
# NOTE: Keep ASCII-only to avoid Windows console encoding issues (cp1252).
print(f"[DB] Connecting -> host={DB_CONFIG['host']} port={DB_CONFIG['port']} db={DB_CONFIG['database']} user={DB_CONFIG['user']}")

# ── Connection Pool ──────────────────────────────────────────────────────────
try:
    connection_pool = pooling.MySQLConnectionPool(
        pool_name="kore_pool",
        pool_size=5,
        **DB_CONFIG
    )
    print("[DB] Connection pool created successfully.")
except Error as e:
    print(f"[DB] Pool creation failed: {e}")
    connection_pool = None


def get_connection():
    try:
        if connection_pool:
            return connection_pool.get_connection()
        return mysql.connector.connect(**DB_CONFIG)
    except Error as e:
        raise RuntimeError(f"[DB] Cannot connect: {e}")


def init_db():
    conn = get_connection()
    cur  = conn.cursor()

    try:
        cur.execute("""
        CREATE TABLE IF NOT EXISTS users (
            id            INT AUTO_INCREMENT PRIMARY KEY,
            user_id       VARCHAR(32)  NOT NULL UNIQUE,
            full_name     VARCHAR(120) NOT NULL,
            email         VARCHAR(180) NOT NULL UNIQUE,
            password_hash VARCHAR(64)  NOT NULL,
            created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
            last_login    DATETIME     NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """)

        cur.execute("""
        CREATE TABLE IF NOT EXISTS sessions (
            id         INT AUTO_INCREMENT PRIMARY KEY,
            token      VARCHAR(64)  NOT NULL UNIQUE,
            user_id    VARCHAR(32)  NOT NULL,
            created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
            expires_at DATETIME     NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """)

        cur.execute("""
        CREATE TABLE IF NOT EXISTS uploaded_files (
            id           INT AUTO_INCREMENT PRIMARY KEY,
            user_id      VARCHAR(32)  NOT NULL,
            file_name    VARCHAR(255) NOT NULL,
            file_type    VARCHAR(20)  NOT NULL,
            file_size_kb FLOAT        NOT NULL,
            row_count    INT          NULL,
            col_count    INT          NULL,
            uploaded_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """)

        indexes = [
            "CREATE INDEX idx_sessions_user  ON sessions(user_id)",
            "CREATE INDEX idx_files_user     ON uploaded_files(user_id)",
            "CREATE INDEX idx_files_uploaded ON uploaded_files(uploaded_at)"
        ]
        for idx in indexes:
            try:
                cur.execute(idx)
            except Error:
                pass

        print("[DB] Tables ready.")

    finally:
        cur.close()
        conn.close()


def db_fetchone(query, params=()):
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)
    try:
        cur.execute(query, params)
        return cur.fetchone()
    finally:
        cur.close()
        conn.close()


def db_fetchall(query, params=()):
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)
    try:
        cur.execute(query, params)
        return cur.fetchall()
    finally:
        cur.close()
        conn.close()


def db_execute(query, params=()):
    conn = get_connection()
    cur  = conn.cursor()
    try:
        cur.execute(query, params)
        return cur.lastrowid
    finally:
        cur.close()
        conn.close()
