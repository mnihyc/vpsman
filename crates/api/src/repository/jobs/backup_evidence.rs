//! Read backup orders and their attached file in one snapshot. Ordering
//! separate recent lists can lose the file of an older backup recovered today.
use super::{invalid, read_page, unavailable, EvidencePage, EvidenceRequest, Scope};
use crate::{
    model::{BackupArtifactView, BackupRequestView},
    repository::Repository,
    util::exact_client_ids,
    ApiError,
};
use serde::{Deserialize, Serialize};
use sqlx::{postgres::PgRow, types::Json, QueryBuilder, Row};

#[derive(Serialize, Debug)]
pub(crate) struct BackupEvidence {
    pub(crate) backup: Option<BackupRequestView>,
    pub(crate) artifact: Option<BackupArtifactView>,
    pub(crate) target_status: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BackupCoverageRequest {
    pub(crate) client_ids: Vec<String>,
}

#[derive(Serialize, Debug)]
pub(crate) struct BackupSummary {
    pub(crate) total: i64,
    pub(crate) failed: i64,
    pub(crate) stopped: i64,
    pub(crate) missing: i64,
    pub(crate) stored_bytes: i64,
}

#[derive(Serialize)]
pub(crate) struct BackupHistoryPage {
    #[serde(flatten)]
    pub(crate) page: EvidencePage<BackupEvidence>,
    pub(crate) summary: Option<BackupSummary>,
}

// Project only the typed public models. In particular no object-store
// credentials, job payloads, or unrelated fields added to a table are sent.
const PAIR: &str = r#"
    to_jsonb(b) AS backup,
    CASE WHEN a.id IS NOT NULL THEN to_jsonb(a) || jsonb_build_object(
        'status', COALESCE(f.status, 'missing'),
        'content_available', COALESCE(f.status='active', false)
    ) END AS artifact
"#;

fn pair(row: PgRow) -> Result<BackupEvidence, sqlx::Error> {
    Ok(BackupEvidence {
        backup: row
            .try_get::<Option<Json<BackupRequestView>>, _>("backup")?
            .map(|v| v.0),
        artifact: row
            .try_get::<Option<Json<BackupArtifactView>>, _>("artifact")?
            .map(|v| v.0),
        target_status: row.try_get("target_status")?,
    })
}

impl Repository {
    pub(crate) async fn backup_coverage(
        &self,
        client_ids: Vec<String>,
    ) -> Result<Vec<BackupEvidence>, ApiError> {
        let ids = exact_client_ids(client_ids).map_err(invalid)?;
        if ids.is_empty() {
            return Ok(Vec::new());
        }
        let Self::Postgres(pool) = self;
        // A quiet server must not disappear behind jobs on busy servers. One
        // indexed lookup finds its newest attempt, another finds the newest
        // usable copy. The two can be the same request.
        let sql = format!(
            r#"
            WITH selected AS (
                SELECT candidate.id
                FROM unnest($1::text[]) AS owner(client_id)
                CROSS JOIN LATERAL (
                    (SELECT id FROM backup_requests
                     WHERE client_id=owner.client_id
                     ORDER BY created_at DESC, id DESC LIMIT 1)
                    UNION
                    (SELECT r.id FROM backup_requests r
                     JOIN backup_artifacts file ON file.id=r.artifact_id AND file.client_id=r.client_id
                     JOIN server_artifacts stored ON stored.object_key=file.object_key AND stored.status='active'
                     WHERE r.client_id=owner.client_id AND r.status='artifact_metadata_recorded' AND r.artifact_id IS NOT NULL
                     ORDER BY COALESCE(r.artifact_output_at,r.created_at) DESC, r.id DESC LIMIT 1)
                ) candidate
            )
            SELECT {PAIR}, NULL::text AS target_status
            FROM selected JOIN backup_requests b ON b.id=selected.id
            LEFT JOIN backup_artifacts a ON a.id=b.artifact_id AND b.client_id=a.client_id
            LEFT JOIN server_artifacts f ON f.object_key=a.object_key
            ORDER BY b.created_at DESC, b.id DESC
        "#
        );
        sqlx::query(&sql)
            .bind(ids)
            .fetch_all(pool)
            .await
            .map_err(unavailable)?
            .into_iter()
            .map(pair)
            .collect::<Result<_, _>>()
            .map_err(unavailable)
    }

    pub(crate) async fn backup_history(
        &self,
        mut request: EvidenceRequest,
        read_fleet: bool,
        read_schedules: bool,
    ) -> Result<BackupHistoryPage, ApiError> {
        // Scope the totals before applying the table's search and state tab.
        // Never filter out a backup because a later transfer changed its rank.
        let ids = request
            .client_ids
            .take()
            .map(exact_client_ids)
            .transpose()
            .map_err(invalid)?;
        let mut sql = QueryBuilder::new("WITH access AS (SELECT ");
        sql.push_bind(ids).push("::text[] AS ids, ")
            .push_bind(read_fleet).push(" AS fleet, ")
            .push_bind(read_schedules).push(" AS schedules), inventory AS (SELECT ")
            .push(PAIR).push(r#",
            COALESCE(b.id,a.id) AS id, a.id AS file_id,
            COALESCE(b.client_id,a.client_id) AS client_id,
            COALESCE(c.display_name,b.client_id,a.client_id) AS name,
            COALESCE(b.artifact_output_at,b.created_at,a.created_at) AS made,
            b.source_schedule_id AS plan_id, b.source_job_id AS job_id,
            b.artifact_output_job_id AS file_job_id, b.note, t.status AS target_status,
            a.size_bytes,a.object_key,a.sha256_hex,
            CASE WHEN b.id IS NULL THEN NULL
                 WHEN b.source_schedule_id IS NULL THEN 'By hand'
                 ELSE COALESCE(s.name,'Scheduled') END AS origin,
            concat_ws(' ',array_to_string(b.paths,' '), CASE WHEN b.include_config THEN 'Agent settings' END) AS contents,
            CASE WHEN b.id IS NULL THEN 'file_only'
                 WHEN b.status='artifact_metadata_recorded'
                    THEN CASE WHEN f.status='active' THEN 'ready' ELSE 'file_missing' END
                 WHEN b.status='execution_failed' THEN 'failed'
                 WHEN b.status='execution_canceled' THEN 'stopped'
                 WHEN b.artifact_pruned_at IS NOT NULL THEN 'cleaned_up'
                 WHEN t.status IN ('queued','dispatching','running') THEN 'running'
                 WHEN t.status IN ('canceled','skipped') THEN 'stopped'
                 WHEN t.status IS NOT NULL AND t.status<>'completed' THEN 'failed'
                 ELSE 'no_file' END AS state,
            CASE WHEN f.status='active' THEN a.size_bytes ELSE 0 END AS stored_bytes
            FROM backup_requests b
            FULL JOIN backup_artifacts a ON a.id=b.artifact_id AND a.client_id=b.client_id
            CROSS JOIN access
            LEFT JOIN server_artifacts f ON f.object_key=a.object_key
            LEFT JOIN clients c ON access.fleet AND c.id=COALESCE(b.client_id,a.client_id)
            LEFT JOIN job_targets t ON access.fleet AND t.job_id=b.source_job_id AND t.client_id=b.client_id
                AND b.status='requested_metadata_only' AND b.artifact_pruned_at IS NULL
            LEFT JOIN schedules s ON s.id=b.source_schedule_id AND s.deleted_at IS NULL
                AND (access.schedules OR (s.operation->>'type'='backup' AND EXISTS(
                  SELECT FROM backup_policies p WHERE p.schedule_id=s.id)))
            WHERE access.ids IS NULL OR COALESCE(b.client_id,a.client_id)=ANY(access.ids)
        ), records AS (
            SELECT inventory.*,
                count(*) OVER () AS scope_total,
                count(*) FILTER (WHERE state='failed') OVER () AS failed,
                count(*) FILTER (WHERE state='stopped') OVER () AS stopped,
                count(*) FILTER (WHERE state IN ('no_file','file_missing')) OVER () AS missing,
                sum(stored_bytes) OVER ()::bigint AS scope_bytes,
                concat_ws(' ',id,file_id,name,client_id,origin,contents,note,state,replace(state,'_',' '),
                          plan_id,job_id,file_job_id,sha256_hex,object_key) AS search_text
            FROM inventory
        )"#);
        let mut summary = None;
        let page = read_page(self, Scope::Backup, sql, request, |row| {
            if summary.is_none() {
                summary = Some(BackupSummary {
                    total: row.try_get("scope_total")?,
                    failed: row.try_get("failed")?,
                    stopped: row.try_get("stopped")?,
                    missing: row.try_get("missing")?,
                    stored_bytes: row.try_get("scope_bytes")?,
                });
            }
            pair(row)
        })
        .await?;
        Ok(BackupHistoryPage { page, summary })
    }
}
