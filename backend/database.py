# database.py — Kore_data-ex  v6.0
# =========================================================
# CHANGES vs v5.1
# ─────────────────────────────────────────────────────────
# · init_db() now also creates user_notifications table
#   (used by notification_engine.py)
#
# All fixes from v5.1 retained:
# FIX 1  basicConfig() before getLogger()
# =========================================================

import os
import time
import logging

import mysql.connector
from mysql.connector import Error, pooling
from dotenv import load_dotenv

load_dotenv()

# ─── Logging ──────────────────────────────────────────────────────────────────
logging.basicConfig(
    level  = logging.INFO,
    format = "%(asctime)s - %(levelname)s - [%(name)s] %(message)s",
)
logger = logging.getLogger(__name__)


# ─── Config readers ───────────────────────────────────────────────────────────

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


# ─── DB config dict ───────────────────────────────────────────────────────────

DB_CONFIG: dict = {
    "host":               _get_host(),
    "port":               _get_port(),
    "database":           _get_database(),
    "user":               _get_user(),
    "password":           _get_password(),
    "charset":            "utf8mb4",
    "autocommit":         True,
    "connection_timeout": 10,
}

logger.debug(
    "[DB] Config → host=%s port=%s db=%s user=%s",
    DB_CONFIG["host"], DB_CONFIG["port"],
    DB_CONFIG["database"], DB_CONFIG["user"],
)


# ─── Connection pool with retry ───────────────────────────────────────────────

def _create_pool(retries: int = 5, delay: float = 2.0):
    for attempt in range(1, retries + 1):
        try:
            pool = pooling.MySQLConnectionPool(
                pool_name = "kore_pool",
                pool_size = 5,
                **DB_CONFIG,
            )
            logger.info("[DB] Connection pool ready (attempt %d/%d)", attempt, retries)
            return pool
        except Error as exc:
            logger.warning(
                "[DB] Pool creation failed (attempt %d/%d): %s",
                attempt, retries, exc,
            )
            if attempt < retries:
                time.sleep(delay * attempt)
    logger.error("[DB] All %d pool-creation attempts failed — using direct connections.", retries)
    return None


connection_pool = _create_pool()


# ─── Public connection getter ─────────────────────────────────────────────────

def get_connection():
    try:
        if connection_pool:
            return connection_pool.get_connection()
        logger.warning("[DB] Pool unavailable — opening a direct connection.")
        return mysql.connector.connect(**DB_CONFIG)
    except Error as exc:
        raise RuntimeError(f"[DB] Cannot obtain a database connection: {exc}") from exc


# ─── Schema init ──────────────────────────────────────────────────────────────

def init_db() -> None:
    """
    Create all application tables if they do not already exist.
    Safe to call on every startup — CREATE TABLE IF NOT EXISTS is idempotent.
    """
    conn = get_connection()
    cur  = conn.cursor()

    try:
        cur.execute("""
            CREATE TABLE IF NOT EXISTS kore_users (
                id          INT           NOT NULL AUTO_INCREMENT,
                login_id    VARCHAR(20)   NOT NULL,
                first_name  VARCHAR(50)   NOT NULL,
                last_name   VARCHAR(50)   DEFAULT '',
                email       VARCHAR(100)  NOT NULL,
                phone       VARCHAR(20)   NOT NULL,
                is_verified TINYINT(1)    NOT NULL DEFAULT 0,
                created_at  TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at  TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP
                                            ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                UNIQUE KEY uq_login_id (login_id),
                UNIQUE KEY uq_email    (email),
                UNIQUE KEY uq_phone    (phone)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS otp_tokens (
                id         INT                   NOT NULL AUTO_INCREMENT,
                login_id   VARCHAR(20)           NOT NULL,
                otp_code   VARCHAR(6)            NOT NULL,
                method     ENUM('email','phone') NOT NULL,
                contact    VARCHAR(100)          NOT NULL,
                expires_at DATETIME              NOT NULL,
                is_used    TINYINT(1)            NOT NULL DEFAULT 0,
                created_at TIMESTAMP             NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                FOREIGN KEY (login_id) REFERENCES kore_users(login_id)
                    ON DELETE CASCADE ON UPDATE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS sessions (
                id         INT         NOT NULL AUTO_INCREMENT,
                token      VARCHAR(64) NOT NULL UNIQUE,
                login_id   VARCHAR(20) NOT NULL,
                created_at DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
                expires_at DATETIME    NOT NULL,
                PRIMARY KEY (id),
                FOREIGN KEY (login_id) REFERENCES kore_users(login_id)
                    ON DELETE CASCADE ON UPDATE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS uploaded_files (
                id           INT          NOT NULL AUTO_INCREMENT,
                login_id     VARCHAR(20)  NOT NULL,
                file_name    VARCHAR(255) NOT NULL,
                file_type    VARCHAR(20)  NOT NULL,
                file_size_kb FLOAT        NOT NULL,
                row_count    INT          NULL,
                col_count    INT          NULL,
                uploaded_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                FOREIGN KEY (login_id) REFERENCES kore_users(login_id)
                    ON DELETE CASCADE ON UPDATE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """)

        # ── v6.0: Notifications table ─────────────────────────────────────────
        cur.execute("""
            CREATE TABLE IF NOT EXISTS user_notifications (
                id             INT           NOT NULL AUTO_INCREMENT,
                login_id       VARCHAR(20)   NOT NULL,
                message        TEXT          NOT NULL,
                type           VARCHAR(20)   NOT NULL DEFAULT 'info',
                source_section VARCHAR(50)   NULL,
                is_read        TINYINT(1)    NOT NULL DEFAULT 0,
                created_at     DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                FOREIGN KEY (login_id) REFERENCES kore_users(login_id)
                    ON DELETE CASCADE ON UPDATE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """)

        indexes = [
            "CREATE INDEX idx_otp_active    ON otp_tokens(login_id, is_used)",
            "CREATE INDEX idx_otp_expires   ON otp_tokens(expires_at)",
            "CREATE INDEX idx_sess_token    ON sessions(token)",
            "CREATE INDEX idx_sess_login    ON sessions(login_id)",
            "CREATE INDEX idx_files_login   ON uploaded_files(login_id)",
            "CREATE INDEX idx_files_time    ON uploaded_files(uploaded_at)",
            "CREATE INDEX idx_notif_user    ON user_notifications(login_id)",
            "CREATE INDEX idx_notif_unread  ON user_notifications(login_id, is_read)",
            "CREATE INDEX idx_notif_time    ON user_notifications(created_at)",
        ]
        for ddl in indexes:
            try:
                cur.execute(ddl)
            except Error:
                pass   # index already exists — safe to ignore

        # ── v7.0: Password column — safe ALTER (ignored if already exists) ──────
        try:
            cur.execute(
                "ALTER TABLE kore_users "
                "ADD COLUMN password_hash VARCHAR(255) NULL DEFAULT NULL "
                "AFTER is_verified"
            )
            logger.info("[DB] password_hash column added to kore_users.")
        except Error:
            pass  # column already exists — safe to ignore

        logger.info("[DB] Tables and indexes are ready (v7.0).")

    finally:
        cur.close()
        conn.close()


# ─── Query helpers ────────────────────────────────────────────────────────────

def db_fetchone(query: str, params: tuple = ()) -> dict | None:
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)
    try:
        cur.execute(query, params)
        return cur.fetchone()
    finally:
        cur.close()
        conn.close()


def db_fetchall(query: str, params: tuple = ()) -> list[dict]:
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)
    try:
        cur.execute(query, params)
        return cur.fetchall()
    finally:
        cur.close()
        conn.close()


def db_execute(query: str, params: tuple = ()) -> int:
    conn = get_connection()
    cur  = conn.cursor()
    try:
        cur.execute(query, params)
        return cur.lastrowid
    finally:
        cur.close()
        conn.close()
