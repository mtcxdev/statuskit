-- A single upstream edge per monitor; paths are bounded by the existing 100-monitor project cap.
CREATE INDEX monitors_dependency ON monitors(depends_on);
CREATE TRIGGER monitor_dependency_insert BEFORE INSERT ON monitors
 WHEN NEW.depends_on IS NOT NULL BEGIN
 SELECT RAISE(ABORT,'invalid_dependency') WHERE NEW.depends_on=NEW.id OR NOT EXISTS(SELECT 1 FROM monitors p WHERE p.id=NEW.depends_on AND p.project_id=NEW.project_id AND p.workspace_id=NEW.workspace_id)
 OR EXISTS(WITH RECURSIVE ancestors(id,depends_on) AS (SELECT p.id,p.depends_on FROM monitors p WHERE p.id=NEW.depends_on UNION SELECT p.id,p.depends_on FROM monitors p JOIN ancestors a ON p.id=a.depends_on) SELECT 1 FROM ancestors WHERE id=NEW.id);
END;
CREATE TRIGGER monitor_dependency_update BEFORE UPDATE OF depends_on,workspace_id,project_id ON monitors
 WHEN NEW.depends_on IS NOT NULL BEGIN
 SELECT RAISE(ABORT,'invalid_dependency') WHERE NEW.depends_on=NEW.id OR NOT EXISTS(SELECT 1 FROM monitors p WHERE p.id=NEW.depends_on AND p.project_id=NEW.project_id AND p.workspace_id=NEW.workspace_id)
 OR EXISTS(WITH RECURSIVE ancestors(id,depends_on) AS (SELECT p.id,p.depends_on FROM monitors p WHERE p.id=NEW.depends_on UNION SELECT p.id,p.depends_on FROM monitors p JOIN ancestors a ON p.id=a.depends_on) SELECT 1 FROM ancestors WHERE id=NEW.id);
END;
-- Moving a referenced parent would otherwise invalidate its children's scope.
CREATE TRIGGER monitor_dependency_scope BEFORE UPDATE OF workspace_id,project_id ON monitors
 WHEN (OLD.workspace_id IS NOT NEW.workspace_id OR OLD.project_id IS NOT NEW.project_id)
 AND EXISTS(SELECT 1 FROM monitors child WHERE child.depends_on=OLD.id)
 BEGIN SELECT RAISE(ABORT,'invalid_dependency'); END;
DROP TRIGGER observe_incidents;
CREATE TRIGGER observe_incidents AFTER INSERT ON check_results BEGIN
 UPDATE monitors SET
 down_streak=CASE WHEN (NEW.status='down' OR (NEW.status='up' AND NEW.code='slow_response')) AND NOT EXISTS(SELECT 1 FROM maintenance_windows WHERE monitor_id=NEW.monitor_id AND starts_at<=NEW.checked_at AND COALESCE(repeat_until,ends_at)>NEW.checked_at AND (repeat_days=0 OR (NEW.checked_at-starts_at)%(repeat_days*86400000)<ends_at-starts_at))
 AND NOT EXISTS(WITH RECURSIVE ancestors(id,depends_on,state) AS (SELECT p.id,p.depends_on,p.state FROM monitors p WHERE p.id=monitors.depends_on AND p.project_id=monitors.project_id AND p.workspace_id=monitors.workspace_id UNION SELECT p.id,p.depends_on,p.state FROM monitors p JOIN ancestors a ON p.id=a.depends_on WHERE p.project_id=monitors.project_id AND p.workspace_id=monitors.workspace_id) SELECT 1 FROM ancestors WHERE state<>'up') THEN MIN(10,down_streak+1) ELSE 0 END,
 up_streak=CASE WHEN NEW.status='up' AND NEW.code<>'slow_response' THEN MIN(10,up_streak+1) ELSE 0 END
 WHERE id=NEW.monitor_id;
 INSERT INTO incidents(id,monitor_id,opened_at,reason)
 SELECT lower(hex(randomblob(16))),id,NEW.checked_at,NEW.code FROM monitors
 WHERE id=NEW.monitor_id AND down_streak>=failure_threshold AND NOT EXISTS(SELECT 1 FROM incidents WHERE monitor_id=NEW.monitor_id AND resolved_at IS NULL);
 UPDATE incidents SET resolved_at=NEW.checked_at WHERE monitor_id=NEW.monitor_id AND resolved_at IS NULL
 AND EXISTS(SELECT 1 FROM monitors WHERE id=NEW.monitor_id AND up_streak>=recovery_threshold);
END;

