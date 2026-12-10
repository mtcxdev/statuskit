CREATE TABLE push_devices (
 session_hash TEXT PRIMARY KEY REFERENCES sessions(hash) ON DELETE CASCADE,
 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 endpoint TEXT NOT NULL UNIQUE, vapid_key TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX push_devices_project ON push_devices(project_id);
CREATE TRIGGER push_device_limit BEFORE INSERT ON push_devices WHEN
 NOT EXISTS(SELECT 1 FROM push_devices WHERE session_hash=NEW.session_hash) AND
 (SELECT COUNT(*) FROM push_devices WHERE project_id=NEW.project_id)>=20
 BEGIN SELECT RAISE(ABORT,'push_device_limit'); END;
CREATE TRIGGER push_device_move_limit BEFORE UPDATE OF project_id ON push_devices WHEN
 OLD.project_id<>NEW.project_id AND (SELECT COUNT(*) FROM push_devices WHERE project_id=NEW.project_id)>=20
 BEGIN SELECT RAISE(ABORT,'push_device_limit'); END;
CREATE TABLE push_jobs (
 id TEXT PRIMARY KEY, session_hash TEXT NOT NULL UNIQUE REFERENCES push_devices(session_hash) ON DELETE CASCADE,
 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 created_at INTEGER NOT NULL, due_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
 lease TEXT, lease_until INTEGER
);
CREATE INDEX push_jobs_due ON push_jobs(due_at,lease_until);
CREATE TRIGGER push_device_changed AFTER UPDATE ON push_devices WHEN OLD.project_id<>NEW.project_id OR OLD.endpoint<>NEW.endpoint OR OLD.vapid_key<>NEW.vapid_key
 BEGIN DELETE FROM push_jobs WHERE session_hash=NEW.session_hash; END;
CREATE TRIGGER push_membership_removed AFTER DELETE ON memberships BEGIN
 DELETE FROM push_devices WHERE session_hash IN (SELECT hash FROM sessions WHERE user_id=OLD.user_id) AND project_id IN (SELECT id FROM projects WHERE workspace_id=OLD.workspace_id);
END;
CREATE TRIGGER push_incident_signal AFTER INSERT ON incident_events WHEN NEW.kind IN ('opened','resolved') BEGIN
 INSERT INTO push_jobs(id,session_hash,project_id,created_at,due_at)
 SELECT lower(hex(randomblob(16))),d.session_hash,d.project_id,NEW.created_at,NEW.created_at
 FROM incidents i JOIN monitors n ON n.id=i.monitor_id JOIN push_devices d ON d.project_id=n.project_id JOIN sessions s ON s.hash=d.session_hash JOIN memberships m ON m.workspace_id=n.workspace_id AND m.user_id=s.user_id
 WHERE i.id=NEW.incident_id AND n.routing_mode<>'none' AND s.expires_at>NEW.created_at
 ON CONFLICT(session_hash) DO NOTHING;
END;
CREATE TRIGGER push_slo_signal AFTER INSERT ON slo_events BEGIN
 INSERT INTO push_jobs(id,session_hash,project_id,created_at,due_at)
 SELECT lower(hex(randomblob(16))),d.session_hash,d.project_id,NEW.created_at,NEW.created_at
 FROM monitors n JOIN push_devices d ON d.project_id=n.project_id JOIN sessions s ON s.hash=d.session_hash JOIN memberships m ON m.workspace_id=n.workspace_id AND m.user_id=s.user_id
 WHERE n.id=NEW.monitor_id AND n.routing_mode<>'none' AND n.slo_alerts=1 AND s.expires_at>NEW.created_at
 ON CONFLICT(session_hash) DO NOTHING;
END;
