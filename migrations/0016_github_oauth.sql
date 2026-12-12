CREATE TABLE github_links (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 github_id TEXT NOT NULL UNIQUE, generation TEXT NOT NULL UNIQUE,
 login TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE github_flows (
 state_hash TEXT PRIMARY KEY, browser_hash TEXT NOT NULL UNIQUE,
 mode TEXT NOT NULL CHECK(mode IN ('login','link')),
 user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
 session_hash TEXT REFERENCES sessions(hash) ON DELETE CASCADE,
 verifier TEXT NOT NULL, phase TEXT NOT NULL CHECK(phase IN ('pending','exchanging','ready')),
 github_id TEXT, github_login TEXT, link_generation TEXT,
 expires_at INTEGER NOT NULL
);
CREATE INDEX github_flow_expiry ON github_flows(expires_at);
CREATE TRIGGER github_link_added AFTER INSERT ON github_links BEGIN
 DELETE FROM sessions WHERE user_id=NEW.user_id;
 UPDATE api_keys SET revoked_at=CAST(strftime('%s','now') AS INTEGER)*1000 WHERE created_by=NEW.user_id AND revoked_at IS NULL;
END;
CREATE TRIGGER github_link_removed AFTER DELETE ON github_links BEGIN
 DELETE FROM sessions WHERE user_id=OLD.user_id;
 UPDATE api_keys SET revoked_at=CAST(strftime('%s','now') AS INTEGER)*1000 WHERE created_by=OLD.user_id AND revoked_at IS NULL;
END;
