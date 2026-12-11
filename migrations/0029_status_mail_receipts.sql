ALTER TABLE status_mail ADD COLUMN provider_email_id TEXT;
ALTER TABLE status_mail ADD COLUMN receipt_state TEXT NOT NULL DEFAULT '' CHECK(receipt_state IN ('','delayed','delivered','failed','bounced','hard_bounced','suppressed','complained'));
ALTER TABLE status_mail ADD COLUMN receipt_at INTEGER;
CREATE UNIQUE INDEX status_mail_provider_id ON status_mail(provider_email_id) WHERE provider_email_id IS NOT NULL;
ALTER TABLE status_subscribers ADD COLUMN suppressed_at INTEGER;
ALTER TABLE status_subscribers ADD COLUMN suppression_reason TEXT NOT NULL DEFAULT '' CHECK(suppression_reason IN ('','hard_bounced','suppressed','complained'));
CREATE TRIGGER status_suppress_recipient AFTER UPDATE OF suppressed_at ON status_subscribers
 WHEN OLD.suppressed_at IS NULL AND NEW.suppressed_at IS NOT NULL BEGIN
 UPDATE status_mail SET state='failed',last_code='recipient_suppressed',lease=NULL,lease_until=NULL
 WHERE subscriber_id=NEW.id AND state IN ('pending','sending');
END;
-- Manual incident fanout is also guarded; avoid generating jobs for suppressed subscribers.
DROP TRIGGER manual_incident_create;
DROP TRIGGER manual_incident_advance;
CREATE TRIGGER manual_incident_create AFTER INSERT ON manual_public_incidents BEGIN
 INSERT INTO public_updates(id,page_id,title,body,phase,created_at,manual_incident_id,target_component_id)
 VALUES(NEW.last_update_id,NEW.page_id,NEW.title,NEW.body,NEW.phase,NEW.updated_at,NEW.id,CASE WHEN NEW.component_name='' THEN NULL ELSE COALESCE(NEW.component_id,'') END);
 INSERT INTO status_mail(id,subscriber_id,update_id,kind,due_at)
 SELECT lower(hex(randomblob(16))),s.id,NEW.last_update_id,'update',NEW.updated_at FROM status_subscribers s
 JOIN status_pages p ON p.id=s.page_id WHERE p.id=NEW.page_id AND p.subscriptions=1 AND NEW.notify=1
 AND s.suppressed_at IS NULL AND s.confirmed_at IS NOT NULL AND s.confirmed_at<=NEW.updated_at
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
 AND s.suppressed_at IS NULL AND s.confirmed_at IS NOT NULL AND s.confirmed_at<=NEW.updated_at
 AND (NEW.component_name='' OR (NEW.component_id IS NOT NULL AND EXISTS(SELECT 1 FROM status_components c WHERE c.id=NEW.component_id AND c.page_id=p.id)
 AND (s.component_preferences IS NULL OR EXISTS(SELECT 1 FROM json_each(s.component_preferences) j WHERE j.value=NEW.component_id))));
END;
CREATE TRIGGER status_receipt_suppress AFTER UPDATE OF receipt_state ON status_mail
 WHEN NEW.receipt_state IN ('hard_bounced','suppressed','complained') AND OLD.receipt_state<>NEW.receipt_state BEGIN
 UPDATE status_subscribers SET suppressed_at=COALESCE(suppressed_at,NEW.receipt_at),suppression_reason=CASE WHEN suppression_reason='complained' THEN suppression_reason ELSE NEW.receipt_state END WHERE id=NEW.subscriber_id;
END;
