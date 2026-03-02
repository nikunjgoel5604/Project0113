import pymysql
import os

# =====================================================
# DATABASE CONFIG
# =====================================================
DB_CONFIG = {
    "host":     os.environ.get("DB_HOST", "localhost"),
    "user":     os.environ.get("DB_USER", "root"),
    "password": os.environ.get("DB_PASSWORD", "Qwerty@#0113"),
    "database": os.environ.get("DB_NAME", "edaapp"),
    "charset":  "utf8mb4",
    "cursorclass": pymysql.cursors.DictCursor,
}


# =====================================================
# GET CONNECTION
# =====================================================
def get_connection():
    """Return a fresh MySQL connection."""
    return pymysql.connect(**DB_CONFIG)


# =====================================================
# CREATE TABLES (run once on startup)
# =====================================================
def init_db():
    conn = get_connection()
    try:
        with conn.cursor() as cur:

            # --- USERS TABLE ---
            cur.execute("""
                CREATE TABLE IF NOT EXISTS users (
                    id          INT AUTO_INCREMENT PRIMARY KEY,
                    name        VARCHAR(100)        NOT NULL,
                    email       VARCHAR(150) UNIQUE NOT NULL,
                    password    VARCHAR(255)        NOT NULL,
                    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
                )
            """)

            # --- FILES TABLE ---
            cur.execute("""
                CREATE TABLE IF NOT EXISTS files (
                    id          INT AUTO_INCREMENT PRIMARY KEY,
                    user_id     INT          NOT NULL,
                    file_name   VARCHAR(255) NOT NULL,
                    file_type   VARCHAR(50)  NOT NULL,
                    file_size   BIGINT       NOT NULL,
                    uploaded_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                )
            """)

            # --- ANALYSIS RESULTS TABLE ---
            cur.execute("""
                CREATE TABLE IF NOT EXISTS analysis_results (
                    id          INT AUTO_INCREMENT PRIMARY KEY,
                    file_id     INT          NOT NULL,
                    user_id     INT          NOT NULL,
                    rows_count  INT,
                    cols_count  INT,
                    missing_pct FLOAT,
                    summary     LONGTEXT,
                    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (file_id)  REFERENCES files(id)  ON DELETE CASCADE,
                    FOREIGN KEY (user_id)  REFERENCES users(id)  ON DELETE CASCADE
                )
            """)

        conn.commit()
        print("✅ Database tables ready.")

    except Exception as e:
        print(f"❌ DB init error: {e}")
    finally:
        conn.close()
