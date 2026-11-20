-- P3b: when the latest deploy was started (publish or redeploy), for the 15-minute in-progress rule.
ALTER TABLE content_versions ADD COLUMN deploy_started_at INTEGER;
