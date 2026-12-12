ALTER TABLE monitors ADD COLUMN next_check_at INTEGER;
ALTER TABLE monitors ADD COLUMN lease_id TEXT;
ALTER TABLE monitors ADD COLUMN lease_until INTEGER;
ALTER TABLE monitors ADD COLUMN heartbeat_hash TEXT;
ALTER TABLE monitors ADD COLUMN heartbeat_at INTEGER;
ALTER TABLE monitors ADD COLUMN keyword TEXT NOT NULL DEFAULT '';
CREATE INDEX monitors_due ON monitors(next_check_at,lease_until) WHERE next_check_at IS NOT NULL;
CREATE UNIQUE INDEX monitors_heartbeat_hash ON monitors(heartbeat_hash) WHERE heartbeat_hash IS NOT NULL;
CREATE TABLE check_results (
 monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
 slot INTEGER NOT NULL,
 checked_at INTEGER NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('up','down','unknown')),
 latency_ms INTEGER,
 code TEXT NOT NULL,
 PRIMARY KEY(monitor_id,slot)
);
CREATE INDEX checks_recent ON check_results(monitor_id,checked_at DESC);
CREATE TRIGGER prune_checks AFTER INSERT ON check_results BEGIN
 DELETE FROM check_results WHERE monitor_id=NEW.monitor_id AND slot <= (
 SELECT slot FROM check_results WHERE monitor_id=NEW.monitor_id ORDER BY slot DESC LIMIT 1 OFFSET 500
 );
END;
