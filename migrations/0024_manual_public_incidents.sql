CREATE TABLE manual_public_incidents (
 id TEXT PRIMARY KEY,
 page_id TEXT NOT NULL REFERENCES status_pages(id) ON DELETE CASCADE,
 component_id TEXT REFERENCES status_components(id) ON DELETE SET NULL,
 component_name TEXT NOT NULL DEFAULT '',
 title TEXT NOT NULL,
 phase TEXT NOT NULL CHECK(phase IN ('investigating','identified','monitoring','resolved')),
 body TEXT NOT NULL,
 published_at INTEGER NOT NULL,
 opened_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL CHECK(updated_at>=opened_at),
 last_update_id TEXT NOT NULL,
 notify INTEGER NOT NULL DEFAULT 0 CHECK(notify IN (0,1))
);
CREATE INDEX manual_incidents_page ON manual_public_incidents(page_id,published_at,updated_at DESC);
ALTER TABLE public_updates ADD COLUMN manual_incident_id TEXT REFERENCES manual_public_incidents(id) ON DELETE CASCADE;
CREATE INDEX manual_incident_updates ON public_updates(manual_incident_id,created_at);
CREATE TRIGGER manual_incident_create AFTER INSERT ON manual_public_incidents BEGIN
 INSERT INTO public_updates(id,page_id,title,body,phase,created_at,manual_incident_id)
 VALUES(NEW.last_update_id,NEW.page_id,NEW.title,NEW.body,NEW.phase,NEW.updated_at,NEW.id);
 INSERT INTO status_mail(id,subscriber_id,update_id,kind,due_at)
 SELECT lower(hex(randomblob(16))),s.id,NEW.last_update_id,'update',NEW.updated_at FROM status_subscribers s
 JOIN status_pages p ON p.id=s.page_id WHERE p.id=NEW.page_id AND p.subscriptions=1 AND NEW.notify=1
 AND s.confirmed_at IS NOT NULL AND s.confirmed_at<=NEW.updated_at;
END;
CREATE TRIGGER manual_incident_advance AFTER UPDATE OF last_update_id ON manual_public_incidents
 WHEN OLD.last_update_id<>NEW.last_update_id BEGIN
 INSERT INTO public_updates(id,page_id,title,body,phase,created_at,manual_incident_id)
 VALUES(NEW.last_update_id,NEW.page_id,NEW.title,NEW.body,NEW.phase,NEW.updated_at,NEW.id);
 INSERT INTO status_mail(id,subscriber_id,update_id,kind,due_at)
 SELECT lower(hex(randomblob(16))),s.id,NEW.last_update_id,'update',NEW.updated_at FROM status_subscribers s
 JOIN status_pages p ON p.id=s.page_id WHERE p.id=NEW.page_id AND p.subscriptions=1 AND NEW.notify=1
 AND s.confirmed_at IS NOT NULL AND s.confirmed_at<=NEW.updated_at;
END;
CREATE TRIGGER manual_incident_mail_revoke AFTER UPDATE OF published_at,subscriptions ON status_pages
 WHEN OLD.published_at IS NOT NEW.published_at OR (OLD.subscriptions=1 AND NEW.subscriptions=0) BEGIN
 DELETE FROM status_mail WHERE state IN ('pending','sending') AND update_id IN
 (SELECT id FROM public_updates WHERE page_id=NEW.id AND manual_incident_id IS NOT NULL);
END;
