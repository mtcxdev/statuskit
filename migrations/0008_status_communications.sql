ALTER TABLE status_pages ADD COLUMN subscriptions INTEGER NOT NULL DEFAULT 0 CHECK(subscriptions IN (0,1));
CREATE TABLE public_updates (
 id TEXT PRIMARY KEY, page_id TEXT NOT NULL REFERENCES status_pages(id) ON DELETE CASCADE,
 title TEXT NOT NULL, body TEXT NOT NULL, phase TEXT NOT NULL CHECK(phase IN ('investigating','identified','monitoring','resolved')),
 created_at INTEGER NOT NULL
);
CREATE INDEX public_updates_page ON public_updates(page_id,created_at DESC);
CREATE TABLE status_subscribers (
 id TEXT PRIMARY KEY, page_id TEXT NOT NULL REFERENCES status_pages(id) ON DELETE CASCADE,
 email TEXT NOT NULL, created_at INTEGER NOT NULL, confirmed_at INTEGER,
 UNIQUE(page_id,email)
);
CREATE INDEX status_subscribers_page ON status_subscribers(page_id,confirmed_at);
CREATE TABLE status_mail (
 id TEXT PRIMARY KEY, subscriber_id TEXT NOT NULL REFERENCES status_subscribers(id) ON DELETE CASCADE,
 update_id TEXT REFERENCES public_updates(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('confirm','update')), due_at INTEGER NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','sent','failed')),
 attempts INTEGER NOT NULL DEFAULT 0, lease TEXT, lease_until INTEGER
);
CREATE INDEX status_mail_due ON status_mail(state,due_at);
CREATE TABLE status_mail_limits (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
CREATE INDEX status_mail_limits_time ON status_mail_limits(created_at);
CREATE TRIGGER enqueue_status_confirmation AFTER INSERT ON status_subscribers BEGIN
 INSERT INTO status_mail(id,subscriber_id,kind,due_at) VALUES(lower(hex(randomblob(16))),NEW.id,'confirm',NEW.created_at);
 INSERT INTO status_mail_limits VALUES(NEW.id,NEW.created_at);
END;
