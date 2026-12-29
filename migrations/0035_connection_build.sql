-- The installed agent can change after a connection closes. Preserve what
-- the session actually reported. Leave earlier, unknown versions unset.
ALTER TABLE public.gateway_sessions
    ADD COLUMN agent_version text,
    ADD COLUMN internal_build_number bigint;

-- Current rosters page by ID without walking years of expired records.
CREATE INDEX gateway_sessions_active_id_idx ON public.gateway_sessions (id)
    WHERE status = 'active';
CREATE INDEX operator_sessions_open_id_idx ON public.operator_sessions (id)
    WHERE revoked_at IS NULL;
CREATE INDEX audit_logs_operator_login_idx
    ON public.audit_logs (actor_id, created_at DESC, id DESC)
    WHERE action = 'operator_auth.login_success';
