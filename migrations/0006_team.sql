CREATE TABLE workspace_invites (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 email TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin','member','viewer')),
 token_hash TEXT NOT NULL UNIQUE, invited_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, accepted_by TEXT REFERENCES users(id), revoked_at INTEGER
);
CREATE INDEX invites_scope ON workspace_invites(workspace_id,expires_at);
CREATE TRIGGER invite_limit BEFORE INSERT ON workspace_invites WHEN
 (SELECT COUNT(*) FROM workspace_invites WHERE workspace_id=NEW.workspace_id AND accepted_by IS NULL AND revoked_at IS NULL AND expires_at>NEW.created_at)>=20
 BEGIN SELECT RAISE(ABORT,'invite_limit'); END;
CREATE TRIGGER accept_invite AFTER UPDATE OF accepted_by ON workspace_invites WHEN OLD.accepted_by IS NULL AND NEW.accepted_by IS NOT NULL BEGIN
 INSERT INTO memberships(workspace_id,user_id,role) VALUES(NEW.workspace_id,NEW.accepted_by,NEW.role);
END;
CREATE TRIGGER membership_limit BEFORE INSERT ON memberships WHEN
 (SELECT COUNT(*) FROM memberships WHERE workspace_id=NEW.workspace_id)>=100
 BEGIN SELECT RAISE(ABORT,'membership_limit'); END;
CREATE TRIGGER clear_removed_assignee AFTER DELETE ON memberships BEGIN
 UPDATE incidents SET assigned_to=NULL WHERE assigned_to=OLD.user_id AND monitor_id IN (SELECT id FROM monitors WHERE workspace_id=OLD.workspace_id);
END;
CREATE TRIGGER clear_viewer_assignee AFTER UPDATE OF role ON memberships WHEN NEW.role='viewer' BEGIN
 UPDATE incidents SET assigned_to=NULL WHERE assigned_to=NEW.user_id AND monitor_id IN (SELECT id FROM monitors WHERE workspace_id=NEW.workspace_id);
END;
CREATE TRIGGER revoke_changed_password AFTER UPDATE OF password_hash ON users WHEN OLD.password_hash<>NEW.password_hash BEGIN
 DELETE FROM sessions WHERE user_id=NEW.id;
END;
