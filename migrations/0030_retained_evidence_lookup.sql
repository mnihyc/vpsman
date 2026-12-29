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

-- Some older terminal events specify only the server and session. A session
-- is unique on its own server. Never infer ownership from a later event.
CREATE INDEX audit_logs_terminal_pair_idx
    ON public.audit_logs ((metadata->>'client_id'), (metadata->>'terminal_session_id'))
    WHERE action LIKE 'terminal.%' AND metadata->>'job_id' IS NULL;

CREATE VIEW public.job_audit_references AS
    SELECT id, action, metadata->>'job_id' AS job_reference, created_at
      FROM public.audit_logs WHERE metadata->>'job_id' IS NOT NULL
    UNION ALL
    SELECT a.id, a.action, t.job_id::text, a.created_at
      FROM public.audit_logs a
      JOIN public.terminal_sessions t
        ON t.client_id = a.metadata->>'client_id'
       AND t.session_id::text = a.metadata->>'terminal_session_id'
     WHERE a.action LIKE 'terminal.%' AND a.metadata->>'job_id' IS NULL;
