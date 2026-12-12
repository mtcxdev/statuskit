PRAGMA foreign_keys=ON;
CREATE TABLE users (
 id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, salt TEXT NOT NULL,
 password_hash TEXT NOT NULL, iterations INTEGER NOT NULL,
 created_at INTEGER NOT NULL
);
CREATE TABLE sessions (
 hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user_expiry ON sessions(user_id,expires_at);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE auth_attempts (
 key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE INDEX auth_attempts_expiry ON auth_attempts(expires_at);
CREATE TABLE workspaces (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, created_by TEXT NOT NULL REFERENCES users(id),
 created_at INTEGER NOT NULL
);
CREATE TABLE memberships (
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 role TEXT NOT NULL CHECK(role IN ('owner','admin','member','viewer')),
 PRIMARY KEY(workspace_id,user_id)
);
CREATE INDEX membership_user ON memberships(user_id,workspace_id);
CREATE TABLE projects (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 name TEXT NOT NULL, created_at INTEGER NOT NULL,
 UNIQUE(workspace_id,id)
);
CREATE INDEX projects_workspace ON projects(workspace_id,created_at);
CREATE TABLE monitors (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, project_id TEXT NOT NULL,
 name TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN ('http','tcp','dns','websocket','heartbeat','postgres','mysql','redis','domain','evm','solana','mcp','ssl')),
 target TEXT NOT NULL DEFAULT '', interval_seconds INTEGER NOT NULL CHECK(interval_seconds BETWEEN 60 AND 86400),
 timeout_ms INTEGER NOT NULL CHECK(timeout_ms BETWEEN 1000 AND 30000),
 state TEXT NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','paused','unknown','up','degraded','down')),
 created_at INTEGER NOT NULL,
 FOREIGN KEY(workspace_id,project_id) REFERENCES projects(workspace_id,id) ON DELETE CASCADE
);
CREATE INDEX monitors_scope ON monitors(workspace_id,project_id,created_at);
CREATE TRIGGER workspace_limit BEFORE INSERT ON workspaces
 WHEN (SELECT COUNT(*) FROM workspaces WHERE created_by=NEW.created_by)>=20
 BEGIN SELECT RAISE(ABORT,'workspace_limit'); END;
CREATE TRIGGER project_limit BEFORE INSERT ON projects
 WHEN (SELECT COUNT(*) FROM projects WHERE workspace_id=NEW.workspace_id)>=50
 BEGIN SELECT RAISE(ABORT,'project_limit'); END;
CREATE TRIGGER monitor_limit BEFORE INSERT ON monitors
 WHEN (SELECT COUNT(*) FROM monitors WHERE project_id=NEW.project_id)>=100
 BEGIN SELECT RAISE(ABORT,'monitor_limit'); END;
