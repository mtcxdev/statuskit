ALTER TABLE status_mail ADD COLUMN last_code TEXT NOT NULL DEFAULT '' CHECK(length(last_code)<=40);
ALTER TABLE status_mail ADD COLUMN last_attempt_at INTEGER;
CREATE INDEX status_mail_subscriber_state ON status_mail(subscriber_id,state,due_at);
-- Retained records reflect queue state, not mailbox receipt or opens.
CREATE INDEX status_mail_attempt_time ON status_mail(last_attempt_at);
