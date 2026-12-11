ALTER TABLE monitors ADD COLUMN mcp_policy TEXT NOT NULL DEFAULT '{"mode":"reachability","required":[],"baseline":null}' CHECK(length(mcp_policy)<=2048);
ALTER TABLE monitors ADD COLUMN mcp_observed TEXT CHECK(mcp_observed IS NULL OR (length(mcp_observed)=64 AND mcp_observed NOT GLOB '*[^0-9a-f]*'));
ALTER TABLE monitors ADD COLUMN mcp_observed_at INTEGER;
