use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::{Postgres, QueryBuilder};
use vpsman_common::{
    parse_field_expression, ComparisonOperator, Expression, ListValue, Predicate, ScalarValue,
    JOB_STATUSES, JOB_TARGET_STATUSES,
};

/// Every server that has an execution, as `recorded`, with a NULL at its end.
/// There are few servers and many executions: step from one server to the next
/// instead of reading the executions for their names.
pub(super) const RECORDED_SERVERS: &str = "WITH RECURSIVE recorded AS (
    (SELECT client_id FROM job_targets ORDER BY client_id LIMIT 1)
    UNION ALL
    SELECT (SELECT t.client_id FROM job_targets t
            WHERE t.client_id > recorded.client_id
            ORDER BY t.client_id LIMIT 1)
    FROM recorded WHERE recorded.client_id IS NOT NULL
)";

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum Scope {
    Job,
    Target,
    Terminal,
    TerminalHistory,
    Transfer,
    Artifact,
    Backup,
    Restore,
    Gateway,
    OperatorSession,
    Approval,
}

impl Scope {
    pub(super) fn name(self) -> &'static str {
        match self {
            Self::Job => "job",
            Self::Target => "target",
            Self::Terminal => "terminal",
            Self::TerminalHistory => "terminal_history",
            Self::Transfer => "transfer",
            Self::Artifact => "artifact",
            Self::Backup => "backup",
            Self::Restore => "restore",
            Self::Gateway => "gateway",
            Self::OperatorSession => "operator_session",
            Self::Approval => "approval",
        }
    }

    pub(super) fn fields(self) -> Vec<SearchField> {
        match self {
            Self::Job | Self::Target => search_fields()
                .into_iter()
                .filter(|f| f.scope == self.name())
                .collect(),
            Self::Terminal
            | Self::TerminalHistory
            | Self::Transfer
            | Self::Artifact
            | Self::Backup
            | Self::Restore
            | Self::Gateway
            | Self::OperatorSession
            | Self::Approval => super::evidence::fields(self),
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct SearchField {
    pub(crate) name: &'static str,
    pub(crate) aliases: Vec<&'static str>,
    pub(crate) kind: &'static str,
    pub(crate) description: &'static str,
    pub(crate) operators: Vec<&'static str>,
    pub(crate) examples: Vec<&'static str>,
    pub(crate) values: Vec<String>,
    pub(crate) scope: &'static str,
    #[serde(skip)]
    pub(super) sql: &'static str,
}

pub(crate) fn search_fields() -> Vec<SearchField> {
    let mut fields = Vec::new();
    let mut add = |scope,
                   name,
                   aliases: &[&'static str],
                   kind,
                   sql,
                   description,
                   examples: &[&'static str]| {
        fields.push(SearchField {
            name,
            aliases: aliases.to_vec(),
            kind,
            sql,
            description,
            scope,
            operators: if matches!(kind, "integer" | "duration" | "timestamp") {
                vec!["=", "!=", "<", "<=", ">", ">=", "in", "not in"]
            } else if kind == "expression" {
                vec!["=", "!="]
            } else {
                vec!["=", "!=", "in", "not in"]
            },
            examples: examples.to_vec(),
            values: Vec::new(),
        });
    };
    add(
        "job",
        "type",
        &["command_type", "operation"],
        "text",
        "j.command_type",
        "Stored operation type; * and ? are wildcards.",
        &["runtime_config_sync", "network_routing_*"],
    );
    add(
        "job",
        "status",
        &["result"],
        "status",
        "j.status",
        "Overall job status.",
        &["failed", "completed"],
    );
    add(
        "job",
        "rollout",
        &["stages"],
        "rollout",
        "COALESCE(rollout.status,'none')",
        "Delivery state of a staged job. None means it was sent without stages.",
        &["paused", "running", "none"],
    );
    add(
        "job",
        "target",
        &["client_id"],
        "target",
        "",
        "Any recorded target ID or its current VPS name, including historical target IDs.",
        &["v-11"],
    );
    add("job", "target_result", &[], "expression", "", "A quoted expression evaluated against ONE target. Example: target_result = \"id = v-11 && status = failed\". != means no target matches.", &["id = v-11 && status = failed"]);
    add(
        "job",
        "id",
        &["job_id"],
        "text",
        "j.id::text",
        "Job ID.",
        &[],
    );
    add(
        "job",
        "target_count",
        &["targets"],
        "integer",
        "j.target_count",
        "Number of recorded job targets.",
        &["1", "10"],
    );
    add(
        "job",
        "actor_id",
        &[],
        "text",
        "j.actor_id::text",
        "Operator ID; = null finds jobs without an operator.",
        &["null"],
    );
    add(
        "job",
        "actor",
        &["started_by"],
        "text",
        "actor.username",
        "Current operator username. Use source = automation for worker jobs.",
        &[],
    );
    add("job", "source", &[], "source", "CASE WHEN j.source_schedule_id IS NOT NULL THEN 'schedule' WHEN j.actor_id IS NULL THEN 'automation' ELSE 'operator' END", "schedule, automation (no operator or schedule), or operator.", &["automation", "schedule", "operator"]);
    add(
        "job",
        "privileged",
        &[],
        "boolean",
        "j.privileged",
        "Whether this job required privileged authorization.",
        &["true", "false"],
    );
    add(
        "job",
        "schedule_id",
        &["source_schedule_id"],
        "text",
        "j.source_schedule_id::text",
        "Originating schedule ID; = null finds jobs without a schedule.",
        &["null"],
    );
    add(
        "job",
        "schedule",
        &[],
        "text",
        "schedule.name",
        "Current name of the originating schedule.",
        &[],
    );
    add(
        "job",
        "causation_id",
        &[],
        "text",
        "j.causation_id::text",
        "Recorded causation ID.",
        &[],
    );
    add(
        "job",
        "schedule_lineage",
        &[],
        "lineage",
        "lineage.value::text",
        "Any schedule ID in the recorded lineage. != means no ID matches.",
        &[],
    );
    add(
        "job",
        "payload_hash",
        &["hash"],
        "text",
        "j.payload_hash",
        "Stored payload hash.",
        &[],
    );
    add(
        "job",
        "created_at",
        &["created", "started"],
        "timestamp",
        "j.created_at",
        "Job creation time. Use an ISO timestamp with offset, a UTC date, now, or now-24h.",
        &["now-24h", "2026-01-01"],
    );
    add(
        "job",
        "completed_at",
        &["completed"],
        "timestamp",
        "j.completed_at",
        "Completion time; = null selects incomplete jobs.",
        &["now-24h", "null"],
    );
    add("job", "duration", &[], "duration", "CASE WHEN j.completed_at IS NOT NULL THEN GREATEST(0, EXTRACT(EPOCH FROM (j.completed_at-j.created_at))) END", "Completed minus created time, including queueing; incomplete is null. Units: ms, s, m, h, d, w; a bare number is seconds.", &["30s", "5m", "null"]);
    add("job", "age", &[], "duration", "", "Time since creation at the query's reference time; fixed while paging. Units: ms, s, m, h, d, w.", &["1h", "7d"]);
    add(
        "job",
        "timeout",
        &["max_timeout_secs"],
        "duration",
        "j.max_timeout_secs",
        "Configured timeout; bare numbers are seconds.",
        &["30s", "5m"],
    );
    add(
        "job",
        "resource_kind",
        &[],
        "text",
        "j.resource_kind",
        "Stored resource kind, where present.",
        &["file_transfer_session", "null"],
    );
    add(
        "job",
        "resource_id",
        &[],
        "text",
        "j.resource_id::text",
        "Stored resource ID, where present.",
        &[],
    );
    add(
        "target",
        "id",
        &["client_id", "target"],
        "text",
        "t.client_id",
        "Recorded VPS ID.",
        &["v-11"],
    );
    add(
        "target",
        "name",
        &[],
        "text",
        "c.display_name",
        "Current VPS name; historical IDs remain searchable if the VPS was removed.",
        &[],
    );
    add(
        "target",
        "status",
        &[],
        "status",
        "t.status",
        "This target's status, independent of the job's overall status.",
        &["failed", "agent_lost"],
    );
    add(
        "target",
        "exit_code",
        &[],
        "integer",
        "t.exit_code",
        "This target's exit code; unavailable is null.",
        &["0", "1", "null"],
    );
    add(
        "target",
        "message",
        &[],
        "text",
        "t.message",
        "Target result message; use *text* to find a substring.",
        &["*timeout*"],
    );
    add(
        "target",
        "started_at",
        &["started"],
        "timestamp",
        "t.started_at",
        "Target execution start time; not yet started is null.",
        &["now-24h", "null"],
    );
    add(
        "target",
        "completed_at",
        &["completed"],
        "timestamp",
        "t.completed_at",
        "Target completion time.",
        &["now-24h", "null"],
    );
    add(
        "target",
        "deadline_at",
        &["deadline"],
        "timestamp",
        "t.deadline_at",
        "Target execution deadline.",
        &["now", "null"],
    );
    add("target", "duration", &[], "duration", "CASE WHEN t.completed_at IS NOT NULL AND t.started_at IS NOT NULL THEN GREATEST(0, EXTRACT(EPOCH FROM (t.completed_at-t.started_at))) END", "Target execution time; requires both start and completion.", &["30s", "null"]);
    add(
        "target",
        "dispatch_attempts",
        &[],
        "integer",
        "t.dispatch_attempts",
        "Number of dispatch attempts.",
        &["1"],
    );
    add(
        "target",
        "last_dispatch_error",
        &[],
        "text",
        "t.last_dispatch_error",
        "Last stored dispatch error.",
        &["*timeout*"],
    );
    add(
        "target",
        "capability_reason",
        &["capability_degraded_reason"],
        "text",
        "t.capability_degraded_reason",
        "Recorded capability degradation reason.",
        &["null"],
    );
    for field in &mut fields {
        field.values = match (field.kind, field.scope) {
            ("status", "job") => JOB_STATUSES.iter().map(|v| (*v).into()).collect(),
            ("status", _) => JOB_TARGET_STATUSES.iter().map(|v| (*v).into()).collect(),
            ("boolean", _) => vec!["true".into(), "false".into()],
            ("rollout", _) => ["none", "running", "paused", "completed", "aborted"]
                .into_iter()
                .map(str::to_owned)
                .collect(),
            ("source", _) => vec!["automation".into(), "schedule".into(), "operator".into()],
            _ => Vec::new(),
        };
        if field.name == "type" && field.scope == "job" {
            field.values = vpsman_common::job_command_type_labels()
                .iter()
                .map(|name| (*name).to_string())
                .collect();
            field.values.sort();
            field.values.dedup();
        }
    }
    fields
}

/// One piece of the text a plain word is looked up in. A result shows its
/// pieces joined by single spaces, so a word without a space always lies
/// inside one of them, and only the pieces that can hold it are read. Text
/// that repeats another piece with spaces for underscores is left out: a
/// single word is found in the original as well.
#[derive(Clone, Copy, Debug)]
pub(crate) enum Piece {
    /// A UUID column. Nothing but hexadecimal digits and dashes is in it.
    Id(&'static str),
    /// The same characters in a text column: a digest, or an ID inside JSON.
    Hex(&'static str),
    /// ASCII text the system writes itself. Folding it needs no locale.
    Code(&'static str),
    /// Text of people, agents and file systems.
    Text(&'static str),
    /// The same for an expression that is too costly to repeat.
    Built(&'static str),
    /// A fixed word that belongs to the text while the condition holds.
    Word(&'static str, &'static str),
    /// Text of another table. The rows that hold the word are looked up once,
    /// not once per record: `key` has to be one of them. `rows` selects their
    /// keys and ends in WHERE or AND.
    Among {
        key: &'static str,
        rows: &'static str,
        texts: &'static [&'static str],
        shown: &'static str,
    },
}

const JOB_TEXT: &str = "concat_ws(' ',j.id,j.command_type,replace(j.command_type,'_',' '),j.status,j.actor_id,CASE WHEN j.actor_id IS NULL THEN 'worker automation' ELSE 'operator' END,CASE WHEN j.privileged THEN 'privileged' ELSE 'unprivileged' END,j.source_schedule_id,j.causation_id,j.payload_hash)";
const JOB_PIECES: &[Piece] = &[
    Piece::Word("worker", "j.actor_id IS NULL"),
    Piece::Word("automation", "j.actor_id IS NULL"),
    Piece::Word("operator", "j.actor_id IS NOT NULL"),
    Piece::Word("privileged", "j.privileged"),
    Piece::Word("unprivileged", "NOT j.privileged"),
    Piece::Id("j.id"),
    Piece::Id("j.actor_id"),
    Piece::Id("j.source_schedule_id"),
    Piece::Id("j.causation_id"),
    Piece::Code("j.status"),
    Piece::Code("j.command_type"),
    Piece::Hex("j.payload_hash"),
];

#[derive(Clone, Debug)]
pub(super) enum Filter {
    All,
    /// A plain word or phrase. A job is also found by its recorded servers:
    /// `resolve_servers` puts the matching ones in the list.
    Bare(String, Scope, Vec<String>),
    And(Box<Self>, Box<Self>),
    Or(Box<Self>, Box<Self>),
    Not(Box<Self>),
    Target(Box<Self>),
    Compare(SearchField, ComparisonOperator, Value),
    /// Equals one of these values, folded already.
    OneOf(SearchField, Vec<String>),
    Regex(SearchField, String),
}

#[derive(Clone, Debug)]
pub(super) enum Value {
    Text(String),
    Integer(i64),
    Number(f64),
    Boolean(bool),
    Time(DateTime<Utc>),
    Null,
}

pub(super) fn parse(input: &str, now: DateTime<Utc>) -> Result<Filter, String> {
    parse_history(input, Scope::Job, now)
}

pub(super) fn parse_history(
    input: &str,
    scope: Scope,
    now: DateTime<Utc>,
) -> Result<Filter, String> {
    // Bound SQL expansion, not history depth. 16 KiB supports long ID lists in
    // one operator query while rejecting accidental pasted command output.
    if input.len() > 16 * 1024 {
        return Err("Search expressions may contain at most 16 KiB.".into());
    }
    // Treat a pasted absolute path as a search term. Regex operators are
    // available explicitly on the individual fields.
    if matches!(
        scope,
        Scope::Backup | Scope::TerminalHistory | Scope::Transfer
    ) && input.trim().starts_with('/')
    {
        return Ok(Filter::Bare(input.trim().into(), scope, Vec::new()));
    }
    let mut budget = 256;
    parse_scoped(input, scope, now, &mut budget)
}

fn parse_scoped(
    input: &str,
    scope: Scope,
    now: DateTime<Utc>,
    budget: &mut usize,
) -> Result<Filter, String> {
    let Some(expression) = parse_field_expression(input)? else {
        return Ok(Filter::All);
    };
    convert(expression, scope, now, budget)
}

fn convert(
    expression: Expression,
    scope: Scope,
    now: DateTime<Utc>,
    budget: &mut usize,
) -> Result<Filter, String> {
    *budget = budget
        .checked_sub(1)
        .ok_or("Search has too many conditions (maximum 256 expression nodes).")?;
    Ok(match expression {
        Expression::And(a, b) => Filter::And(
            Box::new(convert(*a, scope, now, budget)?),
            Box::new(convert(*b, scope, now, budget)?),
        ),
        Expression::Or(a, b) => Filter::Or(
            Box::new(convert(*a, scope, now, budget)?),
            Box::new(convert(*b, scope, now, budget)?),
        ),
        Expression::Not(a) => Filter::Not(Box::new(convert(*a, scope, now, budget)?)),
        Expression::Predicate(Predicate::Bare(value)) if value == "*" => Filter::All,
        Expression::Predicate(Predicate::Bare(value)) => Filter::Bare(value, scope, Vec::new()),
        Expression::Predicate(Predicate::Comparison {
            field,
            operator,
            value: ScalarValue::Literal(value),
        }) => {
            let field = find_field(&field, scope)?;
            if field.kind == "expression" {
                if !matches!(operator, ComparisonOperator::Eq | ComparisonOperator::NotEq) {
                    return Err(
                        "target_result supports only = or != with a quoted target expression."
                            .into(),
                    );
                }
                let inner =
                    Filter::Target(Box::new(parse_scoped(&value, Scope::Target, now, budget)?));
                if operator == ComparisonOperator::NotEq {
                    Filter::Not(Box::new(inner))
                } else {
                    inner
                }
            } else {
                comparison(field, operator, &value, now)?
            }
        }
        Expression::Predicate(Predicate::Membership {
            field,
            negated,
            values,
        }) => {
            let field = find_field(&field, scope)?;
            if field.kind == "expression" {
                return Err("target_result uses = with a quoted target expression.".into());
            }
            let mut filters = Vec::new();
            for value in values {
                *budget = budget
                    .checked_sub(1)
                    .ok_or("Search has too many list values.")?;
                filters.push(match value {
                    ListValue::Literal(value) => {
                        comparison(field.clone(), ComparisonOperator::Eq, &value, now)?
                    }
                    ListValue::Regex(pattern) if is_text(&field) => {
                        Filter::Regex(field.clone(), pattern.as_str().to_owned())
                    }
                    ListValue::Regex(_) => {
                        return Err(format!(
                            "{} does not support regular expressions.",
                            field.name
                        ))
                    }
                });
            }
            let inner = match plain_values(&field, &filters) {
                Some(values) => Filter::OneOf(field, values),
                None => filters
                    .into_iter()
                    .reduce(|a, b| Filter::Or(Box::new(a), Box::new(b)))
                    .ok_or("Lists must contain at least one value.")?,
            };
            if negated {
                Filter::Not(Box::new(inner))
            } else {
                inner
            }
        }
        Expression::Predicate(_) => {
            return Err("This selector is not a Job history search field.".into())
        }
    })
}

/// The values of a list that one lookup can answer: plain ASCII text of a
/// column. Comparing them one after the other folds the column every time.
fn plain_values(field: &SearchField, filters: &[Filter]) -> Option<Vec<String>> {
    (filters.len() > 1 && matches!(field.kind, "text" | "status" | "source" | "rollout"))
        .then(|| {
            filters
                .iter()
                .map(|filter| match filter {
                    Filter::Compare(_, ComparisonOperator::Eq, Value::Text(value))
                        if value.is_ascii() && !value.contains(['*', '?']) =>
                    {
                        Some(value.to_ascii_lowercase())
                    }
                    _ => None,
                })
                .collect()
        })
        .flatten()
}

fn find_field(name: &str, scope: Scope) -> Result<SearchField, String> {
    let name = name.to_ascii_lowercase();
    let name = name
        .strip_prefix("job.")
        .filter(|_| scope == Scope::Job)
        .unwrap_or(&name);
    scope
        .fields()
        .into_iter()
        .find(|f| f.name == name || f.aliases.contains(&name))
        .ok_or_else(|| {
            format!(
                "Unknown {} field '{name}'. Choose a field from the search hints.",
                scope.name()
            )
        })
}

fn is_text(field: &SearchField) -> bool {
    matches!(
        field.kind,
        "text" | "status" | "source" | "rollout" | "target" | "lineage" | "approval_server"
    )
}

fn comparison(
    field: SearchField,
    op: ComparisonOperator,
    raw: &str,
    now: DateTime<Utc>,
) -> Result<Filter, String> {
    let ordered = !matches!(op, ComparisonOperator::Eq | ComparisonOperator::NotEq);
    if ordered && !matches!(field.kind, "integer" | "duration" | "timestamp") {
        return Err(format!("{} supports =, !=, in and not in.", field.name));
    }
    let value = if raw.eq_ignore_ascii_case("null") {
        if ordered {
            return Err("Use = null or != null for missing values.".into());
        }
        if matches!(field.kind, "target" | "lineage" | "approval_server") {
            return Err(format!(
                "{} is a collection; use target_count or a negated membership expression.",
                field.name
            ));
        }
        Value::Null
    } else {
        match field.kind {
            "integer" => Value::Integer(
                raw.parse()
                    .map_err(|_| format!("{} expects a whole number.", field.name))?,
            ),
            "duration" => Value::Number(duration_seconds(raw)?),
            "timestamp" => Value::Time(timestamp(raw, now)?),
            "boolean" => Value::Boolean(match raw.to_ascii_lowercase().as_str() {
                "true" => true,
                "false" => false,
                _ => return Err(format!("{} expects true or false.", field.name)),
            }),
            _ => {
                if matches!(field.kind, "status" | "source" | "rollout")
                    && !raw.contains(['*', '?'])
                    && !field.values.iter().any(|v| v.eq_ignore_ascii_case(raw))
                {
                    return Err(format!("Unknown {} value '{raw}'.", field.name));
                }
                Value::Text(raw.into())
            }
        }
    };
    Ok(Filter::Compare(field, op, value))
}

pub(super) fn duration_seconds(raw: &str) -> Result<f64, String> {
    let split = raw
        .find(|c: char| c.is_ascii_alphabetic())
        .unwrap_or(raw.len());
    let number: f64 = raw[..split]
        .parse()
        .map_err(|_| "Expected a duration such as 30s, 5m or 1h.")?;
    let factor = match raw[split..].to_ascii_lowercase().as_str() {
        "" | "s" => 1.0,
        "ms" => 0.001,
        "m" => 60.0,
        "h" => 3600.0,
        "d" => 86400.0,
        "w" => 604800.0,
        _ => return Err("Duration units are ms, s, m, h, d or w.".into()),
    };
    let value = number * factor;
    if !value.is_finite() || value < 0.0 {
        return Err("Duration must be a finite, nonnegative number.".into());
    }
    Ok(value)
}

fn timestamp(raw: &str, now: DateTime<Utc>) -> Result<DateTime<Utc>, String> {
    if raw == "now" {
        return Ok(now);
    }
    if let Some(duration) = raw.strip_prefix("now-") {
        let millis = duration_seconds(duration)? * 1000.0;
        if millis > i64::MAX as f64 {
            return Err("Relative time is out of range.".into());
        }
        return now
            .checked_sub_signed(chrono::Duration::milliseconds(millis as i64))
            .ok_or("Relative time is out of range.".into());
    }
    DateTime::parse_from_rfc3339(raw)
        .map(|t| t.with_timezone(&Utc))
        .or_else(|_| {
            chrono::NaiveDate::parse_from_str(raw, "%Y-%m-%d")
                .map(|d| d.and_hms_opt(0, 0, 0).unwrap().and_utc())
        })
        .map_err(|_| {
            "Expected an ISO timestamp with a timezone, a UTC date, now, or now-24h.".into()
        })
}

pub(super) fn like_pattern(value: &str, contains: bool) -> String {
    let mut result = String::new();
    if contains {
        result.push('%');
    }
    for c in value.chars() {
        match c {
            '*' => result.push('%'),
            '?' => result.push('_'),
            '%' | '_' | '\\' => {
                result.push('\\');
                result.push(c);
            }
            _ => result.push(c),
        }
    }
    if contains {
        result.push('%');
    }
    result
}

impl Filter {
    pub(super) fn uses_field(&self, name: &str) -> bool {
        match self {
            Self::Compare(field, ..) | Self::OneOf(field, _) | Self::Regex(field, _) => {
                field.scope == "job" && field.name == name
            }
            Self::And(a, b) | Self::Or(a, b) => a.uses_field(name) || b.uses_field(name),
            Self::Not(a) | Self::Target(a) => a.uses_field(name),
            _ => false,
        }
    }

    /// Whether the condition names a field. A plain word names none of them.
    pub(super) fn reads(&self, name: &str) -> bool {
        match self {
            Self::All | Self::Bare(..) => false,
            Self::Compare(field, ..) | Self::OneOf(field, _) | Self::Regex(field, _) => {
                field.name == name
            }
            Self::And(a, b) | Self::Or(a, b) => a.reads(name) || b.reads(name),
            Self::Not(a) | Self::Target(a) => a.reads(name),
        }
    }

    pub(super) fn words<'a>(&'a self, output: &mut Vec<&'a str>) {
        match self {
            Self::Bare(raw, ..) => output.push(raw),
            Self::And(a, b) | Self::Or(a, b) => {
                a.words(output);
                b.words(output);
            }
            Self::Not(a) | Self::Target(a) => a.words(output),
            _ => {}
        }
    }

    /// Every plain word that is also looked up among the servers of a job.
    fn server_words<'a>(&'a mut self, output: &mut Vec<(&'a str, &'a mut Vec<String>)>) {
        match self {
            Self::Bare(raw, Scope::Job, servers) => output.push((raw, servers)),
            Self::And(a, b) | Self::Or(a, b) => {
                a.server_words(output);
                b.server_words(output);
            }
            Self::Not(a) => a.server_words(output),
            _ => {}
        }
    }

    /// Finds the servers the plain words name. A server that was removed is
    /// still found by its recorded ID.
    pub(super) async fn resolve_servers(
        &mut self,
        connection: &mut sqlx::PgConnection,
    ) -> Result<(), sqlx::Error> {
        let mut words = Vec::new();
        self.server_words(&mut words);
        if words.is_empty() {
            return Ok(());
        }
        let patterns: Vec<String> = words.iter().map(|(raw, _)| text_pattern(raw)).collect();
        let found: Vec<(i64, String)> = sqlx::query_as(&format!(
            r#"
            {RECORDED_SERVERS}
            SELECT word.position, recorded.client_id
            FROM recorded
            LEFT JOIN clients c ON c.id=recorded.client_id
            JOIN unnest($1::text[]) WITH ORDINALITY AS word(pattern,position)
              ON concat_ws(' ',recorded.client_id,c.display_name) ILIKE word.pattern ESCAPE '\'
            WHERE recorded.client_id IS NOT NULL
            "#
        ))
        .bind(patterns)
        .fetch_all(connection)
        .await?;
        for (position, client_id) in found {
            words[position as usize - 1].1.push(client_id);
        }
        Ok(())
    }

    pub(super) fn regexes(&self, output: &mut Vec<String>) {
        match self {
            Self::Regex(_, pattern) => output.push(pattern.clone()),
            Self::And(a, b) | Self::Or(a, b) => {
                a.regexes(output);
                b.regexes(output);
            }
            Self::Not(a) | Self::Target(a) => a.regexes(output),
            _ => {}
        }
    }

    pub(super) fn push(&self, sql: &mut QueryBuilder<'static, Postgres>, now: DateTime<Utc>) {
        match self {
            Self::All => {
                sql.push("TRUE");
            }
            Self::And(a, b) | Self::Or(a, b) => {
                sql.push("(");
                a.push(sql, now);
                sql.push(if matches!(self, Self::And(..)) {
                    " AND "
                } else {
                    " OR "
                });
                b.push(sql, now);
                sql.push(")");
            }
            Self::Not(a) => {
                sql.push("(NOT (");
                a.push(sql, now);
                sql.push("))");
            }
            Self::Target(a) => {
                target_start(sql);
                a.push(sql, now);
                sql.push(")");
            }
            Self::Bare(raw, scope, servers) => {
                sql.push("(");
                match scope {
                    Scope::Job => push_words(sql, raw, JOB_TEXT, JOB_PIECES),
                    Scope::Target => push_words(sql, raw, "concat_ws(' ',t.client_id,c.display_name,t.status,t.message,t.exit_code,t.capability_degraded_reason)", &[]),
                    _ => push_words(sql, raw, "r.search_text", super::evidence::pieces(*scope)),
                }
                if *scope == Scope::Terminal {
                    sql.push(" OR r.job_id::text IN (SELECT linked.job_id FROM linked WHERE ");
                    push_words(
                        sql,
                        raw,
                        "concat_ws(' ',linked.id,linked.action)",
                        &[Piece::Id("linked.id"), Piece::Text("linked.action")],
                    );
                    sql.push(")");
                }
                if !servers.is_empty() {
                    sql.push(" OR EXISTS (SELECT 1 FROM job_targets t WHERE t.job_id=j.id AND t.client_id=ANY(")
                        .push_bind(servers.clone())
                        .push("::text[]))");
                }
                sql.push(")");
            }
            Self::Compare(field, op, value) => {
                if field.kind == "target" {
                    let Value::Text(value) = value else {
                        unreachable!()
                    };
                    if *op == ComparisonOperator::NotEq {
                        sql.push("NOT (");
                    }
                    target_match(sql, value, false);
                    if *op == ComparisonOperator::NotEq {
                        sql.push(")");
                    }
                    return;
                }
                // Collection != means no member matches; it is not satisfied
                // merely because a different target/lineage member exists.
                let collection = matches!(field.kind, "target" | "lineage" | "approval_server");
                if collection && *op == ComparisonOperator::NotEq {
                    sql.push("NOT (");
                }
                collection_start(sql, field);
                if let Value::Text(text) = value {
                    text_match(
                        sql,
                        field.sql,
                        text,
                        false,
                        *op == ComparisonOperator::NotEq && !collection,
                    );
                    if collection {
                        sql.push(")");
                    }
                    if collection && *op == ComparisonOperator::NotEq {
                        sql.push(")");
                    }
                    return;
                }
                push_field(sql, field, now);
                if matches!(value, Value::Null) {
                    sql.push(if *op == ComparisonOperator::Eq {
                        " IS NULL"
                    } else {
                        " IS NOT NULL"
                    });
                } else {
                    sql.push(match op {
                        ComparisonOperator::Eq => " = ",
                        ComparisonOperator::NotEq => " <> ",
                        ComparisonOperator::Lt => " < ",
                        ComparisonOperator::Lte => " <= ",
                        ComparisonOperator::Gt => " > ",
                        ComparisonOperator::Gte => " >= ",
                    });
                    match value {
                        Value::Integer(n) => {
                            sql.push_bind(*n);
                        }
                        Value::Number(n) => {
                            sql.push_bind(*n);
                        }
                        Value::Boolean(v) => {
                            sql.push_bind(*v);
                        }
                        Value::Time(t) => {
                            sql.push_bind(*t);
                        }
                        _ => unreachable!(),
                    }
                }
                if collection {
                    sql.push(")");
                }
                if collection && *op == ComparisonOperator::NotEq {
                    sql.push(")");
                }
            }
            Self::OneOf(field, values) => {
                sql.push("lower(")
                    .push(field.sql)
                    .push(") = ANY(")
                    .push_bind(values.clone())
                    .push("::text[])");
            }
            Self::Regex(field, pattern) => {
                if field.kind == "target" {
                    target_match(sql, pattern, true);
                    return;
                }
                collection_start(sql, field);
                push_field(sql, field, now);
                sql.push(" ~ ").push_bind(pattern.clone());
                if matches!(field.kind, "target" | "lineage" | "approval_server") {
                    sql.push(")");
                }
            }
        }
    }
}

/// Words without a wildcard are found anywhere in the text.
fn text_pattern(raw: &str) -> String {
    like_pattern(raw, !raw.contains(['*', '?']))
}

/// The condition that `text` contains what was typed. `pieces` are the parts
/// of that text. A single word is looked up in them alone. A phrase and a
/// pattern can reach across pieces: they are compared with the whole text,
/// but only where a piece holds their most telling word.
fn push_words(
    sql: &mut QueryBuilder<'static, Postgres>,
    raw: &str,
    text: &'static str,
    pieces: &[Piece],
) {
    let word = raw
        .split([' ', '*', '?'])
        .filter(|word| !word.is_empty())
        .max_by_key(|word| (!id_characters(word), word.len()))
        .filter(|_| !pieces.is_empty());
    if let Some(word) = word {
        sql.push("(");
        push_pieces(sql, word, pieces);
        sql.push(") IS TRUE");
        if word.len() == raw.len() {
            return;
        }
        sql.push(" AND ");
    }
    sql.push(text)
        .push(" ILIKE ")
        .push_bind(text_pattern(raw))
        .push(" ESCAPE '\\'");
}

fn id_characters(word: &str) -> bool {
    word.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
}

/// The condition that one of the pieces contains these characters. `*` and `?`
/// stand for themselves.
pub(crate) fn push_pieces(sql: &mut QueryBuilder<'static, Postgres>, word: &str, pieces: &[Piece]) {
    let pattern = format!("%{}%", crate::util::escape_like_pattern(word));
    // The C locale folds ASCII only, and much faster. It gives the same answer
    // for an ASCII word unless the text itself has letters outside ASCII.
    let fold = if word.is_ascii() {
        " COLLATE \"C\""
    } else {
        ""
    };
    // ILIKE folds the pattern again for every text it is compared with.
    let mut any = false;
    for piece in pieces {
        let start = |sql: &mut QueryBuilder<'static, Postgres>, any: &mut bool| {
            if std::mem::replace(any, true) {
                sql.push(" OR ");
            }
        };
        let like = |sql: &mut QueryBuilder<'static, Postgres>, expression: &str, fold: &str| {
            sql.push("lower(")
                .push(expression)
                .push(fold)
                .push(") LIKE ");
            if fold.is_empty() {
                sql.push("lower(").push_bind(pattern.clone()).push(")");
            } else {
                sql.push_bind(pattern.to_ascii_lowercase());
            }
        };
        match *piece {
            Piece::Id(column) => {
                let complete = (word.len() == 36)
                    .then(|| uuid::Uuid::try_parse(word).ok())
                    .flatten();
                if let Some(id) = complete {
                    start(sql, &mut any);
                    sql.push(column).push("=").push_bind(id);
                } else if id_characters(word) && word.len() < 36 {
                    start(sql, &mut any);
                    sql.push(column)
                        .push("::text LIKE ")
                        .push_bind(pattern.to_ascii_lowercase());
                }
            }
            Piece::Hex(column) => {
                if id_characters(word) {
                    start(sql, &mut any);
                    like(sql, column, fold);
                }
            }
            Piece::Code(column) => {
                start(sql, &mut any);
                like(sql, column, fold);
            }
            Piece::Text(column) => {
                start(sql, &mut any);
                like(sql, column, fold);
                if !fold.is_empty() {
                    sql.push(" OR (octet_length(")
                        .push(column)
                        .push(")>char_length(")
                        .push(column)
                        .push(") AND ");
                    like(sql, column, "");
                    sql.push(")");
                }
            }
            Piece::Built(expression) => {
                start(sql, &mut any);
                like(sql, expression, "");
            }
            Piece::Word(shown, condition) => {
                if shown.contains(&crate::util::fold_case(word)) {
                    start(sql, &mut any);
                    sql.push(condition);
                }
            }
            Piece::Among {
                key,
                rows,
                texts,
                shown,
            } => {
                start(sql, &mut any);
                sql.push("(")
                    .push(shown)
                    .push(" AND ")
                    .push(key)
                    .push(" IN (")
                    .push(rows)
                    .push(" (");
                for (index, text) in texts.iter().enumerate() {
                    if index > 0 {
                        sql.push(" OR ");
                    }
                    like(sql, text, "");
                }
                sql.push(")))");
            }
        }
    }
    if !any {
        sql.push("FALSE");
    }
}

fn target_start(sql: &mut QueryBuilder<'static, Postgres>) {
    sql.push("EXISTS (SELECT 1 FROM job_targets t LEFT JOIN clients c ON c.id=t.client_id WHERE t.job_id=j.id AND ");
}

fn collection_start(sql: &mut QueryBuilder<'static, Postgres>, field: &SearchField) {
    match field.kind {
        "lineage" => {
            sql.push("EXISTS (SELECT 1 FROM unnest(j.schedule_lineage) lineage(value) WHERE ")
        }
        "approval_server" => {
            sql.push("EXISTS (SELECT 1 FROM unnest(r.target_client_ids) approved_server(id) WHERE ")
        }
        _ => return,
    };
}

fn push_field(sql: &mut QueryBuilder<'static, Postgres>, field: &SearchField, now: DateTime<Utc>) {
    match field.kind {
        "lineage" => {
            sql.push("lineage.value::text");
        }
        _ if field.name == "age" && field.scope == "job" => {
            sql.push("EXTRACT(EPOCH FROM (")
                .push_bind(now)
                .push(" - j.created_at))");
        }
        _ => {
            sql.push(field.sql);
        }
    }
}

fn text_match(
    sql: &mut QueryBuilder<'static, Postgres>,
    field: &str,
    value: &str,
    regex: bool,
    negative: bool,
) {
    if regex {
        sql.push(field).push(" ~ ").push_bind(value.to_string());
    } else if value.contains(['*', '?']) {
        sql.push(field)
            .push(if negative { " NOT ILIKE " } else { " ILIKE " })
            .push_bind(like_pattern(value, false))
            .push(" ESCAPE '\\'");
    } else {
        // Equality can use a folded-value index; LIKE wildcards are opt-in.
        sql.push("lower(")
            .push(field)
            .push(")")
            .push(if negative { " <> lower(" } else { " = lower(" })
            .push_bind(value.to_string())
            .push(")");
    }
}

fn target_match(sql: &mut QueryBuilder<'static, Postgres>, value: &str, regex: bool) {
    // Resolve matching targets as a set before joining jobs. The UNION keeps
    // an ID/name collision from duplicating jobs and allows historical lookup
    // without one dependent subquery for every retained execution.
    sql.push("j.id IN (SELECT t.job_id FROM job_targets t WHERE ");
    text_match(sql, "t.client_id", value, regex, false);
    sql.push(" UNION SELECT t.job_id FROM job_targets t JOIN clients c ON c.id=t.client_id WHERE ");
    text_match(sql, "c.display_name", value, regex, false);
    sql.push(")");
}
