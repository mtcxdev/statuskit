CREATE TABLE status_pages (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
 theme TEXT NOT NULL DEFAULT 'auto' CHECK(theme IN ('auto','light','dark')),
 layout TEXT NOT NULL DEFAULT 'classic' CHECK(layout IN ('classic','compact')),
 accent TEXT NOT NULL DEFAULT 'green' CHECK(accent IN ('green','blue','violet','neutral')),
 published_at INTEGER, auto_incidents INTEGER NOT NULL DEFAULT 0 CHECK(auto_incidents IN (0,1)),
 created_at INTEGER NOT NULL
);
CREATE INDEX status_pages_project ON status_pages(project_id);
CREATE TRIGGER status_page_limit BEFORE INSERT ON status_pages WHEN
 (SELECT COUNT(*) FROM status_pages WHERE project_id=NEW.project_id)>=10
 BEGIN SELECT RAISE(ABORT,'status_page_limit'); END;
CREATE TABLE status_components (
 id TEXT PRIMARY KEY, page_id TEXT NOT NULL REFERENCES status_pages(id) ON DELETE CASCADE,
 monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
 name TEXT NOT NULL, group_name TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL DEFAULT 0 CHECK(position BETWEEN 0 AND 1000),
 added_at INTEGER NOT NULL, UNIQUE(page_id,monitor_id)
);
CREATE TRIGGER status_component_scope BEFORE INSERT ON status_components WHEN
 NOT EXISTS(SELECT 1 FROM status_pages p JOIN monitors n ON n.project_id=p.project_id WHERE p.id=NEW.page_id AND n.id=NEW.monitor_id)
 BEGIN SELECT RAISE(ABORT,'status_component_scope'); END;
CREATE TRIGGER status_component_limit BEFORE INSERT ON status_components WHEN
 (SELECT COUNT(*) FROM status_components WHERE page_id=NEW.page_id)>=50
 BEGIN SELECT RAISE(ABORT,'status_component_limit'); END;
CREATE INDEX status_components_order ON status_components(page_id,position,id);
