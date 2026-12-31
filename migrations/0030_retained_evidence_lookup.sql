-- A terminal can remain in history long after its opening request left the
-- recent activity list. Look up only that job and its exact successful login.
CREATE INDEX audit_logs_job_events_idx
    ON public.audit_logs ((metadata->>'job_id'), created_at DESC, id DESC)
    WHERE metadata->>'job_id' IS NOT NULL;
CREATE INDEX audit_logs_login_session_idx
    ON public.audit_logs ((metadata->>'operator_session_id'), actor_id, created_at DESC)
    WHERE action = 'operator_auth.login_success';
CREATE INDEX backup_requests_artifact_idx
    ON public.backup_requests (artifact_id, created_at DESC, id DESC)
    WHERE artifact_id IS NOT NULL;
