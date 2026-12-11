CREATE TABLE verified_emails (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 email TEXT NOT NULL, verified_at INTEGER NOT NULL
);
CREATE TABLE account_challenges (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 purpose TEXT NOT NULL CHECK(purpose IN ('verify','reset')),
 email TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','sent','failed')),
 attempts INTEGER NOT NULL DEFAULT 0, due_at INTEGER NOT NULL, lease TEXT, lease_until INTEGER,
 UNIQUE(user_id,purpose)
);
CREATE INDEX account_challenge_due ON account_challenges(state,due_at);
CREATE INDEX account_challenge_expiry ON account_challenges(expires_at);
CREATE TABLE account_mail_issuance (id TEXT PRIMARY KEY,created_at INTEGER NOT NULL);
CREATE INDEX account_mail_issuance_time ON account_mail_issuance(created_at);
CREATE TRIGGER account_mail_cap BEFORE INSERT ON account_challenges WHEN
 (SELECT COUNT(*) FROM account_mail_issuance WHERE created_at>NEW.created_at-3600000)>=20
 BEGIN SELECT RAISE(ABORT,'account_mail_limit'); END;
CREATE TRIGGER account_mail_record AFTER INSERT ON account_challenges BEGIN
 INSERT INTO account_mail_issuance VALUES(NEW.id,NEW.created_at);
END;
CREATE TRIGGER account_verify_consume AFTER INSERT ON verified_emails BEGIN
 DELETE FROM account_challenges WHERE user_id=NEW.user_id AND purpose='verify';
END;
CREATE TRIGGER account_password_invalidate AFTER UPDATE OF password_hash ON users WHEN OLD.password_hash<>NEW.password_hash BEGIN
 DELETE FROM account_challenges WHERE user_id=NEW.id;
END;
CREATE TRIGGER account_email_invalidate AFTER UPDATE OF email ON users WHEN OLD.email<>NEW.email BEGIN
 DELETE FROM verified_emails WHERE user_id=NEW.id;
 DELETE FROM account_challenges WHERE user_id=NEW.id;
END;
