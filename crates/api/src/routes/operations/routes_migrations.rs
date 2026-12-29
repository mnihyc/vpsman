use axum::{
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use uuid::Uuid;
use vpsman_common::{encode_json, payload_hash, JobCommand, DEFAULT_MAX_JOB_TIMEOUT_SECS};
use vpsman_server_core::{JOB_STATUS_QUEUED, TARGET_STATUS_QUEUED};

use crate::{
    error::ApiError,
    model::{
        CreateJobResponse, CreateMigrationLinkRequest, CreateMigrationRunRequest,
        CreateMigrationRunResponse, ListQuery, MigrationLinkStatus, MigrationLinkView,
        RestorePlanStatus,
    },
    privilege::{
        verify_privilege_intent, DbPrivilegeIntent, JobPrivilegeIntent, JobPrivilegeIntentInput,
    },
    repository_migrations::MigrationWrite,
    routes_jobs::{
        create_job_target_counts_from_statuses, effective_job_max_timeout_secs,
        existing_job_response_for_id, request_fingerprint_for_job, target_capabilities_from_agents,
        validate_restore_archive_binding,
    },
    security::{operator_has_scope, SCOPE_BACKUPS_READ},
    state::AppState,
};

const MAX_MIGRATION_NOTE_BYTES: usize = 1024;

pub(crate) async fn list_migration_links(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<ListQuery>,
) -> Result<Json<Vec<MigrationLinkView>>, ApiError> {
    let _operator = state
        .require_operator_scope(&headers, SCOPE_BACKUPS_READ)
        .await?;
    crate::util::validate_definition_page(&query)?;
    Ok(Json(
        state
            .repo
            .query_migration_links(&query)
            .await
            .map_err(ApiError::internal_mapper(
                "migration_links_unavailable",
                "Migration links could not be loaded.",
            ))?,
    ))
}

pub(crate) async fn create_migration_link(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<CreateMigrationLinkRequest>,
) -> Result<(StatusCode, Json<MigrationLinkView>), ApiError> {
    let operator = state
        .require_operator_role_and_scope(&headers, "operator", "backups:write")
        .await?;
    validate_create_migration_link(&request)?;
    let restore_plan = state
        .repo
        .find_restore_plan(request.restore_plan_id)
        .await
        .map_err(ApiError::internal_mapper(
            "migration_restore_plan_unavailable",
            "The migration restore plan could not be loaded.",
        ))?
        .ok_or_else(|| ApiError::bad_request("migration_restore_plan_not_found"))?;
    validate_migration_route(&restore_plan)?;
    if restore_plan.status != RestorePlanStatus::PlannedMetadataOnly.as_str() {
        return Err(ApiError::conflict(
            "migration_restore_plan_not_metadata_only",
        ));
    }
    verify_migration_link_privilege(&state, &request, &restore_plan).await?;
    Ok((
        StatusCode::CREATED,
        Json(record_migration_link_or_conflict(&state, &request, &restore_plan, &operator).await?),
    ))
}

pub(crate) async fn create_migration_run(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(mut request): Json<CreateMigrationRunRequest>,
) -> Result<(StatusCode, Json<CreateMigrationRunResponse>), ApiError> {
    let operator = state
        .require_operator_role_and_scope(&headers, "operator", "backups:write")
        .await?;
    if !operator_has_scope(&operator.operator.scopes, "jobs:write") {
        return Err(ApiError::forbidden("operator_scope_insufficient"));
    }
    validate_create_migration_link(&request.link)?;
    let restore_plan = state
        .repo
        .find_restore_plan(request.link.restore_plan_id)
        .await
        .map_err(ApiError::internal_mapper(
            "migration_restore_plan_unavailable",
            "The migration restore plan could not be loaded.",
        ))?
        .ok_or_else(|| ApiError::bad_request("migration_restore_plan_not_found"))?;
    validate_migration_route(&restore_plan)?;
    if restore_plan.status != RestorePlanStatus::PlannedMetadataOnly.as_str() {
        return Err(ApiError::conflict(
            "migration_restore_plan_not_metadata_only",
        ));
    }
    ensure_migration_run_job_matches_plan(&request, &restore_plan)?;
    verify_migration_link_privilege(&state, &request.link, &restore_plan).await?;
    let plan = preflight_migration_restore_job(&state, &mut request).await?;
    let recorded = state
        .repo
        .record_migration_run_restore_job(
            &request.link,
            &restore_plan,
            &operator,
            plan.job_id,
            &request.job,
            &plan.command_hash,
            &plan.request_fingerprint,
            &plan.resolved_targets,
        )
        .await
        .map_err(|error| {
            if error
                .to_string()
                .contains("migration_link_conflicts_with_request")
            {
                ApiError::conflict("migration_link_conflicts_with_request")
            } else if error
                .to_string()
                .contains("job_id_reused_with_different_request")
            {
                ApiError::conflict("job_id_reused_with_different_request")
            } else {
                ApiError::internal(
                    "migration_run_create_failed",
                    "The migration run could not be created.",
                    error,
                )
            }
        })?;
    let (status, migration_link, restore_job) = match recorded {
        MigrationWrite::Created(link) => {
            crate::job_dispatcher::wake_job_dispatcher();
            (
                StatusCode::CREATED,
                link,
                migration_restore_job_response(&state, &plan),
            )
        }
        MigrationWrite::Existing(link) => {
            let job = existing_job_response_for_id(
                &state,
                &operator,
                plan.job_id,
                &plan.request_fingerprint,
                false,
            )
            .await?
            .ok_or_else(|| ApiError::conflict("migration_restore_job_not_found"))?;
            (StatusCode::OK, link, job)
        }
    };
    Ok((
        status,
        Json(CreateMigrationRunResponse {
            migration_link,
            restore_job,
        }),
    ))
}

struct MigrationRestoreJobPlan {
    job_id: Uuid,
    command_hash: String,
    request_fingerprint: String,
    resolved_targets: Vec<String>,
    max_timeout_secs: u64,
}

async fn record_migration_link_or_conflict(
    state: &AppState,
    request: &CreateMigrationLinkRequest,
    restore_plan: &MigrationLinkRestorePlan,
    operator: &crate::model::AuthContext,
) -> Result<MigrationLinkView, ApiError> {
    state
        .repo
        .record_migration_link(
            request,
            restore_plan,
            operator,
            MigrationLinkStatus::LinkedMetadataOnly,
        )
        .await
        .map_err(|error| {
            if error.to_string().contains("migration_link_already_exists") {
                ApiError::conflict("migration_link_already_exists")
            } else {
                ApiError::internal(
                    "migration_link_create_failed",
                    "The migration link could not be created.",
                    error,
                )
            }
        })
}

async fn preflight_migration_restore_job(
    state: &AppState,
    request: &mut CreateMigrationRunRequest,
) -> Result<MigrationRestoreJobPlan, ApiError> {
    if !request.job.privileged {
        return Err(ApiError::forbidden("operator_scope_insufficient"));
    }
    let job_id = request
        .job
        .job_id
        .ok_or_else(|| ApiError::conflict("job_id_required"))?;
    if job_id == Uuid::nil() {
        return Err(ApiError::bad_request("job_id_invalid"));
    }
    let effective_max_timeout_secs =
        effective_job_max_timeout_secs(request.job.max_timeout_secs, state.max_job_timeout_secs())?;
    request.job.max_timeout_secs = Some(effective_max_timeout_secs);
    let targets = request.job.fixed_target_ids()?;
    let resolved_agents = state
        .repo
        .list_agents_for_client_ids(&targets)
        .await
        .map_err(ApiError::internal_mapper(
            "migration_targets_resolve_failed",
            "Migration targets could not be resolved.",
        ))?;
    if targets
        .iter()
        .any(|target| !resolved_agents.iter().any(|agent| agent.id == *target))
    {
        return Err(ApiError::conflict("fixed_target_not_found"));
    }
    if targets.iter().any(|target| {
        resolved_agents.iter().any(|agent| {
            agent.id == *target && matches!(agent.status.as_str(), "revoked" | "deleted")
        })
    }) {
        return Err(ApiError::conflict("fixed_target_unavailable"));
    }
    let command = request.job.job_command()?;
    if request.job.rollout.is_some() {
        return Err(ApiError::bad_request("migration_job_rollout_unsupported"));
    }
    validate_restore_archive_binding(state, &command, &targets).await?;
    let command_payload = encode_json(&command).map_err(|error| {
        ApiError::internal(
            "migration_restore_job_prepare_failed",
            "The migration restore job could not be prepared.",
            anyhow::anyhow!(error),
        )
    })?;
    let command_hash = payload_hash(&command_payload);
    let job_fingerprint = request_fingerprint_for_job(&request.job, &command_hash, &targets, None)?;
    // Two drafts may describe identical copies. An ordinary restore or
    // another draft cannot be used as evidence for this migration.
    let request_fingerprint = migration_fingerprint(request.link.restore_plan_id, &job_fingerprint);
    let privilege_intent = JobPrivilegeIntent::new(JobPrivilegeIntentInput {
        selector_expression: &request.job.selector_expression,
        command_type: request.job.command_type_label(),
        operation_payload_hash: &command_hash,
        rollout_policy_hash: None,
        resolved_targets: &targets,
        max_timeout_secs: request
            .job
            .max_timeout_secs
            .unwrap_or(DEFAULT_MAX_JOB_TIMEOUT_SECS),
        force_unprivileged: request.job.force_unprivileged,
        privileged: request.job.privileged,
    });
    verify_privilege_intent(
        state,
        &privilege_intent,
        request.job.privilege_assertion.clone(),
    )
    .await?;
    let target_capabilities = target_capabilities_from_agents(&resolved_agents);
    let (dispatch_targets, capability_skips) = vpsman_server_core::split_targets_by_capability(
        &command,
        &targets,
        &target_capabilities,
        request.job.force_unprivileged,
    );
    if !capability_skips.is_empty() || dispatch_targets.len() != targets.len() {
        return Err(ApiError::conflict(
            "migration_restore_target_capability_missing",
        ));
    }
    if !state.gateway.configured() {
        return Err(ApiError {
            status: StatusCode::SERVICE_UNAVAILABLE,
            code: "gateway_control_url_missing",
            error: anyhow::anyhow!("gateway_control_url_missing"),
            public_message: None,
        });
    }
    Ok(MigrationRestoreJobPlan {
        job_id,
        command_hash,
        request_fingerprint,
        resolved_targets: targets,
        max_timeout_secs: effective_max_timeout_secs,
    })
}

pub(crate) fn migration_fingerprint(restore_plan_id: Uuid, job_fingerprint: &str) -> String {
    payload_hash(format!("migration:{restore_plan_id}:{job_fingerprint}").as_bytes())
}

fn migration_restore_job_response(
    state: &AppState,
    plan: &MigrationRestoreJobPlan,
) -> CreateJobResponse {
    let target_counts = create_job_target_counts_from_statuses(
        plan.resolved_targets.iter().map(|_| TARGET_STATUS_QUEUED),
    );
    CreateJobResponse {
        job_id: plan.job_id,
        target_count: plan.resolved_targets.len(),
        status: JOB_STATUS_QUEUED.to_string(),
        max_timeout_secs: plan.max_timeout_secs,
        max_job_timeout_secs: state.max_job_timeout_secs(),
        control_deadline_extra_secs: state
            .dispatcher_runtime_config()
            .control_deadline_extra_secs(),
        target_counts,
        error: None,
        message: None,
        recovery: None,
    }
}

pub(crate) fn validate_create_migration_link(
    request: &CreateMigrationLinkRequest,
) -> Result<(), ApiError> {
    if !request.confirmed {
        return Err(ApiError::conflict("migration_confirmation_required"));
    }
    if request
        .note
        .as_ref()
        .is_some_and(|note| note.len() > MAX_MIGRATION_NOTE_BYTES)
    {
        return Err(ApiError::bad_request("migration_note_too_long"));
    }
    Ok(())
}

fn validate_migration_route(restore_plan: &MigrationLinkRestorePlan) -> Result<(), ApiError> {
    if restore_plan.source_client_id == restore_plan.target_client_id {
        return Err(ApiError::bad_request(
            "migration_source_and_replacement_must_differ",
        ));
    }
    Ok(())
}

fn ensure_migration_run_job_matches_plan(
    request: &CreateMigrationRunRequest,
    restore_plan: &crate::model::RestorePlanView,
) -> Result<(), ApiError> {
    if !request.job.confirmed {
        return Err(ApiError::bad_request(
            "migration_restore_job_confirmation_required",
        ));
    }
    if request.job.command.trim() != "restore" {
        return Err(ApiError::bad_request(
            "migration_restore_job_command_invalid",
        ));
    }
    let targets = request.job.fixed_target_ids()?;
    if targets != [restore_plan.target_client_id.clone()] {
        return Err(ApiError::conflict("migration_restore_job_target_mismatch"));
    }
    let command = request.job.job_command()?;
    let JobCommand::Restore {
        source_backup_request_id,
        paths,
        include_config,
        destination_root,
        ..
    } = command
    else {
        return Err(ApiError::bad_request(
            "migration_restore_job_command_invalid",
        ));
    };
    if source_backup_request_id != restore_plan.source_backup_request_id
        || paths != restore_plan.paths
        || include_config != restore_plan.include_config
        || destination_root != restore_plan.destination_root
    {
        return Err(ApiError::conflict("migration_restore_job_plan_mismatch"));
    }
    Ok(())
}

async fn verify_migration_link_privilege(
    state: &AppState,
    request: &CreateMigrationLinkRequest,
    restore_plan: &MigrationLinkRestorePlan,
) -> Result<(), ApiError> {
    let payload = serde_json::to_vec(&serde_json::json!({
        "version": 1,
        "restore_plan_id": request.restore_plan_id,
        "source_backup_request_id": restore_plan.source_backup_request_id,
        "source_client_id": restore_plan.source_client_id,
        "target_client_id": restore_plan.target_client_id,
        "paths": restore_plan.paths,
        "include_config": restore_plan.include_config,
        "destination_root": restore_plan.destination_root,
        "note": request.note,
    }))
    .map_err(|error| {
        ApiError::internal(
            "migration_link_prepare_failed",
            "The migration link review could not be prepared.",
            anyhow::anyhow!(error),
        )
    })?;
    let payload_hash = payload_hash(&payload);
    let targets = vec![
        restore_plan.source_client_id.clone(),
        restore_plan.target_client_id.clone(),
    ];
    let target = request.restore_plan_id.to_string();
    let intent = DbPrivilegeIntent::new(
        "migration.link",
        &target,
        None,
        &targets,
        true,
        Some(&payload_hash),
    );
    verify_privilege_intent(state, &intent, request.privilege_assertion.clone()).await
}

type MigrationLinkRestorePlan = crate::model::RestorePlanView;
