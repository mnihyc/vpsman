-- Earlier manual cleanup kept a referenced archive on disk but also hid it
-- from Restore. Both rows received the same transaction timestamp. Repair
-- only that exact outcome, while the same request still owns the same file.
UPDATE public.server_artifacts a
SET status = 'active', tombstoned_at = NULL
FROM public.server_job_artifact_cleanup_targets t,
     public.backup_artifacts b,
     public.backup_requests r
WHERE a.domain = 'backup_artifact'
  AND a.status = 'tombstoned' AND a.deleted_at IS NULL
  AND t.artifact_id = a.id AND t.domain = a.domain
  AND t.outcome = 'tombstoned' AND t.outcome_reason = 'backup_reference_protected'
  AND t.status_at_review = 'active' AND t.processed_at = a.tombstoned_at
  AND t.object_key = a.object_key AND t.sha256_hex = a.sha256_hex
  AND t.size_bytes = a.size_bytes
  AND b.id = a.backup_artifact_id AND b.client_id = a.client_id
  AND b.object_key = a.object_key AND b.sha256_hex = a.sha256_hex
  AND b.size_bytes = a.size_bytes
  AND r.id = a.backup_request_id AND r.client_id = b.client_id
  AND r.artifact_id = b.id AND r.status = 'artifact_metadata_recorded'
  AND r.artifact_pruned_at IS NULL
  AND NOT EXISTS (
      SELECT 1 FROM public.server_artifact_deletion_intents d
      WHERE d.artifact_id = a.id OR d.object_key = a.object_key
  );
