CREATE TABLE api_keys (
 id TEXT PRIMARY KEY,
 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name TEXT NOT NULL,
 token_hash TEXT NOT NULL UNIQUE,
 scope TEXT NOT NULL CHECK(scope IN ('read','manage')),
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
 revoked_at INTEGER,
 last_used_at INTEGER,
 rate_minute INTEGER NOT NULL DEFAULT 0,
 rate_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX api_keys_project ON api_keys(project_id,created_at);
CREATE TRIGGER api_key_limit BEFORE INSERT ON api_keys WHEN
 (SELECT COUNT(*) FROM api_keys WHERE project_id=NEW.project_id AND revoked_at IS NULL AND expires_at>NEW.created_at)>=20
 BEGIN SELECT RAISE(ABORT,'api_key_limit'); END;
CREATE TRIGGER revoke_removed_member_keys AFTER DELETE ON memberships BEGIN
 UPDATE api_keys SET revoked_at=CAST(strftime('%s','now') AS INTEGER)*1000
 WHERE created_by=OLD.user_id AND revoked_at IS NULL AND project_id IN (SELECT id FROM projects WHERE workspace_id=OLD.workspace_id);
END;
CREATE TRIGGER revoke_demoted_member_keys AFTER UPDATE OF role ON memberships WHEN NEW.role NOT IN ('owner','admin') BEGIN
 UPDATE api_keys SET revoked_at=CAST(strftime('%s','now') AS INTEGER)*1000
 WHERE created_by=NEW.user_id AND revoked_at IS NULL AND project_id IN (SELECT id FROM projects WHERE workspace_id=NEW.workspace_id);
END;
CREATE TRIGGER revoke_password_keys AFTER UPDATE OF password_hash ON users WHEN OLD.password_hash<>NEW.password_hash BEGIN
 UPDATE api_keys SET revoked_at=CAST(strftime('%s','now') AS INTEGER)*1000 WHERE created_by=NEW.id AND revoked_at IS NULL;
END;
