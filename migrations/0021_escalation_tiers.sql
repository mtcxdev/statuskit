ALTER TABLE monitors ADD COLUMN escalation_plan TEXT NOT NULL DEFAULT '[]'
 CHECK(json_valid(escalation_plan) AND json_type(escalation_plan)='array' AND json_array_length(escalation_plan)<=3);
ALTER TABLE incident_events ADD COLUMN escalation_stage INTEGER NOT NULL DEFAULT 0
 CHECK(escalation_stage BETWEEN 0 AND 3 AND (escalation_stage=0 OR event_category='escalation'));
CREATE UNIQUE INDEX incident_escalation_stage_once ON incident_events(incident_id,escalation_stage) WHERE escalation_stage>0;
DROP TRIGGER alert_enqueue;
CREATE TRIGGER alert_enqueue AFTER INSERT ON incident_events
 WHEN NEW.kind IN ('opened','resolved') OR NEW.event_category IN ('reminder','escalation') BEGIN
 INSERT INTO alert_deliveries(id,event_id,channel_id,due_at)
 SELECT lower(hex(randomblob(16))),NEW.id,c.id,NEW.created_at
 FROM alert_channels c JOIN monitors n ON n.project_id=c.project_id
 JOIN incidents i ON i.monitor_id=n.id
 WHERE i.id=NEW.incident_id AND c.enabled=1
 AND ((NEW.event_category='escalation' AND ((NEW.escalation_stage=0 AND c.escalation_only=1)
 OR (NEW.escalation_stage>0 AND c.id=json_extract(n.escalation_plan,'$['||(NEW.escalation_stage-1)||'].channel'))))
 OR (NEW.kind='resolved' AND EXISTS(SELECT 1 FROM alert_deliveries d JOIN incident_events e ON e.id=d.event_id WHERE d.channel_id=c.id AND e.incident_id=i.id AND (e.kind='opened' OR e.event_category='escalation')))
 OR (NEW.kind<>'resolved' AND NEW.event_category<>'escalation' AND c.escalation_only=0 AND (n.routing_mode='all' OR (n.routing_mode='selected' AND EXISTS(SELECT 1 FROM monitor_channels mc WHERE mc.monitor_id=n.id AND mc.channel_id=c.id)))));
END;
