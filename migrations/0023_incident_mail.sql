-- Explicit opt-in: existing subscribers and pages do not automatically change behavior.
ALTER TABLE status_pages ADD COLUMN incident_mail INTEGER NOT NULL DEFAULT 0 CHECK(incident_mail IN (0,1));
ALTER TABLE public_updates ADD COLUMN automatic INTEGER NOT NULL DEFAULT 0 CHECK(automatic IN (0,1));
CREATE TABLE status_incident_events (
 id TEXT PRIMARY KEY,
 page_id TEXT NOT NULL REFERENCES status_pages(id) ON DELETE CASCADE,
 component_id TEXT NOT NULL REFERENCES status_components(id) ON DELETE CASCADE,
 incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('opened','resolved')),
 created_at INTEGER NOT NULL,
 processed INTEGER NOT NULL DEFAULT 0 CHECK(processed IN (0,1)),
 UNIQUE(page_id,incident_id,kind)
);
CREATE INDEX status_incident_pending ON status_incident_events(processed,created_at,id);
CREATE INDEX status_component_monitor ON status_components(monitor_id);
CREATE UNIQUE INDEX status_auto_mail_once ON status_mail(subscriber_id,update_id) WHERE update_id IS NOT NULL;
CREATE TRIGGER status_incident_capture AFTER INSERT ON incident_events
 WHEN NEW.kind IN ('opened','resolved') BEGIN
 INSERT INTO status_incident_events(id,page_id,component_id,incident_id,kind,created_at)
 SELECT lower(hex(randomblob(16))),p.id,c.id,i.id,NEW.kind,NEW.created_at
 FROM incidents i JOIN monitors n ON n.id=i.monitor_id
 JOIN status_components c ON c.monitor_id=n.id
 JOIN status_pages p ON p.id=c.page_id AND p.project_id=n.project_id
 WHERE i.id=NEW.incident_id AND p.published_at IS NOT NULL
 AND p.auto_incidents=1 AND p.subscriptions=1 AND p.incident_mail=1
 AND i.opened_at>=MAX(p.published_at,c.added_at)
 AND (NEW.kind='opened' OR EXISTS(SELECT 1 FROM status_incident_events o WHERE o.page_id=p.id AND o.component_id=c.id AND o.incident_id=i.id AND o.kind='opened'))
 AND (SELECT COUNT(*) FROM status_incident_events q WHERE q.page_id=p.id AND q.processed=0)<20
 AND (SELECT COUNT(*) FROM status_incident_events q WHERE q.page_id=p.id)<500
 ON CONFLICT(page_id,incident_id,kind) DO NOTHING;
END;
-- Revoking publication or consent settings invalidates captured work, even
-- if the page is subsequently re-enabled before the mail worker runs.
CREATE TRIGGER status_incident_revoke AFTER UPDATE OF published_at,auto_incidents,subscriptions,incident_mail ON status_pages
 WHEN OLD.published_at IS NOT NEW.published_at OR OLD.auto_incidents<>NEW.auto_incidents
 OR OLD.subscriptions<>NEW.subscriptions OR OLD.incident_mail<>NEW.incident_mail BEGIN
 DELETE FROM status_incident_events WHERE page_id=NEW.id;
END;
CREATE TRIGGER status_incident_cleanup AFTER DELETE ON status_incident_events BEGIN
 DELETE FROM public_updates WHERE id=OLD.id AND automatic=1;
END;
