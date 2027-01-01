//! Remote tools can read the retained session records under the same grants
//! as the recent lists. Operator identity, sign-in context and audit events
//! belong to the separate, more restricted Activity query.
use super::{read_page, EvidencePage, EvidenceRequest, Scope};
use crate::{
    model_file_transfer::FileTransferSessionView, model_terminal::TerminalSessionView,
    repository::Repository, repository_file_transfers::file_transfer_session_from_row,
    repository_terminal_sessions::terminal_session_from_row, ApiError,
};
use sqlx::QueryBuilder;

impl Repository {
    pub(crate) async fn terminal_history(
        &self,
        request: EvidenceRequest,
        read_fleet: bool,
    ) -> Result<EvidencePage<TerminalSessionView>, ApiError> {
        let mut sql = QueryBuilder::new("WITH access AS NOT MATERIALIZED (SELECT ");
        sql.push_bind(read_fleet).push(r#" AS names), sessions AS (
           SELECT t.session_id,t.client_id,t.job_id,t.state,t.last_status,t.argv,t.cwd,
               t.cols,t.rows,t.idle_timeout_secs,t.flow_window_bytes,t.output_first_seq,
               t.output_next_seq,t.output_retained_first_seq,t.output_retained_bytes,
               t.output_dropped_bytes,t.output_dropped_chunks,t.output_replay_truncated,
               t.last_input_seq,t.close_reason,t.last_event,t.opened_at::text AS opened_at,
               t.observed_at::text AS observed_at,t.observed_at AS observed_stamp,
               COALESCE(t.opened_at,t.observed_at) AS opened_stamp,
               a.names, CASE WHEN a.names THEN c.display_name END AS display_name,
               (SELECT string_agg(arg,' ' ORDER BY n) FROM jsonb_array_elements_text(t.argv) WITH ORDINALITY p(arg,n)) AS program
           FROM terminal_sessions t
           JOIN visible_clients c ON c.id=t.client_id CROSS JOIN access a
        ), records AS NOT MATERIALIZED (
           SELECT sessions.*,
               concat_ws(' ',client_id,display_name,session_id,job_id,state,program,cwd,close_reason,last_status) AS search_text
           FROM sessions
        )"#);
        read_page(
            self,
            Scope::TerminalHistory,
            sql,
            request,
            terminal_session_from_row,
        )
        .await
    }

    pub(crate) async fn transfer_history(
        &self,
        request: EvidenceRequest,
        read_fleet: bool,
    ) -> Result<EvidencePage<FileTransferSessionView>, ApiError> {
        let mut sql = QueryBuilder::new("WITH access AS NOT MATERIALIZED (SELECT ");
        sql.push_bind(read_fleet).push(
            r#" AS names), records AS NOT MATERIALIZED (
           SELECT a.names,f.session_id,f.client_id,f.direction,f.status,f.status AS state,f.path,
               reverse(split_part(reverse(f.path),'/',1)) AS name,
               f.size_bytes,f.progress_bytes,f.progress_ratio,f.sha256_hex,f.chunk_size_bytes,
               f.last_chunk_size_bytes,f.last_chunk_sha256_hex,f.rate_limit_kbps,f.resumed,
               f.last_event,f.last_job_id,f.last_command_type,f.last_seq,
               f.observed_at::text AS observed_at,f.observed_at AS observed_stamp,
               f.handoff_available,f.handoff_object_key,f.handoff_download_path,
               concat_ws(' ',f.client_id,CASE WHEN a.names THEN c.display_name END,f.session_id,
                   f.last_job_id,f.direction,f.status,f.path,f.sha256_hex) AS search_text
           FROM file_transfer_sessions f
           LEFT JOIN visible_clients c ON c.id=f.client_id CROSS JOIN access a
           WHERE NOT starts_with(f.path,'/tmp/vpsman-restore-')
        )"#,
        );
        let mut page = read_page(
            self,
            Scope::Transfer,
            sql,
            request,
            file_transfer_session_from_row,
        )
        .await?;
        // A completed transfer can outlive its retained output. Recheck the
        // handoff for just the requested page before offering a download.
        self.annotate_file_transfer_handoff_evidence(&mut page.rows)
            .await
            .map_err(ApiError::internal_mapper(
                "file_transfer_handoff_evidence_load_failed",
                "File-transfer handoff evidence could not be loaded.",
            ))?;
        Ok(page)
    }
}
