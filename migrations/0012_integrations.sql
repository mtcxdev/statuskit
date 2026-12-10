CREATE TABLE audit_events (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 project_id TEXT, entity_id TEXT NOT NULL, action TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX audit_scope ON audit_events(workspace_id,created_at DESC,id);
CREATE INDEX audit_retention ON audit_events(created_at);
CREATE TRIGGER audit_monitor_create AFTER INSERT ON monitors BEGIN
 INSERT INTO audit_events VALUES(lower(hex(randomblob(16))),NEW.workspace_id,NEW.project_id,NEW.id,'monitor.created',CAST(strftime('%s','now') AS INTEGER)*1000);
END;
CREATE TRIGGER audit_monitor_delete BEFORE DELETE ON monitors BEGIN
 INSERT INTO audit_events VALUES(lower(hex(randomblob(16))),OLD.workspace_id,OLD.project_id,OLD.id,'monitor.deleted',CAST(strftime('%s','now') AS INTEGER)*1000);
END;
CREATE TRIGGER audit_monitor_config AFTER UPDATE OF name,interval_seconds,timeout_ms,http_plan,slo_bps,keyword,failure_threshold,recovery_threshold,depends_on,routing_mode,reminder_minutes,escalation_minutes ON monitors WHEN
 OLD.name IS NOT NEW.name OR OLD.interval_seconds IS NOT NEW.interval_seconds OR OLD.timeout_ms IS NOT NEW.timeout_ms OR OLD.http_plan IS NOT NEW.http_plan OR OLD.slo_bps IS NOT NEW.slo_bps OR OLD.keyword IS NOT NEW.keyword OR OLD.failure_threshold IS NOT NEW.failure_threshold OR OLD.recovery_threshold IS NOT NEW.recovery_threshold OR OLD.depends_on IS NOT NEW.depends_on OR OLD.routing_mode IS NOT NEW.routing_mode OR OLD.reminder_minutes IS NOT NEW.reminder_minutes OR OLD.escalation_minutes IS NOT NEW.escalation_minutes
 BEGIN INSERT INTO audit_events VALUES(lower(hex(randomblob(16))),NEW.workspace_id,NEW.project_id,NEW.id,'monitor.configured',CAST(strftime('%s','now') AS INTEGER)*1000); END;
CREATE TRIGGER audit_monitor_lifecycle AFTER UPDATE OF state ON monitors WHEN OLD.state<>NEW.state AND (OLD.state IN ('draft','paused') OR NEW.state='paused') BEGIN
 INSERT INTO audit_events VALUES(lower(hex(randomblob(16))),NEW.workspace_id,NEW.project_id,NEW.id,CASE WHEN NEW.state='paused' THEN 'monitor.paused' ELSE 'monitor.activated' END,CAST(strftime('%s','now') AS INTEGER)*1000);
END;
CREATE TRIGGER audit_member_add AFTER INSERT ON memberships BEGIN
 INSERT INTO audit_events VALUES(lower(hex(randomblob(16))),NEW.workspace_id,NULL,NEW.user_id,'member.added',CAST(strftime('%s','now') AS INTEGER)*1000);
END;
CREATE TRIGGER audit_member_remove AFTER DELETE ON memberships WHEN EXISTS(SELECT 1 FROM workspaces WHERE id=OLD.workspace_id) BEGIN
 INSERT INTO audit_events VALUES(lower(hex(randomblob(16))),OLD.workspace_id,NULL,OLD.user_id,'member.removed',CAST(strftime('%s','now') AS INTEGER)*1000);
END;
CREATE TRIGGER audit_member_role AFTER UPDATE OF role ON memberships WHEN OLD.role<>NEW.role BEGIN
 INSERT INTO audit_events VALUES(lower(hex(randomblob(16))),NEW.workspace_id,NULL,NEW.user_id,'member.role_changed',CAST(strftime('%s','now') AS INTEGER)*1000);
END;
CREATE TRIGGER audit_key_create AFTER INSERT ON api_keys BEGIN
 INSERT INTO audit_events SELECT lower(hex(randomblob(16))),workspace_id,id,NEW.id,'key.created',NEW.created_at FROM projects WHERE id=NEW.project_id;
END;
CREATE TRIGGER audit_key_revoke AFTER UPDATE OF revoked_at ON api_keys WHEN OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL BEGIN
 INSERT INTO audit_events SELECT lower(hex(randomblob(16))),workspace_id,id,NEW.id,'key.revoked',NEW.revoked_at FROM projects WHERE id=NEW.project_id;
END;
CREATE TRIGGER audit_publication AFTER UPDATE OF published_at ON status_pages WHEN OLD.published_at IS NOT NEW.published_at BEGIN
 INSERT INTO audit_events SELECT lower(hex(randomblob(16))),workspace_id,id,NEW.id,CASE WHEN NEW.published_at IS NULL THEN 'status.unpublished' ELSE 'status.published' END,CAST(strftime('%s','now') AS INTEGER)*1000 FROM projects WHERE id=NEW.project_id;
END;
CREATE TRIGGER audit_incident AFTER INSERT ON incident_events BEGIN
 INSERT INTO audit_events SELECT lower(hex(randomblob(16))),n.workspace_id,n.project_id,i.id,'incident.'||CASE WHEN NEW.event_category='' THEN NEW.kind ELSE NEW.event_category END,NEW.created_at FROM incidents i JOIN monitors n ON n.id=i.monitor_id WHERE i.id=NEW.incident_id;
END;
ALTER TABLE monitors ADD COLUMN slo_alerts INTEGER NOT NULL DEFAULT 0 CHECK(slo_alerts IN (0,1));
ALTER TABLE monitors ADD COLUMN slo_evaluated_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE monitors ADD COLUMN slo_breach INTEGER NOT NULL DEFAULT 0 CHECK(slo_breach IN (0,1));
CREATE TRIGGER slo_reset AFTER UPDATE OF slo_bps ON monitors WHEN OLD.slo_bps IS NOT NEW.slo_bps BEGIN
 UPDATE monitors SET slo_evaluated_at=0,slo_breach=0 WHERE id=NEW.id;
END;
CREATE INDEX slo_due ON monitors(slo_evaluated_at,id) WHERE slo_bps IS NOT NULL AND slo_alerts=1;
CREATE TABLE slo_events (
 id TEXT PRIMARY KEY, monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
 created_at INTEGER NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('slo_breached','slo_recovered')),
 target_bps INTEGER NOT NULL, up_count INTEGER NOT NULL, down_count INTEGER NOT NULL, unknown_count INTEGER NOT NULL
);
CREATE TABLE slo_deliveries (
 id TEXT PRIMARY KEY,event_id TEXT NOT NULL REFERENCES slo_events(id) ON DELETE CASCADE,
 channel_id TEXT NOT NULL REFERENCES alert_channels(id) ON DELETE CASCADE,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','failed','cancelled')),
 attempts INTEGER NOT NULL DEFAULT 0,due_at INTEGER NOT NULL,lease_id TEXT,lease_until INTEGER,last_code TEXT NOT NULL DEFAULT '',
 UNIQUE(event_id,channel_id)
);
CREATE INDEX slo_delivery_due ON slo_deliveries(status,due_at);
CREATE TRIGGER slo_enqueue AFTER INSERT ON slo_events BEGIN
 INSERT INTO slo_deliveries(id,event_id,channel_id,due_at)
 SELECT lower(hex(randomblob(16))),NEW.id,c.id,NEW.created_at FROM monitors n JOIN alert_channels c ON c.project_id=n.project_id
 WHERE n.id=NEW.monitor_id AND c.enabled=1 AND c.escalation_only=0 AND (n.routing_mode='all' OR (n.routing_mode='selected' AND EXISTS(SELECT 1 FROM monitor_channels m WHERE m.monitor_id=n.id AND m.channel_id=c.id)));
 INSERT INTO audit_events SELECT lower(hex(randomblob(16))),workspace_id,project_id,id,NEW.kind,NEW.created_at FROM monitors WHERE id=NEW.monitor_id;
END;
