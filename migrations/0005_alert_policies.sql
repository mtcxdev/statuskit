ALTER TABLE incidents ADD COLUMN assigned_to TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE incidents ADD COLUMN reminder_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE incidents ADD COLUMN escalation_sent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE monitors ADD COLUMN reminder_minutes INTEGER NOT NULL DEFAULT 0 CHECK(reminder_minutes BETWEEN 0 AND 1440);
ALTER TABLE monitors ADD COLUMN escalation_minutes INTEGER NOT NULL DEFAULT 0 CHECK(escalation_minutes BETWEEN 0 AND 1440);
ALTER TABLE monitors ADD COLUMN routing_mode TEXT NOT NULL DEFAULT 'all' CHECK(routing_mode IN ('all','selected','none'));
ALTER TABLE alert_channels ADD COLUMN quiet_start INTEGER CHECK(quiet_start BETWEEN 0 AND 1439);
ALTER TABLE alert_channels ADD COLUMN quiet_end INTEGER CHECK(quiet_end BETWEEN 0 AND 1439);
ALTER TABLE alert_channels ADD COLUMN escalation_only INTEGER NOT NULL DEFAULT 0 CHECK(escalation_only IN (0,1));
CREATE TABLE monitor_channels (
 monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
 channel_id TEXT NOT NULL REFERENCES alert_channels(id) ON DELETE CASCADE,
 PRIMARY KEY(monitor_id,channel_id)
);
DROP TRIGGER alert_enqueue;
-- Reuse existing event kinds for automation; event_category distinguishes them from human notes.
ALTER TABLE incident_events ADD COLUMN event_category TEXT NOT NULL DEFAULT '' CHECK(event_category IN ('','assignment','reminder','escalation'));
CREATE TRIGGER alert_enqueue AFTER INSERT ON incident_events
 WHEN NEW.kind IN ('opened','resolved') OR NEW.event_category IN ('reminder','escalation') BEGIN
 INSERT INTO alert_deliveries(id,event_id,channel_id,due_at)
 SELECT lower(hex(randomblob(16))),NEW.id,c.id,NEW.created_at
 FROM alert_channels c JOIN monitors n ON n.project_id=c.project_id
 JOIN incidents i ON i.monitor_id=n.id
 WHERE i.id=NEW.incident_id AND c.enabled=1
 AND ((NEW.event_category='escalation' AND c.escalation_only=1)
 OR (NEW.kind='resolved' AND EXISTS(SELECT 1 FROM alert_deliveries d JOIN incident_events e ON e.id=d.event_id WHERE d.channel_id=c.id AND e.incident_id=i.id AND (e.kind='opened' OR e.event_category='escalation')))
 OR (NEW.kind<>'resolved' AND NEW.event_category<>'escalation' AND c.escalation_only=0 AND (n.routing_mode='all' OR (n.routing_mode='selected' AND EXISTS(SELECT 1 FROM monitor_channels mc WHERE mc.monitor_id=n.id AND mc.channel_id=c.id)))));
END;
CREATE TRIGGER incident_assignment_event AFTER UPDATE OF assigned_to ON incidents
 WHEN OLD.assigned_to IS NOT NEW.assigned_to BEGIN
 INSERT INTO incident_events(id,incident_id,kind,created_at,message,event_category)
 VALUES(lower(hex(randomblob(16))),NEW.id,'note',CAST(strftime('%s','now') AS INTEGER)*1000,CASE WHEN NEW.assigned_to IS NULL THEN 'Assignment cleared' ELSE 'Incident assigned' END,'assignment');
END;
CREATE INDEX incident_pending_escalation ON incidents(resolved_at,acknowledged_at,opened_at);
