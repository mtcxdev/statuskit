-- Reuse the existing confirmation queue type for a purpose-specific recovery message.
ALTER TABLE status_mail ADD COLUMN recovery_requested_at INTEGER CHECK(recovery_requested_at IS NULL OR kind='confirm');
CREATE INDEX status_mail_recovery ON status_mail(subscriber_id,recovery_requested_at) WHERE recovery_requested_at IS NOT NULL;
CREATE TRIGGER status_recovery_limit AFTER INSERT ON status_mail WHEN NEW.recovery_requested_at IS NOT NULL BEGIN
 INSERT INTO status_mail_limits(id,created_at) VALUES(NEW.id,NEW.recovery_requested_at);
END;
CREATE TRIGGER status_recovery_revoke AFTER UPDATE OF published_at,subscriptions ON status_pages
 WHEN OLD.published_at IS NOT NEW.published_at OR (OLD.subscriptions=1 AND NEW.subscriptions=0) BEGIN
 DELETE FROM status_mail WHERE recovery_requested_at IS NOT NULL AND state IN ('pending','sending')
 AND subscriber_id IN (SELECT id FROM status_subscribers WHERE page_id=NEW.id);
END;
