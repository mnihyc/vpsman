//! Read backup orders and their attached file in one snapshot. Ordering
//! separate recent lists can lose the file of an older backup recovered today.
use super::{invalid, page_from_rows, unavailable, EvidencePage, EvidenceRequest, Listed, Scope};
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
    pub(crate) ready: i64,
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
const FILE: &str = r#"
    to_jsonb(a) || jsonb_build_object(
        'status', COALESCE(f.status, 'missing'),
        'content_available', COALESCE(f.status='active', false)
    ) AS artifact
"#;

// The execution is looked up only for orders whose state depends on it. As a
// plain join PostgreSQL would read every execution of every job for them.
const BACKUP_ORDERS: &str = r#",
    b.id, a.id AS file_id, b.client_id, access.fleet AS names,
    COALESCE(c.display_name,b.client_id) AS name,
    COALESCE(b.artifact_output_at,b.created_at) AS made,
    b.source_schedule_id AS plan_id, b.source_job_id AS job_id,
    b.artifact_output_job_id AS file_job_id, b.note, t.status AS target_status,
    a.size_bytes,a.object_key,a.sha256_hex,
    CASE WHEN b.source_schedule_id IS NULL THEN 'By hand'
         ELSE COALESCE(s.name,'Scheduled') END AS origin,
    concat_ws(' ',array_to_string(b.paths,' '), CASE WHEN b.include_config THEN 'Agent settings' END) AS contents,
    CASE WHEN b.status='artifact_metadata_recorded'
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
    CROSS JOIN access
    LEFT JOIN backup_artifacts a ON a.id=b.artifact_id AND a.client_id=b.client_id
    LEFT JOIN server_artifacts f ON f.object_key=a.object_key
    LEFT JOIN clients c ON access.fleet AND c.id=b.client_id
    LEFT JOIN LATERAL (
        SELECT status FROM job_targets
        WHERE access.fleet AND job_id=b.source_job_id AND client_id=b.client_id
            AND b.status='requested_metadata_only' AND b.artifact_pruned_at IS NULL
        OFFSET 0
    ) t ON TRUE
    LEFT JOIN schedules s ON s.id=b.source_schedule_id AND s.deleted_at IS NULL
        AND (access.schedules OR (s.operation->>'type'='backup' AND EXISTS(
          SELECT FROM backup_policies p WHERE p.schedule_id=s.id)))
    WHERE access.ids IS NULL OR b.client_id=ANY(access.ids)
"#;

/// Files that belong to no order of the same server.
const LONE_FILES: &str = r#",
    a.id, a.id AS file_id, a.client_id, access.fleet AS names,
    COALESCE(c.display_name,a.client_id) AS name, a.created_at AS made,
    NULL::uuid AS plan_id, NULL::uuid AS job_id, NULL::uuid AS file_job_id,
    NULL::text AS note, NULL::text AS target_status,
    a.size_bytes,a.object_key,a.sha256_hex, NULL::text AS origin, '' AS contents,
    'file_only' AS state,
    CASE WHEN f.status='active' THEN a.size_bytes ELSE 0 END AS stored_bytes
    FROM backup_artifacts a
    CROSS JOIN access
    LEFT JOIN server_artifacts f ON f.object_key=a.object_key
    LEFT JOIN clients c ON access.fleet AND c.id=a.client_id
    WHERE (access.ids IS NULL OR a.client_id=ANY(access.ids))
      AND NOT EXISTS (SELECT 1 FROM backup_requests b WHERE b.artifact_id=a.id AND b.client_id=a.client_id)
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
        let Self::Postgres(pool) = self;
        let ids = request
            .client_ids
            .take()
            .map(exact_client_ids)
            .transpose()
            .map_err(invalid)?;
        let listed = Listed::read(pool, Scope::Backup, request).await?;
        let mut sql = QueryBuilder::new("WITH access AS NOT MATERIALIZED (SELECT ");
        sql.push_bind(ids)
            .push("::text[] AS ids, ")
            .push_bind(read_fleet)
            .push(" AS fleet, ")
            .push_bind(read_schedules)
            .push(" AS schedules), records AS NOT MATERIALIZED (SELECT backups.*, concat_ws(' ',id,file_id,name,client_id,origin,contents,note,state,replace(state,'_',' '),plan_id,job_id,file_job_id,sha256_hex,object_key) AS search_text FROM (SELECT ")
            .push(PAIR)
            .push(BACKUP_ORDERS)
            .push(" UNION ALL SELECT NULL::jsonb AS backup, ")
            .push(FILE)
            .push(LONE_FILES)
            .push(") backups)");
        // One pass over the narrow columns gives the totals, the matches and
        // their order. The JSON is built for the rows of the page only.
        sql.push(", scoped AS MATERIALIZED (SELECT ");
        listed.push_columns(&mut sql);
        sql.push(", r.state AS kept_state, r.stored_bytes AS kept_bytes, (");
        listed.push_condition(&mut sql);
        sql.push(
            r#") AS matches FROM records r), summary AS (
                SELECT count(*) AS scope_total,
                    count(*) FILTER (WHERE kept_state='ready') AS ready,
                    count(*) FILTER (WHERE kept_state='failed') AS failed,
                    count(*) FILTER (WHERE kept_state='stopped') AS stopped,
                    count(*) FILTER (WHERE kept_state IN ('no_file','file_missing')) AS missing,
                    sum(kept_bytes)::bigint AS scope_bytes,
                    count(*) FILTER (WHERE matches) AS match_count
                FROM scoped)"#,
        );
        listed.push_page(&mut sql, "* FROM scoped WHERE matches");
        sql.push(" SELECT r.*, summary.*");
        listed.push_records(&mut sql);
        sql.push(" CROSS JOIN summary");
        listed.push_order(&mut sql);
        let rows = sql.build().fetch_all(pool).await.map_err(unavailable)?;
        let summary = rows
            .first()
            .map(|row| {
                Ok::<_, sqlx::Error>(BackupSummary {
                    total: row.try_get("scope_total")?,
                    ready: row.try_get("ready")?,
                    failed: row.try_get("failed")?,
                    stopped: row.try_get("stopped")?,
                    missing: row.try_get("missing")?,
                    stored_bytes: row.try_get("scope_bytes")?,
                })
            })
            .transpose()
            .map_err(unavailable)?;
        let page = page_from_rows(listed.fields, rows, pair)?;
        Ok(BackupHistoryPage { page, summary })
    }
}
