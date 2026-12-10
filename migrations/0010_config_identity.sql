ALTER TABLE monitors ADD COLUMN config_key TEXT;
UPDATE monitors SET config_key='monitor-'||id;
CREATE UNIQUE INDEX monitor_config_identity ON monitors(project_id,config_key);
CREATE TRIGGER monitor_default_config_key AFTER INSERT ON monitors WHEN NEW.config_key IS NULL BEGIN
 UPDATE monitors SET config_key='monitor-'||NEW.id WHERE id=NEW.id;
END;
