ALTER TABLE maintenance_windows ADD COLUMN repeat_days INTEGER NOT NULL DEFAULT 0 CHECK(repeat_days IN (0,1,7));
ALTER TABLE maintenance_windows ADD COLUMN repeat_until INTEGER CHECK((repeat_days=0 AND repeat_until IS NULL) OR (repeat_days IN (1,7) AND repeat_until IS NOT NULL AND ends_at-starts_at<=repeat_days*86400000 AND repeat_until>=ends_at AND repeat_until-starts_at<=365*86400000 AND (repeat_until-ends_at)%(repeat_days*86400000)=0));
DROP TRIGGER observe_incidents;
CREATE TRIGGER observe_incidents AFTER INSERT ON check_results BEGIN
 UPDATE monitors SET
 down_streak=CASE WHEN (NEW.status='down' OR (NEW.status='up' AND NEW.code='slow_response')) AND NOT EXISTS(SELECT 1 FROM maintenance_windows WHERE monitor_id=NEW.monitor_id AND starts_at<=NEW.checked_at AND COALESCE(repeat_until,ends_at)>NEW.checked_at AND (repeat_days=0 OR (NEW.checked_at-starts_at)%(repeat_days*86400000)<ends_at-starts_at))
 AND NOT EXISTS(SELECT 1 FROM monitors parent WHERE parent.id=monitors.depends_on AND parent.state<>'up') THEN MIN(10,down_streak+1) ELSE 0 END,
 up_streak=CASE WHEN NEW.status='up' AND NEW.code<>'slow_response' THEN MIN(10,up_streak+1) ELSE 0 END
 WHERE id=NEW.monitor_id;
 INSERT INTO incidents(id,monitor_id,opened_at,reason)
 SELECT lower(hex(randomblob(16))),id,NEW.checked_at,NEW.code FROM monitors
 WHERE id=NEW.monitor_id AND down_streak>=failure_threshold AND NOT EXISTS(SELECT 1 FROM incidents WHERE monitor_id=NEW.monitor_id AND resolved_at IS NULL);
 UPDATE incidents SET resolved_at=NEW.checked_at WHERE monitor_id=NEW.monitor_id AND resolved_at IS NULL
 AND EXISTS(SELECT 1 FROM monitors WHERE id=NEW.monitor_id AND up_streak>=recovery_threshold);
END;

