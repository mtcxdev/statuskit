CREATE TABLE account_factors (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 generation TEXT NOT NULL UNIQUE, secret_box TEXT NOT NULL,
 last_step INTEGER NOT NULL, recovery_hashes TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE factor_enrollment (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 generation TEXT NOT NULL UNIQUE, session_hash TEXT NOT NULL REFERENCES sessions(hash) ON DELETE CASCADE,
 password_hash TEXT NOT NULL, secret_box TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE INDEX factor_enrollment_expiry ON factor_enrollment(expires_at);
CREATE TRIGGER factor_enabled AFTER INSERT ON account_factors BEGIN
 DELETE FROM sessions WHERE user_id=NEW.user_id;
 UPDATE api_keys SET revoked_at=CAST(strftime('%s','now') AS INTEGER)*1000 WHERE created_by=NEW.user_id AND revoked_at IS NULL;
 DELETE FROM account_challenges WHERE user_id=NEW.user_id;
 DELETE FROM factor_enrollment WHERE user_id=NEW.user_id;
END;
CREATE TRIGGER factor_disabled AFTER DELETE ON account_factors BEGIN
 DELETE FROM sessions WHERE user_id=OLD.user_id;
 UPDATE api_keys SET revoked_at=CAST(strftime('%s','now') AS INTEGER)*1000 WHERE created_by=OLD.user_id AND revoked_at IS NULL;
 DELETE FROM account_challenges WHERE user_id=OLD.user_id;
 DELETE FROM factor_enrollment WHERE user_id=OLD.user_id;
END;
