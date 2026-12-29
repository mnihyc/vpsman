-- A request with no file can be awaiting upload, incomplete, or pruned.
-- Earlier cleanups cannot reliably be distinguished from the first two
-- cases, so leave those records unknown. A replacement clears this receipt.
ALTER TABLE public.backup_requests
    ADD COLUMN artifact_pruned_at timestamptz,
    -- The file can be rebuilt from another explicitly chosen job. Keep
    -- this provenance after that job expires, independently of the order.
    ADD COLUMN artifact_output_job_id uuid,
    ADD COLUMN artifact_output_at timestamptz;
