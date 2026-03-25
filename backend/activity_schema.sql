-- ═══════════════════════════════════════════════════════════════════
--  activity_schema.sql — Kore_data-ex User Activity Tracking  v1.0
--  Run: mysql -u root -p kore_data < activity_schema.sql
-- ═══════════════════════════════════════════════════════════════════

USE kore_data;

-- ── 1. USER SESSIONS ─────────────────────────────────────────────────────────
-- Tracks every individual login/logout pair

CREATE TABLE IF NOT EXISTS user_sessions (
    id              INT           NOT NULL AUTO_INCREMENT,
    login_id        VARCHAR(20)   NOT NULL,
    session_token   VARCHAR(64)   NOT NULL,
    login_at        DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    logout_at       DATETIME      NULL DEFAULT NULL,
    duration_sec    INT           NULL DEFAULT NULL
                    COMMENT 'Computed on logout: logout_at - login_at in seconds',
    ip_address      VARCHAR(45)   NULL,
    user_agent      TEXT          NULL,
    is_active       TINYINT(1)    NOT NULL DEFAULT 1
                    COMMENT '1 = session still open, 0 = closed',
    created_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_session_token (session_token),
    CONSTRAINT fk_us_user
        FOREIGN KEY (login_id) REFERENCES kore_users(login_id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    INDEX idx_us_login_id   (login_id),
    INDEX idx_us_login_at   (login_at),
    INDEX idx_us_is_active  (is_active),
    INDEX idx_us_date       (login_id, login_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='One row per login event. duration_sec filled on logout.';


-- ── 2. DAILY ACTIVITY ────────────────────────────────────────────────────────
-- Aggregated day-level record per user
-- One row per (login_id, activity_date)

CREATE TABLE IF NOT EXISTS daily_activity (
    id                  INT           NOT NULL AUTO_INCREMENT,
    login_id            VARCHAR(20)   NOT NULL,
    activity_date       DATE          NOT NULL,
    first_login_at      DATETIME      NOT NULL
                        COMMENT 'First login of this day — never changes once set',
    last_seen_at        DATETIME      NOT NULL
                        COMMENT 'Updated on every login / logout / heartbeat',
    total_active_sec    INT           NOT NULL DEFAULT 0
                        COMMENT 'Sum of all completed session durations today',
    login_count         INT           NOT NULL DEFAULT 0,
    logout_count        INT           NOT NULL DEFAULT 0,
    updated_at          DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP
                        ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_da_user_date (login_id, activity_date),
    CONSTRAINT fk_da_user
        FOREIGN KEY (login_id) REFERENCES kore_users(login_id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    INDEX idx_da_login_id (login_id),
    INDEX idx_da_date     (activity_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='Day-level aggregated activity. One row per user per day.';


-- ── 3. STORED PROCEDURES ─────────────────────────────────────────────────────

-- sp_record_login: called when a user logs in
DROP PROCEDURE IF EXISTS sp_record_login;
DELIMITER $$
CREATE PROCEDURE sp_record_login(
    IN  p_login_id      VARCHAR(20),
    IN  p_token         VARCHAR(64),
    IN  p_ip            VARCHAR(45),
    IN  p_user_agent    TEXT
)
BEGIN
    DECLARE v_today DATE DEFAULT CURDATE();

    -- Insert session row
    INSERT INTO user_sessions (login_id, session_token, login_at, ip_address, user_agent)
    VALUES (p_login_id, p_token, NOW(), p_ip, p_user_agent);

    -- Upsert daily_activity row
    INSERT INTO daily_activity
        (login_id, activity_date, first_login_at, last_seen_at, login_count)
    VALUES
        (p_login_id, v_today, NOW(), NOW(), 1)
    ON DUPLICATE KEY UPDATE
        last_seen_at  = NOW(),
        login_count   = login_count + 1;
END$$
DELIMITER ;


-- sp_record_logout: called when a user logs out
DROP PROCEDURE IF EXISTS sp_record_logout;
DELIMITER $$
CREATE PROCEDURE sp_record_logout(
    IN  p_token     VARCHAR(64)
)
BEGIN
    DECLARE v_login_id  VARCHAR(20);
    DECLARE v_login_at  DATETIME;
    DECLARE v_dur_sec   INT DEFAULT 0;
    DECLARE v_today     DATE DEFAULT CURDATE();

    -- Fetch the open session
    SELECT login_id, login_at
    INTO   v_login_id, v_login_at
    FROM   user_sessions
    WHERE  session_token = p_token
      AND  is_active     = 1
    LIMIT 1;

    IF v_login_id IS NOT NULL THEN
        SET v_dur_sec = TIMESTAMPDIFF(SECOND, v_login_at, NOW());

        -- Close session
        UPDATE user_sessions
        SET    logout_at    = NOW(),
               duration_sec = v_dur_sec,
               is_active    = 0
        WHERE  session_token = p_token;

        -- Update daily aggregation
        INSERT INTO daily_activity
            (login_id, activity_date, first_login_at, last_seen_at, total_active_sec, logout_count)
        VALUES
            (v_login_id, v_today, NOW(), NOW(), v_dur_sec, 1)
        ON DUPLICATE KEY UPDATE
            last_seen_at     = NOW(),
            total_active_sec = total_active_sec + v_dur_sec,
            logout_count     = logout_count + 1;
    END IF;
END$$
DELIMITER ;


-- sp_get_dashboard: returns all stats for a user's dashboard
DROP PROCEDURE IF EXISTS sp_get_dashboard;
DELIMITER $$
CREATE PROCEDURE sp_get_dashboard(
    IN p_login_id VARCHAR(20)
)
BEGIN
    DECLARE v_today                 DATE    DEFAULT CURDATE();
    DECLARE v_first_ever_login      DATETIME;
    DECLARE v_last_access           DATETIME;
    DECLARE v_today_active_sec      INT DEFAULT 0;
    DECLARE v_today_first_login     DATETIME;
    DECLARE v_active_session_start  DATETIME DEFAULT NULL;
    DECLARE v_active_session_sec    INT DEFAULT 0;
    DECLARE v_total_lifetime_sec    INT DEFAULT 0;

    -- First-ever login
    SELECT MIN(login_at) INTO v_first_ever_login
    FROM   user_sessions
    WHERE  login_id = p_login_id;

    -- Last access (most recent logout, or NOW() if active)
    SELECT COALESCE(MAX(logout_at), MAX(login_at))
    INTO   v_last_access
    FROM   user_sessions
    WHERE  login_id = p_login_id;

    -- Today's aggregated active seconds (completed sessions)
    SELECT COALESCE(total_active_sec, 0), first_login_at
    INTO   v_today_active_sec, v_today_first_login
    FROM   daily_activity
    WHERE  login_id      = p_login_id
      AND  activity_date = v_today;

    -- Active session (if still logged in)
    SELECT login_at
    INTO   v_active_session_start
    FROM   user_sessions
    WHERE  login_id  = p_login_id
      AND  is_active = 1
    ORDER  BY login_at DESC
    LIMIT  1;

    IF v_active_session_start IS NOT NULL THEN
        SET v_active_session_sec = TIMESTAMPDIFF(SECOND, v_active_session_start, NOW());
    END IF;

    -- Total lifetime active seconds (all completed sessions)
    SELECT COALESCE(SUM(total_active_sec), 0)
    INTO   v_total_lifetime_sec
    FROM   daily_activity
    WHERE  login_id = p_login_id;

    -- Add current active session to lifetime
    SET v_total_lifetime_sec = v_total_lifetime_sec + v_active_session_sec;

    SELECT
        v_first_ever_login                                          AS first_ever_login,
        v_last_access                                               AS last_access,
        v_today_first_login                                         AS today_first_login,
        v_today_active_sec + v_active_session_sec                   AS today_active_sec,
        v_active_session_sec                                        AS current_session_sec,
        v_active_session_start IS NOT NULL                         AS is_active,
        v_total_lifetime_sec                                        AS total_lifetime_sec;
END$$
DELIMITER ;


-- sp_get_history: day-wise logs for a user
DROP PROCEDURE IF EXISTS sp_get_history;
DELIMITER $$
CREATE PROCEDURE sp_get_history(
    IN  p_login_id  VARCHAR(20),
    IN  p_limit     INT
)
BEGIN
    SELECT
        da.activity_date,
        da.first_login_at,
        da.last_seen_at,
        da.total_active_sec,
        da.login_count,
        da.logout_count,
        -- running total up to and including this day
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
