-- SQL DDL outline sample: create/alter objects become outline symbols.
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL,
  active BOOLEAN DEFAULT true
);

CREATE UNIQUE INDEX idx_users_email ON users (email);

CREATE VIEW active_users AS
  SELECT id, email FROM users WHERE active;

ALTER TABLE users ADD COLUMN nickname TEXT;

CREATE OR REPLACE FUNCTION add_one(x INTEGER) RETURNS INTEGER AS $$
  SELECT x + 1;
$$ LANGUAGE SQL;
