//! History grids share the job query grammar. Permissions and exact server
//! membership are applied inside the source, before filtering and pagination.
use super::{
    expression::{parse_history, Filter, Piece, Scope},
    JobSearchSort, SearchField,
};
use crate::{
    model::{AuditLogView, JobApprovalView},
    model_terminal::TerminalSessionView,
    repository::Repository,
    repository_jobs::{audit_log_from_row, job_approval_from_row, AUDIT_ACTIONS},
    repository_terminal_sessions::terminal_session_from_row,
    util::exact_client_ids,
    ApiError,
};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::{postgres::PgRow, Postgres, QueryBuilder, Row};
use uuid::Uuid;

#[path = "access_evidence.rs"]
mod access;
#[path = "restore_evidence.rs"]
mod restores;
#[path = "session_history.rs"]
mod sessions;
pub(crate) use restores::RestoreEvidence;

#[path = "backup_evidence.rs"]
mod backups;
pub(crate) use backups::{BackupCoverageRequest, BackupEvidence, BackupHistoryPage};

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
    /// Server names belong to the fleet inventory.
    pub(crate) names: bool,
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
    if scope == Scope::Approval {
        add(
            "server",
            "approval_server",
            "approved_server.id",
            "One of the exact server IDs in the request",
            &["client_id", "target"],
            &["edge-1"],
        );
        add(
            "state",
            "text",
            "r.state",
            "Decision or dispatch state",
            &["status"],
            &["pending", "awaiting_dispatch"],
        );
        add(
            "type",
            "text",
            "r.command_type",
            "Requested operation",
            &["command", "command_type"],
            &["shell_argv"],
        );
        add(
            "id",
            "text",
            "r.id::text",
            "Approval ID",
            &["approval_id"],
            &[],
        );
        add(
            "job",
            "text",
            "r.job_id::text",
            "Requested job ID",
            &["job_id"],
            &[],
        );
        add(
            "requester",
            "text",
            "r.requester_username",
            "Who asked for the job",
            &["asked_by"],
            &[],
        );
        add(
            "reason",
            "text",
            "r.request_reason",
            "Reason for the job",
            &["why"],
            &[],
        );
        add("risk", "text", "r.risk", "Recorded risk", &[], &[]);
        add(
            "selector",
            "text",
            "r.selector_expression",
            "Selector saved at request time",
            &[],
            &[],
        );
        add(
            "scope",
            "integer",
            "r.target_count",
            "Number of servers",
            &["targets", "target_count"],
            &["10"],
        );
        add(
            "requested",
            "timestamp",
            "r.requested_stamp",
            "Request time",
            &["requested_at"],
            &["now-7d"],
        );
        add(
            "reviewer",
            "text",
            "r.decision_username",
            "Who made the decision",
            &["decision_by"],
            &[],
        );
        add(
            "note",
            "text",
            "r.decision_reason",
            "Decision note",
            &["decision_reason"],
            &[],
        );
        add(
            "decided",
            "timestamp",
            "r.decided_stamp",
            "Decision time",
            &["decided_at"],
            &["now-24h"],
        );
        fields
            .iter_mut()
            .find(|f| f.name == "state")
            .unwrap()
            .values = ["pending", "awaiting_dispatch", "approved", "rejected"]
            .into_iter()
            .map(String::from)
            .collect();
        return fields;
    }
    if scope == Scope::OperatorSession {
        add(
            "id",
            "text",
            "r.id::text",
            "Session ID",
            &["session_id"],
            &[],
        );
        add(
            "name",
            "text",
            "r.operator_username",
            "Operator username",
            &["username"],
            &[],
        );
        add(
            "operator",
            "text",
            "r.operator_id::text",
            "Operator ID",
            &["operator_id"],
            &[],
        );
        add(
            "role",
            "text",
            "r.operator_role",
            "Current role",
            &[],
            &["viewer", "operator", "admin"],
        );
        add(
            "state",
            "text",
            "r.state",
            "Current session state",
            &["status"],
            &["ended", "active", "idle", "expired", "this browser"],
        );
        add(
            "origin",
            "text",
            "r.sign_in_ip",
            "Address at sign-in",
            &["ip"],
            &[],
        );
        add(
            "browser",
            "text",
            "r.sign_in_user_agent",
            "Client reported at sign-in",
            &["user_agent"],
            &[],
        );
        add(
            "renewed",
            "timestamp",
            "r.renewed",
            "Creation or last renewal",
            &["created_at"],
            &["now-7d"],
        );
        add(
            "ends",
            "timestamp",
            "r.ends",
            "End if unused",
            &["refresh_expires_at"],
            &[],
        );
        return fields;
    }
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
        Scope::Terminal | Scope::TerminalHistory => {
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
            if scope == Scope::Terminal {
                add(
                    "actor",
                    "text",
                    "r.actor",
                    "Operator who opened the terminal",
                    &["operator"],
                    &[],
                );
            }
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
            if scope == Scope::Terminal {
                add(
                    "events",
                    "integer",
                    "r.events",
                    "Retained events on the opening job",
                    &[],
                    &["0"],
                );
            }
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
                &["observed_at", "activity"],
                &["now-24h"],
            );
        }

        Scope::Transfer => {
            add(
                "id",
                "text",
                "r.session_id::text",
                "Transfer session ID",
                &["session_id"],
                &[],
            );
            add(
                "job",
                "text",
                "r.last_job_id::text",
                "Last job ID",
                &["job_id"],
                &[],
            );
            add("name", "text", "r.name", "File name", &["file"], &["*.log"]);
            add(
                "path",
                "text",
                "r.path",
                "Full remote path",
                &[],
                &["/srv/*"],
            );
            add(
                "direction",
                "text",
                "r.direction",
                "Transfer direction",
                &[],
                &["upload", "download"],
            );
            add(
                "sha256",
                "text",
                "r.sha256_hex",
                "File SHA-256",
                &["hash"],
                &[],
            );
            add(
                "size",
                "integer",
                "r.size_bytes",
                "File size in bytes",
                &["bytes"],
                &["1024"],
            );
            add(
                "progress",
                "integer",
                "r.progress_bytes",
                "Transferred bytes",
                &[],
                &["0"],
            );
            add(
                "time",
                "timestamp",
                "r.observed_stamp",
                "Last transfer activity",
                &["observed_at"],
                &["now-24h"],
            );
        }
        Scope::Gateway => {
            add(
                "id",
                "text",
                "r.id::text",
                "Connection ID",
                &["session_id"],
                &[],
            );
            add("name", "text", "r.display_name", "Server name", &[], &[]);
            add(
                "gateway",
                "text",
                "r.gateway_id",
                "Gateway ID",
                &["gateway_id"],
                &[],
            );
            add(
                "agent_version",
                "text",
                "r.agent_version",
                "Version reported on connection",
                &["version"],
                &[],
            );
            add(
                "build",
                "integer",
                "r.internal_build_number",
                "Build on connection",
                &["internal_build_number"],
                &[],
            );
            add(
                "remote_ip",
                "text",
                "r.remote_ip",
                "Reported IP address",
                &["ip"],
                &[],
            );
            add(
                "reason",
                "text",
                "r.end_reason",
                "Why the connection ended",
                &["end_reason"],
                &[],
            );
            add(
                "connected",
                "timestamp",
                "r.connected",
                "Connection start",
                &["started_at"],
                &["now-7d"],
            );
            add(
                "last_activity",
                "timestamp",
                "r.last_activity",
                "Last activity",
                &["last_seen_at"],
                &["now-1h"],
            );
        }
        Scope::Restore => {
            add(
                "id",
                "text",
                "r.id::text",
                "Job ID",
                &["job", "job_id"],
                &[],
            );
            add("name", "text", "r.name", "Server name", &[], &[]);
            add(
                "kind",
                "text",
                "r.kind",
                "Operation",
                &["type"],
                &["test", "restore", "undo"],
            );
            add(
                "backup",
                "text",
                "r.backup_id",
                "Source backup ID",
                &["backup_id"],
                &[],
            );
            add(
                "source",
                "text",
                "r.source_restore_job_id",
                "Restore being undone",
                &["source_restore_job_id"],
                &[],
            );
            add(
                "started",
                "timestamp",
                "r.created_at",
                "When the job was submitted",
                &["created_at"],
                &["now-7d"],
            );
            add(
                "reason",
                "text",
                "r.message",
                "Result message",
                &["message"],
                &[],
            );
        }
        Scope::Backup => {
            add(
                "id",
                "text",
                "r.id::text",
                "Backup request ID or unlinked file ID",
                &["backup"],
                &[],
            );
            add("name", "text", "r.name", "Server name", &[], &[]);
            add(
                "file",
                "text",
                "r.file_id::text",
                "File ID",
                &["artifact_id"],
                &[],
            );
            add(
                "job",
                "text",
                "r.job_id::text",
                "Job that requested this backup",
                &["job_id"],
                &[],
            );
            add(
                "source",
                "text",
                "r.file_job_id::text",
                "Job that supplied the archived bytes",
                &[],
                &[],
            );
            add(
                "plan",
                "text",
                "r.plan_id::text",
                "Schedule or backup plan ID",
                &[],
                &[],
            );
            add(
                "origin",
                "text",
                "r.origin",
                "How the backup was started",
                &[],
                &["By hand"],
            );
            add(
                "contents",
                "text",
                "r.contents",
                "Paths and agent settings",
                &["path"],
                &["*/etc/*"],
            );
            add(
                "size",
                "integer",
                "r.size_bytes",
                "Archive size in bytes",
                &["bytes"],
                &["1048576"],
            );
            add(
                "object",
                "text",
                "r.object_key",
                "Path in storage",
                &["object_key"],
                &[],
            );
            add(
                "hash",
                "text",
                "r.sha256_hex",
                "Archive SHA-256",
                &["sha256"],
                &[],
            );
            add(
                "made",
                "timestamp",
                "r.made",
                "Time of the backup or unlinked file",
                &["created_at"],
                &["now-7d"],
            );
            add("note", "text", "r.note", "Backup request note", &[], &[]);
            fields
                .iter_mut()
                .find(|f| f.name == "state")
                .unwrap()
                .values = [
                "ready",
                "failed",
                "stopped",
                "running",
                "cleaned_up",
                "file_missing",
                "file_only",
                "no_file",
            ]
            .map(String::from)
            .to_vec();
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

/// What the search text of a record is made of. Scopes with few records have
/// no list: their text is read as a whole.
pub(super) fn pieces(scope: Scope) -> &'static [Piece] {
    use Piece::{Among, Built, Code, Hex, Id, Text, Word};
    match scope {
        Scope::Terminal => &[
            Code("r.client_id"),
            Among {
                key: "r.client_id",
                rows: "SELECT named.id FROM clients named WHERE",
                texts: &["named.display_name"],
                shown: "r.read_fleet",
            },
            Id("r.session_id"),
            Id("r.job_id"),
            Code("r.state"),
            Text("r.close_reason"),
            Built("r.program"),
            Built("r.actor"),
            Id("r.actor_id"),
            Built("r.login_id"),
            Built("r.remote_ip"),
        ],
        Scope::TerminalHistory => &[
            Code("r.client_id"),
            Among {
                key: "r.client_id",
                rows: "SELECT named.id FROM visible_clients named WHERE",
                texts: &["named.display_name"],
                shown: "r.names",
            },
            Id("r.session_id"),
            Id("r.job_id"),
            Code("r.state"),
            Code("r.last_status"),
            Text("r.cwd"),
            Text("r.close_reason"),
            Built("r.program"),
        ],
        Scope::Transfer => &[
            Code("r.client_id"),
            Among {
                key: "r.client_id",
                rows: "SELECT named.id FROM visible_clients named WHERE",
                texts: &["named.display_name"],
                shown: "r.names",
            },
            Id("r.session_id"),
            Id("r.last_job_id"),
            Code("r.direction"),
            Code("r.status"),
            Text("r.path"),
            Hex("r.sha256_hex"),
        ],
        Scope::Backup => &[
            Id("r.id"),
            Id("r.file_id"),
            Code("r.client_id"),
            Among {
                key: "r.client_id",
                rows: "SELECT named.id FROM clients named WHERE",
                texts: &["named.display_name"],
                shown: "r.names",
            },
            Id("r.plan_id"),
            Id("r.job_id"),
            Id("r.file_job_id"),
            Code("r.state"),
            Text("r.note"),
            Text("r.origin"),
            Built("r.contents"),
            Hex("r.sha256_hex"),
            Text("r.object_key"),
        ],
        Scope::Gateway => &[
            Word("connected", "r.status='active'"),
            Id("r.id"),
            Code("r.client_id"),
            Among {
                key: "r.client_id",
                rows: "SELECT named.id FROM clients named WHERE",
                texts: &["named.display_name"],
                shown: "TRUE",
            },
            Text("r.gateway_id"),
            Code("r.status"),
            Text("r.agent_version"),
            Text("r.end_reason"),
            Code("r.internal_build_number::text"),
            Built("r.remote_ip"),
        ],
        Scope::OperatorSession => &[
            Id("r.id"),
            Id("r.operator_id"),
            Code("r.state"),
            Code("r.operator_role"),
            Text("r.operator_username"),
            // The same login as in OPERATOR_SIGN_IN, read once for all sessions.
            Among {
                key: "(r.id::text,r.operator_id)",
                rows: "SELECT login.metadata->>'operator_session_id',login.actor_id FROM audit_logs login
                    WHERE login.action='operator_auth.login_success' AND NOT EXISTS (
                        SELECT 1 FROM audit_logs newer WHERE newer.action='operator_auth.login_success'
                          AND newer.metadata->>'operator_session_id'=login.metadata->>'operator_session_id'
                          AND newer.actor_id=login.actor_id
                          AND (newer.created_at,newer.id)>(login.created_at,login.id)) AND",
                texts: &[
                    "login.metadata->>'remote_ip'",
                    "login.metadata->>'user_agent'",
                ],
                shown: "TRUE",
            },
        ],
        Scope::Approval => &[
            Id("r.id"),
            Id("r.job_id"),
            Code("r.command_type"),
            Code("r.status"),
            Code("r.state"),
            Text("r.selector_expression"),
            Built("array_to_string(r.target_client_ids,' ')"),
            Text("r.requester_username"),
            Text("r.requester_role"),
            Text("r.request_reason"),
            Text("r.risk"),
            Text("r.decision_username"),
            Text("r.decision_reason"),
            Hex("r.payload_hash"),
            Code("r.request_fingerprint"),
        ],
        _ => &[],
    }
}

/// The columns that name one record, and the order of a list nobody sorted.
/// The order ends in the key, so pages neither repeat nor lose a record.
fn listing(scope: Scope) -> (&'static [&'static str], &'static [(&'static str, bool)]) {
    match scope {
        Scope::Terminal | Scope::TerminalHistory | Scope::Transfer => (
            &["r.client_id", "r.session_id"],
            &[
                ("r.observed_stamp", true),
                ("r.client_id", false),
                ("r.session_id", false),
            ],
        ),
        Scope::Artifact => (
            &["r.kind", "r.id"],
            &[("r.created_at", true), ("r.kind", false), ("r.id", false)],
        ),
        Scope::Backup => (&["r.id"], &[("r.made", true), ("r.id", true)]),
        Scope::Gateway => (&["r.id"], &[("r.last_activity", true), ("r.id", true)]),
        Scope::OperatorSession => (&["r.id"], &[("r.renewed", true), ("r.id", true)]),
        Scope::Restore => (
            &["r.id", "r.client_id"],
            &[
                ("r.created_at", true),
                ("r.id", true),
                ("r.client_id", false),
            ],
        ),
        Scope::Approval => (
            &["r.id"],
            &[
                ("r.priority", false),
                ("r.requested_stamp", true),
                ("r.id", true),
            ],
        ),
        _ => unreachable!(),
    }
}

/// These columns are never empty. Asking for empty values last would keep the
/// index in the order of the list from being used.
const NEVER_EMPTY: &[&str] = &[
    "r.connected",
    "r.created_at",
    "r.ends",
    "r.id",
    "r.kind",
    "r.last_activity",
    "r.made",
    "r.observed_stamp",
    "r.priority",
    "r.renewed",
    "r.requested_stamp",
    "r.session_id",
];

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

/// A validated question about one list.
struct Listed {
    scope: Scope,
    fields: Vec<SearchField>,
    filter: Filter,
    client_ids: Option<Vec<String>>,
    /// Column, descending. Ends in the key of the list.
    order: Vec<(&'static str, bool)>,
    now: chrono::DateTime<Utc>,
    limit: i64,
    offset: i64,
}

impl Listed {
    async fn read(
        pool: &sqlx::PgPool,
        scope: Scope,
        request: EvidenceRequest,
    ) -> Result<Self, ApiError> {
        let limit = request.limit.unwrap_or(50);
        let offset = request.offset.unwrap_or(0);
        if !(1..=1000).contains(&limit) || offset < 0 {
            return Err(invalid(
                "Use a nonnegative offset and a page size from 1 to 1,000.",
            ));
        }
        let fields = scope.fields();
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
        let client_ids = request
            .client_ids
            .map(exact_client_ids)
            .transpose()
            .map_err(invalid)?;
        let mut order = Vec::new();
        let mut used = std::collections::HashSet::new();
        for sort in &request.sort {
            let column = fields
                .iter()
                .find(|f| f.name == sort.id || f.aliases.contains(&sort.id.as_str()))
                .ok_or_else(|| invalid("Unknown sort column."))?;
            if !used.insert(column.name) {
                return Err(invalid("Duplicate sort column."));
            }
            if column.kind == "approval_server" {
                return Err(invalid(
                    "Sort approvals by server count, not a member of the request.",
                ));
            }
            order.push((column.sql, sort.desc));
        }
        order.extend(listing(scope).1);
        Ok(Self {
            scope,
            fields,
            filter,
            client_ids,
            order,
            now,
            limit,
            offset,
        })
    }

    /// Every record is asked for.
    fn everything(&self) -> bool {
        matches!(self.filter, Filter::All) && self.client_ids.is_none()
    }

    /// The question or the order names this field.
    fn reads(&self, field: &str) -> bool {
        let column = self.fields.iter().find(|f| f.name == field).map(|f| f.sql);
        self.filter.reads(field) || self.order.iter().any(|(sql, _)| Some(*sql) == column)
    }

    fn push_condition(&self, sql: &mut QueryBuilder<'static, Postgres>) {
        sql.push("(");
        self.filter.push(sql, self.now);
        sql.push(")");
        let Some(ids) = &self.client_ids else { return };
        if self.scope == Scope::Approval {
            sql.push(" AND r.target_client_ids && ")
                .push_bind(ids.clone())
                .push("::text[]");
        } else if self.scope == Scope::Artifact {
            // Unassigned releases and transfer sources are shared across the
            // fleet. A server filter can constrain only the host-bound backups.
            sql.push(" AND (r.client_id IS NULL OR r.client_id = ANY(")
                .push_bind(ids.clone())
                .push("::text[]))");
        } else {
            sql.push(" AND r.client_id = ANY(")
                .push_bind(ids.clone())
                .push("::text[])");
        }
    }

    /// The key as k0, k1, ... and the values to sort by as s0, s1, ...
    fn push_columns(&self, sql: &mut QueryBuilder<'static, Postgres>) {
        for (index, column) in listing(self.scope).0.iter().enumerate() {
            sql.push(column).push(format!(" AS k{index}, "));
        }
        for (index, (column, _)) in self.order.iter().enumerate() {
            sql.push(if index == 0 { "" } else { ", " })
                .push(column)
                .push(format!(" AS s{index}"));
        }
    }

    fn push_order(&self, sql: &mut QueryBuilder<'static, Postgres>) {
        sql.push(" ORDER BY ");
        for (index, (column, descending)) in self.order.iter().enumerate() {
            sql.push(if index == 0 { "" } else { ", " })
                .push(format!("s{index}"))
                .push(if *descending { " DESC" } else { " ASC" });
            if !NEVER_EMPTY.contains(column) {
                sql.push(" NULLS LAST");
            }
        }
    }

    /// `, page AS (...)`: the keys of the requested page. `from` ends the
    /// selection of these keys.
    fn push_page(&self, sql: &mut QueryBuilder<'static, Postgres>, from: &str) {
        sql.push(", page AS MATERIALIZED (SELECT ").push(from);
        self.push_order(sql);
        sql.push(" LIMIT ")
            .push_bind(self.limit)
            .push(" OFFSET ")
            .push_bind(self.offset)
            .push(")");
    }

    /// Joins the complete records to the keys of the page. Each key is looked
    /// up on its own, so that no other record is put together.
    fn push_records(&self, sql: &mut QueryBuilder<'static, Postgres>) {
        sql.push(" FROM page CROSS JOIN LATERAL (SELECT r.* FROM records r WHERE ");
        for (index, column) in listing(self.scope).0.iter().enumerate() {
            sql.push(if index == 0 { "" } else { " AND " })
                .push(column)
                .push(format!("=page.k{index}"));
        }
        sql.push(" OFFSET 0) r");
    }
}

/// Reads one page of `records`, the last expression of `source`. It has to be
/// NOT MATERIALIZED: the history is read for the matching keys only, and a
/// record is put together only when it is on the page.
async fn read_page<T>(
    repo: &Repository,
    scope: Scope,
    source: QueryBuilder<'static, Postgres>,
    request: EvidenceRequest,
    map: impl FnMut(PgRow) -> Result<T, sqlx::Error>,
) -> Result<EvidencePage<T>, ApiError> {
    let Repository::Postgres(pool) = repo;
    let listed = Listed::read(pool, scope, request).await?;
    read_listed(pool, listed, source, "records", map).await
}

/// As `read_page`. The matching keys come from `index`, which can leave out
/// columns of `records` that the question does not read.
async fn read_listed<T>(
    pool: &sqlx::PgPool,
    listed: Listed,
    mut source: QueryBuilder<'static, Postgres>,
    index: &'static str,
    map: impl FnMut(PgRow) -> Result<T, sqlx::Error>,
) -> Result<EvidencePage<T>, ApiError> {
    let counted = if listed.everything() {
        // The order can come from an index, and counting needs no columns.
        let mut keys = QueryBuilder::new("");
        listed.push_columns(&mut keys);
        keys.push(" FROM ").push(index).push(" r");
        listed.push_page(&mut source, keys.sql());
        index
    } else {
        source.push(", matching AS MATERIALIZED (SELECT ");
        listed.push_columns(&mut source);
        source.push(" FROM ").push(index).push(" r WHERE ");
        listed.push_condition(&mut source);
        source.push(")");
        listed.push_page(&mut source, "* FROM matching");
        "matching"
    };
    source
        .push(" SELECT r.*, (SELECT count(*) FROM ")
        .push(counted)
        .push(") AS match_count");
    listed.push_records(&mut source);
    listed.push_order(&mut source);
    let rows = source.build().fetch_all(pool).await.map_err(unavailable)?;
    page_from_rows(listed.fields, rows, map)
}

fn page_from_rows<T>(
    fields: Vec<SearchField>,
    rows: Vec<PgRow>,
    map: impl FnMut(PgRow) -> Result<T, sqlx::Error>,
) -> Result<EvidencePage<T>, ApiError> {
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
        fields,
    })
}

/// `{opening}` tells who opened a terminal and from where, `{joins}` adds the
/// events this is kept in.
const OPENED_TERMINALS: &str = r#"
    SELECT opened.*,
        concat_ws(' ',client_id,display_name,session_id,job_id,actor,actor_id,login_id,remote_ip,state,program,close_reason) AS search_text
    FROM (
        SELECT t.client_id,t.session_id,t.job_id,t.state,t.last_status,t.argv,t.cwd,t.cols,t.rows,
            t.idle_timeout_secs,t.flow_window_bytes,t.output_first_seq,t.output_next_seq,
            t.output_retained_first_seq,t.output_retained_bytes,t.output_dropped_bytes,
            t.output_dropped_chunks,t.output_replay_truncated,t.last_input_seq,t.close_reason,t.last_event,
            t.opened_at::text AS opened_at,t.observed_at::text AS observed_at,
            t.opened_at AS opened_stamp,t.observed_at AS observed_stamp,
            a.read_fleet, CASE WHEN a.read_fleet THEN c.display_name END AS display_name,
            (SELECT string_agg(arg,' ' ORDER BY n) FROM jsonb_array_elements_text(t.argv) WITH ORDINALITY p(arg,n)) AS program,
            {opening}
        FROM terminal_sessions t
        CROSS JOIN access a
        -- Foreign keys guarantee both. As outer joins they are left out of a
        -- plan that needs nothing of them.
        LEFT JOIN clients c ON c.id=t.client_id
        LEFT JOIN jobs j ON j.id=t.job_id
        LEFT JOIN operators op ON a.can_identify AND op.id=j.actor_id
        {joins}
    ) opened
"#;

/// A later control or viewing event does not identify the original operator. A
/// login must have both the same actor and session.
const OPENING: &str = r#"dispatch.id AS opening_id,
            CASE WHEN a.read_fleet THEN j.actor_id ELSE dispatch.actor_id END AS actor_id,
            COALESCE(dispatch.username,
                CASE WHEN a.can_identify THEN op.username END,
                CASE WHEN a.read_fleet THEN j.actor_id::text ELSE dispatch.actor_id::text END) AS actor,
            CASE WHEN a.can_identify THEN dispatch.login_id END AS login_id,
            signin.created_at::text AS sign_in_at,signin.remote_ip,COALESCE(counted.events,0) AS events"#;
const OPENING_NOT_ASKED: &str = "NULL::uuid AS opening_id,NULL::uuid AS actor_id,NULL::text AS actor,
            NULL::text AS login_id,NULL::text AS sign_in_at,NULL::text AS remote_ip,NULL::bigint AS events";

/// The opening request, the sign-in before it and the number of events of one
/// terminal, looked up for those of a page.
const EVENTS_OF_ONE: &str = r#"
        LEFT JOIN LATERAL (
            SELECT id,actor_id,created_at,metadata->>'operator_username' AS username,
                metadata->>'operator_session_id' AS login_id
            FROM audit_logs
            WHERE action='job.dispatch_requested' AND metadata->>'job_id'=t.job_id::text
              AND actor_id IS NOT DISTINCT FROM j.actor_id
            ORDER BY created_at,id LIMIT 1
        ) dispatch ON TRUE
        LEFT JOIN LATERAL (
            SELECT created_at,metadata->>'remote_ip' AS remote_ip FROM audit_logs
            WHERE a.can_identify AND action='operator_auth.login_success'
                AND actor_id=dispatch.actor_id AND metadata->>'result'='success'
                AND metadata->>'operator_session_id'=dispatch.login_id
                AND created_at<=dispatch.created_at
            ORDER BY created_at DESC,id DESC LIMIT 1
        ) signin ON TRUE
        LEFT JOIN LATERAL (
            SELECT count(*) AS events FROM audit_logs WHERE metadata->>'job_id'=t.job_id::text
        ) counted ON TRUE"#;

/// The same for all terminals of a question, from the sets below.
const EVENTS_OF_ALL: &str = r#"
        LEFT JOIN openings dispatch ON dispatch.job_id=t.job_id::text
            AND dispatch.actor_id IS NOT DISTINCT FROM j.actor_id
        LEFT JOIN logins signin ON a.can_identify AND signin.login_id=dispatch.login_id
            AND signin.actor_id=dispatch.actor_id AND signin.created_at<=dispatch.created_at
            AND (signin.replaced_at IS NULL OR signin.replaced_at>dispatch.created_at)
        LEFT JOIN (SELECT job_id,count(*) AS events FROM linked GROUP BY job_id) counted
            ON counted.job_id=t.job_id::text"#;

/// One login follows another in the same session, so each one counts until
/// `replaced_at`. Of two at the same moment only the last has any time at all.
const OPENINGS_AND_LOGINS: &str = r#", openings AS MATERIALIZED (
        SELECT DISTINCT ON (job_id,actor_id) * FROM linked
        WHERE action='job.dispatch_requested'
        ORDER BY job_id,actor_id,created_at,id
    ), logins AS MATERIALIZED (
        SELECT metadata->>'operator_session_id' AS login_id,actor_id,created_at,
            metadata->>'remote_ip' AS remote_ip,
            lead(created_at) OVER (
                PARTITION BY metadata->>'operator_session_id',actor_id ORDER BY created_at,id
            ) AS replaced_at
        FROM access a CROSS JOIN audit_logs
        WHERE a.can_identify AND action='operator_auth.login_success' AND metadata->>'result'='success'
            AND metadata->>'operator_session_id'=ANY(ARRAY(SELECT login_id FROM openings))
    )"#;

/// Whether one of these words can be found in the events of a terminal: as
/// part of an ID or an address (`<unknown>` stands for one that could not be
/// read), or in an action or the name of an operator. Actions and names are
/// few and read through an index. A phrase or pattern can reach from one part
/// of a record into the next.
async fn can_name_an_event(pool: &sqlx::PgPool, words: &[&str]) -> Result<bool, ApiError> {
    let digits = |word: &str| {
        word.bytes()
            .all(|byte| byte.is_ascii_hexdigit() || b"-.:".contains(&byte))
    };
    if words.iter().any(|word| {
        word.contains([' ', '*', '?'])
            || digits(word)
            || "<unknown>".contains(&crate::util::fold_case(word))
    }) {
        return Ok(true);
    }
    if words.is_empty() {
        return Ok(false);
    }
    sqlx::query_scalar(&format!(
        r#"
        SELECT EXISTS (
            SELECT 1 FROM (
                ({AUDIT_ACTIONS})
                UNION ALL SELECT username FROM operators
                UNION ALL (
                    WITH RECURSIVE recorded AS (
                        (SELECT metadata->>'operator_username' AS name FROM audit_logs
                            WHERE action='job.dispatch_requested'
                            ORDER BY metadata->>'operator_username' LIMIT 1)
                        UNION ALL
                        SELECT (SELECT later.metadata->>'operator_username' FROM audit_logs later
                            WHERE later.action='job.dispatch_requested'
                              AND later.metadata->>'operator_username'>recorded.name
                            ORDER BY later.metadata->>'operator_username' LIMIT 1)
                        FROM recorded WHERE recorded.name IS NOT NULL
                    )
                    SELECT name FROM recorded WHERE name IS NOT NULL
                )
            ) known(text)
            JOIN unnest($1::text[]) word(pattern) ON lower(known.text) LIKE lower(word.pattern)
        )
        "#
    ))
    .bind(
        words
            .iter()
            .map(|word| format!("%{}%", crate::util::escape_like_pattern(word)))
            .collect::<Vec<_>>(),
    )
    .fetch_one(pool)
    .await
    .map_err(unavailable)
}

impl Repository {
    pub(crate) async fn terminal_evidence(
        &self,
        request: EvidenceRequest,
        admin: bool,
        read_fleet: bool,
    ) -> Result<EvidencePage<TerminalEvidence>, ApiError> {
        let Self::Postgres(pool) = self;
        let listed = Listed::read(pool, Scope::Terminal, request).await?;
        let mut sql = QueryBuilder::new("WITH access AS NOT MATERIALIZED (SELECT ");
        sql.push_bind(admin)
            .push(" AS can_identify, ")
            .push_bind(read_fleet)
            .push(" AS read_fleet)");
        // Who opened a terminal is kept with the opening request and the
        // login before it. When the question can be about them, read the events
        // of all its terminals at once: that is far cheaper than looking them
        // up for each one, and the rows of the page are still looked up.
        let mut words = Vec::new();
        listed.filter.words(&mut words);
        let asked = listed.reads("actor")
            || listed.reads("events")
            || can_name_an_event(pool, &words).await?;
        if asked {
            sql.push(
                ", linked AS MATERIALIZED (
                    SELECT metadata->>'job_id' AS job_id,id,action,actor_id,created_at,
                        metadata->>'operator_username' AS username,
                        metadata->>'operator_session_id' AS login_id
                    FROM audit_logs
                    WHERE metadata->>'job_id'=ANY(ARRAY(SELECT job_id::text FROM terminal_sessions",
            );
            if let Some(ids) = &listed.client_ids {
                sql.push(" WHERE client_id=ANY(")
                    .push_bind(ids.clone())
                    .push("::text[])");
            }
            sql.push(")))").push(OPENINGS_AND_LOGINS);
        } else {
            sql.push(
                ", linked AS (
                    SELECT NULL::text AS job_id,NULL::uuid AS id,NULL::text AS action WHERE FALSE
                )",
            );
        }
        for (name, opening, joins) in [
            ("records", OPENING, EVENTS_OF_ONE),
            if asked {
                ("terminals", OPENING, EVENTS_OF_ALL)
            } else {
                ("terminals", OPENING_NOT_ASKED, "")
            },
        ] {
            sql.push(format!(", {name} AS NOT MATERIALIZED ("))
                .push(
                    OPENED_TERMINALS
                        .replace("{opening}", opening)
                        .replace("{joins}", joins),
                )
                .push(")");
        }
        read_listed(pool, listed, sql, "terminals", |row| {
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
        let rows = sqlx::query(
            "SELECT id,actor_id,action,target,command_hash,metadata,created_at::text AS created_at
            FROM audit_logs event WHERE metadata->>'job_id'=$1
            ORDER BY event.created_at DESC,id DESC LIMIT $2 OFFSET $3",
        )
        .bind(job_id.to_string())
        .bind(limit)
        .bind(offset)
        .fetch_all(pool)
        .await?;
        rows.into_iter().map(audit_log_from_row).collect()
    }
}

impl Repository {
    pub(crate) async fn artifact_evidence(
        &self,
        request: EvidenceRequest,
        access: ArtifactAccess,
    ) -> Result<EvidencePage<ArtifactEvidence>, ApiError> {
        let mut sql = QueryBuilder::new("WITH access AS NOT MATERIALIZED (SELECT ");
        sql.push_bind(access.backups)
            .push(" AS backups, ")
            .push_bind(access.transfers)
            .push(" AS transfers, ")
            .push_bind(access.releases)
            .push(" AS releases, ")
            .push_bind(access.names)
            .push(" AS names), ");
        sql.push(r#"
        authorized AS (
            SELECT b.id, 'Backup'::text AS kind,b.client_id, owner.id AS backup_id,
                COALESCE(CASE WHEN a.names THEN c.display_name END,b.client_id) AS name,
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
        ), records AS NOT MATERIALIZED (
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

/// A saved approval may still need dispatch. Both kinds of outstanding work
/// stay ahead of past decisions in the default order, regardless of age.
#[derive(Serialize)]
pub(crate) struct ApprovalCounts {
    pub(crate) total: i64,
    pub(crate) pending: i64,
    pub(crate) awaiting_dispatch: i64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ApprovalScope {
    pub(crate) client_ids: Option<Vec<String>>,
}

impl Repository {
    pub(crate) async fn approval_counts(
        &self,
        scope: ApprovalScope,
    ) -> Result<ApprovalCounts, ApiError> {
        let Repository::Postgres(pool) = self;
        let ids = scope
            .client_ids
            .map(exact_client_ids)
            .transpose()
            .map_err(invalid)?;
        let row = sqlx::query(
            r#"
            SELECT count(*) AS total,
                   count(*) FILTER (WHERE a.status='pending') AS pending,
                   count(*) FILTER (WHERE a.status='approved' AND j.id IS NULL) AS awaiting_dispatch
            FROM job_approvals a
            LEFT JOIN jobs j ON j.id=a.job_id AND j.approval_id=a.id
            WHERE $1::text[] IS NULL OR a.target_client_ids && $1
            "#,
        )
        .bind(ids)
        .fetch_one(pool)
        .await
        .map_err(unavailable)?;
        Ok(ApprovalCounts {
            total: row.try_get("total").map_err(unavailable)?,
            pending: row.try_get("pending").map_err(unavailable)?,
            awaiting_dispatch: row.try_get("awaiting_dispatch").map_err(unavailable)?,
        })
    }

    pub(crate) async fn approval_evidence(
        &self,
        request: EvidenceRequest,
    ) -> Result<EvidencePage<JobApprovalView>, ApiError> {
        // Leave the stored job payload out even for a request matched by ID.
        let source = QueryBuilder::new(
            r#"
            WITH requests AS (
                SELECT a.id, a.status, a.job_id, a.command_type, a.selector_expression,
                       a.target_client_ids, a.target_count, a.privileged, a.destructive,
                       a.force_unprivileged, a.max_timeout_secs, a.payload_hash, a.request_fingerprint,
                       a.requester_id, a.requester_username, a.requester_role, a.request_reason,
                       a.risk, a.decision_by, a.decision_username, a.decision_reason,
                       a.requested_at::text AS requested_at, a.decided_at::text AS decided_at,
                       a.requested_at AS requested_stamp, a.decided_at AS decided_stamp,
                       j.id IS NOT NULL AS job_recorded,
                       CASE WHEN a.status='approved' AND j.id IS NULL THEN 'awaiting_dispatch'
                            ELSE a.status END AS state
                FROM job_approvals a LEFT JOIN jobs j ON j.id=a.job_id AND j.approval_id=a.id
            ), records AS NOT MATERIALIZED (
                SELECT requests.*,
                    CASE WHEN state IN ('pending','awaiting_dispatch') THEN 0 ELSE 1 END AS priority,
                    concat_ws(' ', id, job_id, command_type, replace(command_type,'_',' '),
                        status, state, replace(state,'_',' '), selector_expression,
                        array_to_string(target_client_ids,' '), requester_username, requester_role,
                        request_reason, risk, decision_username, decision_reason, payload_hash,
                        request_fingerprint) AS search_text
                FROM requests
            )
            "#,
        );
        read_page(
            self,
            Scope::Approval,
            source,
            request,
            job_approval_from_row,
        )
        .await
    }
}
