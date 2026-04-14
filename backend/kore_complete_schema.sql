-- ══════════════════════════════════════════════════════════════════════════════
--  kore_schema_v9.sql — Kore_data-ex  UNIFIED PRODUCTION SCHEMA  v9.0
--  Run: mysql -u root -p kore_data < kore_schema_v9.sql
--
--  REPLACES (merge of):
--    · schema.sql            v7.0  (auth + OTP + notifications)
--    · kore_complete_schema  v8.0  (activity tracking)
--    · account_schema        v1.0  (extended profile columns)
--
--  CHANGES / FIXES vs previous files
--  ─────────────────────────────────────────────────────────────────────────────
--  FIX 1  Removed ALL diagnostic statements (show tables, select *, delete)
--         from both source files — those are dangerous in production scripts.
--
--  FIX 2  otp_tokens.purpose ENUM — added 'verify_contact' value.
--         account_routes.py calls _store_otp(..., purpose="verify_contact")
--         which was missing from the ENUM, causing a DB error on email/phone
--         verification. Now: login | register | set_password | reset_password
--         | verify_contact
--
--  FIX 3  account_schema extended columns added to kore_users migration
--         procedure (display_name, bio, dob, avatar_url, resume_name,
--         resume_url, job_title, company, industry, years_exp, linkedin,
--         skills_json, exp_json, address_json, email_verified, phone_verified,
--         last_login) — all guarded by IF NOT EXISTS checks.
--
--  FIX 4  user_activity table (from account_routes.py) added — was missing
--         from both source files.
--
--  FIX 5  sp_record_login procedure corrected — now computes real duration_sec
--         when closing stale sessions instead of always setting 0.
--
--  FIX 6  v_login_history view updated to use DD:HH:MM:SS format for
--         total_spend_days, matching activity_tracker.py _fmt_ddhmmss().
--
--  NEW    TRIGGER trg_update_last_login — updates kore_users.last_login
--         on every INSERT into sessions (auth login). Requires last_login
--         column from account_schema migration.
--
--  SAFE   All CREATE TABLE use IF NOT EXISTS.
--         All migration procedures check information_schema before ALTER.
--         All DROP PROCEDURE / CREATE OR REPLACE VIEW are idempotent.
--         Safe to re-run on a live database with existing data.
--
--  TABLE ORDER (respects FK dependencies)
--    1. kore_users           — parent of ALL child tables
--    2. otp_tokens           → kore_users.login_id
--    3. sessions             → kore_users.login_id  (auth tokens)
--    4. uploaded_files       → kore_users.login_id
--    5. user_notifications   → kore_users.login_id
--    6. password_reset_log   → kore_users.login_id
--    7. user_sessions        → kore_users.login_id  (activity tokens)
--    8. daily_activity       → kore_users.login_id
--    9. user_activity        → kore_users.login_id  (account action log)
--
--  KEY DISTINCTION — two "session" tables:
--    · sessions      = API Bearer auth tokens   (validates every API request)
--    · user_sessions = Activity tokens          (tracks login/logout duration)
-- ══════════════════════════════════════════════════════════════════════════════

CREATE DATABASE IF NOT EXISTS kore_data
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE kore_data;


-- ════════════════════════════════════════════════════════════════════════════
--  SECTION 1 — CORE USER TABLE
--  Parent of every FK relationship in the database.
--  login_id (VARCHAR 20) is the single shared join key across all tables.
-- ════════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS kore_users (
  id            INT           NOT NULL AUTO_INCREMENT,
  login_id      VARCHAR(20)   NOT NULL
                COMMENT 'Business key — KD + 6 digits, e.g. KD847291. FK target in ALL child tables.',
  first_name    VARCHAR(50)   NOT NULL,
  last_name     VARCHAR(50)   NOT NULL DEFAULT '',
  email         VARCHAR(100)  NOT NULL,
  phone         VARCHAR(20)   NOT NULL,
  is_verified   TINYINT(1)    NOT NULL DEFAULT 0,
  password_hash VARCHAR(255)  NULL     DEFAULT NULL
                COMMENT 'bcrypt hash — NULL = OTP-only account, no password set',
  created_at    TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP
                              ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  UNIQUE KEY  uq_login_id (login_id),
  UNIQUE KEY  uq_email    (email),
  UNIQUE KEY  uq_phone    (phone),
  INDEX       idx_verified (is_verified)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='Root user table. login_id is the shared FK across all feature tables.';


-- ════════════════════════════════════════════════════════════════════════════
--  SECTION 2 — AUTH / LOGIN TABLES
-- ════════════════════════════════════════════════════════════════════════════

-- ── 2a. OTP TOKENS ───────────────────────────────────────────────────────────
--
--  purpose ENUM values:
--    login           → OTP-based login (/auth/login-request)
--    register        → new account OTP (/auth/register)
--    set_password    → setting password after OTP verification
--    reset_password  → forgot password recovery
--    verify_contact  → email/phone verification (/account/verify/*)
--                      FIX 2: was missing, causing DB error in account_routes.py

CREATE TABLE IF NOT EXISTS otp_tokens (
  id         INT          NOT NULL AUTO_INCREMENT,
  login_id   VARCHAR(20)  NOT NULL,
  otp_code   VARCHAR(6)   NOT NULL,
  method     ENUM('email','phone')
                          NOT NULL DEFAULT 'email',
  contact    VARCHAR(100) NOT NULL,
  purpose    ENUM('login','register','set_password','reset_password','verify_contact')
                          NOT NULL DEFAULT 'login'
                          COMMENT 'Why this OTP was issued. verify_contact = email/phone verify',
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
  COMMENT='OTP codes for all auth + account-verification flows.';


-- ── 2b. SESSIONS (API auth token store) ──────────────────────────────────────
--
--  Stores Bearer tokens used by _require_auth() in every API route.
--  NOT the same as user_sessions (activity tracking).
--
--  kore_users ──< sessions         → auth token, expires 30 days
--  kore_users ──< user_sessions    → activity token, tracks duration

CREATE TABLE IF NOT EXISTS sessions (
  id         INT         NOT NULL AUTO_INCREMENT,
  token      VARCHAR(64) NOT NULL,
  login_id   VARCHAR(20) NOT NULL,
  created_at DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME    NOT NULL,

  PRIMARY KEY (id),
  UNIQUE KEY  uq_session_token (token),
  CONSTRAINT  fk_session_user
    FOREIGN KEY (login_id) REFERENCES kore_users(login_id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  INDEX idx_session_token (token),
  INDEX idx_session_login (login_id),
  INDEX idx_session_exp   (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='API auth tokens. login_id → kore_users.login_id';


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
  COMMENT='Audit trail: every password set or reset event with optional IP.';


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
  COMMENT='EDA file upload records.';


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
  COMMENT='In-app notifications.';


-- ════════════════════════════════════════════════════════════════════════════
--  SECTION 4 — ACTIVITY TRACKING TABLES
--
--  RELATIONSHIP TO AUTH TABLES:
--
--  kore_users.login_id  ──┬──< sessions.login_id        (auth token)
--                         ├──< user_sessions.login_id   (activity token)
--                         └──< daily_activity.login_id  (aggregated per day)
--
--  sessions      → validates every API request via Bearer token
--  user_sessions → records when user logged in and for how long
--  daily_activity → one aggregated row per user per day
-- ════════════════════════════════════════════════════════════════════════════

-- ── 4a. USER SESSIONS (one row per login event) ───────────────────────────────

CREATE TABLE IF NOT EXISTS user_sessions (
  id              INT           NOT NULL AUTO_INCREMENT,
  login_id        VARCHAR(20)   NOT NULL
                  COMMENT 'FK → kore_users.login_id',
  session_token   VARCHAR(64)   NOT NULL
                  COMMENT 'Activity token — separate from auth token in sessions table',
  login_at        DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  logout_at       DATETIME      NULL     DEFAULT NULL,
  duration_sec    INT           NULL     DEFAULT NULL
                  COMMENT 'Set on logout: seconds from login_at to logout_at',
  ip_address      VARCHAR(45)   NULL,
  user_agent      TEXT          NULL,
  is_active       TINYINT(1)    NOT NULL DEFAULT 1
                  COMMENT '1 = session open, 0 = closed',
  created_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  UNIQUE KEY  uq_us_token   (session_token),
  CONSTRAINT  fk_us_user
    FOREIGN KEY (login_id) REFERENCES kore_users(login_id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  INDEX idx_us_login_id  (login_id),
  INDEX idx_us_login_at  (login_at),
  INDEX idx_us_is_active (is_active),
  INDEX idx_us_date      (login_id, login_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='Activity: one row per login event. duration_sec set on logout.';


-- ── 4b. DAILY ACTIVITY (one aggregated row per user per day) ─────────────────
--
--  total_active_sec accumulates ONLY from closed sessions.
--  The live session's seconds are added in Python (activity_tracker.py)
--  when computing dashboard stats and history, not stored here until logout.
--
--  UPSERT PATTERN used in Python:
--    INSERT ... ON DUPLICATE KEY UPDATE
--      last_seen_at     = VALUES(last_seen_at),
--      total_active_sec = total_active_sec + VALUES(total_active_sec),
--      logout_count     = logout_count + 1

CREATE TABLE IF NOT EXISTS daily_activity (
  id                INT           NOT NULL AUTO_INCREMENT,
  login_id          VARCHAR(20)   NOT NULL
                    COMMENT 'FK → kore_users.login_id',
  activity_date     DATE          NOT NULL,
  first_login_at    DATETIME      NOT NULL
                    COMMENT 'First login of the day — never overwritten on UPSERT',
  last_seen_at      DATETIME      NOT NULL
                    COMMENT 'Updated on every heartbeat, login, and logout',
  total_active_sec  INT           NOT NULL DEFAULT 0
                    COMMENT 'Sum of duration_sec for all CLOSED sessions today only',
  login_count       INT           NOT NULL DEFAULT 0,
  logout_count      INT           NOT NULL DEFAULT 0,
  updated_at        DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP
                    ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  UNIQUE KEY  uq_da_user_date (login_id, activity_date),
  CONSTRAINT  fk_da_user
    FOREIGN KEY (login_id) REFERENCES kore_users(login_id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  INDEX idx_da_login_id (login_id),
  INDEX idx_da_date     (activity_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='Activity: one aggregated row per user per day.';


-- ── 4c. USER ACTIVITY (account action audit log) ─────────────────────────────
--
--  Written by account_routes.py _log_activity() on profile updates,
--  avatar uploads, email/phone verification, etc.
--  FIX 4: This table was in account_routes.py comments but missing from
--  both source SQL files.

CREATE TABLE IF NOT EXISTS user_activity (
  id         INT          NOT NULL AUTO_INCREMENT,
  login_id   VARCHAR(20)  NOT NULL,
  action     VARCHAR(60)  NOT NULL
             COMMENT 'e.g. Profile Update, Avatar Upload, Email Verified',
  ip_address VARCHAR(45)  NULL,
  device     VARCHAR(120) NULL
             COMMENT 'Truncated User-Agent string, max 120 chars',
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  CONSTRAINT fk_useract_user
    FOREIGN KEY (login_id) REFERENCES kore_users(login_id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  INDEX idx_act_user (login_id),
  INDEX idx_act_time (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='Account action audit log. Written by account_routes.py _log_activity().';


-- ════════════════════════════════════════════════════════════════════════════
--  SECTION 5 — LIVE MIGRATION PROCEDURES
--
--  All procedures check information_schema before ALTERing.
--  Safe to run on a live database with existing rows.
--  Existing rows get NULL for new optional columns — no data loss.
-- ════════════════════════════════════════════════════════════════════════════

-- ── 5a. Add password_hash to kore_users ──────────────────────────────────────

DROP PROCEDURE IF EXISTS _migrate_password_hash;
DELIMITER $$
CREATE PROCEDURE _migrate_password_hash()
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
  END IF;
END$$
DELIMITER ;
CALL _migrate_password_hash();
DROP PROCEDURE IF EXISTS _migrate_password_hash;


-- ── 5b. Add purpose column to otp_tokens ─────────────────────────────────────

DROP PROCEDURE IF EXISTS _migrate_otp_purpose;
DELIMITER $$
CREATE PROCEDURE _migrate_otp_purpose()
BEGIN
  -- Add column if missing
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME   = 'otp_tokens'
      AND COLUMN_NAME  = 'purpose'
  ) THEN
    ALTER TABLE otp_tokens
      ADD COLUMN purpose ENUM('login','register','set_password','reset_password','verify_contact')
        NOT NULL DEFAULT 'login'
        COMMENT 'Why this OTP was issued'
      AFTER contact;
  ELSE
    -- Column exists but ENUM may be missing verify_contact value
    -- (safe ALTER — MySQL keeps existing values, only adds new option)
    ALTER TABLE otp_tokens
      MODIFY COLUMN purpose ENUM('login','register','set_password','reset_password','verify_contact')
        NOT NULL DEFAULT 'login'
        COMMENT 'Why this OTP was issued';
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
CALL _migrate_otp_purpose();
DROP PROCEDURE IF EXISTS _migrate_otp_purpose;


-- ── 5c. Add extended profile columns to kore_users ───────────────────────────
--
--  From account_schema.sql (FIX 3): these are used by account_routes.py.
--  Each column is added individually so partial migrations don't fail.

DROP PROCEDURE IF EXISTS _migrate_account_columns;
DELIMITER $$
CREATE PROCEDURE _migrate_account_columns()
BEGIN
  -- display_name
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='kore_users' AND COLUMN_NAME='display_name')
  THEN ALTER TABLE kore_users ADD COLUMN display_name VARCHAR(80) NULL DEFAULT NULL; END IF;

  -- bio
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='kore_users' AND COLUMN_NAME='bio')
  THEN ALTER TABLE kore_users ADD COLUMN bio TEXT NULL DEFAULT NULL; END IF;

  -- dob
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='kore_users' AND COLUMN_NAME='dob')
  THEN ALTER TABLE kore_users ADD COLUMN dob DATE NULL DEFAULT NULL; END IF;

  -- avatar_url
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='kore_users' AND COLUMN_NAME='avatar_url')
  THEN ALTER TABLE kore_users ADD COLUMN avatar_url VARCHAR(255) NULL DEFAULT NULL; END IF;

  -- resume_name
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='kore_users' AND COLUMN_NAME='resume_name')
  THEN ALTER TABLE kore_users ADD COLUMN resume_name VARCHAR(255) NULL DEFAULT NULL; END IF;

  -- resume_url
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='kore_users' AND COLUMN_NAME='resume_url')
  THEN ALTER TABLE kore_users ADD COLUMN resume_url VARCHAR(255) NULL DEFAULT NULL; END IF;

  -- job_title
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='kore_users' AND COLUMN_NAME='job_title')
  THEN ALTER TABLE kore_users ADD COLUMN job_title VARCHAR(100) NULL DEFAULT NULL; END IF;

  -- company
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='kore_users' AND COLUMN_NAME='company')
  THEN ALTER TABLE kore_users ADD COLUMN company VARCHAR(100) NULL DEFAULT NULL; END IF;

  -- industry
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='kore_users' AND COLUMN_NAME='industry')
  THEN ALTER TABLE kore_users ADD COLUMN industry VARCHAR(80) NULL DEFAULT NULL; END IF;

  -- years_exp
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='kore_users' AND COLUMN_NAME='years_exp')
  THEN ALTER TABLE kore_users ADD COLUMN years_exp VARCHAR(30) NULL DEFAULT NULL; END IF;

  -- linkedin
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='kore_users' AND COLUMN_NAME='linkedin')
  THEN ALTER TABLE kore_users ADD COLUMN linkedin VARCHAR(255) NULL DEFAULT NULL; END IF;

  -- skills_json
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='kore_users' AND COLUMN_NAME='skills_json')
  THEN ALTER TABLE kore_users ADD COLUMN skills_json TEXT NULL DEFAULT NULL
    COMMENT 'JSON array of skill strings'; END IF;

  -- exp_json
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='kore_users' AND COLUMN_NAME='exp_json')
  THEN ALTER TABLE kore_users ADD COLUMN exp_json TEXT NULL DEFAULT NULL
    COMMENT 'JSON array of work experience objects'; END IF;

  -- address_json
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='kore_users' AND COLUMN_NAME='address_json')
  THEN ALTER TABLE kore_users ADD COLUMN address_json TEXT NULL DEFAULT NULL
    COMMENT 'JSON object: street, city, state, zip, country'; END IF;

  -- email_verified
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='kore_users' AND COLUMN_NAME='email_verified')
  THEN ALTER TABLE kore_users ADD COLUMN email_verified TINYINT(1) NOT NULL DEFAULT 0; END IF;

  -- phone_verified
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='kore_users' AND COLUMN_NAME='phone_verified')
  THEN ALTER TABLE kore_users ADD COLUMN phone_verified TINYINT(1) NOT NULL DEFAULT 0; END IF;

  -- last_login (needed by trigger trg_update_last_login)
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='kore_users' AND COLUMN_NAME='last_login')
  THEN ALTER TABLE kore_users ADD COLUMN last_login DATETIME NULL DEFAULT NULL
    COMMENT 'Updated by trigger trg_update_last_login on every auth session insert'; END IF;

END$$
DELIMITER ;
CALL _migrate_account_columns();
DROP PROCEDURE IF EXISTS _migrate_account_columns;


-- ════════════════════════════════════════════════════════════════════════════
--  SECTION 6 — TRIGGER
-- ════════════════════════════════════════════════════════════════════════════

-- ── trg_update_last_login ─────────────────────────────────────────────────────
--  Updates kore_users.last_login every time a new auth session (Bearer token)
--  is inserted. Requires the last_login column from Section 5c migration.

DROP TRIGGER IF EXISTS trg_update_last_login;
DELIMITER $$
CREATE TRIGGER trg_update_last_login
AFTER INSERT ON sessions
FOR EACH ROW
BEGIN
  UPDATE kore_users
  SET    last_login = NOW()
  WHERE  login_id   = NEW.login_id;
END$$
DELIMITER ;


-- ════════════════════════════════════════════════════════════════════════════
--  SECTION 7 — VIEWS
--
--  All views use CREATE OR REPLACE — safe to re-run.
-- ════════════════════════════════════════════════════════════════════════════

-- ── 7a. v_active_otps ────────────────────────────────────────────────────────
--  All unexpired, unused OTP tokens with seconds remaining.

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


-- ── 7b. v_user_summary ───────────────────────────────────────────────────────
--  Per-user upload stats + password flag. ONLY_FULL_GROUP_BY safe.

CREATE OR REPLACE VIEW v_user_summary AS
SELECT
    u.id,
    u.login_id,
    CONCAT(u.first_name, ' ', u.last_name)            AS full_name,
    u.email,
    u.phone,
    u.is_verified,
    CASE WHEN u.password_hash IS NOT NULL THEN 1 ELSE 0 END AS has_password,
    u.created_at,
    COUNT(f.id)                                        AS total_uploads,
    MAX(f.uploaded_at)                                 AS last_upload
FROM kore_users u
LEFT JOIN uploaded_files f ON f.login_id = u.login_id
GROUP BY
    u.id, u.login_id, u.first_name, u.last_name,
    u.email, u.phone, u.is_verified, u.password_hash, u.created_at;


-- ── 7c. v_password_set ───────────────────────────────────────────────────────

CREATE OR REPLACE VIEW v_password_set AS
SELECT
    login_id,
    CONCAT(first_name, ' ', last_name) AS full_name,
    email, phone, is_verified, created_at
FROM kore_users
WHERE password_hash IS NOT NULL;


-- ── 7d. v_otp_purpose ────────────────────────────────────────────────────────

CREATE OR REPLACE VIEW v_otp_purpose AS
SELECT
    purpose,
    method,
    COUNT(*)        AS active_count,
    MIN(expires_at) AS earliest_expiry,
    MAX(created_at) AS latest_issued
FROM otp_tokens
WHERE is_used = 0 AND expires_at > NOW()
GROUP BY purpose, method;


-- ── 7e. v_login_history ──────────────────────────────────────────────────────
--  Used by GET /activity/history.
--  Returns day-wise rows with running cumulative total.
--
--  FIX 6: total_spend_days now uses DD:HH:MM:SS format matching
--  activity_tracker.py _fmt_ddhmmss() — was "Xd Xh Xm" in previous version.
--
--  NOTE: today's live session seconds are NOT included here because
--  total_active_sec only accumulates from closed sessions.
--  activity_tracker.py get_history() adds live_sec to today's row in Python.

CREATE OR REPLACE VIEW v_login_history AS
SELECT
    u.login_id,
    CONCAT(u.first_name, ' ', u.last_name)       AS full_name,
    u.email,
    da.activity_date,
    DATE_FORMAT(da.activity_date, '%a, %d %b %Y') AS date_display,
    da.first_login_at,
    DATE_FORMAT(da.first_login_at, '%h:%i %p')   AS session_display,
    da.last_seen_at,
    da.total_active_sec,
    -- Today spend HH:MM:SS
    CONCAT(
        LPAD(FLOOR(da.total_active_sec / 3600), 2, '0'), ':',
        LPAD(FLOOR((da.total_active_sec % 3600) / 60), 2, '0'), ':',
        LPAD(da.total_active_sec % 60, 2, '0')
    )                                             AS today_spend,
    da.login_count,
    da.logout_count,
    -- Cumulative seconds (window function)
    SUM(da.total_active_sec) OVER (
        PARTITION BY da.login_id
        ORDER BY da.activity_date
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    )                                             AS cumulative_active_sec,
    -- Cumulative total in DD:HH:MM:SS (FIX 6 — matches _fmt_ddhmmss in Python)
    CONCAT(
        LPAD(FLOOR(SUM(da.total_active_sec) OVER (
            PARTITION BY da.login_id ORDER BY da.activity_date
            ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
        ) / 86400), 2, '0'), ':',
        LPAD(FLOOR((SUM(da.total_active_sec) OVER (
            PARTITION BY da.login_id ORDER BY da.activity_date
            ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
        ) % 86400) / 3600), 2, '0'), ':',
        LPAD(FLOOR((SUM(da.total_active_sec) OVER (
            PARTITION BY da.login_id ORDER BY da.activity_date
            ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
        ) % 3600) / 60), 2, '0'), ':',
        LPAD(SUM(da.total_active_sec) OVER (
            PARTITION BY da.login_id ORDER BY da.activity_date
            ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
        ) % 60, 2, '0')
    )                                             AS total_spend_days
FROM daily_activity da
JOIN kore_users u ON u.login_id = da.login_id
ORDER BY da.activity_date DESC;


-- ── 7f. v_session_detail ─────────────────────────────────────────────────────
--  Session-wise breakdown: one row per login event.

CREATE OR REPLACE VIEW v_session_detail AS
SELECT
    u.login_id,
    CONCAT(u.first_name, ' ', u.last_name) AS full_name,
    u.email,
    us.id                                  AS session_id,
    us.session_token,
    us.login_at,
    us.logout_at,
    us.duration_sec,
    CASE
        WHEN us.duration_sec IS NULL THEN 'Active'
        ELSE CONCAT(
            LPAD(FLOOR(us.duration_sec / 3600), 2, '0'), ':',
            LPAD(FLOOR((us.duration_sec % 3600) / 60), 2, '0'), ':',
            LPAD(us.duration_sec % 60, 2, '0')
        )
    END                                    AS duration_display,
    us.is_active,
    us.ip_address,
    DATE(us.login_at)                      AS login_date
FROM user_sessions us
JOIN kore_users u ON u.login_id = us.login_id
ORDER BY us.login_at DESC;


-- ── 7g. v_user_activity_summary ──────────────────────────────────────────────
--  Full dashboard summary per user. Joins all activity tables.

CREATE OR REPLACE VIEW v_user_activity_summary AS
SELECT
    u.login_id,
    CONCAT(u.first_name, ' ', u.last_name)  AS full_name,
    u.email,
    MIN(us.login_at)                         AS first_ever_login,
    COALESCE(MAX(us.logout_at), MAX(us.login_at))
                                             AS last_access,
    COALESCE(SUM(da.total_active_sec), 0)   AS total_lifetime_sec,
    COALESCE(uf.upload_count, 0)            AS total_uploads,
    COALESCE(act.is_currently_active, 0)    AS is_currently_active
FROM kore_users u
LEFT JOIN user_sessions us
    ON us.login_id = u.login_id
LEFT JOIN daily_activity da
    ON da.login_id = u.login_id
LEFT JOIN (
    SELECT login_id, COUNT(*) AS upload_count
    FROM   uploaded_files GROUP BY login_id
) uf  ON uf.login_id  = u.login_id
LEFT JOIN (
    SELECT login_id, 1 AS is_currently_active
    FROM   user_sessions WHERE is_active = 1 GROUP BY login_id
) act ON act.login_id = u.login_id
GROUP BY
    u.login_id, u.first_name, u.last_name, u.email,
    uf.upload_count, act.is_currently_active;


-- ── 7h. v_user_profile ───────────────────────────────────────────────────────
--  Full extended profile used by GET /account/profile.
--  Coalesces display_name so it always returns something.

CREATE OR REPLACE VIEW v_user_profile AS
SELECT
    u.login_id,
    u.first_name,
    u.last_name,
    CONCAT(u.first_name, ' ', u.last_name)          AS full_name,
    COALESCE(u.display_name, u.first_name)           AS display_name,
    u.email,
    u.phone,
    u.is_verified,
    CASE WHEN u.password_hash IS NOT NULL THEN 1 ELSE 0 END AS has_password,
    u.bio,
    u.dob,
    u.avatar_url,
    u.resume_name,
    u.resume_url,
    u.job_title,
    u.company,
    u.industry,
    u.years_exp,
    u.linkedin,
    u.skills_json,
    u.exp_json,
    u.address_json,
    u.email_verified,
    u.phone_verified,
    u.last_login,
    u.created_at,
    u.updated_at,
    COALESCE(uf.upload_count, 0)                     AS total_uploads
FROM kore_users u
LEFT JOIN (
    SELECT login_id, COUNT(*) AS upload_count
    FROM   uploaded_files GROUP BY login_id
) uf ON uf.login_id = u.login_id;


-- ════════════════════════════════════════════════════════════════════════════
--  SECTION 8 — STORED PROCEDURES
--
--  All use DROP + CREATE — safe to re-run on any database state.
-- ════════════════════════════════════════════════════════════════════════════

-- ── 8a. sp_request_otp ───────────────────────────────────────────────────────
--  Invalidates old OTPs for same (login_id + purpose) then inserts a fresh one.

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
    UPDATE otp_tokens
    SET    is_used = 1
    WHERE  login_id = p_login_id
      AND  purpose  = p_purpose
      AND  is_used  = 0;

    INSERT INTO otp_tokens
        (login_id, otp_code, method, contact, purpose, expires_at)
    VALUES (
        p_login_id, p_otp_code, p_method, p_contact, p_purpose,
        DATE_ADD(NOW(), INTERVAL p_expiry_minutes MINUTE)
    );
END$$
DELIMITER ;


-- ── 8b. sp_verify_otp ────────────────────────────────────────────────────────
--  Validates OTP. On success marks it used and sets is_verified=1.
--  Returns: {success INT, reason VARCHAR}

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

    SELECT id INTO v_otp_id
    FROM   otp_tokens
    WHERE  login_id   = p_login_id
      AND  otp_code   = p_otp_code
      AND  purpose    = p_purpose
      AND  is_used    = 0
      AND  expires_at > NOW()
    ORDER  BY id DESC LIMIT 1;

    IF v_otp_id IS NULL THEN
        SELECT COUNT(*) INTO v_expired
        FROM   otp_tokens
        WHERE  login_id    = p_login_id
          AND  otp_code    = p_otp_code
          AND  purpose     = p_purpose
          AND  is_used     = 0
          AND  expires_at <= NOW();

        IF v_expired > 0 THEN
            SELECT 0 AS success, 'OTP has expired. Please request a new one.' AS reason;
        ELSE
            SELECT 0 AS success, 'Invalid OTP. Please check the code and try again.' AS reason;
        END IF;
    ELSE
        UPDATE otp_tokens SET is_used    = 1 WHERE id        = v_otp_id;
        UPDATE kore_users   SET is_verified = 1 WHERE login_id = p_login_id;
        SELECT 1 AS success, 'OTP verified successfully.' AS reason;
    END IF;
END$$
DELIMITER ;


-- ── 8c. sp_set_password ──────────────────────────────────────────────────────
--  Saves bcrypt hash and writes audit log.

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


-- ── 8d. sp_login_password ────────────────────────────────────────────────────
--  Returns user row for password login. Python does bcrypt.checkpw() itself.

DROP PROCEDURE IF EXISTS sp_login_password;
DELIMITER $$
CREATE PROCEDURE sp_login_password(IN p_email VARCHAR(100))
BEGIN
    SELECT login_id, first_name, last_name, email, phone, is_verified, password_hash
    FROM   kore_users WHERE email = p_email LIMIT 1;
END$$
DELIMITER ;


-- ── 8e. sp_forgot_password ───────────────────────────────────────────────────
--  Checks email exists. Python sends OTP after this returns found=1.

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


-- ── 8f. sp_resend_otp ────────────────────────────────────────────────────────
--  Re-issues OTP reusing last known method + contact for that purpose.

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
    FROM   otp_tokens
    WHERE  login_id = p_login_id AND purpose = p_purpose
    ORDER  BY id DESC LIMIT 1;

    IF v_contact IS NULL THEN
        SELECT email INTO v_contact FROM kore_users WHERE login_id = p_login_id;
        SET v_method = 'email';
    END IF;

    CALL sp_request_otp(p_login_id, p_new_otp_code, v_method, v_contact,
                        p_purpose, p_expiry_minutes);
END$$
DELIMITER ;


-- ── 8g. sp_record_login ──────────────────────────────────────────────────────
--  Activity recording on login.
--  FIX 5: Now computes real duration_sec when closing stale sessions
--  (was always 0 in kore_complete_schema.sql).
--
--  NOTE: Python (activity_tracker.py) calls this logic directly via
--  get_connection() for full control. This procedure is provided for
--  reference and direct DB use only.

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

    -- Close stale sessions with REAL duration (FIX 5)
    UPDATE user_sessions
    SET    is_active    = 0,
           logout_at    = NOW(),
           duration_sec = GREATEST(0, TIMESTAMPDIFF(SECOND, login_at, NOW()))
    WHERE  login_id  = p_login_id
      AND  is_active = 1;

    -- Credit time for any stale session closed above
    INSERT INTO daily_activity
        (login_id, activity_date, first_login_at, last_seen_at,
         total_active_sec, logout_count)
    SELECT
        p_login_id, DATE(login_at), MIN(login_at), NOW(),
        GREATEST(0, TIMESTAMPDIFF(SECOND, MIN(login_at), NOW())), 1
    FROM user_sessions
    WHERE login_id = p_login_id AND logout_at = NOW()
    GROUP BY DATE(login_at)
    ON DUPLICATE KEY UPDATE
        last_seen_at     = NOW(),
        total_active_sec = total_active_sec + VALUES(total_active_sec),
        logout_count     = logout_count + 1;

    -- Insert new session
    INSERT INTO user_sessions
        (login_id, session_token, login_at, ip_address, user_agent)
    VALUES
        (p_login_id, p_token, NOW(), p_ip, p_user_agent);

    -- Upsert daily_activity for today (first_login_at never overwritten)
    INSERT INTO daily_activity
        (login_id, activity_date, first_login_at, last_seen_at, login_count)
    VALUES
        (p_login_id, v_today, NOW(), NOW(), 1)
    ON DUPLICATE KEY UPDATE
        last_seen_at = NOW(),
        login_count  = login_count + 1;
END$$
DELIMITER ;


-- ── 8h. sp_record_logout ─────────────────────────────────────────────────────

DROP PROCEDURE IF EXISTS sp_record_logout;
DELIMITER $$
CREATE PROCEDURE sp_record_logout(IN p_token VARCHAR(64))
BEGIN
    DECLARE v_login_id   VARCHAR(20);
    DECLARE v_login_at   DATETIME;
    DECLARE v_dur_sec    INT DEFAULT 0;
    DECLARE v_sess_date  DATE;

    SELECT login_id, login_at INTO v_login_id, v_login_at
    FROM   user_sessions
    WHERE  session_token = p_token AND is_active = 1 LIMIT 1;

    IF v_login_id IS NOT NULL THEN
        SET v_dur_sec   = GREATEST(0, TIMESTAMPDIFF(SECOND, v_login_at, NOW()));
        SET v_sess_date = DATE(v_login_at);

        UPDATE user_sessions
        SET    logout_at    = NOW(),
               duration_sec = v_dur_sec,
               is_active    = 0
        WHERE  session_token = p_token;

        INSERT INTO daily_activity
            (login_id, activity_date, first_login_at, last_seen_at,
             total_active_sec, logout_count)
        VALUES
            (v_login_id, v_sess_date, v_login_at, NOW(), v_dur_sec, 1)
        ON DUPLICATE KEY UPDATE
            last_seen_at     = NOW(),
            total_active_sec = total_active_sec + v_dur_sec,
            logout_count     = logout_count + 1;
    END IF;
END$$
DELIMITER ;


-- ── 8i. sp_get_dashboard ─────────────────────────────────────────────────────
--  Reference procedure — returns same values as activity_tracker.py get_dashboard().

DROP PROCEDURE IF EXISTS sp_get_dashboard;
DELIMITER $$
CREATE PROCEDURE sp_get_dashboard(IN p_login_id VARCHAR(20))
BEGIN
    DECLARE v_today             DATE     DEFAULT CURDATE();
    DECLARE v_first_ever        DATETIME DEFAULT NULL;
    DECLARE v_last_access       DATETIME DEFAULT NULL;
    DECLARE v_today_active_sec  INT      DEFAULT 0;
    DECLARE v_today_first_login DATETIME DEFAULT NULL;
    DECLARE v_active_start      DATETIME DEFAULT NULL;
    DECLARE v_active_sec        INT      DEFAULT 0;
    DECLARE v_total_comp        INT      DEFAULT 0;

    SELECT MIN(login_at)
    INTO   v_first_ever
    FROM   user_sessions WHERE login_id = p_login_id;

    SELECT COALESCE(MAX(logout_at), MAX(login_at))
    INTO   v_last_access
    FROM   user_sessions WHERE login_id = p_login_id;

    SELECT COALESCE(total_active_sec, 0), first_login_at
    INTO   v_today_active_sec, v_today_first_login
    FROM   daily_activity
    WHERE  login_id = p_login_id AND activity_date = v_today;

    SELECT login_at INTO v_active_start
    FROM   user_sessions
    WHERE  login_id = p_login_id AND is_active = 1
    ORDER  BY login_at DESC LIMIT 1;

    IF v_active_start IS NOT NULL THEN
        SET v_active_sec = GREATEST(0, TIMESTAMPDIFF(SECOND, v_active_start, NOW()));
    END IF;

    SELECT COALESCE(SUM(total_active_sec), 0)
    INTO   v_total_comp
    FROM   daily_activity WHERE login_id = p_login_id;

    SELECT
        v_first_ever                          AS first_ever_login,
        v_last_access                         AS last_access,
        v_today_first_login                   AS today_first_login,
        v_today_active_sec + v_active_sec     AS today_active_sec,
        v_active_sec                          AS current_session_sec,
        (v_active_start IS NOT NULL)          AS is_active,
        v_total_comp + v_active_sec           AS total_lifetime_sec;
END$$
DELIMITER ;


-- ── 8j. sp_get_history ───────────────────────────────────────────────────────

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


-- ── 8k. sp_cleanup_otps ──────────────────────────────────────────────────────
--  Run daily via cron: CALL sp_cleanup_otps();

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
--  SECTION 9 — MAINTENANCE REFERENCE
--  Copy-paste queries for debugging and operations.
--  All commented out — nothing here executes automatically.
-- ════════════════════════════════════════════════════════════════════════════

/*
── USER OVERVIEW ─────────────────────────────────────────────────────────────
SELECT * FROM v_user_summary;
SELECT * FROM v_user_profile WHERE login_id = 'KD123456';

── ACTIVE SESSIONS ────────────────────────────────────────────────────────────
SELECT login_id, login_at, TIMESTAMPDIFF(MINUTE, login_at, NOW()) AS min_active,
       ip_address FROM user_sessions WHERE is_active = 1 ORDER BY login_at DESC;

── ACTIVITY DASHBOARD (stored procedure) ─────────────────────────────────────
CALL sp_get_dashboard('KD123456');

── DAY-WISE HISTORY ──────────────────────────────────────────────────────────
SELECT * FROM v_login_history WHERE login_id = 'KD123456' LIMIT 30;
CALL sp_get_history('KD123456', 30);

── SESSION DETAIL ─────────────────────────────────────────────────────────────
SELECT * FROM v_session_detail WHERE login_id = 'KD123456' LIMIT 50;

── FULL ACTIVITY SUMMARY ──────────────────────────────────────────────────────
SELECT * FROM v_user_activity_summary WHERE login_id = 'KD123456';

── TOTAL TIME SPENT (all users) ───────────────────────────────────────────────
SELECT login_id, total_lifetime_sec,
       CONCAT(FLOOR(total_lifetime_sec/3600),'h ',
              FLOOR((total_lifetime_sec%3600)/60),'m') AS formatted
FROM v_user_activity_summary ORDER BY total_lifetime_sec DESC;

── ACTIVE OTPs ────────────────────────────────────────────────────────────────
SELECT * FROM v_active_otps;

── PASSWORD + SECURITY ────────────────────────────────────────────────────────
SELECT * FROM v_password_set;
SELECT * FROM v_otp_purpose;

── AUDIT LOG ─────────────────────────────────────────────────────────────────
SELECT l.login_id, u.email, l.action, l.ip_address, l.created_at
FROM   password_reset_log l
JOIN   kore_users u ON u.login_id = l.login_id
ORDER  BY l.created_at DESC;

── FOREIGN KEY HEALTH CHECK ───────────────────────────────────────────────────
SELECT TABLE_NAME, COLUMN_NAME, CONSTRAINT_NAME,
       REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
FROM information_schema.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA = DATABASE()
  AND REFERENCED_TABLE_NAME = 'kore_users'
ORDER BY TABLE_NAME;

── MANUALLY VERIFY A USER ─────────────────────────────────────────────────────
UPDATE kore_users SET is_verified = 1 WHERE email = 'user@example.com';

── DAILY OTP CLEANUP (cron) ───────────────────────────────────────────────────
CALL sp_cleanup_otps();
*/

-- ══════════════════════════════════════════════════════════════════════════════
--  END OF kore_schema_v9.sql
-- ══════════════════════════════════════════════════════════════════════════════

show databases;
show tables;
use kore_data;
delete from kore_users where id = 1;
select * from kore_users;
select * from daily_activity;
select * from otp_tokens;
select * from password_reset_log;
select * from sessions;
select * from  uploaded_files;
select * from user_notifications;
select * from user_sessions;
select * from v_active_otps;
select * from v_login_history;
select * from v_otp_purpose;
select * from v_password_set;
select * from v_session_detail;
select * from v_user_activity_summary;
select * from v_user_summary;
