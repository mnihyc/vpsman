use axum::{
    extract::{Query, State},
    http::HeaderMap,
    http::StatusCode,
    Json,
};
use serde_json::{json, Map, Value};
use vpsman_common::payload_hash;

use crate::{
    error::ApiError,
    model_history::{
        HistoryDomain, HistoryExportQuery, HistoryExportView, HistoryRetentionDomain,
        HistoryRetentionPolicyView, HistoryRetentionPruneDomainView, HistoryRetentionPrunePlan,
        HistoryRetentionPruneRequest, HistoryRetentionPruneResponse,
        UpsertHistoryRetentionPolicyRequest,
    },
    repository_artifact_deletions::ReviewedArtifactDeletionOutcome,
    repository_history::{HistoryRetentionObjectCandidate, ReviewedRows},
    security::{
        operator_has_scope, SCOPE_AUDIT_READ, SCOPE_BACKUPS_READ, SCOPE_FLEET_READ,
        SCOPE_HISTORY_WRITE, SCOPE_JOBS_READ, SCOPE_NETWORK_READ,
    },
    state::AppState,
    unix_now,
    util::limit_or_default,
};

const RETENTION_DAY_SECS: u64 = 86_400;

fn history_retention_policies_unavailable(error: anyhow::Error) -> ApiError {
    ApiError::internal(
        "history_retention_policies_unavailable",
        "History-retention policies could not be loaded.",
        error,
    )
}

fn history_export_unavailable(error: anyhow::Error) -> ApiError {
    ApiError::internal(
        "history_export_unavailable",
        "The requested history export could not be loaded.",
        error,
    )
}

pub(crate) async fn list_history_retention_policies(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<HistoryRetentionPolicyView>>, ApiError> {
    let _operator = state
        .require_operator_scope(&headers, SCOPE_FLEET_READ)
        .await?;
    Ok(Json(
        state
            .repo
            .list_history_retention_policies()
            .await
            .map_err(history_retention_policies_unavailable)?,
    ))
}

pub(crate) async fn upsert_history_retention_policy(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<UpsertHistoryRetentionPolicyRequest>,
) -> Result<(StatusCode, Json<HistoryRetentionPolicyView>), ApiError> {
    let operator = state
        .require_operator_role_and_scope(&headers, "operator", SCOPE_HISTORY_WRITE)
        .await?;
    let domain = parse_history_retention_domain(&request.domain)?;
    ensure_history_retention_domain_authority(&operator.operator.scopes, &[domain])?;
    if !request.confirmed {
        return Err(ApiError::bad_request(
            "history_retention_policy_confirmation_required",
        ));
    }
    Ok((
        StatusCode::ACCEPTED,
        Json(
            state
                .repo
                .upsert_history_retention_policy(request, &operator)
                .await
                .map_err(ApiError::internal_mapper(
                    "history_retention_policy_update_failed",
                    "The history-retention policy could not be saved.",
                ))?,
        ),
    ))
}

pub(crate) async fn prune_history_retention(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<HistoryRetentionPruneRequest>,
) -> Result<Json<HistoryRetentionPruneResponse>, ApiError> {
    let operator = state
        .require_operator_role_and_scope(&headers, "operator", SCOPE_HISTORY_WRITE)
        .await?;
    let selected_domains = selected_history_retention_prune_domains(request.domain.as_deref())?;
    ensure_history_retention_domain_authority(&operator.operator.scopes, &selected_domains)?;
    if !request.dry_run && !request.confirmed {
        return Err(ApiError::bad_request(
            "history_retention_prune_requires_confirmation",
        ));
    }
    if !request.dry_run
        && request
            .preview_hash
            .as_deref()
            .unwrap_or("")
            .trim()
            .is_empty()
    {
        return Err(ApiError::bad_request(
            "history_retention_prune_preview_hash_required",
        ));
    }
    let plan = history_retention_prune_plan(&state, &request).await?;
    let preview_outputs = history_retention_prune_preview_outputs(&state, &plan).await?;
    let preview_hash = history_retention_prune_preview_hash(
        request.domain.as_deref(),
        request.metadata_only,
        &plan,
        &preview_outputs,
    )?;
    if request.dry_run {
        return Ok(Json(HistoryRetentionPruneResponse {
            dry_run: true,
            metadata_only_requested: request.metadata_only,
            preview_hash,
            domains: preview_outputs,
        }));
    }
    if request
        .preview_hash
        .as_deref()
        .is_some_and(|submitted| submitted.trim() != preview_hash)
    {
        return Err(ApiError::conflict(
            "history_retention_prune_preview_hash_mismatch",
        ));
    }
    let mut outputs = Vec::new();
    let finished = execute_history_retention_prune_plan(&state, plan, &mut outputs).await;
    let audit_domains = outputs
        .iter()
        .map(|domain| {
            json!({
                "domain": domain.domain,
                "matched_rows": domain.matched_rows,
                "pruned_rows": domain.pruned_rows,
                "metadata_only": domain.metadata_only,
                "object_delete_attempted": domain.object_delete_attempted,
                "object_delete_errors": &domain.object_delete_errors,
                "status": &domain.status,
                "preview_hash": preview_hash,
            })
        })
        .collect::<Vec<_>>();
    // One kind of record is cleaned after another. What is gone goes on
    // record, even when a later one stops the rest.
    if !audit_domains.is_empty() {
        state
            .repo
            .record_history_retention_prune_audit(
                &operator,
                request.dry_run,
                request.metadata_only,
                &audit_domains,
            )
            .await
            .map_err(ApiError::internal_mapper(
                "history_retention_prune_audit_failed",
                "History cleanup finished, but its audit evidence could not be recorded.",
            ))?;
    }
    finished?;
    Ok(Json(HistoryRetentionPruneResponse {
        dry_run: false,
        metadata_only_requested: request.metadata_only,
        preview_hash,
        domains: outputs,
    }))
}

struct HistoryRetentionPruneDomainPlan {
    policy: HistoryRetentionPolicyView,
    prune_plan: HistoryRetentionPrunePlan,
    cutoff_unix: u64,
    metadata_only: bool,
    object_candidates: Option<Vec<HistoryRetentionObjectCandidate>>,
    reviewed_rows: Option<ReviewedRows>,
}

async fn history_retention_prune_plan(
    state: &AppState,
    request: &HistoryRetentionPruneRequest,
) -> Result<Vec<HistoryRetentionPruneDomainPlan>, ApiError> {
    let requested_domain = request
        .domain
        .as_deref()
        .map(parse_history_retention_domain)
        .transpose()?;
    let policies = state
        .repo
        .list_history_retention_policies()
        .await
        .map_err(history_retention_policies_unavailable)?;
    let mut plan = Vec::new();
    for policy in policies {
        let domain = parse_history_retention_domain(&policy.domain)?;
        if requested_domain.is_some_and(|requested| requested != domain) {
            continue;
        }
        let cutoff_unix = retention_cutoff_unix(policy.retention_days);
        let metadata_only = request.metadata_only.unwrap_or(policy.metadata_only);
        let prune_plan = HistoryRetentionPrunePlan {
            domain,
            prune_limit: policy.prune_limit,
            enabled: policy.enabled,
        };
        let object_candidates = if domain.object_backed() {
            Some(
                state
                    .repo
                    .list_history_retention_object_candidates(&prune_plan, cutoff_unix)
                    .await
                    .map_err(ApiError::internal_mapper(
                        "history_retention_candidates_unavailable",
                        "History-retention cleanup candidates could not be loaded.",
                    ))?,
            )
        } else {
            None
        };
        let reviewed_rows = state
            .repo
            .review_history_rows(&prune_plan, cutoff_unix)
            .await
            .map_err(ApiError::internal_mapper(
                "history_retention_candidates_unavailable",
                "The records to clean up could not be loaded.",
            ))?;
        plan.push(HistoryRetentionPruneDomainPlan {
            reviewed_rows,
            policy,
            prune_plan,
            cutoff_unix,
            metadata_only,
            object_candidates,
        });
    }
    if plan.is_empty() {
        return Err(ApiError::bad_request("history_retention_domain_not_found"));
    }
    Ok(plan)
}

async fn history_retention_prune_preview_outputs(
    state: &AppState,
    plan: &[HistoryRetentionPruneDomainPlan],
) -> Result<Vec<HistoryRetentionPruneDomainView>, ApiError> {
    let mut outputs = Vec::new();
    for domain_plan in plan {
        let outcome = if let Some(candidates) = &domain_plan.object_candidates {
            crate::model_history::HistoryRetentionPruneOutcome {
                matched_rows: candidates.len() as i64,
                pruned_rows: 0,
                object_keys: candidates
                    .iter()
                    .filter_map(|candidate| candidate.object_key().map(str::to_string))
                    .collect::<Vec<_>>(),
            }
        } else if let Some(rows) = &domain_plan.reviewed_rows {
            rows.outcome(false)
        } else {
            state
                .repo
                .prune_history_domain(&domain_plan.prune_plan, domain_plan.cutoff_unix, true)
                .await
                .map_err(ApiError::internal_mapper(
                    "history_retention_preview_failed",
                    "The history-retention cleanup preview could not be prepared.",
                ))?
        };
        let status = if !domain_plan.policy.enabled {
            "disabled"
        } else {
            "dry_run"
        };
        outputs.push(HistoryRetentionPruneDomainView {
            domain: domain_plan.policy.domain.clone(),
            enabled: domain_plan.policy.enabled,
            retention_days: domain_plan.policy.retention_days,
            cutoff_unix: domain_plan.cutoff_unix,
            matched_rows: outcome.matched_rows,
            pruned_rows: outcome.pruned_rows,
            object_keys: outcome.object_keys,
            object_delete_attempted: false,
            object_delete_errors: Vec::new(),
            metadata_only: domain_plan.metadata_only,
            status: status.to_string(),
        });
    }
    Ok(outputs)
}

/// Adds a result as soon as a kind of record is done, so that the caller knows
/// what has been cleaned when this fails half-way.
async fn execute_history_retention_prune_plan(
    state: &AppState,
    plan: Vec<HistoryRetentionPruneDomainPlan>,
    outputs: &mut Vec<HistoryRetentionPruneDomainView>,
) -> Result<(), ApiError> {
    // Fail before changing any domain if a reviewed file needs unavailable
    // storage. An inline-only batch has no stored objects to remove.
    if state.backup_object_store.is_none()
        && plan.iter().any(|entry| {
            !entry.metadata_only
                && entry
                    .object_candidates
                    .as_ref()
                    .is_some_and(|files| files.iter().any(|file| file.object_key().is_some()))
        })
    {
        return Err(ApiError::bad_request(
            "history_retention_object_store_required",
        ));
    }
    for domain_plan in plan {
        let mut object_delete_attempted = false;
        let mut object_delete_errors = Vec::new();
        let outcome = if let Some(candidates) = domain_plan.object_candidates {
            let matched_rows = candidates.len() as i64;
            let mut pruned_rows = 0_i64;
            let mut object_keys = if domain_plan.metadata_only {
                candidates
                    .iter()
                    .filter_map(|candidate| candidate.object_key().map(str::to_string))
                    .collect::<Vec<_>>()
            } else {
                Vec::new()
            };
            if domain_plan.metadata_only {
                pruned_rows = state
                    .repo
                    .prune_history_retention_object_candidates(&candidates)
                    .await
                    .map_err(ApiError::internal_mapper(
                        "history_retention_prune_failed",
                        "History-retention cleanup could not be completed.",
                    ))?;
            } else if !candidates.is_empty() {
                object_delete_attempted = true;
                for candidate in &candidates {
                    let Some(object_key) = candidate.object_key() else {
                        pruned_rows += state
                            .repo
                            .prune_history_retention_object_candidate(candidate)
                            .await
                            .map_err(ApiError::internal_mapper(
                                "history_retention_prune_failed",
                                "History-retention cleanup could not be completed.",
                            ))?;
                        continue;
                    };
                    match state
                        .reviewed_artifact_deletions
                        .delete_history_retention_candidate(candidate.clone())
                        .await
                        .map_err(ApiError::internal_mapper(
                            "history_retention_prune_failed",
                            "History-retention cleanup could not be completed.",
                        ))? {
                        ReviewedArtifactDeletionOutcome::NotClaimed => {}
                        ReviewedArtifactDeletionOutcome::Deleted(rows) => {
                            object_keys.push(object_key.to_string());
                            pruned_rows += rows;
                        }
                        ReviewedArtifactDeletionOutcome::DeleteFailed(error) => {
                            object_keys.push(object_key.to_string());
                            object_delete_errors.push(format!("{object_key}: {error}"));
                            break;
                        }
                    }
                }
            }
            crate::model_history::HistoryRetentionPruneOutcome {
                matched_rows,
                pruned_rows,
                object_keys,
            }
        } else if let Some(rows) = domain_plan.reviewed_rows {
            state
                .repo
                .delete_reviewed_rows(rows)
                .await
                .map_err(ApiError::internal_mapper(
                    "history_retention_prune_failed",
                    "History-retention cleanup could not be completed.",
                ))?
                .ok_or_else(|| {
                    ApiError::conflict("history_retention_prune_preview_hash_mismatch")
                })?
        } else {
            state
                .repo
                .prune_history_domain(&domain_plan.prune_plan, domain_plan.cutoff_unix, false)
                .await
                .map_err(ApiError::internal_mapper(
                    "history_retention_prune_failed",
                    "History-retention cleanup could not be completed.",
                ))?
        };
        let status = if !domain_plan.policy.enabled {
            "disabled"
        } else if !object_delete_errors.is_empty() {
            "partial_error"
        } else if outcome.pruned_rows == 0 {
            "no_matches"
        } else {
            "pruned"
        };
        outputs.push(HistoryRetentionPruneDomainView {
            domain: domain_plan.policy.domain,
            enabled: domain_plan.policy.enabled,
            retention_days: domain_plan.policy.retention_days,
            cutoff_unix: domain_plan.cutoff_unix,
            matched_rows: outcome.matched_rows,
            pruned_rows: outcome.pruned_rows,
            object_keys: outcome.object_keys,
            object_delete_attempted,
            object_delete_errors,
            metadata_only: domain_plan.metadata_only,
            status: status.to_string(),
        });
    }
    Ok(())
}

fn history_retention_prune_preview_hash(
    requested_domain: Option<&str>,
    metadata_only: Option<bool>,
    plan: &[HistoryRetentionPruneDomainPlan],
    outputs: &[HistoryRetentionPruneDomainView],
) -> Result<String, ApiError> {
    if plan.len() != outputs.len() {
        return Err(ApiError::internal(
            "history_retention_preview_failed",
            "The history-retention preview could not be prepared.",
            anyhow::anyhow!("plan and output lengths differ"),
        ));
    }
    let payload = serde_json::to_vec(&json!({
        "version": 2,
        "requested_domain": requested_domain,
        "metadata_only_requested": metadata_only,
        "domains": plan.iter().zip(outputs.iter()).map(|(domain_plan, domain)| {
            json!({
                "domain": domain.domain,
                "enabled": domain.enabled,
                "retention_days": domain.retention_days,
                "prune_limit": domain_plan.prune_plan.prune_limit,
                "cutoff_day": retention_cutoff_day(domain.cutoff_unix),
                "matched_rows": domain.matched_rows,
                "object_keys": &domain.object_keys,
                "row_ids":domain_plan.reviewed_rows.as_ref().map(|batch|&batch.ids),
                "candidate_keys": history_retention_candidate_hash_keys(
                    domain_plan.object_candidates.as_deref(),
                ),
                "metadata_only": domain.metadata_only,
                "status": &domain.status,
            })
        }).collect::<Vec<_>>(),
    }))
    .map_err(|error| {
        ApiError::internal(
            "history_retention_preview_failed",
            "The history-retention preview could not be prepared.",
            anyhow::anyhow!(error),
        )
    })?;
    Ok(payload_hash(&payload))
}

fn history_retention_candidate_hash_keys(
    candidates: Option<&[HistoryRetentionObjectCandidate]>,
) -> Vec<serde_json::Value> {
    candidates
        .unwrap_or(&[])
        .iter()
        .map(|candidate| match candidate {
            HistoryRetentionObjectCandidate::JobOutput {
                job_id,
                client_id,
                seq,
                object_key,
            } => json!({
                "type": "job_output",
                "job_id": job_id,
                "client_id": client_id,
                "seq": seq,
                "object_key": object_key,
            }),
        })
        .collect()
}

fn retention_cutoff_unix(retention_days: i32) -> u64 {
    let today_start = unix_now() / RETENTION_DAY_SECS * RETENTION_DAY_SECS;
    today_start.saturating_sub(retention_days.max(1) as u64 * RETENTION_DAY_SECS)
}

fn retention_cutoff_day(cutoff_unix: u64) -> u64 {
    cutoff_unix / RETENTION_DAY_SECS
}

pub(crate) async fn export_history(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<HistoryExportQuery>,
) -> Result<Json<HistoryExportView>, ApiError> {
    let operator = state.require_operator(&headers).await?;
    let selected = export_domains(&query)?;
    for domain in &selected {
        let required_scope = history_export_scope(*domain);
        if !operator_has_scope(&operator.operator.scopes, required_scope) {
            return Err(ApiError::forbidden("operator_scope_insufficient"));
        }
    }
    let limit = limit_or_default(query.limit);
    let policies = state
        .repo
        .list_history_retention_policies()
        .await
        .map_err(history_retention_policies_unavailable)?;
    let mut exported_domains = Vec::new();
    let mut limits = std::collections::BTreeMap::new();
    let mut at_limit = Vec::new();
    let mut data = Map::new();
    for domain in selected {
        if let Some(policy_domain) = history_export_retention_domain(domain) {
            let policy = policies
                .iter()
                .find(|policy| policy.domain == policy_domain.as_str())
                .ok_or_else(|| ApiError::bad_request("history_retention_domain_not_found"))?;
            if !policy.export_enabled {
                return Err(ApiError::forbidden("history_export_domain_disabled"));
            }
        }
        exported_domains.push(domain.as_str().to_string());
        let limit = if domain == HistoryDomain::JobOutputs {
            limit.min(crate::repository_history::HISTORY_OUTPUT_LIMIT)
        } else {
            limit
        };
        limits.insert(domain.as_str().to_string(), limit);
        match domain {
            HistoryDomain::AuditLogs => {
                let events = if let Some(id) = query.job_id {
                    state.repo.linked_job_events(id, 0, limit).await
                } else {
                    state.repo.list_audit_logs(limit).await
                }
                .map_err(history_export_unavailable)?;
                data.insert(domain.as_str().to_string(), json!(events));
            }
            HistoryDomain::TelemetrySamples => {
                data.insert(
                    domain.as_str().to_string(),
                    json!(state
                        .repo
                        .list_telemetry_samples(
                            limit,
                            query.client_id.as_deref(),
                            None,
                            None,
                            false,
                        )
                        .await
                        .map_err(history_export_unavailable)?),
                );
            }
            HistoryDomain::TelemetryRollups => {
                data.insert(
                    domain.as_str().to_string(),
                    json!(state
                        .repo
                        .list_telemetry_rollups(limit, query.client_id.as_deref(), None, false,)
                        .await
                        .map_err(history_export_unavailable)?),
                );
            }
            HistoryDomain::TelemetryNetworkRates => {
                data.insert(
                    domain.as_str().to_string(),
                    json!(state
                        .repo
                        .list_telemetry_network_rates(
                            limit,
                            query.client_id.as_deref(),
                            None,
                            None,
                            false,
                        )
                        .await
                        .map_err(history_export_unavailable)?),
                );
            }
            HistoryDomain::TelemetryPingRollups => {
                data.insert(
                    domain.as_str().to_string(),
                    json!(state
                        .repo
                        .list_ping_rollups_for_export(query.client_id.as_deref(), limit,)
                        .await
                        .map_err(history_export_unavailable)?),
                );
            }
            HistoryDomain::TrafficCounterSamples => {
                data.insert(
                    domain.as_str().to_string(),
                    json!({
                        "exact": state
                            .repo
                            .export_traffic_counter_samples(limit, query.client_id.as_deref())
                            .await
                            .map_err(history_export_unavailable)?,
                        "tiered": state
                            .repo
                            .export_traffic_counter_rollups(limit, query.client_id.as_deref())
                            .await
                            .map_err(history_export_unavailable)?,
                    }),
                );
            }
            HistoryDomain::SystemMetricRollups => {
                data.insert(
                    domain.as_str().to_string(),
                    json!(state
                        .repo
                        .list_system_metric_rollups_for_export(limit)
                        .await
                        .map_err(history_export_unavailable)?),
                );
            }
            HistoryDomain::JobOutputs => {
                data.insert(
                    domain.as_str().to_string(),
                    Value::Array(
                        state
                            .repo
                            .export_job_outputs(limit, query.client_id.as_deref(), query.job_id)
                            .await
                            .map_err(history_export_unavailable)?,
                    ),
                );
            }
            HistoryDomain::BackupArtifacts => {
                data.insert(
                    domain.as_str().to_string(),
                    json!(state
                        .repo
                        .list_backup_artifacts(limit, query.client_id.as_deref())
                        .await
                        .map_err(history_export_unavailable)?),
                );
            }
            HistoryDomain::NetworkObservations => {
                data.insert(
                    domain.as_str().to_string(),
                    json!({
                        "exact": state
                            .repo
                            .list_network_observations(limit, false)
                            .await
                            .map_err(history_export_unavailable)?,
                        "tiered": state
                            .repo
                            .export_network_observation_rollups(limit)
                            .await
                            .map_err(history_export_unavailable)?,
                    }),
                );
            }
            HistoryDomain::TopologyHistory => {
                data.insert(
                    domain.as_str().to_string(),
                    json!({
                        "graph": state.repo.topology_graph(limit, 0, crate::unix_now() as i64, &[]).await.map_err(history_export_unavailable)?,
                        "trends": state.repo.list_network_observation_trends(limit, false).await.map_err(history_export_unavailable)?,
                    }),
                );
            }
            HistoryDomain::ClientStatusHistory => {
                data.insert(
                    domain.as_str().to_string(),
                    Value::Array(
                        state
                            .repo
                            .export_client_status_history(limit, query.client_id.as_deref())
                            .await
                            .map_err(history_export_unavailable)?,
                    ),
                );
            }
            HistoryDomain::GatewaySessions => {
                data.insert(
                    domain.as_str().to_string(),
                    Value::Array(
                        state
                            .repo
                            .export_gateway_sessions(limit, query.client_id.as_deref())
                            .await
                            .map_err(history_export_unavailable)?,
                    ),
                );
            }
        }
        let reached = |values: &Value| {
            values
                .as_array()
                .is_some_and(|rows| rows.len() >= limit as usize)
        };
        if let Some(value) = data.get(domain.as_str()) {
            if reached(value)
                || value
                    .as_object()
                    .is_some_and(|map| map.values().any(reached))
            {
                at_limit.push(domain.as_str().to_string());
            }
        }
    }
    Ok(Json(HistoryExportView {
        client_id: query.client_id,
        job_id: query.job_id,
        limits,
        at_limit,
        generated_at: unix_now().to_string(),
        limit,
        domains: exported_domains,
        data: Value::Object(data),
    }))
}

/// A scoped export never mixes an unrelated global history into the file.
/// With no explicit list, export only the domains that can honor the scope.
fn export_domains(query: &HistoryExportQuery) -> Result<Vec<HistoryDomain>, ApiError> {
    if let Some(id) = &query.client_id {
        crate::util::exact_client_ids(vec![id.clone()])
            .map_err(|detail| ApiError::bad_request_with_message("invalid_client_id", detail))?;
    }
    let mut domains = parse_history_domains(query.domains.as_deref())?;
    let matches = |domain: &HistoryDomain| {
        let client = matches!(
            domain,
            HistoryDomain::TelemetrySamples
                | HistoryDomain::TelemetryRollups
                | HistoryDomain::TelemetryNetworkRates
                | HistoryDomain::TelemetryPingRollups
                | HistoryDomain::TrafficCounterSamples
                | HistoryDomain::JobOutputs
                | HistoryDomain::BackupArtifacts
                | HistoryDomain::ClientStatusHistory
                | HistoryDomain::GatewaySessions
        );
        let job = matches!(domain, HistoryDomain::JobOutputs | HistoryDomain::AuditLogs);
        (query.client_id.is_none() || client) && (query.job_id.is_none() || job)
    };
    if query.domains.is_none() {
        domains.retain(matches);
    } else if let Some(domain) = domains.iter().find(|domain| !matches(domain)) {
        return Err(ApiError::bad_request_with_message(
            "history_export_filter_unsupported",
            format!(
                "{} cannot be exported with these filters. Remove it or change the filter.",
                domain.as_str()
            ),
        ));
    }
    Ok(domains)
}

fn parse_history_domains(value: Option<&str>) -> Result<Vec<HistoryDomain>, ApiError> {
    let Some(value) = value else {
        return Ok(HistoryDomain::ALL.to_vec());
    };
    let mut domains = Vec::new();
    for part in value
        .split(',')
        .map(str::trim)
        .filter(|part| !part.is_empty())
    {
        let domain = parse_history_domain(part)?;
        if !domains.contains(&domain) {
            domains.push(domain);
        }
    }
    if domains.is_empty() {
        return Err(ApiError::bad_request("history_export_domains_required"));
    }
    Ok(domains)
}

fn parse_history_domain(value: &str) -> Result<HistoryDomain, ApiError> {
    HistoryDomain::from_str(value).ok_or_else(|| ApiError::bad_request("invalid_history_domain"))
}

fn parse_history_retention_domain(value: &str) -> Result<HistoryRetentionDomain, ApiError> {
    HistoryRetentionDomain::from_str(value)
        .ok_or_else(|| ApiError::bad_request("invalid_history_retention_domain"))
}

fn history_export_retention_domain(domain: HistoryDomain) -> Option<HistoryRetentionDomain> {
    Some(match domain {
        // Exact raw telemetry has a fixed one-day lifecycle and no mutable
        // retention policy. Its bounded export remains available.
        HistoryDomain::TelemetrySamples => return None,
        // Backup policy owns artifact retention and keep-last semantics. Backup
        // history remains exportable under backups:read without a second age
        // policy owning the same rows.
        HistoryDomain::BackupArtifacts => return None,
        HistoryDomain::TrafficCounterSamples => HistoryRetentionDomain::TrafficCounterRollups,
        HistoryDomain::AuditLogs => HistoryRetentionDomain::AuditLogs,
        HistoryDomain::SystemMetricRollups => HistoryRetentionDomain::SystemMetricRollups,
        HistoryDomain::TelemetryRollups => HistoryRetentionDomain::TelemetryRollups,
        HistoryDomain::TelemetryNetworkRates => HistoryRetentionDomain::TelemetryNetworkRates,
        HistoryDomain::TelemetryPingRollups => HistoryRetentionDomain::TelemetryPingRollups,
        HistoryDomain::JobOutputs => HistoryRetentionDomain::JobOutputs,
        HistoryDomain::NetworkObservations => HistoryRetentionDomain::NetworkObservations,
        HistoryDomain::TopologyHistory => HistoryRetentionDomain::NetworkObservations,
        HistoryDomain::ClientStatusHistory => HistoryRetentionDomain::ClientStatusHistory,
        HistoryDomain::GatewaySessions => HistoryRetentionDomain::GatewaySessions,
    })
}

fn selected_history_retention_prune_domains(
    value: Option<&str>,
) -> Result<Vec<HistoryRetentionDomain>, ApiError> {
    match value {
        Some(value) => Ok(vec![parse_history_retention_domain(value)?]),
        None => Ok(HistoryRetentionDomain::ALL.to_vec()),
    }
}

fn ensure_history_retention_domain_authority(
    scopes: &[String],
    domains: &[HistoryRetentionDomain],
) -> Result<(), ApiError> {
    for domain in domains {
        if !operator_has_scope(scopes, history_retention_authority_scope(*domain)) {
            return Err(ApiError::forbidden("operator_scope_insufficient"));
        }
    }
    Ok(())
}

fn history_retention_authority_scope(domain: HistoryRetentionDomain) -> &'static str {
    match domain {
        HistoryRetentionDomain::AuditLogs => SCOPE_AUDIT_READ,
        HistoryRetentionDomain::SystemMetricRollups
        | HistoryRetentionDomain::TelemetryRollups
        | HistoryRetentionDomain::TelemetryNetworkRates
        | HistoryRetentionDomain::TrafficCounterRollups
        | HistoryRetentionDomain::ClientStatusHistory
        | HistoryRetentionDomain::GatewaySessions => "inventory:write",
        HistoryRetentionDomain::JobOutputs => "jobs:write",
        HistoryRetentionDomain::NetworkObservations
        | HistoryRetentionDomain::TelemetryPingRollups => "network:write",
    }
}

fn history_export_scope(domain: HistoryDomain) -> &'static str {
    match domain {
        HistoryDomain::JobOutputs => SCOPE_JOBS_READ,
        HistoryDomain::BackupArtifacts => SCOPE_BACKUPS_READ,
        HistoryDomain::AuditLogs => SCOPE_AUDIT_READ,
        HistoryDomain::NetworkObservations
        | HistoryDomain::TopologyHistory
        | HistoryDomain::TelemetryPingRollups => SCOPE_NETWORK_READ,
        HistoryDomain::SystemMetricRollups
        | HistoryDomain::TelemetrySamples
        | HistoryDomain::TelemetryRollups
        | HistoryDomain::TelemetryNetworkRates
        | HistoryDomain::TrafficCounterSamples
        | HistoryDomain::ClientStatusHistory
        | HistoryDomain::GatewaySessions => SCOPE_FLEET_READ,
    }
}

#[cfg(test)]
#[path = "tests_routes_history.rs"]
mod tests;
