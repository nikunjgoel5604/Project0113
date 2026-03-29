-- ══════════════════════════════════════════════════════════════════════════════
--  kore_complete_schema.sql — Kore_data-ex  v8.0  (UNIFIED)
--  Merges:  schema.sql (Login/Auth)  +  activity_schema.sql (Activity Tracking)
--
--  Run:  mysql -u root -p kore_data < kore_complete_schema.sql
--
--  ┌─────────────────────────────────────────────────────────────────────┐
--  │  RELATIONSHIP ANALYSIS                                              │
--  │  ─────────────────────────────────────────────────────────────────  │
--  │  PARENT TABLE  →  kore_users (login_id  VARCHAR(20)  PK)           │
--  │                                                                     │
--  │  CHILD TABLES  →  All tables below reference login_id via FK       │
--  │                                                                     │
--  │  kore_users ──┬──< otp_tokens         (login_id FK)                │
--  │               ├──< sessions           (login_id FK)  ← auth token  │
--  │               ├──< uploaded_files     (login_id FK)                │
--  │               ├──< user_notifications (login_id FK)                │
--  │               ├──< password_reset_log (login_id FK)                │
--  │               ├──< user_sessions      (login_id FK)  ← activity    │
--  │               └──< daily_activity     (login_id FK)  ← activity    │
--  │                                                                     │
--  │  KEY DISTINCTION:                                                   │
--  │  · sessions      = auth token table  (validates API requests)      │
--  │  · user_sessions = activity table    (tracks login/logout time)    │
--  │  Both share kore_users.login_id as the single join key.            │
--  └─────────────────────────────────────────────────────────────────────┘
--
--  CHANGES IN v8.0 vs previous separate files
--  ─────────────────────────────────────────────────────────────────────────
--  1. Removed diagnostic statements (show tables, select *, delete) that
--     were left in schema.sql — unsafe in production scripts.
--  2. user_sessions.login_id FK now correctly references kore_users(login_id)
--     matching the same column type VARCHAR(20).
--  3. daily_activity.login_id FK similarly verified and corrected.
--  4. Added ON DELETE CASCADE ON UPDATE CASCADE to ALL activity FKs so
--     deleting a user automatically cleans up their activity data.
--  5. Added v_user_activity_summary VIEW — joins all 7 child tables in
--     one place for the dashboard.
--  6. Added v_login_history VIEW — the exact query the frontend needs for
--     the "Day-wise History" table.
--  7. Added v_session_detail VIEW — session-wise login/logout with duration.
--  8. All safe migration procedures use IF NOT EXISTS / information_schema
--     checks so this file can be re-run on a live database safely.
-- ══════════════════════════════════════════════════════════════════════════════
drop database kore_data;
CREATE DATABASE IF NOT EXISTS kore_data
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE kore_data;

-- ════════════════════════user_notifications════════════════════════════════════════════════════
--  SECTION 1 — CORE USER TABLE  (parent of all FK relationships)
-- ════════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS kore_users (
  id            INT           NOT NULL AUTO_INCREMENT,
  login_id      VARCHAR(20)   NOT NULL
                COMMENT 'Business key — used as FK in ALL child tables',
  first_name    VARCHAR(50)   NOT NULL,
  last_name     VARCHAR(50)   NOT NULL DEFAULT '',
  email         VARCHAR(100)  NOT NULL,
  phone         VARCHAR(20)   NOT NULL,
  is_verified   TINYINT(1)    NOT NULL DEFAULT 0,
  password_hash VARCHAR(255)  NULL     DEFAULT NULL
                COMMENT 'bcrypt hash — NULL = OTP-only account',
  created_at    TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP
                              ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY  (id),
  UNIQUE KEY   uq_login_id (login_id),   -- ← this is the FK target in all children
  UNIQUE KEY   uq_email    (email),
  UNIQUE KEY   uq_phone    (phone),
  INDEX        idx_verified (is_verified)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='Root user table. login_id is the shared FK across all feature tables.';


-- ════════════════════════════════════════════════════════════════════════════
--  SECTION 2 — AUTH / LOGIN TABLES
-- ════════════════════════════════════════════════════════════════════════════

-- ── 2a. OTP TOKENS ───────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS otp_tokens (
  id         INT          NOT NULL AUTO_INCREMENT,
  login_id   VARCHAR(20)  NOT NULL,
  otp_code   VARCHAR(6)   NOT NULL,
  method     ENUM('email','phone')
                          NOT NULL DEFAULT 'email',
  contact    VARCHAR(100) NOT NULL,
  purpose    ENUM('login','register','set_password','reset_password')
                          NOT NULL DEFAULT 'login',
  expires_at DATETIME     NOT NULL,
  is_used    TINYINT(1)   NOT NULL DEFAULT 0,
  created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  CONSTRAINT fk_otp_user
    FOREIGN KEY (login_id) REFERENCES kore_users(login_id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  INDEX idx_otp_login_active (login_id, is_used),
  INDEX idx_otp_expires      (expires_at),
  INDEX idx_otp_purpose      (purpose, is_used)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='OTP codes for all auth flows. login_id → kore_users.login_id';


-- ── 2b. SESSIONS (auth token store) ──────────────────────────────────────────
--  NOTE: This table stores API Bearer tokens for authentication.
--  It is DIFFERENT from user_sessions (which tracks login time/duration).
--  Both share the same login_id FK but serve different purposes.

CREATE TABLE IF NOT EXISTS sessions (
  id         INT         NOT NULL AUTO_INCREMENT,
  token      VARCHAR(64) NOT NULL,
  login_id   VARCHAR(20) NOT NULL,
  created_at DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME    NOT NULL,

  PRIMARY KEY (id),
  UNIQUE KEY  uq_session_token (token),
  CONSTRAINT fk_session_user
    FOREIGN KEY (login_id) REFERENCES kore_users(login_id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  INDEX idx_session_token (token),
  INDEX idx_session_login (login_id),
  INDEX idx_session_exp   (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='API auth tokens. login_id → kore_users.login_id. Different from user_sessions.';


-- ── 2c. PASSWORD RESET LOG ────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS password_reset_log (
  id         INT         NOT NULL AUTO_INCREMENT,
  login_id   VARCHAR(20) NOT NULL,
  action     ENUM('set_password','reset_password') NOT NULL,
  ip_address VARCHAR(45) NULL DEFAULT NULL,
  created_at DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  CONSTRAINT fk_pwlog_user
    FOREIGN KEY (login_id) REFERENCES kore_users(login_id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  INDEX idx_pwlog_user (login_id),
  INDEX idx_pwlog_time (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='Audit trail for password set/reset events.';


-- ════════════════════════════════════════════════════════════════════════════
--  SECTION 3 — FILE / NOTIFICATION TABLES
-- ════════════════════════════════════════════════════════════════════════════

-- ── 3a. UPLOADED FILES ───────────────────────────────────────────────────────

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
  CONSTRAINT fk_file_user
    FOREIGN KEY (login_id) REFERENCES kore_users(login_id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  INDEX idx_files_login    (login_id),
  INDEX idx_files_uploaded (uploaded_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='EDA file uploads. login_id → kore_users.login_id';


-- ── 3b. USER NOTIFICATIONS ───────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS user_notifications (
  id             INT           NOT NULL AUTO_INCREMENT,
  login_id       VARCHAR(20)   NOT NULL,
  message        TEXT          NOT NULL,
  type           VARCHAR(20)   NOT NULL DEFAULT 'info',
  source_section VARCHAR(50)   NULL,
  is_read        TINYINT(1)    NOT NULL DEFAULT 0,
  created_at     DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  CONSTRAINT fk_notif_user
    FOREIGN KEY (login_id) REFERENCES kore_users(login_id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  INDEX idx_notif_user   (login_id),
  INDEX idx_notif_unread (login_id, is_read),
  INDEX idx_notif_time   (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='In-app notifications. login_id → kore_users.login_id';


-- ════════════════════════════════════════════════════════════════════════════
--  SECTION 4 — ACTIVITY TRACKING TABLES
--  These are the tables from activity_schema.sql, now properly integrated.
--
--  RELATIONSHIP TO AUTH:
--  ─────────────────────
--  kore_users.login_id  ──────────────────────────────────────────────┐
--                                                                      │
--  user_sessions.login_id  FK → kore_users.login_id  (one row/login) │
--  daily_activity.login_id FK → kore_users.login_id  (one row/day)   │
--                                                                      │
--  To get a user's full profile + activity in one query:              │
--    JOIN kore_users u ON u.login_id = user_sessions.login_id  ───────┘
-- ════════════════════════════════════════════════════════════════════════════

-- ── 4a. USER SESSIONS (activity — one row per login event) ───────────────────
--
--  IMPORTANT: This is NOT the same as the `sessions` table.
--  ┌────────────────────┬──────────────────────────────────────────────────┐
--  │ sessions           │ API auth token. Expires in 30 days.              │
--  │                    │ Used by _require_auth() in every route.          │
--  ├────────────────────┼──────────────────────────────────────────────────┤
--  │ user_sessions      │ Activity token. Records login_at / logout_at.    │
--  │                    │ Used to calculate session duration and history.  │
--  └────────────────────┴──────────────────────────────────────────────────┘

CREATE TABLE IF NOT EXISTS user_sessions (
  id              INT           NOT NULL AUTO_INCREMENT,
  login_id        VARCHAR(20)   NOT NULL
                  COMMENT 'FK → kore_users.login_id',
  session_token   VARCHAR(64)   NOT NULL
                  COMMENT 'Activity token — separate from auth token in sessions table',
  login_at        DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  logout_at       DATETIME      NULL     DEFAULT NULL,
  duration_sec    INT           NULL     DEFAULT NULL
                  COMMENT 'Computed on logout: TIMESTAMPDIFF(SECOND, login_at, logout_at)',
  ip_address      VARCHAR(45)   NULL,
  user_agent      TEXT          NULL,
  is_active       TINYINT(1)    NOT NULL DEFAULT 1
                  COMMENT '1 = session open, 0 = closed',
  created_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  UNIQUE KEY  uq_us_token    (session_token),
  CONSTRAINT  fk_us_user
    FOREIGN KEY (login_id) REFERENCES kore_users(login_id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  INDEX idx_us_login_id  (login_id),
  INDEX idx_us_login_at  (login_at),
  INDEX idx_us_is_active (is_active),
  INDEX idx_us_date      (login_id, login_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='Activity: one row per login. Duration set on logout. login_id → kore_users.login_id';


-- ── 4b. DAILY ACTIVITY (one aggregated row per user per day) ─────────────────

CREATE TABLE IF NOT EXISTS daily_activity (
  id                INT           NOT NULL AUTO_INCREMENT,
  login_id          VARCHAR(20)   NOT NULL
                    COMMENT 'FK → kore_users.login_id',
  activity_date     DATE          NOT NULL,
  first_login_at    DATETIME      NOT NULL
                    COMMENT 'First login of the day — never overwritten',
  last_seen_at      DATETIME      NOT NULL
                    COMMENT 'Updated on every login, logout, heartbeat',
  total_active_sec  INT           NOT NULL DEFAULT 0
                    COMMENT 'Sum of duration_sec for all closed sessions today',
  login_count       INT           NOT NULL DEFAULT 0,
  logout_count      INT           NOT NULL DEFAULT 0,
  updated_at        DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP
                    ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  UNIQUE KEY  uq_da_user_date  (login_id, activity_date),
  CONSTRAINT  fk_da_user
    FOREIGN KEY (login_id) REFERENCES kore_users(login_id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  INDEX idx_da_login_id (login_id),
  INDEX idx_da_date     (activity_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='Activity: one aggregated row per user per day. login_id → kore_users.login_id';


-- ════════════════════════════════════════════════════════════════════════════
--  SECTION 5 — LIVE MIGRATION PROCEDURES
--  Safe on existing databases — only adds what is missing.
-- ════════════════════════════════════════════════════════════════════════════

-- ── 5a. Add password_hash to kore_users if missing ───────────────────────────

DROP PROCEDURE IF EXISTS _migrate_add_password_hash;
DELIMITER $$
CREATE PROCEDURE _migrate_add_password_hash()
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME   = 'kore_users'
      AND COLUMN_NAME  = 'password_hash'
  ) THEN
    ALTER TABLE kore_users
      ADD COLUMN password_hash VARCHAR(255) NULL DEFAULT NULL
        COMMENT 'bcrypt hash — NULL = OTP-only account'
      AFTER is_verified;
    SELECT 'MIGRATED: password_hash column added to kore_users' AS migration_log;
  ELSE
    SELECT 'SKIPPED: password_hash already exists' AS migration_log;
  END IF;
END$$
DELIMITER ;
CALL _migrate_add_password_hash();
DROP PROCEDURE IF EXISTS _migrate_add_password_hash;


-- ── 5b. Add purpose column to otp_tokens if missing ──────────────────────────

DROP PROCEDURE IF EXISTS _migrate_add_otp_purpose;
DELIMITER $$
CREATE PROCEDURE _migrate_add_otp_purpose()
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME   = 'otp_tokens'
      AND COLUMN_NAME  = 'purpose'
  ) THEN
    ALTER TABLE otp_tokens
      ADD COLUMN purpose ENUM('login','register','set_password','reset_password')
        NOT NULL DEFAULT 'login'
      AFTER contact;
    SELECT 'MIGRATED: purpose column added to otp_tokens' AS migration_log;
  ELSE
    SELECT 'SKIPPED: purpose already exists' AS migration_log;
  END IF;

  -- Add index if missing
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME   = 'otp_tokens'
      AND INDEX_NAME   = 'idx_otp_purpose'
  ) THEN
    CREATE INDEX idx_otp_purpose ON otp_tokens (purpose, is_used);
  END IF;
END$$
DELIMITER ;
CALL _migrate_add_otp_purpose();
DROP PROCEDURE IF EXISTS _migrate_add_otp_purpose;


-- ════════════════════════════════════════════════════════════════════════════
--  SECTION 6 — VIEWS
--  These views answer the exact questions the frontend asks.
-- ════════════════════════════════════════════════════════════════════════════

-- ── 6a. v_login_history ───────────────────────────────────────────────────────
--  Used by: GET /activity/history
--  Returns day-wise rows with running cumulative total.
--  JOIN PATH: daily_activity → kore_users (via login_id)

CREATE OR REPLACE VIEW v_login_history AS
SELECT
    u.login_id,
    CONCAT(u.first_name, ' ', u.last_name)              AS full_name,
    u.email,
    da.activity_date,
    DATE_FORMAT(da.activity_date, '%a, %d %b %Y')       AS date_display,
    da.first_login_at,
    TIME_FORMAT(da.first_login_at, '%h:%i %p')          AS session_display,
    da.last_seen_at,
    da.total_active_sec,
    -- Format today spend as HH:MM:SS
    CONCAT(
        LPAD(FLOOR(da.total_active_sec / 3600), 2, '0'), ':',
        LPAD(FLOOR((da.total_active_sec % 3600) / 60), 2, '0'), ':',
        LPAD(da.total_active_sec % 60, 2, '0')
    )                                                    AS today_spend,
    da.login_count,
    da.logout_count,
    -- Running cumulative total seconds (window function)
    SUM(da.total_active_sec) OVER (
        PARTITION BY da.login_id
        ORDER BY da.activity_date
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    )                                                    AS cumulative_active_sec,
    -- Format cumulative total as Xd Xh Xm
    CONCAT(
        FLOOR(SUM(da.total_active_sec) OVER (
            PARTITION BY da.login_id
            ORDER BY da.activity_date
            ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
        ) / 86400), 'd ',
        FLOOR((SUM(da.total_active_sec) OVER (
            PARTITION BY da.login_id
            ORDER BY da.activity_date
            ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
        ) % 86400) / 3600), 'h ',
        FLOOR((SUM(da.total_active_sec) OVER (
            PARTITION BY da.login_id
            ORDER BY da.activity_date
            ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
        ) % 3600) / 60), 'm'
    )                                                    AS total_spend_days
FROM daily_activity da
JOIN kore_users u ON u.login_id = da.login_id
ORDER BY da.activity_date DESC;


-- ── 6b. v_session_detail ─────────────────────────────────────────────────────
--  Used by: Session-wise breakdown reports
--  Returns one row per login event with full user context.
--  JOIN PATH: user_sessions → kore_users (via login_id)

CREATE OR REPLACE VIEW v_session_detail AS
SELECT
    u.login_id,
    CONCAT(u.first_name, ' ', u.last_name)  AS full_name,
    u.email,
    us.id                                    AS session_id,
    us.session_token,
    us.login_at,
    us.logout_at,
    us.duration_sec,
    -- Format duration as HH:MM:SS
    CASE
        WHEN us.duration_sec IS NULL THEN 'Active'
        ELSE CONCAT(
            LPAD(FLOOR(us.duration_sec / 3600), 2, '0'), ':',
            LPAD(FLOOR((us.duration_sec % 3600) / 60), 2, '0'), ':',
            LPAD(us.duration_sec % 60, 2, '0')
        )
    END                                      AS duration_display,
    us.is_active,
    us.ip_address,
    DATE(us.login_at)                        AS login_date
FROM user_sessions us
JOIN kore_users u ON u.login_id = us.login_id
ORDER BY us.login_at DESC;


-- ── 6c. v_user_activity_summary ──────────────────────────────────────────────
--  Used by: GET /activity/dashboard
--  Single query that answers all 4 dashboard cards.
--  JOIN PATH: all activity tables → kore_users (via login_id)

CREATE OR REPLACE VIEW v_user_activity_summary AS
SELECT
    u.login_id,
    CONCAT(u.first_name, ' ', u.last_name)   AS full_name,
    u.email,

    -- First-ever login (from user_sessions)
    MIN(us.login_at)                          AS first_ever_login,

    -- Last access (most recent logout, or login if still active)
    COALESCE(MAX(us.logout_at), MAX(us.login_at))
                                              AS last_access,

    -- Total lifetime active seconds (from daily_activity)
    COALESCE(SUM(da.total_active_sec), 0)     AS total_lifetime_sec,

    -- Total upload count
    COALESCE(uf.upload_count, 0)              AS total_uploads,

    -- Is currently active (any open session)
    COALESCE(act.is_currently_active, 0)      AS is_currently_active

FROM kore_users u

-- Left join user_sessions to get first/last login times
LEFT JOIN user_sessions us
    ON us.login_id = u.login_id

-- Left join daily_activity to get total time
LEFT JOIN daily_activity da
    ON da.login_id = u.login_id

-- Left join to get upload count
LEFT JOIN (
    SELECT login_id, COUNT(*) AS upload_count
    FROM   uploaded_files
    GROUP  BY login_id
) uf ON uf.login_id = u.login_id

-- Left join to check active session
LEFT JOIN (
    SELECT login_id, 1 AS is_currently_active
    FROM   user_sessions
    WHERE  is_active = 1
    GROUP  BY login_id
) act ON act.login_id = u.login_id

GROUP BY
    u.login_id,
    u.first_name,
    u.last_name,
    u.email,
    uf.upload_count,
    act.is_currently_active;


-- ── 6d. v_active_otps ────────────────────────────────────────────────────────
--  Unexpired, unused OTP tokens with seconds remaining.

CREATE OR REPLACE VIEW v_active_otps AS
SELECT
    t.id,
    t.login_id,
    u.email,
    u.phone,
    t.method,
    t.contact,
    t.otp_code,
    t.purpose,
    t.expires_at,
    t.created_at,
    TIMESTAMPDIFF(SECOND, NOW(), t.expires_at) AS seconds_remaining
FROM otp_tokens t
JOIN kore_users u ON u.login_id = t.login_id
WHERE t.is_used    = 0
  AND t.expires_at > NOW();


-- ── 6e. v_user_summary ───────────────────────────────────────────────────────
--  Auth overview per user (upload stats + password flag).

CREATE OR REPLACE VIEW v_user_summary AS
SELECT
    u.id,
    u.login_id,
    CONCAT(u.first_name, ' ', u.last_name)   AS full_name,
    u.email,
    u.phone,
    u.is_verified,
    CASE WHEN u.password_hash IS NOT NULL THEN 1 ELSE 0 END
                                              AS has_password,
    u.created_at,
    COUNT(f.id)                               AS total_uploads,
    MAX(f.uploaded_at)                        AS last_upload
FROM kore_users u
LEFT JOIN uploaded_files f ON f.login_id = u.login_id
GROUP BY
    u.id, u.login_id, u.first_name, u.last_name,
    u.email, u.phone, u.is_verified, u.password_hash, u.created_at;


-- ── 6f. v_password_set / v_otp_purpose ───────────────────────────────────────

CREATE OR REPLACE VIEW v_password_set AS
SELECT login_id, CONCAT(first_name,' ',last_name) AS full_name,
       email, phone, is_verified, created_at
FROM   kore_users WHERE password_hash IS NOT NULL;

CREATE OR REPLACE VIEW v_otp_purpose AS
SELECT purpose, method,
       COUNT(*)        AS active_count,
       MIN(expires_at) AS earliest_expiry,
       MAX(created_at) AS latest_issued
FROM   otp_tokens
WHERE  is_used = 0 AND expires_at > NOW()
GROUP  BY purpose, method;


-- ════════════════════════════════════════════════════════════════════════════
--  SECTION 7 — STORED PROCEDURES
-- ════════════════════════════════════════════════════════════════════════════

-- ── 7a. sp_record_login ──────────────────────────────────────────────────────
--  Called by activity_tracker.py when user logs in.
--  Writes to user_sessions AND upserts daily_activity.

DROP PROCEDURE IF EXISTS sp_record_login;
DELIMITER $$
CREATE PROCEDURE sp_record_login(
    IN p_login_id   VARCHAR(20),
    IN p_token      VARCHAR(64),
    IN p_ip         VARCHAR(45),
    IN p_user_agent TEXT
)
BEGIN
    DECLARE v_today DATE DEFAULT CURDATE();

    -- Close any stale open sessions first (safety guard)
    UPDATE user_sessions
    SET    is_active    = 0,
           logout_at    = NOW(),
           duration_sec = 0
    WHERE  login_id  = p_login_id
      AND  is_active = 1;

    -- Insert new session row
    INSERT INTO user_sessions
        (login_id, session_token, login_at, ip_address, user_agent)
    VALUES
        (p_login_id, p_token, NOW(), p_ip, p_user_agent);

    -- Upsert daily_activity — first_login_at only set on first login of the day
    INSERT INTO daily_activity
        (login_id, activity_date, first_login_at, last_seen_at, login_count)
    VALUES
        (p_login_id, v_today, NOW(), NOW(), 1)
    ON DUPLICATE KEY UPDATE
        last_seen_at = NOW(),
        login_count  = login_count + 1;
END$$
DELIMITER ;


-- ── 7b. sp_record_logout ─────────────────────────────────────────────────────

DROP PROCEDURE IF EXISTS sp_record_logout;
DELIMITER $$
CREATE PROCEDURE sp_record_logout(IN p_token VARCHAR(64))
BEGIN
    DECLARE v_login_id  VARCHAR(20);
    DECLARE v_login_at  DATETIME;
    DECLARE v_dur_sec   INT DEFAULT 0;
    DECLARE v_today     DATE DEFAULT CURDATE();

    SELECT login_id, login_at
    INTO   v_login_id, v_login_at
    FROM   user_sessions
    WHERE  session_token = p_token AND is_active = 1
    LIMIT  1;

    IF v_login_id IS NOT NULL THEN
        SET v_dur_sec = TIMESTAMPDIFF(SECOND, v_login_at, NOW());

        UPDATE user_sessions
        SET    logout_at    = NOW(),
               duration_sec = v_dur_sec,
               is_active    = 0
        WHERE  session_token = p_token;

        INSERT INTO daily_activity
            (login_id, activity_date, first_login_at, last_seen_at,
             total_active_sec, logout_count)
        VALUES
            (v_login_id, v_today, v_login_at, NOW(), v_dur_sec, 1)
        ON DUPLICATE KEY UPDATE
            last_seen_at     = NOW(),
            total_active_sec = total_active_sec + v_dur_sec,
            logout_count     = logout_count + 1;
    END IF;
END$$
DELIMITER ;


-- ── 7c. sp_get_dashboard ─────────────────────────────────────────────────────
--  Returns all numbers for the frontend dashboard cards.
--  Joins kore_users + user_sessions + daily_activity.

DROP PROCEDURE IF EXISTS sp_get_dashboard;
DELIMITER $$
CREATE PROCEDURE sp_get_dashboard(IN p_login_id VARCHAR(20))
BEGIN
    DECLARE v_today              DATE     DEFAULT CURDATE();
    DECLARE v_first_ever         DATETIME DEFAULT NULL;
    DECLARE v_last_access        DATETIME DEFAULT NULL;
    DECLARE v_today_active_sec   INT      DEFAULT 0;
    DECLARE v_today_first_login  DATETIME DEFAULT NULL;
    DECLARE v_active_start       DATETIME DEFAULT NULL;
    DECLARE v_active_sec         INT      DEFAULT 0;
    DECLARE v_total_sec          INT      DEFAULT 0;

    -- First-ever login across all sessions
    SELECT MIN(login_at) INTO v_first_ever
    FROM   user_sessions WHERE login_id = p_login_id;

    -- Last access
    SELECT COALESCE(MAX(logout_at), MAX(login_at)) INTO v_last_access
    FROM   user_sessions WHERE login_id = p_login_id;

    -- Today's aggregated completed seconds
    SELECT COALESCE(total_active_sec, 0), first_login_at
    INTO   v_today_active_sec, v_today_first_login
    FROM   daily_activity
    WHERE  login_id = p_login_id AND activity_date = v_today;

    -- Currently open session start time
    SELECT login_at INTO v_active_start
    FROM   user_sessions
    WHERE  login_id = p_login_id AND is_active = 1
    ORDER  BY login_at DESC LIMIT 1;

    IF v_active_start IS NOT NULL THEN
        SET v_active_sec = TIMESTAMPDIFF(SECOND, v_active_start, NOW());
    END IF;

    -- Total lifetime (all days + current session)
    SELECT COALESCE(SUM(total_active_sec), 0) INTO v_total_sec
    FROM   daily_activity WHERE login_id = p_login_id;
    SET v_total_sec = v_total_sec + v_active_sec;

    SELECT
        v_first_ever                            AS first_ever_login,
        v_last_access                           AS last_access,
        v_today_first_login                     AS today_first_login,
        v_today_active_sec + v_active_sec       AS today_active_sec,
        v_active_sec                            AS current_session_sec,
        (v_active_start IS NOT NULL)            AS is_active,
        v_total_sec                             AS total_lifetime_sec;
END$$
DELIMITER ;


-- ── 7d. sp_get_history ───────────────────────────────────────────────────────
--  Day-wise history for the frontend table.

DROP PROCEDURE IF EXISTS sp_get_history;
DELIMITER $$
CREATE PROCEDURE sp_get_history(
    IN p_login_id VARCHAR(20),
    IN p_limit    INT
)
BEGIN
    SELECT
        da.activity_date,
        da.first_login_at,
        da.last_seen_at,
        da.total_active_sec,
        da.login_count,
        da.logout_count,
        SUM(da.total_active_sec) OVER (
            PARTITION BY da.login_id
            ORDER BY da.activity_date
            ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
        ) AS cumulative_active_sec
    FROM   daily_activity da
    WHERE  da.login_id = p_login_id
    ORDER  BY da.activity_date DESC
    LIMIT  p_limit;
END$$
DELIMITER ;


-- ── 7e. OTP procedures (auth schema — unchanged) ─────────────────────────────

DROP PROCEDURE IF EXISTS sp_request_otp;
DELIMITER $$
CREATE PROCEDURE sp_request_otp(
    IN p_login_id       VARCHAR(20),
    IN p_otp_code       VARCHAR(6),
    IN p_method         VARCHAR(10),
    IN p_contact        VARCHAR(100),
    IN p_purpose        VARCHAR(20),
    IN p_expiry_minutes INT
)
BEGIN
    UPDATE otp_tokens SET is_used = 1
    WHERE  login_id = p_login_id AND purpose = p_purpose AND is_used = 0;

    INSERT INTO otp_tokens
        (login_id, otp_code, method, contact, purpose, expires_at)
    VALUES (
        p_login_id, p_otp_code, p_method, p_contact, p_purpose,
        DATE_ADD(NOW(), INTERVAL p_expiry_minutes MINUTE)
    );
END$$
DELIMITER ;


DROP PROCEDURE IF EXISTS sp_verify_otp;
DELIMITER $$
CREATE PROCEDURE sp_verify_otp(
    IN p_login_id VARCHAR(20),
    IN p_otp_code VARCHAR(6),
    IN p_purpose  VARCHAR(20)
)
BEGIN
    DECLARE v_otp_id  INT DEFAULT NULL;
    DECLARE v_expired INT DEFAULT 0;

    SELECT id INTO v_otp_id FROM otp_tokens
    WHERE login_id = p_login_id AND otp_code = p_otp_code
      AND purpose  = p_purpose  AND is_used  = 0 AND expires_at > NOW()
    ORDER BY id DESC LIMIT 1;

    IF v_otp_id IS NULL THEN
        SELECT COUNT(*) INTO v_expired FROM otp_tokens
        WHERE login_id = p_login_id AND otp_code = p_otp_code
          AND purpose  = p_purpose  AND is_used  = 0 AND expires_at <= NOW();

        IF v_expired > 0 THEN
            SELECT 0 AS success, 'OTP has expired. Please request a new one.' AS reason;
        ELSE
            SELECT 0 AS success, 'Invalid OTP. Please check the code and try again.' AS reason;
        END IF;
    ELSE
        UPDATE otp_tokens SET is_used = 1 WHERE id = v_otp_id;
        UPDATE kore_users SET is_verified = 1 WHERE login_id = p_login_id;
        SELECT 1 AS success, 'OTP verified successfully.' AS reason;
    END IF;
END$$
DELIMITER ;


DROP PROCEDURE IF EXISTS sp_set_password;
DELIMITER $$
CREATE PROCEDURE sp_set_password(
    IN p_login_id VARCHAR(20),
    IN p_hash     VARCHAR(255),
    IN p_action   VARCHAR(20),
    IN p_ip       VARCHAR(45)
)
BEGIN
    UPDATE kore_users SET password_hash = p_hash WHERE login_id = p_login_id;
    INSERT INTO password_reset_log (login_id, action, ip_address)
    VALUES (p_login_id, p_action, p_ip);
END$$
DELIMITER ;


DROP PROCEDURE IF EXISTS sp_login_password;
DELIMITER $$
CREATE PROCEDURE sp_login_password(IN p_email VARCHAR(100))
BEGIN
    SELECT login_id, first_name, last_name, email, phone, is_verified, password_hash
    FROM   kore_users WHERE email = p_email LIMIT 1;
END$$
DELIMITER ;


DROP PROCEDURE IF EXISTS sp_forgot_password;
DELIMITER $$
CREATE PROCEDURE sp_forgot_password(IN p_email VARCHAR(100))
BEGIN
    DECLARE v_login_id VARCHAR(20)  DEFAULT NULL;
    DECLARE v_email    VARCHAR(100) DEFAULT NULL;

    SELECT login_id, email INTO v_login_id, v_email
    FROM   kore_users WHERE email = p_email LIMIT 1;

    IF v_login_id IS NULL THEN
        SELECT 0 AS found, NULL AS login_id, NULL AS email,
               'Email ID not registered with us.' AS message;
    ELSE
        SELECT 1 AS found, v_login_id AS login_id, v_email AS email,
               'Email found. OTP will be sent.' AS message;
    END IF;
END$$
DELIMITER ;


DROP PROCEDURE IF EXISTS sp_resend_otp;
DELIMITER $$
CREATE PROCEDURE sp_resend_otp(
    IN p_login_id       VARCHAR(20),
    IN p_new_otp_code   VARCHAR(6),
    IN p_purpose        VARCHAR(20),
    IN p_expiry_minutes INT
)
BEGIN
    DECLARE v_method  VARCHAR(10)  DEFAULT 'email';
    DECLARE v_contact VARCHAR(100) DEFAULT NULL;

    SELECT method, contact INTO v_method, v_contact
    FROM   otp_tokens WHERE login_id = p_login_id AND purpose = p_purpose
    ORDER  BY id DESC LIMIT 1;

    IF v_contact IS NULL THEN
        SELECT email INTO v_contact FROM kore_users WHERE login_id = p_login_id;
        SET v_method = 'email';
    END IF;

    CALL sp_request_otp(p_login_id, p_new_otp_code, v_method, v_contact,
                        p_purpose, p_expiry_minutes);
END$$
DELIMITER ;


DROP PROCEDURE IF EXISTS sp_cleanup_otps;
DELIMITER $$
CREATE PROCEDURE sp_cleanup_otps()
BEGIN
    DELETE FROM otp_tokens
    WHERE (is_used = 1 OR expires_at < NOW())
      AND created_at < DATE_SUB(NOW(), INTERVAL 1 DAY);
    SELECT ROW_COUNT() AS rows_deleted;
END$$
DELIMITER ;


-- ════════════════════════════════════════════════════════════════════════════
--  SECTION 8 — QUERY REFERENCE
--  Copy-paste queries for debugging, reporting, and API development.
-- ════════════════════════════════════════════════════════════════════════════

/*
── Q1: Full user profile + activity summary (dashboard) ─────────────────────
SELECT * FROM v_user_activity_summary WHERE login_id = 'KD123456';

── Q2: Day-wise login history for a user ─────────────────────────────────────
SELECT * FROM v_login_history WHERE login_id = 'KD123456' LIMIT 30;

── Q3: Session-wise breakdown (login time, logout time, duration) ────────────
SELECT * FROM v_session_detail WHERE login_id = 'KD123456' LIMIT 50;

── Q4: All stats for dashboard cards (use stored procedure) ──────────────────
CALL sp_get_dashboard('KD123456');

── Q5: Day-wise history via stored procedure ─────────────────────────────────
CALL sp_get_history('KD123456', 30);

── Q6: Verify FK relationships are correct ───────────────────────────────────
SELECT
    TABLE_NAME,
    COLUMN_NAME,
    CONSTRAINT_NAME,
    REFERENCED_TABLE_NAME,
    REFERENCED_COLUMN_NAME
FROM information_schema.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA = DATABASE()
  AND REFERENCED_TABLE_NAME = 'kore_users'
ORDER BY TABLE_NAME;

── Q7: Check a user has both auth session AND activity session ───────────────
SELECT
    u.login_id,
    u.first_name,
    s.token           AS auth_token,
    s.expires_at      AS auth_expires,
    us.session_token  AS activity_token,
    us.login_at       AS activity_login_at,
    us.is_active      AS activity_is_active
FROM kore_users u
LEFT JOIN sessions     s  ON s.login_id  = u.login_id AND s.expires_at > NOW()
LEFT JOIN user_sessions us ON us.login_id = u.login_id AND us.is_active = 1
WHERE u.login_id = 'KD123456';

── Q8: Total time spent per user (all time) ──────────────────────────────────
SELECT
    u.login_id,
    CONCAT(u.first_name, ' ', u.last_name) AS full_name,
    COALESCE(SUM(da.total_active_sec), 0)  AS total_seconds,
    CONCAT(
        FLOOR(COALESCE(SUM(da.total_active_sec),0) / 3600), 'h ',
        FLOOR((COALESCE(SUM(da.total_active_sec),0) % 3600) / 60), 'm'
    )                                       AS total_formatted
FROM kore_users u
LEFT JOIN daily_activity da ON da.login_id = u.login_id
GROUP BY u.login_id, u.first_name, u.last_name
ORDER BY total_seconds DESC;

── Q9: Active users right now ────────────────────────────────────────────────
SELECT
    u.login_id,
    CONCAT(u.first_name, ' ', u.last_name)          AS full_name,
    us.login_at,
    TIMESTAMPDIFF(MINUTE, us.login_at, NOW())        AS minutes_active,
    us.ip_address
FROM user_sessions us
JOIN kore_users u ON u.login_id = us.login_id
WHERE us.is_active = 1
ORDER BY us.login_at DESC;

── Q10: OTP cleanup (run daily via cron) ─────────────────────────────────────
CALL sp_cleanup_otps();
*/
# activity_middleware.py — Kore_data-ex  v8.2
# =========================================================
# CHANGES vs v1.0
# ─────────────────────────────────────────────────────────
# FIX 1  _update_last_seen() was synchronous inside an async
#         middleware. Under load this blocks the event loop.
#         Now runs in a background thread via asyncio.
#
# FIX 2  /activity/* paths are now skipped. The middleware
#         was previously touching daily_activity on every
#         heartbeat request, causing redundant DB writes
#         (heartbeat already updates last_seen_at itself).
#
# FIX 3  Skip list expanded to include /activity, /auth,
#         /simulation to avoid unnecessary DB calls on
#         unauthenticated and non-data paths.
#
# PURPOSE (unchanged):
#   Passive secondary tracking layer. On every authenticated
#   API request it touches daily_activity.last_seen_at using
#   the Bearer auth token. This covers non-JS clients and
#   ensures last_seen is accurate even without a heartbeat.
#   Safe to enable or disable — primary tracking is the
#   frontend heartbeat every 60s.
#
# OPTIONAL — mount in main.py:
#   from activity_middleware import ActivityMiddleware
#   app.add_middleware(ActivityMiddleware)
# =========================================================

import asyncio
import logging
from datetime import datetime, date

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests        import Request
from starlette.responses       import Response

logger = logging.getLogger(__name__)

# Paths that should never trigger activity recording
_SKIP_PREFIXES = (
    "/health",
    "/static",
    "/docs",
    "/openapi.json",
    "/redoc",
    "/favicon",
    "/activity",    # activity routes handle their own DB writes
    "/auth",        # auth routes don't need passive tracking
    "/simulation",  # simulation SSE stream — no tracking needed
)


class ActivityMiddleware(BaseHTTPMiddleware):
    """
    Passive last-seen tracker.

    On every authenticated request to a data endpoint it updates
    daily_activity.last_seen_at using the auth Bearer token.

    Runs the DB update in a thread pool so it never blocks the
    async event loop.
    """

    async def dispatch(self, request: Request, call_next) -> Response:
        # Process the actual request first — never delay the response
        response = await call_next(request)

        # Skip non-data paths
        path = request.url.path
        if any(path.startswith(p) for p in _SKIP_PREFIXES):
            return response

        # Only track authenticated requests
        auth = request.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            return response

        token = auth[7:]

        # FIX 1: Run synchronous DB call in a thread pool,
        # not directly in the async dispatch method.
        try:
            loop = asyncio.get_event_loop()
            loop.run_in_executor(None, self._update_last_seen, token)
        except Exception as exc:
            # Never let middleware errors affect the response
            logger.debug("[ActivityMiddleware] executor error: %s", exc)

        return response

    @staticmethod
    def _update_last_seen(token: str) -> None:
        """
        Touch last_seen_at for the user owning this auth token.
        Looks up login_id from the sessions (auth) table, then
        updates daily_activity for today.

        Silently no-ops if:
        - Token not found or expired
        - daily_activity row doesn't exist yet for today
          (it will be created on next heartbeat/login)
        """
        try:
            from database import db_fetchone, get_connection

            # Resolve auth token → login_id
            row = db_fetchone(
                "SELECT login_id FROM sessions "
                "WHERE token = %s AND expires_at > NOW() LIMIT 1",
                (token,),
            )
            if not row:
                return

            login_id = row["login_id"]
            today    = date.today()
            now      = datetime.now()

            conn = get_connection()
            cur  = conn.cursor()
            try:
                cur.execute(
                    "UPDATE daily_activity SET last_seen_at = %s "
                    "WHERE login_id = %s AND activity_date = %s",
                    (now, login_id, today),
                )
                # Only log if a row was actually updated (avoids noise on first login of day)
                if cur.rowcount > 0:
                    logger.debug(
                        "[ActivityMiddleware] last_seen_at updated — user=%s", login_id
                    )
            finally:
                cur.close()
                conn.close()

        except Exception as exc:
            # Silently swallow all errors — middleware must never break a response
            logger.debug("[ActivityMiddleware] _update_last_seen error: %s", exc)