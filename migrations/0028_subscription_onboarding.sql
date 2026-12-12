ALTER TABLE status_subscribers ADD COLUMN last_confirmation_resend_at INTEGER;
ALTER TABLE status_mail ADD COLUMN confirmation_requested_at INTEGER CHECK(confirmation_requested_at IS NULL OR (kind='confirm' AND recovery_requested_at IS NULL));
CREATE INDEX status_mail_confirmation_resend ON status_mail(subscriber_id,confirmation_requested_at) WHERE confirmation_requested_at IS NOT NULL;
CREATE TRIGGER status_confirmation_resend_limit AFTER INSERT ON status_mail WHEN NEW.confirmation_requested_at IS NOT NULL BEGIN
 INSERT INTO status_mail_limits(id,created_at) VALUES(NEW.id,NEW.confirmation_requested_at);
 UPDATE status_subscribers SET last_confirmation_resend_at=NEW.confirmation_requested_at WHERE id=NEW.subscriber_id;
END;
CREATE TRIGGER status_confirmation_resend_revoke AFTER UPDATE OF published_at,subscriptions ON status_pages
 WHEN OLD.published_at IS NOT NEW.published_at OR (OLD.subscriptions=1 AND NEW.subscriptions=0) BEGIN
 DELETE FROM status_mail WHERE confirmation_requested_at IS NOT NULL AND state IN ('pending','sending')
 AND subscriber_id IN (SELECT id FROM status_subscribers WHERE page_id=NEW.id);
END;
CREATE TRIGGER status_confirmation_resend_confirmed AFTER UPDATE OF confirmed_at ON status_subscribers
 WHEN OLD.confirmed_at IS NULL AND NEW.confirmed_at IS NOT NULL BEGIN
 DELETE FROM status_mail WHERE confirmation_requested_at IS NOT NULL AND subscriber_id=NEW.id AND state IN ('pending','sending');
END;
