use axum::{
    extract::{Path, Query, State},
    http::HeaderMap,
    Json,
};

use crate::{
    error::ApiError,
    model::{AuditLogView, GatewaySessionView, JobApprovalView, ListQuery, OperatorSessionView},
    model_file_transfer::FileTransferSessionView,
    model_terminal::TerminalSessionView,
    repository_job_search::evidence::{
        ApprovalCounts, ApprovalScope, ArtifactAccess, ArtifactEvidence, BackupCoverageRequest,
        BackupEvidence, BackupHistoryPage, EvidencePage, EvidenceRequest, RestoreEvidence,
        TerminalEvidence,
    },
    repository_job_search::{
        search_fields, JobSearch, JobSearchPage, JobSearchRequest, JobSearchValue,
        JobSearchValuesQuery, SearchField,
    },
    security::{
        operator_has_scope, role_allows, SCOPE_AUDIT_READ, SCOPE_BACKUPS_READ, SCOPE_CONFIG_READ,
        SCOPE_FLEET_READ, SCOPE_JOBS_READ, SCOPE_SCHEDULES_READ, SCOPE_TERMINAL_READ,
    },
    state::AppState,
};

pub(crate) async fn search_jobs(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<JobSearchRequest>,
) -> Result<Json<JobSearchPage>, ApiError> {
    let access = state
        .require_operator_scope(&headers, SCOPE_FLEET_READ)
        .await?;
    let search = JobSearch::parse(&request)
        .map_err(|error| ApiError::bad_request_with_message("invalid_job_search", error))?;
    if search.uses_field("actor") {
        state.require_operator_role(&headers, "admin").await?;
    }
    if search.uses_field("schedule") {
        state
            .require_operator_scope(&headers, SCOPE_SCHEDULES_READ)
            .await?;
    }
    let read_rollouts = operator_has_scope(&access.operator.scopes, SCOPE_JOBS_READ);
    if search.uses_field("rollout") && !read_rollouts {
        return Err(ApiError::forbidden("operator_scope_insufficient"));
    }
    let mut page = state.repo.search_jobs(&search).await.map_err(|error| {
        if let Some(sqlx::Error::Database(db)) = error.downcast_ref::<sqlx::Error>() {
            if db.code().as_deref() == Some("2201B") {
                return ApiError::bad_request_with_message(
                    "invalid_job_search",
                    format!("Invalid PostgreSQL regular expression: {}", db.message()),
                );
            }
        }
        ApiError::internal(
            "job_search_unavailable",
            "Job history could not be searched.",
            error,
        )
    })?;
    if !read_rollouts {
        page.rollouts.clear();
        for job in &mut page.rows {
            job.has_rollout = None;
        }
    }
    Ok(Json(page))
}

pub(crate) async fn job_search_fields(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<SearchField>>, ApiError> {
    let session = state
        .require_operator_scope(&headers, SCOPE_FLEET_READ)
        .await?;
    let fields = search_fields()
        .into_iter()
        .filter(|field| {
            (field.name != "actor" || role_allows(&session.operator.role, "admin"))
                && (field.name != "rollout"
                    || operator_has_scope(&session.operator.scopes, SCOPE_JOBS_READ))
                && (field.name != "schedule"
                    || operator_has_scope(&session.operator.scopes, SCOPE_SCHEDULES_READ))
        })
        .collect();
    Ok(Json(fields))
}

pub(crate) async fn job_search_values(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<JobSearchValuesQuery>,
) -> Result<Json<Vec<JobSearchValue>>, ApiError> {
    state
        .require_operator_scope(&headers, SCOPE_FLEET_READ)
        .await?;
    if query.field == "actor" {
        state.require_operator_role(&headers, "admin").await?;
    }
    if query.field == "schedule" {
        state
            .require_operator_scope(&headers, SCOPE_SCHEDULES_READ)
            .await?;
    }
    if !matches!(
        query.field.as_str(),
        "target"
            | "client_id"
            | "actor"
            | "actor_id"
            | "schedule"
            | "schedule_id"
            | "source_schedule_id"
    ) {
        return Err(ApiError::bad_request_with_message(
            "invalid_job_search",
            "This field has no remote value hints.",
        ));
    }
    Ok(Json(state.repo.job_search_values(&query).await.map_err(
        ApiError::internal_mapper(
            "job_search_hints_unavailable",
            "Job search hints could not be loaded.",
        ),
    )?))
}

pub(crate) async fn search_approvals(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<EvidenceRequest>,
) -> Result<Json<EvidencePage<JobApprovalView>>, ApiError> {
    state
        .require_operator_scope(&headers, SCOPE_JOBS_READ)
        .await?;
    state.repo.approval_evidence(request).await.map(Json)
}

pub(crate) async fn approval_counts(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(scope): Json<ApprovalScope>,
) -> Result<Json<ApprovalCounts>, ApiError> {
    state
        .require_operator_scope(&headers, SCOPE_JOBS_READ)
        .await?;
    state.repo.approval_counts(scope).await.map(Json)
}

pub(crate) async fn terminal_history(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<EvidenceRequest>,
) -> Result<Json<EvidencePage<TerminalSessionView>>, ApiError> {
    let access = state
        .require_operator_scope(&headers, SCOPE_TERMINAL_READ)
        .await?;
    let fleet = operator_has_scope(&access.operator.scopes, SCOPE_FLEET_READ);
    state.repo.terminal_history(request, fleet).await.map(Json)
}

pub(crate) async fn transfer_history(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<EvidenceRequest>,
) -> Result<Json<EvidencePage<FileTransferSessionView>>, ApiError> {
    let access = state
        .require_operator_scope(&headers, SCOPE_JOBS_READ)
        .await?;
    let fleet = operator_has_scope(&access.operator.scopes, SCOPE_FLEET_READ);
    state.repo.transfer_history(request, fleet).await.map(Json)
}

pub(crate) async fn search_terminals(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<EvidenceRequest>,
) -> Result<Json<EvidencePage<TerminalEvidence>>, ApiError> {
    let access = state
        .require_operator_scope(&headers, SCOPE_TERMINAL_READ)
        .await?;
    if !operator_has_scope(&access.operator.scopes, SCOPE_AUDIT_READ) {
        return Err(ApiError::forbidden("operator_scope_insufficient"));
    }
    let admin = role_allows(&access.operator.role, "admin");
    let read_fleet = operator_has_scope(&access.operator.scopes, SCOPE_FLEET_READ);
    state
        .repo
        .terminal_evidence(request, admin, read_fleet)
        .await
        .map(Json)
}

pub(crate) async fn search_gateway_sessions(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<EvidenceRequest>,
) -> Result<Json<EvidencePage<GatewaySessionView>>, ApiError> {
    state
        .require_operator_scope(&headers, SCOPE_FLEET_READ)
        .await?;
    state.repo.gateway_history(request).await.map(Json)
}

pub(crate) async fn search_operator_sessions(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<EvidenceRequest>,
) -> Result<Json<EvidencePage<OperatorSessionView>>, ApiError> {
    let actor = state.require_operator_role(&headers, "admin").await?;
    let current = actor
        .audit_session_id()
        .ok_or_else(|| ApiError::unauthorized("invalid_operator_session"))?;
    state.repo.session_history(request, current).await.map(Json)
}

pub(crate) async fn search_restores(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<EvidenceRequest>,
) -> Result<Json<EvidencePage<RestoreEvidence>>, ApiError> {
    let actor = state
        .require_operator_scope(&headers, SCOPE_BACKUPS_READ)
        .await?;
    let scopes = &actor.operator.scopes;
    if !operator_has_scope(scopes, SCOPE_FLEET_READ) {
        return Err(ApiError::forbidden("operator_scope_insufficient"));
    }
    state
        .repo
        .restore_history(request, operator_has_scope(scopes, SCOPE_JOBS_READ))
        .await
        .map(Json)
}

pub(crate) async fn search_backups(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<EvidenceRequest>,
) -> Result<Json<BackupHistoryPage>, ApiError> {
    let actor = state
        .require_operator_scope(&headers, SCOPE_BACKUPS_READ)
        .await?;
    let scopes = &actor.operator.scopes;
    state
        .repo
        .backup_history(
            request,
            operator_has_scope(scopes, SCOPE_FLEET_READ),
            operator_has_scope(scopes, SCOPE_SCHEDULES_READ),
        )
        .await
        .map(Json)
}

pub(crate) async fn backup_coverage(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<BackupCoverageRequest>,
) -> Result<Json<Vec<BackupEvidence>>, ApiError> {
    state
        .require_operator_scope(&headers, SCOPE_BACKUPS_READ)
        .await?;
    state
        .repo
        .backup_coverage(request.client_ids)
        .await
        .map(Json)
}

pub(crate) async fn search_artifacts(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<EvidenceRequest>,
) -> Result<Json<EvidencePage<ArtifactEvidence>>, ApiError> {
    let session = state.require_operator(&headers).await?;
    let scopes = &session.operator.scopes;
    let allowed = ArtifactAccess {
        backups: operator_has_scope(scopes, SCOPE_BACKUPS_READ),
        transfers: operator_has_scope(scopes, SCOPE_JOBS_READ),
        releases: operator_has_scope(scopes, SCOPE_CONFIG_READ),
        names: operator_has_scope(scopes, SCOPE_FLEET_READ),
    };
    if !allowed.backups && !allowed.transfers && !allowed.releases {
        return Err(ApiError::forbidden("operator_scope_insufficient"));
    }
    state
        .repo
        .artifact_evidence(request, allowed)
        .await
        .map(Json)
}

pub(crate) async fn linked_job_events(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(job_id): Path<uuid::Uuid>,
    Query(page): Query<ListQuery>,
) -> Result<Json<Vec<AuditLogView>>, ApiError> {
    state
        .require_operator_scope(&headers, SCOPE_AUDIT_READ)
        .await?;
    let limit = crate::util::limit_or_default(page.limit);
    state
        .repo
        .linked_job_events(job_id, page.offset.unwrap_or_default().max(0), limit)
        .await
        .map(Json)
        .map_err(ApiError::internal_mapper(
            "job_audit_unavailable",
            "The events for this job could not be loaded.",
        ))
}
