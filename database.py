# database.py
# Production-ready for Local (.env) + Railway MySQL

import os
import mysql.connector
from mysql.connector import Error, pooling
from dotenv import load_dotenv

load_dotenv()

# Railway variables take priority, fallback to local .env
DB_CONFIG = {
    "host":               os.getenv("MYSQLHOST")     or os.getenv("DB_HOST", "localhost"),
    "port":               int(os.getenv("MYSQLPORT") or os.getenv("DB_PORT", 3306)),
    "database":           os.getenv("MYSQLDATABASE") or os.getenv("DB_NAME", "kore_data"),
    "user":               os.getenv("MYSQLUSER")     or os.getenv("DB_USER", "root"),
    "password":           os.getenv("MYSQLPASSWORD") or os.getenv("DB_PASS", ""),
    "charset":            "utf8mb4",
    "autocommit":         True,
    "connection_timeout": 10
}

# Connection Pool (better for production)
try:
    connection_pool = pooling.MySQLConnectionPool(
        pool_name="kore_pool",
        pool_size=5,
        **DB_CONFIG
    )
except Error as e:
    print(f"[DB] Pool creation failed: {e}")
    connection_pool = None


def get_connection():
    try:
        if connection_pool:
            return connection_pool.get_connection()
        # Fallback: direct connection if pool failed at startup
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

        # Safe index creation — silently skips if index already exists
        indexes = [
            "CREATE INDEX idx_sessions_user  ON sessions(user_id)",
            "CREATE INDEX idx_files_user     ON uploaded_files(user_id)",
            "CREATE INDEX idx_files_uploaded ON uploaded_files(uploaded_at)"
        ]
        for idx in indexes:
            try:
                cur.execute(idx)
            except Error:
                pass  # Index already exists — safe to ignore

        print("[DB] Tables ready.")

    finally:
        cur.close()
        conn.close()


def db_fetchone(query, params=()):
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)

    try:
        cur.execute(query, params)
        row = cur.fetchone()
        return row
    finally:
        cur.close()
        conn.close()


def db_fetchall(query, params=()):
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)

    try:
        cur.execute(query, params)
        rows = cur.fetchall()
        return rows
    finally:
        cur.close()
        conn.close()


def db_execute(query, params=()):
    conn = get_connection()
    cur  = conn.cursor()

    try:
        cur.execute(query, params)
        last_id = cur.lastrowid
        return last_id
    finally:
        cur.close()
        conn.close()
