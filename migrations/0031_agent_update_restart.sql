-- A manifest job can pick a different binary on each architecture. Retain the
-- exact file accepted before staging, even if the old process disconnects
-- before its output arrives. Pinned switches carry this value in jobs.operation.
ALTER TABLE public.job_targets ADD COLUMN agent_update_approved_sha256_hex text;
