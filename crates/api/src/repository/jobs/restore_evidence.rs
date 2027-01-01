//! A restore history row belongs to one target, including an unsuccessful
//! test that never produced a report. Read only the small final status for
//! displayed rows. File manifests and command output belong to the detail.
use super::{read_page, unavailable, EvidencePage, EvidenceRequest, Scope};
use crate::{repository::Repository, ApiError};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, QueryBuilder, Row};
use uuid::Uuid;

#[derive(Debug, Serialize)]
pub(crate) struct RestoreEvidence {
    pub(crate) job_id: Uuid,
    pub(crate) client_id: String,
    pub(crate) name: String,
    pub(crate) created_at: String,
    pub(crate) kind: String,
    pub(crate) status: String,
    pub(crate) message: Option<String>,
    pub(crate) exit_code: Option<i32>,
    pub(crate) backup_id: Option<String>,
    pub(crate) source_restore_job_id: Option<String>,
    pub(crate) report: Option<RestoreCounts>,
}

#[derive(Debug, Serialize)]
pub(crate) struct RestoreCounts {
    pub(crate) files: u32,
    pub(crate) failed: u32,
    pub(crate) command_failed: bool,
}

#[derive(Deserialize)]
struct Report {
    r#type: String,
    status: String,
    matched_count: Option<u32>,
    restored_count: Option<u32>,
    rolled_back_count: Option<u32>,
    failed_count: Option<u32>,
}

fn read_counts(kind: &str, data: &[u8]) -> Option<RestoreCounts> {
    let report: Report = serde_json::from_slice(data).ok()?;
    let (files, failed) = match (kind, report.r#type.as_str(), report.status.as_str()) {
        ("test", "restore", "rehearsed") => (report.matched_count?, 0),
        ("restore", "restore", "restored" | "post_restore_failed") => (report.restored_count?, 0),
        ("undo", "restore_rollback", "completed" | "partial_failure") => {
            (report.rolled_back_count?, report.failed_count?)
        }
        _ => return None,
    };
    Some(RestoreCounts {
        files,
        failed,
        command_failed: report.status == "post_restore_failed",
    })
}

async fn add_counts(pool: &PgPool, rows: &mut [RestoreEvidence]) -> Result<(), sqlx::Error> {
    let (jobs, clients): (Vec<_>, Vec<_>) = rows
        .iter()
        .map(|row| (row.job_id, row.client_id.as_str()))
        .unzip();
    let reports = sqlx::query(
        "SELECT position, result.data
         FROM unnest($1::uuid[], $2::text[]) WITH ORDINALITY AS target(job_id,client_id,position)
         CROSS JOIN LATERAL (
           SELECT data FROM job_outputs
           WHERE job_id=target.job_id AND client_id=target.client_id
             AND stream='status' AND done AND storage='inline'
             AND octet_length(data) <= $3
           ORDER BY seq DESC LIMIT 1
         ) AS result",
    )
    .bind(jobs)
    .bind(clients)
    .bind(vpsman_common::STATUS_OUTPUT_MAX_BYTES as i32)
    .fetch_all(pool)
    .await?;
    for report in reports {
        let index = report.try_get::<i64, _>("position")? as usize - 1;
        let row = &mut rows[index];
        row.report = read_counts(&row.kind, report.try_get("data")?);
    }
    Ok(())
}

impl Repository {
    pub(crate) async fn restore_history(
        &self,
        request: EvidenceRequest,
        read_outputs: bool,
    ) -> Result<EvidencePage<RestoreEvidence>, ApiError> {
        // The index on the job type holds it folded. Restores are few, and
        // this list is read again and again while one of them runs.
        let sql = QueryBuilder::new(
            r#"
        WITH operations AS (
            SELECT j.id, j.created_at, j.created_at::text AS created_text,
                t.client_id, COALESCE(c.display_name,t.client_id) AS name,
                t.status AS state, t.exit_code, t.message,
                j.operation->>'source_backup_request_id' AS backup_id,
                j.operation->>'source_restore_job_id' AS source_restore_job_id,
                CASE WHEN j.command_type IN ('restore_rollback','scheduled_restore_rollback') THEN 'undo'
                     WHEN j.operation->>'dry_run'='true' THEN 'test' ELSE 'restore' END AS kind
            FROM jobs j JOIN job_targets t ON t.job_id=j.id
            LEFT JOIN clients c ON c.id=t.client_id
            WHERE lower(j.command_type) IN ('restore','restore_rollback','scheduled_restore','scheduled_restore_rollback')
        ), records AS NOT MATERIALIZED (
            SELECT operations.*,concat_ws(' ',id,name,client_id,kind,state,
                replace(state,'_',' '),message,backup_id,source_restore_job_id) AS search_text
            FROM operations
        )"#,
        );
        let mut page = read_page(self, Scope::Restore, sql, request, |row| {
            Ok(RestoreEvidence {
                job_id: row.try_get("id")?,
                name: row.try_get("name")?,
                client_id: row.try_get("client_id")?,
                created_at: row.try_get("created_text")?,
                kind: row.try_get("kind")?,
                status: row.try_get("state")?,
                message: row.try_get("message")?,
                exit_code: row.try_get("exit_code")?,
                backup_id: row.try_get("backup_id")?,
                source_restore_job_id: row.try_get("source_restore_job_id")?,
                report: None,
            })
        })
        .await?;
        if read_outputs && !page.rows.is_empty() {
            let Self::Postgres(pool) = self;
            add_counts(pool, &mut page.rows)
                .await
                .map_err(unavailable)?;
        }
        Ok(page)
    }
}
