CREATE DATABASE edaapp;
SHOW DATABASES; -- you should see edaapp in the list
USE edaapp;
SHOW TABLES;
USE edaapp;
SELECT * FROM users;

-- Create Database
CREATE DATABASE IF NOT EXISTS edaapp;
USE edaapp;

-- Users Table
CREATE TABLE IF NOT EXISTS users (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    name        VARCHAR(100)        NOT NULL,
    email       VARCHAR(150) UNIQUE NOT NULL,
    password    VARCHAR(255)        NOT NULL,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Files Table
CREATE TABLE IF NOT EXISTS files (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    user_id     INT          NOT NULL,
    file_name   VARCHAR(255) NOT NULL,
    file_type   VARCHAR(50)  NOT NULL,
    file_size   BIGINT       NOT NULL,
    uploaded_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Analysis Results Table
CREATE TABLE IF NOT EXISTS analysis_results (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    file_id     INT          NOT NULL,
    user_id     INT          NOT NULL,
    rows_count  INT,
    cols_count  INT,
    missing_pct FLOAT,
    summary     LONGTEXT,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (file_id) REFERENCES files(id)  ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id)  ON DELETE CASCADE
);