ALTER TABLE monitors ADD COLUMN failure_threshold INTEGER NOT NULL DEFAULT 2 CHECK(failure_threshold BETWEEN 1 AND 10);
ALTER TABLE monitors ADD COLUMN recovery_threshold INTEGER NOT NULL DEFAULT 2 CHECK(recovery_threshold BETWEEN 1 AND 10);
ALTER TABLE monitors ADD COLUMN down_streak INTEGER NOT NULL DEFAULT 0;
ALTER TABLE monitors ADD COLUMN up_streak INTEGER NOT NULL DEFAULT 0;
ALTER TABLE monitors ADD COLUMN depends_on TEXT REFERENCES monitors(id) ON DELETE SET NULL;
CREATE TABLE maintenance_windows (
 id TEXT PRIMARY KEY, monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
 starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL CHECK(ends_at>starts_at),
 reason TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX maintenance_monitor_time ON maintenance_windows(monitor_id,starts_at,ends_at);
CREATE TABLE incidents (
 id TEXT PRIMARY KEY, monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
 opened_at INTEGER NOT NULL, resolved_at INTEGER, acknowledged_at INTEGER,
 acknowledged_by TEXT REFERENCES users(id) ON DELETE SET NULL,
 reason TEXT NOT NULL, postmortem TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX one_open_incident ON incidents(monitor_id) WHERE resolved_at IS NULL;
CREATE INDEX incidents_monitor_time ON incidents(monitor_id,opened_at DESC);
CREATE TABLE incident_events (
 id TEXT PRIMARY KEY, incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('opened','resolved','acknowledged','note','postmortem')),
 created_at INTEGER NOT NULL, actor TEXT REFERENCES users(id) ON DELETE SET NULL,
 message TEXT NOT NULL DEFAULT ''
);
CREATE INDEX incident_events_timeline ON incident_events(incident_id,created_at);
CREATE TABLE alert_channels (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 name TEXT NOT NULL, destination TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
 UNIQUE(project_id,destination)
);
CREATE TRIGGER alert_channel_limit BEFORE INSERT ON alert_channels WHEN
 (SELECT COUNT(*) FROM alert_channels WHERE project_id=NEW.project_id)>=10
 BEGIN SELECT RAISE(ABORT,'channel_limit'); END;
CREATE TABLE alert_deliveries (
 id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES incident_events(id) ON DELETE CASCADE,
 channel_id TEXT NOT NULL REFERENCES alert_channels(id) ON DELETE CASCADE,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','failed','cancelled')),
 attempts INTEGER NOT NULL DEFAULT 0, due_at INTEGER NOT NULL,
 lease_id TEXT, lease_until INTEGER, last_code TEXT NOT NULL DEFAULT '',
 UNIQUE(event_id,channel_id)
);
CREATE INDEX alert_due ON alert_deliveries(status,due_at,lease_until);
CREATE TRIGGER alert_enqueue AFTER INSERT ON incident_events WHEN NEW.kind IN ('opened','resolved') BEGIN
 INSERT INTO alert_deliveries(id,event_id,channel_id,due_at)
 SELECT lower(hex(randomblob(16))),NEW.id,c.id,NEW.created_at FROM alert_channels c
 JOIN monitors n ON n.project_id=c.project_id JOIN incidents i ON i.monitor_id=n.id
 WHERE i.id=NEW.incident_id AND c.enabled=1;
END;
CREATE TRIGGER incident_open_event AFTER INSERT ON incidents BEGIN
 INSERT INTO incident_events(id,incident_id,kind,created_at,message)
 VALUES(lower(hex(randomblob(16))),NEW.id,'opened',NEW.opened_at,NEW.reason);
END;
CREATE TRIGGER incident_resolve_event AFTER UPDATE OF resolved_at ON incidents WHEN OLD.resolved_at IS NULL AND NEW.resolved_at IS NOT NULL BEGIN
 INSERT INTO incident_events(id,incident_id,kind,created_at,message)
 VALUES(lower(hex(randomblob(16))),NEW.id,'resolved',NEW.resolved_at,'Recovered');
END;
CREATE TRIGGER incident_ack_event AFTER UPDATE OF acknowledged_at ON incidents WHEN OLD.acknowledged_at IS NULL AND NEW.acknowledged_at IS NOT NULL BEGIN
 INSERT INTO incident_events(id,incident_id,kind,created_at,actor,message)
 VALUES(lower(hex(randomblob(16))),NEW.id,'acknowledged',NEW.acknowledged_at,NEW.acknowledged_by,'Acknowledged');
END;
CREATE TRIGGER observe_incidents AFTER INSERT ON check_results BEGIN
 UPDATE monitors SET
 down_streak=CASE WHEN NEW.status='down' AND NOT EXISTS(SELECT 1 FROM maintenance_windows WHERE monitor_id=NEW.monitor_id AND starts_at<=NEW.checked_at AND ends_at>NEW.checked_at)
 AND NOT EXISTS(SELECT 1 FROM monitors parent WHERE parent.id=monitors.depends_on AND parent.state<>'up') THEN MIN(10,down_streak+1) ELSE 0 END,
 up_streak=CASE WHEN NEW.status='up' THEN MIN(10,up_streak+1) ELSE 0 END
 WHERE id=NEW.monitor_id;
 INSERT INTO incidents(id,monitor_id,opened_at,reason)
 SELECT lower(hex(randomblob(16))),id,NEW.checked_at,NEW.code FROM monitors
 WHERE id=NEW.monitor_id AND down_streak>=failure_threshold AND NOT EXISTS(SELECT 1 FROM incidents WHERE monitor_id=NEW.monitor_id AND resolved_at IS NULL);
 UPDATE incidents SET resolved_at=NEW.checked_at WHERE monitor_id=NEW.monitor_id AND resolved_at IS NULL
 AND EXISTS(SELECT 1 FROM monitors WHERE id=NEW.monitor_id AND up_streak>=recovery_threshold);
END;
