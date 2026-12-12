-- NULL is all current and future components; [] is page-wide updates only.
ALTER TABLE status_subscribers ADD COLUMN component_preferences TEXT
 CHECK(component_preferences IS NULL OR (json_valid(component_preferences) AND json_type(component_preferences)='array' AND json_array_length(component_preferences)<=50));
-- Immutable component reference: removal must not convert targeted mail to a broadcast.
ALTER TABLE public_updates ADD COLUMN target_component_id TEXT;
UPDATE public_updates SET target_component_id=(SELECT e.component_id FROM status_incident_events e WHERE e.id=public_updates.id) WHERE automatic=1;
UPDATE public_updates SET target_component_id=(SELECT COALESCE(i.component_id,'') FROM manual_public_incidents i WHERE i.id=public_updates.manual_incident_id AND i.component_name<>'') WHERE manual_incident_id IS NOT NULL;
CREATE TRIGGER subscriber_preference_revoke AFTER UPDATE OF component_preferences ON status_subscribers
 WHEN OLD.component_preferences IS NOT NEW.component_preferences AND NEW.component_preferences IS NOT NULL BEGIN
 DELETE FROM status_mail WHERE subscriber_id=NEW.id AND state IN ('pending','sending') AND update_id IN
 (SELECT x.id FROM public_updates x WHERE x.page_id=NEW.page_id AND x.target_component_id IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM json_each(NEW.component_preferences) j WHERE j.value=x.target_component_id));
END;
CREATE TRIGGER targeted_component_revoke AFTER DELETE ON status_components BEGIN
 DELETE FROM status_mail WHERE state IN ('pending','sending') AND update_id IN
 (SELECT id FROM public_updates WHERE page_id=OLD.page_id AND target_component_id=OLD.id);
END;
DROP TRIGGER manual_incident_create;
DROP TRIGGER manual_incident_advance;
CREATE TRIGGER manual_incident_create AFTER INSERT ON manual_public_incidents BEGIN
 INSERT INTO public_updates(id,page_id,title,body,phase,created_at,manual_incident_id,target_component_id)
 VALUES(NEW.last_update_id,NEW.page_id,NEW.title,NEW.body,NEW.phase,NEW.updated_at,NEW.id,CASE WHEN NEW.component_name='' THEN NULL ELSE COALESCE(NEW.component_id,'') END);
 INSERT INTO status_mail(id,subscriber_id,update_id,kind,due_at)
 SELECT lower(hex(randomblob(16))),s.id,NEW.last_update_id,'update',NEW.updated_at FROM status_subscribers s
 JOIN status_pages p ON p.id=s.page_id WHERE p.id=NEW.page_id AND p.subscriptions=1 AND NEW.notify=1
 AND s.confirmed_at IS NOT NULL AND s.confirmed_at<=NEW.updated_at
 AND (NEW.component_name='' OR (NEW.component_id IS NOT NULL AND EXISTS(SELECT 1 FROM status_components c WHERE c.id=NEW.component_id AND c.page_id=p.id)
 AND (s.component_preferences IS NULL OR EXISTS(SELECT 1 FROM json_each(s.component_preferences) j WHERE j.value=NEW.component_id))));
END;
CREATE TRIGGER manual_incident_advance AFTER UPDATE OF last_update_id ON manual_public_incidents
 WHEN OLD.last_update_id<>NEW.last_update_id BEGIN
 INSERT INTO public_updates(id,page_id,title,body,phase,created_at,manual_incident_id,target_component_id)
 VALUES(NEW.last_update_id,NEW.page_id,NEW.title,NEW.body,NEW.phase,NEW.updated_at,NEW.id,CASE WHEN NEW.component_name='' THEN NULL ELSE COALESCE(NEW.component_id,'') END);
 INSERT INTO status_mail(id,subscriber_id,update_id,kind,due_at)
 SELECT lower(hex(randomblob(16))),s.id,NEW.last_update_id,'update',NEW.updated_at FROM status_subscribers s
 JOIN status_pages p ON p.id=s.page_id WHERE p.id=NEW.page_id AND p.subscriptions=1 AND NEW.notify=1
 AND s.confirmed_at IS NOT NULL AND s.confirmed_at<=NEW.updated_at
 AND (NEW.component_name='' OR (NEW.component_id IS NOT NULL AND EXISTS(SELECT 1 FROM status_components c WHERE c.id=NEW.component_id AND c.page_id=p.id)
 AND (s.component_preferences IS NULL OR EXISTS(SELECT 1 FROM json_each(s.component_preferences) j WHERE j.value=NEW.component_id))));
END;
