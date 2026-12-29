-- Match the latest usable archive per server, including explicit recovery
-- from a job taken at a different time. The existing index on request time
-- remains the order for the most recent attempt.
CREATE INDEX backup_requests_recovery_point_idx
    ON public.backup_requests (client_id, (COALESCE(artifact_output_at, created_at)) DESC, id DESC)
    WHERE status='artifact_metadata_recorded' AND artifact_id IS NOT NULL;
