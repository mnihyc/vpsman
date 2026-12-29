//! History grids share the job query grammar. Permissions and exact server
//! membership are applied inside the source, before filtering and pagination.
use super::{
    expression::{parse_history, Scope},
    JobSearchSort, SearchField,
};
use crate::{
    model::AuditLogView, model_terminal::TerminalSessionView, repository::Repository,
    repository_jobs::audit_log_from_row, repository_terminal_sessions::terminal_session_from_row,
    util::exact_client_ids, ApiError,
};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::{postgres::PgRow, Postgres, QueryBuilder, Row};
use uuid::Uuid;

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct EvidenceRequest {
    #[serde(default)]
    pub(crate) q: String,
    #[serde(default)]
    pub(crate) sort: Vec<JobSearchSort>,
    pub(crate) limit: Option<i64>,
    pub(crate) offset: Option<i64>,
    pub(crate) client_ids: Option<Vec<String>>,
}

#[derive(Serialize)]
pub(crate) struct EvidencePage<T> {
    pub(crate) total: i64,
    pub(crate) rows: Vec<T>,
    pub(crate) fields: Vec<SearchField>,
}

#[derive(Serialize)]
pub(crate) struct TerminalEvidence {
    pub(crate) session: TerminalSessionView,
    pub(crate) actor: Option<String>,
    pub(crate) actor_id: Option<Uuid>,
    pub(crate) opening_id: Option<Uuid>,
    pub(crate) login_id: Option<String>,
    pub(crate) sign_in_at: Option<String>,
    pub(crate) remote_ip: Option<String>,
    pub(crate) events: i64,
}

#[derive(Serialize)]
pub(crate) struct ArtifactEvidence {
    pub(crate) id: Uuid,
    pub(crate) kind: String,
    pub(crate) client_id: Option<String>,
    pub(crate) backup_id: Option<Uuid>,
    pub(crate) name: String,
    pub(crate) state: String,
    pub(crate) sha256_hex: String,
    pub(crate) object_key: Option<String>,
    pub(crate) url_hash: Option<String>,
    pub(crate) size_bytes: Option<i64>,
    pub(crate) created_at: String,
}

pub(crate) struct ArtifactAccess {
    pub(crate) backups: bool,
    pub(crate) transfers: bool,
    pub(crate) releases: bool,
}

pub(super) fn fields(scope: Scope) -> Vec<SearchField> {
    let mut fields = Vec::new();
    let mut add =
        |name, kind, sql, description, aliases: &[&'static str], examples: &[&'static str]| {
            fields.push(SearchField {
                name,
                kind,
                description,
                scope: scope.name(),
                sql,
                aliases: aliases.to_vec(),
                examples: examples.to_vec(),
                values: Vec::new(),
                operators: if matches!(kind, "integer" | "timestamp") {
                    vec!["=", "!=", "<", "<=", ">", ">=", "in", "not in"]
                } else {
                    vec!["=", "!=", "in", "not in"]
                },
            });
        };
    add(
        "server",
        "text",
        "r.client_id",
        "Server ID",
        &["client_id"],
        &["edge-1"],
    );
    add(
        "state",
        "text",
        "r.state",
        "Recorded state",
        &["status"],
        &[],
    );
    match scope {
        Scope::Terminal => {
            add(
                "id",
                "text",
                "r.session_id::text",
                "Terminal session ID",
                &["session_id"],
                &[],
            );
            add(
                "job",
                "text",
                "r.job_id::text",
                "Opening job ID",
                &["job_id"],
                &[],
            );
            add(
                "actor",
                "text",
                "r.actor",
                "Operator who opened the terminal",
                &["operator"],
                &[],
            );
            add(
                "program",
                "text",
                "r.program",
                "Program and arguments",
                &["command"],
                &["*bash*"],
            );
            add(
                "recording",
                "integer",
                "r.output_retained_bytes",
                "Retained output in bytes",
                &["bytes"],
                &["0"],
            );
            add(
                "dropped",
                "integer",
                "r.output_dropped_bytes",
                "Discarded output in bytes",
                &[],
                &["0"],
            );
            add(
                "events",
                "integer",
                "r.events",
                "Retained events on the opening job",
                &[],
                &["0"],
            );
            add(
                "opened",
                "timestamp",
                "r.opened_stamp",
                "Time the terminal opened",
                &["opened_at"],
                &["now-24h"],
            );
            add(
                "last",
                "timestamp",
                "r.observed_stamp",
                "Time of the latest activity",
                &["observed_at"],
                &["now-24h"],
            );
        }
        Scope::Artifact => {
            add(
                "id",
                "text",
                "r.id::text",
                "Artifact or release ID",
                &[],
                &[],
            );
            add(
                "name",
                "text",
                "r.name",
                "Server, saved file or release name",
                &[],
                &[],
            );
            add(
                "type",
                "text",
                "r.kind",
                "Source of the artifact",
                &["kind"],
                &["Backup", "Saved file", "Agent", "Rollback"],
            );
            add(
                "size",
                "integer",
                "r.size_bytes",
                "Size in bytes",
                &["size_bytes"],
                &["1048576"],
            );
            add(
                "hash",
                "text",
                "r.sha256_hex",
                "SHA-256 of the content",
                &["sha256"],
                &[],
            );
            add(
                "key",
                "text",
                "r.object_key",
                "Storage object key",
                &["object_key"],
                &[],
            );
            add(
                "created",
                "timestamp",
                "r.created_at",
                "Time the record was created",
                &["created_at"],
                &["now-7d"],
            );
        }
        _ => unreachable!(),
    }
    fields
}

fn invalid(message: impl Into<String>) -> ApiError {
    ApiError::bad_request_with_message("invalid_evidence_search", message.into())
}

fn unavailable(error: sqlx::Error) -> ApiError {
    if let sqlx::Error::Database(ref db) = error {
        if db.code().as_deref() == Some("2201B") {
            return invalid("Invalid regular expression.");
        }
    }
    ApiError::internal(
        "evidence_unavailable",
        "The retained records could not be loaded.",
        error.into(),
    )
}

async fn read_page<T>(
    repo: &Repository,
    scope: Scope,
    mut source: QueryBuilder<'static, Postgres>,
    request: EvidenceRequest,
    map: fn(PgRow) -> Result<T, sqlx::Error>,
) -> Result<EvidencePage<T>, ApiError> {
    let Repository::Postgres(pool) = repo;
    let limit = request.limit.unwrap_or(50);
    let offset = request.offset.unwrap_or(0);
    if !(1..=1000).contains(&limit) || offset < 0 {
        return Err(invalid(
            "Use a nonnegative offset and a page size from 1 to 1,000.",
        ));
    }
    let columns = scope.fields();
    let now = Utc::now();
    let filter = parse_history(&request.q, scope, now).map_err(invalid)?;
    let mut patterns = Vec::new();
    filter.regexes(&mut patterns);
    if !patterns.is_empty() {
        sqlx::query("SELECT '' ~ pattern FROM unnest($1::text[]) patterns(pattern)")
            .bind(patterns)
            .fetch_all(pool)
            .await
            .map_err(unavailable)?;
    }
    source.push(" SELECT r.*, count(*) OVER () AS match_count FROM records r WHERE (");
    filter.push(&mut source, now);
    source.push(")");
    if let Some(ids) = request.client_ids {
        let ids = exact_client_ids(ids).map_err(invalid)?;
        // Unassigned releases and transfer sources are shared across the
        // fleet. A server filter can constrain only the host-bound backups.
        source
            .push(" AND (r.client_id IS NULL OR r.client_id = ANY(")
            .push_bind(ids)
            .push("::text[]))");
    }
    source.push(" ORDER BY ");
    let mut used = std::collections::HashSet::new();
    for sort in &request.sort {
        let column = columns
            .iter()
            .find(|f| f.name == sort.id || f.aliases.contains(&sort.id.as_str()))
            .ok_or_else(|| invalid("Unknown sort column."))?;
        if !used.insert(column.name) {
            return Err(invalid("Duplicate sort column."));
        }
        source
            .push(column.sql)
            .push(if sort.desc { " DESC" } else { " ASC" })
            .push(" NULLS LAST, ");
    }
    source.push(match scope {
        Scope::Terminal => "r.observed_stamp DESC, r.client_id, r.session_id",
        Scope::Artifact => "r.created_at DESC, r.kind, r.id",
        _ => unreachable!(),
    });
    source
        .push(" LIMIT ")
        .push_bind(limit)
        .push(" OFFSET ")
        .push_bind(offset);
    let rows = source.build().fetch_all(pool).await.map_err(unavailable)?;
    let total = rows
        .first()
        .map(|row| row.try_get("match_count"))
        .transpose()
        .map_err(unavailable)?
        .unwrap_or(0);
    let rows = rows
        .into_iter()
        .map(map)
        .collect::<Result<Vec<_>, _>>()
        .map_err(unavailable)?;
    Ok(EvidencePage {
        total,
        rows,
        fields: columns,
    })
}

impl Repository {
    pub(crate) async fn terminal_evidence(
        &self,
        request: EvidenceRequest,
        admin: bool,
        read_jobs: bool,
    ) -> Result<EvidencePage<TerminalEvidence>, ApiError> {
        let mut sql = QueryBuilder::new("WITH access AS (SELECT ");
        sql.push_bind(admin)
            .push(" AS can_identify, ")
            .push_bind(read_jobs)
            .push(" AS read_jobs), ");
        // A later control or viewing event does not identify the original
        // operator. A login must have both the same actor and session.
        sql.push(r#"
        opened AS (
            SELECT t.client_id,t.session_id,t.job_id,t.state,t.last_status,t.argv,t.cwd,t.cols,t.rows,
                t.idle_timeout_secs,t.flow_window_bytes,t.output_first_seq,t.output_next_seq,
                t.output_retained_first_seq,t.output_retained_bytes,t.output_dropped_bytes,
                t.output_dropped_chunks,t.output_replay_truncated,t.last_input_seq,t.close_reason,t.last_event,
                t.opened_at::text AS opened_at,t.observed_at::text AS observed_at,
                t.opened_at AS opened_stamp,t.observed_at AS observed_stamp,c.display_name,
                (SELECT string_agg(arg,' ' ORDER BY n) FROM jsonb_array_elements_text(t.argv) WITH ORDINALITY p(arg,n)) AS program,
                dispatch.id AS opening_id,
                CASE WHEN a.read_jobs THEN j.actor_id ELSE dispatch.actor_id END AS actor_id,
                COALESCE(dispatch.metadata->>'operator_username',
                    CASE WHEN a.can_identify THEN op.username END,
                    CASE WHEN a.read_jobs THEN j.actor_id::text ELSE dispatch.actor_id::text END) AS actor,
                CASE WHEN a.can_identify THEN dispatch.metadata->>'operator_session_id' END AS login_id,
                signin.created_at::text AS sign_in_at, signin.remote_ip,
                (SELECT count(*) FROM job_audit_references linked WHERE linked.job_reference=t.job_id::text) AS events
            FROM terminal_sessions t
            JOIN clients c ON c.id=t.client_id
            JOIN jobs j ON j.id=t.job_id
            CROSS JOIN access a
            LEFT JOIN operators op ON a.can_identify AND op.id=j.actor_id
            LEFT JOIN LATERAL (
                SELECT id,actor_id,metadata,created_at FROM audit_logs
                WHERE action='job.dispatch_requested' AND metadata->>'job_id'=t.job_id::text
                  AND actor_id IS NOT DISTINCT FROM j.actor_id
                ORDER BY created_at,id LIMIT 1
            ) dispatch ON TRUE
            LEFT JOIN LATERAL (
                SELECT created_at,metadata->>'remote_ip' AS remote_ip FROM audit_logs
                WHERE a.can_identify AND action='operator_auth.login_success'
                    AND actor_id=dispatch.actor_id AND metadata->>'result'='success'
                    AND metadata->>'operator_session_id'=dispatch.metadata->>'operator_session_id'
                    AND created_at<=dispatch.created_at
                ORDER BY created_at DESC,id DESC LIMIT 1
            ) signin ON TRUE
        ), records AS (
            SELECT opened.*,
                concat_ws(' ',client_id,display_name,session_id,job_id,actor,actor_id,login_id,remote_ip,state,program,close_reason) AS search_text
            FROM opened
        )"#);
        read_page(self, Scope::Terminal, sql, request, |row| {
            Ok(TerminalEvidence {
                actor: row.try_get("actor")?,
                actor_id: row.try_get("actor_id")?,
                opening_id: row.try_get("opening_id")?,
                login_id: row.try_get("login_id")?,
                sign_in_at: row.try_get("sign_in_at")?,
                remote_ip: row.try_get("remote_ip")?,
                events: row.try_get("events")?,
                session: terminal_session_from_row(row)?,
            })
        })
        .await
    }

    pub(crate) async fn linked_job_events(
        &self,
        job_id: Uuid,
        offset: i64,
        limit: i64,
    ) -> anyhow::Result<Vec<AuditLogView>> {
        let Self::Postgres(pool) = self;
        let rows=sqlx::query("SELECT a.id,a.actor_id,a.action,a.target,a.command_hash,a.metadata,a.created_at::text AS created_at
            FROM job_audit_references event JOIN audit_logs a ON a.id=event.id
            WHERE event.job_reference=$1 ORDER BY event.created_at DESC,event.id DESC LIMIT $2 OFFSET $3")
            .bind(job_id.to_string()).bind(limit).bind(offset).fetch_all(pool).await?;
        rows.into_iter().map(audit_log_from_row).collect()
    }
}

impl Repository {
    pub(crate) async fn artifact_evidence(
        &self,
        request: EvidenceRequest,
        access: ArtifactAccess,
    ) -> Result<EvidencePage<ArtifactEvidence>, ApiError> {
        let mut sql = QueryBuilder::new("WITH access AS (SELECT ");
        sql.push_bind(access.backups)
            .push(" AS backups, ")
            .push_bind(access.transfers)
            .push(" AS transfers, ")
            .push_bind(access.releases)
            .push(" AS releases), ");
        sql.push(r#"
        authorized AS (
            SELECT b.id, 'Backup'::text AS kind,b.client_id, owner.id AS backup_id,
                COALESCE(c.display_name,b.client_id) AS name,
                COALESCE(file.status,'missing') AS state,
                b.sha256_hex,b.object_key,NULL::text AS url_hash,b.size_bytes,b.created_at
            FROM backup_artifacts b CROSS JOIN access a
            LEFT JOIN clients c ON c.id=b.client_id
            LEFT JOIN server_artifacts file ON file.object_key=b.object_key
            LEFT JOIN LATERAL (
                SELECT id FROM backup_requests
                WHERE artifact_id=b.id AND client_id=b.client_id
                ORDER BY created_at DESC,id DESC LIMIT 1
            ) owner ON TRUE
            WHERE a.backups
            UNION ALL
            SELECT f.id,'Saved file',NULL,NULL,f.name,COALESCE(file.status,'active'),
                f.sha256_hex,f.object_key,NULL,f.size_bytes,f.created_at
            FROM file_transfer_source_artifacts f CROSS JOIN access a
            LEFT JOIN server_artifacts file ON file.object_key=f.object_key
            WHERE a.transfers
            UNION ALL
            SELECT release.id,content.kind,NULL,NULL,concat(release.name,' ',release.version,' · ',release.channel),
                release.status,content.content_hash,NULL,content.url_hash,content.bytes,release.created_at
            FROM agent_update_releases release CROSS JOIN access a
            CROSS JOIN LATERAL (VALUES
                ('Agent',release.artifact_sha256_hex,release.artifact_url_sha256_hex,release.size_bytes),
                ('Rollback',release.rollback_artifact_sha256_hex,release.rollback_artifact_url_sha256_hex,release.rollback_size_bytes)
            ) content(kind,content_hash,url_hash,bytes)
            WHERE a.releases AND content.content_hash IS NOT NULL
        ), records AS (
            SELECT authorized.*,created_at::text AS created_text,
                concat_ws(' ',id,kind,client_id,backup_id,name,state,sha256_hex,object_key,url_hash) AS search_text
            FROM authorized
        )"#);
        read_page(self, Scope::Artifact, sql, request, |row| {
            Ok(ArtifactEvidence {
                id: row.try_get("id")?,
                kind: row.try_get("kind")?,
                client_id: row.try_get("client_id")?,
                backup_id: row.try_get("backup_id")?,
                name: row.try_get("name")?,
                state: row.try_get("state")?,
                sha256_hex: row.try_get("sha256_hex")?,
                object_key: row.try_get("object_key")?,
                url_hash: row.try_get("url_hash")?,
                size_bytes: row.try_get("size_bytes")?,
                created_at: row.try_get("created_text")?,
            })
        })
        .await
    }
}
