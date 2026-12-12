ALTER TABLE monitors ADD COLUMN dns_policy TEXT NOT NULL DEFAULT '{"type":"A","expected":[],"match":"all","require_ad":false}' CHECK(length(dns_policy)<=6000);
