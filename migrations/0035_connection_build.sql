-- The installed agent can change after a connection closes. Preserve what
-- the session actually reported. Leave earlier, unknown versions unset.
ALTER TABLE public.gateway_sessions
    ADD COLUMN agent_version text,
    ADD COLUMN internal_build_number bigint;

-- The team list asks each operator's last sign-in, however long ago.
CREATE INDEX audit_logs_operator_login_idx
    ON public.audit_logs (actor_id, created_at DESC, id DESC)
    WHERE action = 'operator_auth.login_success';
