CREATE TABLE check_hourly (
 monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
 hour INTEGER NOT NULL,
 up_count INTEGER NOT NULL, down_count INTEGER NOT NULL, unknown_count INTEGER NOT NULL,
 latency_sum INTEGER NOT NULL, latency_count INTEGER NOT NULL,
 PRIMARY KEY(monitor_id,hour)
);
INSERT INTO check_hourly SELECT monitor_id,CAST(checked_at/3600000 AS INTEGER)*3600000,
 SUM(status='up'),SUM(status='down'),SUM(status='unknown'),
 COALESCE(SUM(CASE WHEN status='up' THEN latency_ms END),0),
 SUM(CASE WHEN status='up' AND latency_ms IS NOT NULL THEN 1 ELSE 0 END)
 FROM check_results GROUP BY monitor_id,CAST(checked_at/3600000 AS INTEGER)*3600000;
CREATE TRIGGER rollup_checks AFTER INSERT ON check_results BEGIN
 INSERT INTO check_hourly VALUES (NEW.monitor_id,CAST(NEW.checked_at/3600000 AS INTEGER)*3600000,
 NEW.status='up',NEW.status='down',NEW.status='unknown',
 CASE WHEN NEW.status='up' THEN COALESCE(NEW.latency_ms,0) ELSE 0 END,
 CASE WHEN NEW.status='up' AND NEW.latency_ms IS NOT NULL THEN 1 ELSE 0 END)
 ON CONFLICT(monitor_id,hour) DO UPDATE SET up_count=up_count+excluded.up_count,down_count=down_count+excluded.down_count,unknown_count=unknown_count+excluded.unknown_count,latency_sum=latency_sum+excluded.latency_sum,latency_count=latency_count+excluded.latency_count;
 DELETE FROM check_hourly WHERE monitor_id=NEW.monitor_id AND hour<CAST(NEW.checked_at/3600000 AS INTEGER)*3600000-365*86400000;
END;
ALTER TABLE check_results ADD COLUMN regions TEXT NOT NULL DEFAULT '[]';
