use std::collections::HashMap;

use axum::{
    extract::{Path, Query, State},
    http::HeaderMap,
    Json,
};
use serde::Deserialize;
use uuid::Uuid;
use vpsman_common::{
    HostPackageUpdateApplyResult, HostPackageUpdatePlanSnapshot, HostProcessSnapshot,
    HostServiceSnapshot, HostStorageSnapshot,
};

use crate::{
    error::ApiError,
    model::JobOutputView,
    model_host_management::{
        HostJobAttemptView, HostJobEvidence, HostPackageInstallView, HostPackageUpdatePlanView,
        HostProcessInventoryView, HostServiceInventoryView, HostStorageInventoryView,
    },
    routes_job_history::materialize_output_bytes,
    security::SCOPE_JOBS_READ,
    state::AppState,
};

#[derive(Debug, Deserialize)]
pub(crate) struct HostProcessInventoryQuery {
    pub(crate) limit: Option<usize>,
}

pub(crate) async fn get_host_process_inventory(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(client_id): Path<String>,
    Query(query): Query<HostProcessInventoryQuery>,
) -> Result<Json<HostProcessInventoryView>, ApiError> {
    let _operator = state
        .require_operator_scope(&headers, SCOPE_JOBS_READ)
        .await?;
    let client_id = client_id.trim();
    if client_id.is_empty() || client_id.len() > 128 {
        return Err(ApiError::bad_request("client_id_invalid"));
    }
    state.repo.agent_by_id(client_id).await.map_err(|error| {
        if error.to_string().contains("agent_not_found") {
            ApiError::not_found("agent_not_found")
        } else {
            ApiError::internal(
                "host_process_inventory_unavailable",
                "The host process inventory could not be loaded.",
                error,
            )
        }
    })?;

    let evidence = state
        .repo
        .host_process_job_evidence(client_id)
        .await
        .map_err(ApiError::internal_mapper(
            "host_process_evidence_unavailable",
            "Host process evidence could not be loaded.",
        ))?;
    let Some(job_id) = evidence.latest_success_job_id else {
        return Ok(Json(HostProcessInventoryView {
            client_id: client_id.to_string(),
            source_job_id: None,
            source: None,
            truncated: false,
            observed_at: None,
            processes: Vec::new(),
            last_attempt: evidence.latest_attempt,
        }));
    };
    let (payload, observed_at) = materialize_job_stdout_payload(&state, job_id, client_id).await?;
    let mut snapshot = serde_json::from_slice::<HostProcessSnapshot>(&payload)
        .map_err(|_| ApiError::conflict("host_process_snapshot_invalid"))?;
    let limit = query.limit.unwrap_or(200).clamp(1, 512);
    snapshot.processes.truncate(limit);

    Ok(Json(HostProcessInventoryView {
        client_id: client_id.to_string(),
        source_job_id: Some(job_id),
        source: Some(snapshot.source),
        truncated: snapshot.truncated,
        observed_at,
        processes: snapshot.processes,
        last_attempt: evidence.latest_attempt,
    }))
}

pub(crate) async fn get_host_service_inventory(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(client_id): Path<String>,
    Query(query): Query<HostProcessInventoryQuery>,
) -> Result<Json<HostServiceInventoryView>, ApiError> {
    let _operator = state
        .require_operator_scope(&headers, SCOPE_JOBS_READ)
        .await?;
    let client_id = client_id.trim();
    if client_id.is_empty() || client_id.len() > 128 {
        return Err(ApiError::bad_request("client_id_invalid"));
    }
    state.repo.agent_by_id(client_id).await.map_err(|error| {
        if error.to_string().contains("agent_not_found") {
            ApiError::not_found("agent_not_found")
        } else {
            ApiError::internal(
                "host_service_inventory_unavailable",
                "The host service inventory could not be loaded.",
                error,
            )
        }
    })?;
    let evidence = state
        .repo
        .host_service_job_evidence(client_id)
        .await
        .map_err(ApiError::internal_mapper(
            "host_service_evidence_unavailable",
            "Host service evidence could not be loaded.",
        ))?;
    let Some(job_id) = evidence.latest_success_job_id else {
        return Ok(Json(HostServiceInventoryView {
            client_id: client_id.to_string(),
            source_job_id: None,
            observed_at: None,
            capability: None,
            truncated: false,
            services: Vec::new(),
            last_attempt: evidence.latest_attempt,
        }));
    };
    let (payload, observed_at) = materialize_job_stdout_payload(&state, job_id, client_id).await?;
    let mut snapshot = serde_json::from_slice::<HostServiceSnapshot>(&payload)
        .map_err(|_| ApiError::conflict("host_service_snapshot_invalid"))?;
    let limit = query.limit.unwrap_or(500).clamp(1, 1024);
    snapshot.services.truncate(limit);
    Ok(Json(HostServiceInventoryView {
        client_id: client_id.to_string(),
        source_job_id: Some(job_id),
        observed_at,
        capability: Some(snapshot.capability),
        truncated: snapshot.truncated,
        services: snapshot.services,
        last_attempt: evidence.latest_attempt,
    }))
}

pub(crate) async fn get_host_storage_inventory(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(client_id): Path<String>,
    Query(query): Query<HostProcessInventoryQuery>,
) -> Result<Json<HostStorageInventoryView>, ApiError> {
    let _operator = state
        .require_operator_scope(&headers, SCOPE_JOBS_READ)
        .await?;
    let client_id = client_id.trim();
    if client_id.is_empty() || client_id.len() > 128 {
        return Err(ApiError::bad_request("client_id_invalid"));
    }
    state.repo.agent_by_id(client_id).await.map_err(|error| {
        if error.to_string().contains("agent_not_found") {
            ApiError::not_found("agent_not_found")
        } else {
            ApiError::internal(
                "host_storage_inventory_unavailable",
                "The host storage inventory could not be loaded.",
                error,
            )
        }
    })?;
    let evidence = state
        .repo
        .host_storage_job_evidence(client_id)
        .await
        .map_err(ApiError::internal_mapper(
            "host_storage_evidence_unavailable",
            "Host storage evidence could not be loaded.",
        ))?;
    let Some(job_id) = evidence.latest_success_job_id else {
        return Ok(Json(HostStorageInventoryView {
            client_id: client_id.to_string(),
            source_job_id: None,
            observed_at: None,
            capability: None,
            include_pseudo_mounts: false,
            devices_truncated: false,
            mounts_truncated: false,
            devices: Vec::new(),
            mounts: Vec::new(),
            last_attempt: evidence.latest_attempt,
        }));
    };
    let (payload, observed_at) = materialize_job_stdout_payload(&state, job_id, client_id).await?;
    let mut snapshot = serde_json::from_slice::<HostStorageSnapshot>(&payload)
        .map_err(|_| ApiError::conflict("host_storage_snapshot_invalid"))?;
    let limit = query.limit.unwrap_or(1000).clamp(1, 2048);
    snapshot.devices.truncate(limit);
    snapshot.mounts.truncate(limit);
    Ok(Json(HostStorageInventoryView {
        client_id: client_id.to_string(),
        source_job_id: Some(job_id),
        observed_at,
        capability: Some(snapshot.capability),
        include_pseudo_mounts: snapshot.include_pseudo_mounts,
        devices_truncated: snapshot.devices_truncated,
        mounts_truncated: snapshot.mounts_truncated,
        devices: snapshot.devices,
        mounts: snapshot.mounts,
        last_attempt: evidence.latest_attempt,
    }))
}

pub(crate) async fn get_host_package_update_plan(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(client_id): Path<String>,
) -> Result<Json<HostPackageUpdatePlanView>, ApiError> {
    let _operator = state
        .require_operator_scope(&headers, SCOPE_JOBS_READ)
        .await?;
    let client_id = client_id.trim();
    if client_id.is_empty() || client_id.len() > 128 {
        return Err(ApiError::bad_request("client_id_invalid"));
    }
    state.repo.agent_by_id(client_id).await.map_err(|error| {
        if error.to_string().contains("agent_not_found") {
            ApiError::not_found("agent_not_found")
        } else {
            ApiError::internal(
                "package_update_plan_unavailable",
                "The package update plan could not be loaded.",
                error,
            )
        }
    })?;
    let evidence = package_evidence(&state, &[client_id]).await?;
    let install = evidence.latest_install(&state, client_id).await;
    Ok(Json(evidence.plan_view(&state, client_id, install).await?))
}

pub(crate) async fn list_host_package_update_plans(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<HostPackageUpdatePlanView>>, ApiError> {
    let _operator = state
        .require_operator_scope(&headers, SCOPE_JOBS_READ)
        .await?;
    let mut agents = state
        .repo
        .list_agents()
        .await
        .map_err(ApiError::internal_mapper(
            "vps_inventory_unavailable",
            "The VPS inventory could not be loaded.",
        ))?;
    agents.sort_by(|left, right| {
        left.display_name
            .cmp(&right.display_name)
            .then(left.id.cmp(&right.id))
    });
    let ids = agents
        .iter()
        .map(|agent| agent.id.as_str())
        .collect::<Vec<_>>();
    let evidence = package_evidence(&state, &ids).await?;
    let mut views = Vec::with_capacity(agents.len());
    for agent in agents {
        let install = evidence.latest_install(&state, &agent.id).await;
        match evidence.plan_view(&state, &agent.id, install.clone()).await {
            Ok(view) => views.push(view),
            Err(error) => views.push(HostPackageUpdatePlanView {
                install_since_check: install,
                client_id: agent.id,
                source_job_id: None,
                observed_at: None,
                capability: None,
                metadata_refresh_requested: false,
                metadata_refreshed: false,
                plan_hash: None,
                truncated: false,
                packages: Vec::new(),
                reboot_required_before: None,
                last_attempt: None,
                evidence_error: Some(error.code.to_string()),
            }),
        }
    }
    Ok(Json(views))
}

/// The stored checks of these servers, the installs that came after them, and
/// the reports of both. Every part is one read, however many servers there are.
struct PackageEvidence {
    checks: HashMap<String, HostJobEvidence>,
    installs: HashMap<String, HostJobAttemptView>,
    reports: HashMap<(Uuid, String), Vec<JobOutputView>>,
}

async fn package_evidence(
    state: &AppState,
    client_ids: &[&str],
) -> Result<PackageEvidence, ApiError> {
    let unavailable = || {
        ApiError::internal_mapper(
            "host_package_plan_evidence_unavailable",
            "Host package-plan evidence could not be loaded.",
        )
    };
    let checks = state
        .repo
        .host_package_plan_job_evidence(client_ids)
        .await
        .map_err(unavailable())?;
    let installs = state
        .repo
        .package_installs_since_check(client_ids)
        .await
        .map_err(unavailable())?;
    let checked = checks
        .iter()
        .filter_map(|(client_id, check)| Some((check.latest_success_job_id?, client_id.clone())));
    let installed = installs
        .iter()
        .filter(|(_, attempt)| attempt.completed_at.is_some())
        .map(|(client_id, attempt)| (attempt.job_id, client_id.clone()));
    let reports = state
        .repo
        .list_job_stdout_for_targets(&checked.chain(installed).collect::<Vec<_>>())
        .await
        .map_err(ApiError::internal_mapper(
            "host_inventory_outputs_unavailable",
            "Host inventory output could not be loaded.",
        ))?;
    Ok(PackageEvidence {
        checks,
        installs,
        reports,
    })
}

impl PackageEvidence {
    async fn report(
        &self,
        state: &AppState,
        job_id: Uuid,
        client_id: &str,
    ) -> Result<(Vec<u8>, Option<String>), ApiError> {
        let outputs = self.reports.get(&(job_id, client_id.to_string()));
        join_outputs(state, outputs.map_or(&[], Vec::as_slice)).await
    }

    async fn latest_install(
        &self,
        state: &AppState,
        client_id: &str,
    ) -> Option<HostPackageInstallView> {
        let attempt = self.installs.get(client_id)?.clone();
        // The restart indication belongs to the result, not the pre-install
        // snapshot. An expired or missing report leaves it unknown.
        let reboot_required_after = if attempt.completed_at.is_some() {
            self.report(state, attempt.job_id, client_id)
                .await
                .ok()
                .and_then(|(bytes, _)| {
                    serde_json::from_slice::<HostPackageUpdateApplyResult>(&bytes).ok()
                })
                .and_then(|result| result.reboot_required_after)
        } else {
            None
        };
        Some(HostPackageInstallView {
            attempt,
            reboot_required_after,
        })
    }

    async fn plan_view(
        &self,
        state: &AppState,
        client_id: &str,
        install_since_check: Option<HostPackageInstallView>,
    ) -> Result<HostPackageUpdatePlanView, ApiError> {
        let checked = self.checks.get(client_id).cloned().unwrap_or_default();
        let Some(job_id) = checked.latest_success_job_id else {
            return Ok(HostPackageUpdatePlanView {
                install_since_check,
                client_id: client_id.to_string(),
                source_job_id: None,
                observed_at: None,
                capability: None,
                metadata_refresh_requested: false,
                metadata_refreshed: false,
                plan_hash: None,
                truncated: false,
                packages: Vec::new(),
                reboot_required_before: None,
                last_attempt: checked.latest_attempt,
                evidence_error: None,
            });
        };
        let (payload, observed_at) = self.report(state, job_id, client_id).await?;
        let snapshot = serde_json::from_slice::<HostPackageUpdatePlanSnapshot>(&payload)
            .map_err(|_| ApiError::conflict("host_package_plan_snapshot_invalid"))?;
        Ok(HostPackageUpdatePlanView {
            install_since_check,
            client_id: client_id.to_string(),
            source_job_id: Some(job_id),
            observed_at,
            capability: Some(snapshot.capability),
            metadata_refresh_requested: snapshot.metadata_refresh_requested,
            metadata_refreshed: snapshot.metadata_refreshed,
            plan_hash: snapshot.plan_hash,
            truncated: snapshot.truncated,
            packages: snapshot.packages,
            reboot_required_before: snapshot.reboot_required_before,
            last_attempt: checked.latest_attempt,
            evidence_error: None,
        })
    }
}

pub(crate) async fn materialize_job_stdout_payload(
    state: &AppState,
    job_id: Uuid,
    client_id: &str,
) -> Result<(Vec<u8>, Option<String>), ApiError> {
    let outputs = state
        .repo
        .list_job_outputs_for_target(job_id, client_id)
        .await
        .map_err(ApiError::internal_mapper(
            "host_inventory_outputs_unavailable",
            "Host inventory output could not be loaded.",
        ))?
        .into_iter()
        .filter(|output| output.stream == "stdout")
        .collect::<Vec<_>>();
    join_outputs(state, &outputs).await
}

/// The parts of one report in their order, and when the last one was stored.
async fn join_outputs(
    state: &AppState,
    outputs: &[JobOutputView],
) -> Result<(Vec<u8>, Option<String>), ApiError> {
    let observed_at = outputs.last().map(|output| output.created_at.clone());
    let mut payload = Vec::new();
    for output in outputs {
        payload.extend(materialize_output_bytes(state, output).await?);
    }
    Ok((payload, observed_at))
}
