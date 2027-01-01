use std::{
    collections::{BTreeMap, BTreeSet, HashSet},
    path::{Path as FsPath, PathBuf},
};

use axum::{
    body::{Body, Bytes},
    extract::{Path, Query, State},
    http::{header, HeaderMap, HeaderValue, Response},
    Json,
};
use base64::{
    engine::general_purpose::{STANDARD as BASE64, URL_SAFE_NO_PAD as BASE64_URL},
    Engine as _,
};
use futures_util::stream;
use serde::{ser::SerializeSeq, Deserialize, Serialize, Serializer};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use uuid::Uuid;
use vpsman_common::{create_private_file_new, create_private_file_new_async, ensure_private_dir};

use crate::{
    error::ApiError,
    model::{
        AuditLogView, JobHistoryView, JobOutputListItemView, JobOutputListPageView, JobOutputView,
        JobSubmittedRequestView, JobTargetStatusBatchItem, JobTargetStatusBatchRequest,
        JobTargetView, ListQuery, NetworkEvidenceQuery, NetworkObservationTrendView,
        NetworkObservationView, ProcessSupervisorInventoryView,
    },
    model_command_templates::{JobOutputComparisonQuery, JobOutputComparisonView},
    repository_job_outputs::{
        JobOutputCursor, JobOutputListFilter, ManagedInventory,
        PROCESS_SUPERVISOR_INVENTORY_SCAN_LIMIT_ERROR,
    },
    repository_jobs::AuditFilter,
    repository_network_observations::NetworkObservationFilter,
    routes_file_transfers::{map_verified_object_error, streaming_artifact_file_body},
    routes_key_lifecycle::validate_client_id,
    security::{
        operator_has_scope, SCOPE_AUDIT_READ, SCOPE_FLEET_READ, SCOPE_JOBS_READ, SCOPE_NETWORK_READ,
    },
    state::AppState,
    util::limit_or_default,
};

const FILE_DOWNLOAD_BUNDLE_STREAM_CHUNK_BYTES: usize = 64 * 1024;
const MAX_FILE_DOWNLOAD_BUNDLE_ENTRY_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_JOB_OUTPUT_ARCHIVE_STREAM_BYTES: u64 = 1024 * 1024 * 1024;
const JOB_OUTPUT_LIST_DEFAULT_LIMIT: i64 = 200;
const JOB_OUTPUT_LIST_MAX_LIMIT: i64 = 1000;
const MAX_JOB_OUTPUT_EXPORT_ROWS: usize = 10_000;
const JOB_TARGET_STATUS_BATCH_MAX_ITEMS: usize = 1_000;

#[derive(Debug, Deserialize)]
pub(crate) struct FileDownloadBundleQuery {
    pub(crate) clients: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct JobOutputDownloadQuery {
    pub(crate) stream: String,
}

#[derive(Debug, Deserialize, Default)]
pub(crate) struct JobOutputListQuery {
    pub(crate) limit: Option<i64>,
    pub(crate) cursor: Option<String>,
    pub(crate) client_id: Option<String>,
    pub(crate) stream: Option<String>,
    pub(crate) seq_after: Option<i32>,
    pub(crate) include_data: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize)]
struct JobOutputCursorPayload {
    client_id: String,
    seq: i32,
}

#[derive(Debug, Deserialize, Serialize)]
struct FileDownloadStatus {
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    filename: Option<String>,
    #[serde(default)]
    content_type: Option<String>,
    #[serde(default)]
    size_bytes: Option<u64>,
    #[serde(default)]
    sha256_hex: Option<String>,
    #[serde(flatten)]
    extra: BTreeMap<String, serde_json::Value>,
}

pub(crate) async fn list_jobs(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<ListQuery>,
) -> Result<Json<Vec<JobHistoryView>>, ApiError> {
    let operator = state
        .require_operator_scope(&headers, SCOPE_FLEET_READ)
        .await?;
    Ok(Json(
        state
            .repo
            .query_jobs(
                &query,
                operator_has_scope(&operator.operator.scopes, SCOPE_JOBS_READ),
            )
            .await
            .map_err(ApiError::internal_mapper(
                "jobs_unavailable",
                "Jobs could not be loaded.",
            ))?,
    ))
}

pub(crate) async fn get_job(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(job_id): Path<Uuid>,
) -> Result<Json<JobHistoryView>, ApiError> {
    let operator = state
        .require_operator_scope(&headers, SCOPE_FLEET_READ)
        .await?;
    let job = state
        .repo
        .get_job_for_reader(
            job_id,
            operator_has_scope(&operator.operator.scopes, SCOPE_JOBS_READ),
        )
        .await
        .map_err(ApiError::internal_mapper(
            "job_unavailable",
            "The job could not be loaded.",
        ))?
        .ok_or_else(|| ApiError::not_found("job_not_found"))?;
    Ok(Json(job))
}

pub(crate) async fn get_job_submitted_request(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(job_id): Path<Uuid>,
) -> Result<Json<JobSubmittedRequestView>, ApiError> {
    let _operator = state
        .require_operator_scope(&headers, SCOPE_FLEET_READ)
        .await?;
    let request = state
        .repo
        .get_job_submitted_request(job_id)
        .await
        .map_err(ApiError::internal_mapper(
            "job_request_unavailable",
            "The submitted job request could not be loaded.",
        ))?
        .ok_or_else(|| ApiError::not_found("job_not_found"))?;
    Ok(Json(request))
}

#[derive(Serialize)]
pub(crate) struct RestoreUndoPaths {
    completed: Vec<String>,
    pending: Vec<String>,
}

/// Recent history is paged. Look up previous work on this exact restore,
/// even when a new tab or a different operator started it.
pub(crate) async fn get_restore_undo_paths(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((job_id, client_id)): Path<(Uuid, String)>,
) -> Result<Json<RestoreUndoPaths>, ApiError> {
    state
        .require_operator_scope(&headers, SCOPE_JOBS_READ)
        .await?;
    let mut paths = RestoreUndoPaths {
        completed: Vec::new(),
        pending: Vec::new(),
    };
    for (path, done) in state.repo.restore_undo_paths(job_id, &client_id).await? {
        if done {
            paths.completed.push(path);
        } else {
            paths.pending.push(path);
        }
    }
    Ok(Json(paths))
}

pub(crate) async fn list_job_targets(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(job_id): Path<Uuid>,
) -> Result<Json<Vec<JobTargetView>>, ApiError> {
    let _operator = state
        .require_operator_scope(&headers, SCOPE_FLEET_READ)
        .await?;
    Ok(Json(state.repo.list_job_targets(job_id).await.map_err(
        ApiError::internal_mapper(
            "job_targets_unavailable",
            "Job targets could not be loaded.",
        ),
    )?))
}

pub(crate) async fn list_exact_job_target_statuses(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<JobTargetStatusBatchRequest>,
) -> Result<Json<Vec<JobTargetView>>, ApiError> {
    let _operator = state
        .require_operator_scope(&headers, SCOPE_FLEET_READ)
        .await?;
    validate_job_target_status_batch(&request.items)?;
    let pairs = request
        .items
        .iter()
        .map(|item| (item.job_id, item.client_id.clone()))
        .collect::<Vec<_>>();
    let targets = state
        .repo
        .list_exact_job_target_statuses(&pairs)
        .await
        .map_err(ApiError::internal_mapper(
            "job_targets_unavailable",
            "Job target statuses could not be loaded.",
        ))?;
    if targets.len() != request.items.len() {
        return Err(ApiError::not_found("job_target_not_found"));
    }
    if targets
        .iter()
        .zip(&request.items)
        .any(|(target, requested)| {
            target.job_id != requested.job_id || target.client_id != requested.client_id
        })
    {
        return Err(ApiError::internal(
            "job_target_status_result_invalid",
            "Job target statuses were returned in an invalid order.",
            anyhow::anyhow!("exact job-target pair query did not preserve request order"),
        ));
    }
    Ok(Json(targets))
}

fn validate_job_target_status_batch(items: &[JobTargetStatusBatchItem]) -> Result<(), ApiError> {
    if items.is_empty() || items.len() > JOB_TARGET_STATUS_BATCH_MAX_ITEMS {
        return Err(ApiError::bad_request("job_target_status_pairs_invalid"));
    }
    let mut unique = HashSet::with_capacity(items.len());
    for item in items {
        validate_client_id(&item.client_id)?;
        if !unique.insert((item.job_id, item.client_id.as_str())) {
            return Err(ApiError::bad_request("job_target_status_pairs_duplicate"));
        }
    }
    Ok(())
}

pub(crate) async fn download_job_target_statuses(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(job_id): Path<Uuid>,
) -> Result<Response<Body>, ApiError> {
    let _operator = state
        .require_operator_scope(&headers, SCOPE_FLEET_READ)
        .await?;
    let mut targets =
        state
            .repo
            .list_job_targets(job_id)
            .await
            .map_err(ApiError::internal_mapper(
                "job_targets_unavailable",
                "Job targets could not be loaded.",
            ))?;
    targets.sort_by(|left, right| left.client_id.cmp(&right.client_id));

    let archive_temp = TempDownloadFile::new("vpsman-job-target-status", "tar")?;
    let archive_path = archive_temp.path().to_path_buf();
    let archive_size = tokio::task::spawn_blocking(move || {
        write_job_target_status_archive(&archive_path, targets)
    })
    .await
    .map_err(|error| {
        ApiError::internal(
            "job_target_status_export_failed",
            "The job target-status export could not be prepared.",
            anyhow::anyhow!(error),
        )
    })?
    .map_err(|error| {
        ApiError::internal(
            "job_target_status_export_failed",
            "The job target-status export could not be prepared.",
            error,
        )
    })?;

    let body = streaming_temp_file_body(archive_temp).await?;
    let mut response = Response::new(body);
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/x-tar"),
    );
    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_str(&format!(
            "attachment; filename=\"job-target-status-{job_id}.tar\""
        ))
        .map_err(|_| ApiError::conflict("job_target_status_filename_invalid"))?,
    );
    response.headers_mut().insert(
        header::CONTENT_LENGTH,
        HeaderValue::from_str(&archive_size.to_string())
            .map_err(|_| ApiError::conflict("job_target_status_size_invalid"))?,
    );
    response.headers_mut().insert(
        "x-vpsman-artifact-delivery",
        HeaderValue::from_static("spooled-filesystem"),
    );
    Ok(response)
}

pub(crate) async fn download_job_archive(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(job_id): Path<Uuid>,
) -> Result<Response<Body>, ApiError> {
    let operator = state
        .require_operator_scope(&headers, SCOPE_JOBS_READ)
        .await?;
    // The combined export includes both output and target-status evidence.
    if !operator_has_scope(&operator.operator.scopes, SCOPE_FLEET_READ) {
        return Err(ApiError::forbidden("operator_scope_insufficient"));
    }
    state
        .repo
        .get_job(job_id)
        .await
        .map_err(ApiError::internal_mapper(
            "job_unavailable",
            "The job could not be loaded.",
        ))?
        .ok_or_else(|| ApiError::not_found("job_not_found"))?;
    let targets = state
        .repo
        .list_job_targets(job_id)
        .await
        .map_err(ApiError::internal_mapper(
            "job_targets_unavailable",
            "Job targets could not be loaded.",
        ))?;
    let outputs = load_job_outputs_for_export(
        &state,
        job_id,
        None,
        None,
        MAX_JOB_OUTPUT_EXPORT_ROWS,
        "job_archive_output_limit_exceeded",
    )
    .await?;
    let mut by_client: BTreeMap<String, Vec<JobOutputView>> = BTreeMap::new();
    for output in outputs {
        by_client
            .entry(output.client_id.clone())
            .or_default()
            .push(output);
    }
    let mut file_statuses = BTreeMap::new();
    let mut budget_outputs = Vec::new();
    for (client_id, outputs) in &mut by_client {
        outputs.sort_by_key(|output| output.seq);
        budget_outputs.extend(outputs.iter());
        if let Some(status) = latest_file_download_status(outputs) {
            // The named file and the raw stdout stream are both in this archive.
            budget_outputs.extend(outputs.iter().filter(|output| output.stream == "stdout"));
            file_statuses.insert(client_id.clone(), status);
        }
    }
    enforce_output_export_budget(
        &budget_outputs,
        state.artifact_max_bytes(),
        "job_archive_too_large",
    )?;
    let mut stream_entries = Vec::new();
    let mut file_entries = Vec::new();
    for (client_id, outputs) in by_client {
        stream_entries
            .extend(spool_job_output_archive_entries(&state, &client_id, &outputs).await?);
        if let Some(status) = file_statuses.remove(&client_id) {
            let payload = spool_file_download_payload(&state, &outputs).await?;
            validate_spooled_file_download_payload(&status, &payload)?;
            file_entries.push(SpooledFileDownloadBundleEntry {
                client_id,
                status,
                payload,
            });
        }
    }
    let archive_temp = TempDownloadFile::new("vpsman-job-archive", "tar")?;
    let archive_path = archive_temp.path().to_path_buf();
    let archive_size = tokio::task::spawn_blocking(move || {
        write_job_archive(&archive_path, targets, stream_entries, file_entries)
    })
    .await
    .map_err(|error| {
        ApiError::internal(
            "job_export_failed",
            "The job export could not be prepared.",
            anyhow::anyhow!(error),
        )
    })?
    .map_err(ApiError::internal_mapper(
        "job_export_failed",
        "The job export could not be prepared.",
    ))?;
    let body = streaming_temp_file_body(archive_temp).await?;
    let mut response = Response::new(body);
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/x-tar"),
    );
    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_str(&format!("attachment; filename=\"job-{job_id}.tar\""))
            .map_err(|_| ApiError::conflict("job_archive_filename_invalid"))?,
    );
    response.headers_mut().insert(
        header::CONTENT_LENGTH,
        HeaderValue::from_str(&archive_size.to_string())
            .map_err(|_| ApiError::conflict("job_archive_size_invalid"))?,
    );
    response.headers_mut().insert(
        "x-vpsman-artifact-delivery",
        HeaderValue::from_static("spooled-filesystem"),
    );
    Ok(response)
}

pub(crate) async fn list_job_outputs(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(job_id): Path<Uuid>,
    Query(query): Query<JobOutputListQuery>,
) -> Result<Json<JobOutputListPageView>, ApiError> {
    let _operator = state
        .require_operator_scope(&headers, SCOPE_JOBS_READ)
        .await?;
    let stream = normalized_job_output_stream(query.stream.as_deref())?;
    let limit = query
        .limit
        .unwrap_or(JOB_OUTPUT_LIST_DEFAULT_LIMIT)
        .clamp(1, JOB_OUTPUT_LIST_MAX_LIMIT);
    let mut items = state
        .repo
        .list_job_outputs_page(
            job_id,
            JobOutputListFilter {
                client_id: query
                    .client_id
                    .map(|value| value.trim().to_string())
                    .filter(|value| !value.is_empty()),
                stream,
                seq_after: query.seq_after,
                cursor: decode_job_output_cursor(query.cursor.as_deref())?,
                include_data: query.include_data.unwrap_or(true),
                limit: limit.saturating_add(1),
            },
        )
        .await
        .map_err(ApiError::internal_mapper(
            "job_outputs_unavailable",
            "Job outputs could not be loaded.",
        ))?;
    let has_more = items.len() as i64 > limit;
    if has_more {
        items.truncate(limit as usize);
    }
    let next_cursor = items.last().map(encode_job_output_cursor).transpose()?;
    Ok(Json(JobOutputListPageView {
        items,
        limit,
        next_cursor,
        has_more,
    }))
}

pub(crate) async fn download_file_download_bundle(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(job_id): Path<Uuid>,
    Query(query): Query<FileDownloadBundleQuery>,
) -> Result<Response<Body>, ApiError> {
    let _operator = state
        .require_operator_scope(&headers, SCOPE_JOBS_READ)
        .await?;
    let requested_clients = parse_client_filter(query.clients.as_deref());
    let mut by_client: BTreeMap<String, Vec<JobOutputView>> = BTreeMap::new();
    if let Some(clients) = requested_clients.as_ref() {
        let mut remaining_rows = MAX_JOB_OUTPUT_EXPORT_ROWS;
        for client_id in clients {
            let outputs = load_job_outputs_for_export(
                &state,
                job_id,
                Some(client_id),
                None,
                remaining_rows,
                "file_download_bundle_output_limit_exceeded",
            )
            .await?;
            remaining_rows = remaining_rows.saturating_sub(outputs.len());
            if !outputs.is_empty() {
                by_client.insert(client_id.clone(), outputs);
            }
        }
    } else {
        for output in load_job_outputs_for_export(
            &state,
            job_id,
            None,
            None,
            MAX_JOB_OUTPUT_EXPORT_ROWS,
            "file_download_bundle_output_limit_exceeded",
        )
        .await?
        {
            by_client
                .entry(output.client_id.clone())
                .or_default()
                .push(output);
        }
    }

    let aggregate_outputs = by_client
        .values()
        .flat_map(|outputs| outputs.iter().filter(|output| output.stream == "stdout"))
        .collect::<Vec<_>>();
    enforce_output_export_budget(
        &aggregate_outputs,
        state.artifact_max_bytes(),
        "file_download_bundle_too_large",
    )?;

    let mut entries = Vec::new();
    for (client_id, mut outputs) in by_client {
        outputs.sort_by_key(|output| output.seq);
        let Some(status) = latest_file_download_status(&outputs) else {
            continue;
        };
        let entry_outputs = outputs
            .iter()
            .filter(|output| output.stream == "stdout")
            .collect::<Vec<_>>();
        enforce_output_export_budget(
            &entry_outputs,
            max_u64_as_usize(MAX_FILE_DOWNLOAD_BUNDLE_ENTRY_BYTES),
            "file_download_bundle_entry_too_large",
        )?;
        let payload = spool_file_download_payload(&state, &outputs).await?;
        validate_spooled_file_download_payload(&status, &payload)?;
        entries.push(SpooledFileDownloadBundleEntry {
            client_id,
            status,
            payload,
        });
    }
    if entries.is_empty() {
        return Err(ApiError::not_found("file_download_outputs_not_found"));
    }

    let archive_temp = TempDownloadFile::new("vpsman-file-download-bundle", "tar")?;
    let archive_path = archive_temp.path().to_path_buf();
    let archive_size = tokio::task::spawn_blocking(move || {
        write_file_download_bundle_archive(&archive_path, entries)
    })
    .await
    .map_err(|error| {
        ApiError::internal(
            "file_download_bundle_export_failed",
            "The file download bundle could not be prepared.",
            anyhow::anyhow!(error),
        )
    })?
    .map_err(|error| {
        ApiError::internal(
            "file_download_bundle_export_failed",
            "The file download bundle could not be prepared.",
            error,
        )
    })?;

    let body = streaming_temp_file_body(archive_temp).await?;
    let mut response = Response::new(body);
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/x-tar"),
    );
    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_str(&format!(
            "attachment; filename=\"file-download-bundle-{job_id}.tar\""
        ))
        .map_err(|_| ApiError::conflict("file_download_bundle_filename_invalid"))?,
    );
    response.headers_mut().insert(
        header::CONTENT_LENGTH,
        HeaderValue::from_str(&archive_size.to_string())
            .map_err(|_| ApiError::conflict("file_download_bundle_integrity_mismatch"))?,
    );
    response.headers_mut().insert(
        "x-vpsman-artifact-delivery",
        HeaderValue::from_static("spooled-filesystem"),
    );
    Ok(response)
}

pub(crate) async fn download_job_output_archive(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(job_id): Path<Uuid>,
    Query(query): Query<FileDownloadBundleQuery>,
) -> Result<Response<Body>, ApiError> {
    let _operator = state
        .require_operator_scope(&headers, SCOPE_JOBS_READ)
        .await?;
    let requested_clients = parse_client_filter(query.clients.as_deref());
    let mut by_client: BTreeMap<String, Vec<JobOutputView>> = BTreeMap::new();
    if let Some(clients) = requested_clients.as_ref() {
        let mut remaining_rows = MAX_JOB_OUTPUT_EXPORT_ROWS;
        for client_id in clients {
            let mut outputs = load_job_outputs_for_export(
                &state,
                job_id,
                Some(client_id),
                Some("stdout"),
                remaining_rows,
                "job_output_archive_output_limit_exceeded",
            )
            .await?;
            remaining_rows = remaining_rows.saturating_sub(outputs.len());
            let stderr_outputs = load_job_outputs_for_export(
                &state,
                job_id,
                Some(client_id),
                Some("stderr"),
                remaining_rows,
                "job_output_archive_output_limit_exceeded",
            )
            .await?;
            remaining_rows = remaining_rows.saturating_sub(stderr_outputs.len());
            outputs.extend(stderr_outputs);
            if !outputs.is_empty() {
                by_client.insert(client_id.clone(), outputs);
            }
        }
    } else {
        let mut remaining_rows = MAX_JOB_OUTPUT_EXPORT_ROWS;
        for stream in ["stdout", "stderr"] {
            let outputs = load_job_outputs_for_export(
                &state,
                job_id,
                None,
                Some(stream),
                remaining_rows,
                "job_output_archive_output_limit_exceeded",
            )
            .await?;
            remaining_rows = remaining_rows.saturating_sub(outputs.len());
            for output in outputs {
                by_client
                    .entry(output.client_id.clone())
                    .or_default()
                    .push(output);
            }
        }
    }

    let aggregate_outputs = by_client
        .values()
        .flat_map(|outputs| {
            outputs
                .iter()
                .filter(|output| matches!(output.stream.as_str(), "stdout" | "stderr"))
        })
        .collect::<Vec<_>>();
    enforce_output_export_budget(
        &aggregate_outputs,
        state.artifact_max_bytes(),
        "job_output_archive_too_large",
    )?;

    let mut entries = Vec::new();
    for (client_id, mut outputs) in by_client {
        outputs.sort_by_key(|output| output.seq);
        entries.extend(spool_job_output_archive_entries(&state, &client_id, &outputs).await?);
    }
    if entries.is_empty() {
        return Err(ApiError::not_found("job_output_archive_not_found"));
    }

    let archive_temp = TempDownloadFile::new("vpsman-job-output-archive", "tar")?;
    let archive_path = archive_temp.path().to_path_buf();
    let archive_size =
        tokio::task::spawn_blocking(move || write_job_output_archive(&archive_path, entries))
            .await
            .map_err(|error| {
                ApiError::internal(
                    "job_output_export_failed",
                    "The job output export could not be prepared.",
                    anyhow::anyhow!(error),
                )
            })?
            .map_err(|error| {
                ApiError::internal(
                    "job_output_export_failed",
                    "The job output export could not be prepared.",
                    error,
                )
            })?;

    let body = streaming_temp_file_body(archive_temp).await?;
    let mut response = Response::new(body);
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/x-tar"),
    );
    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_str(&format!(
            "attachment; filename=\"job-output-archive-{job_id}.tar\""
        ))
        .map_err(|_| ApiError::conflict("job_output_archive_filename_invalid"))?,
    );
    response.headers_mut().insert(
        header::CONTENT_LENGTH,
        HeaderValue::from_str(&archive_size.to_string())
            .map_err(|_| ApiError::conflict("job_output_archive_integrity_mismatch"))?,
    );
    response.headers_mut().insert(
        "x-vpsman-artifact-delivery",
        HeaderValue::from_static("spooled-filesystem"),
    );
    Ok(response)
}

pub(crate) async fn download_file_download_for_client(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((job_id, client_id)): Path<(Uuid, String)>,
) -> Result<Response<Body>, ApiError> {
    let _operator = state
        .require_operator_scope(&headers, SCOPE_JOBS_READ)
        .await?;
    let mut outputs = load_job_outputs_for_export(
        &state,
        job_id,
        Some(&client_id),
        None,
        MAX_JOB_OUTPUT_EXPORT_ROWS,
        "file_download_output_limit_exceeded",
    )
    .await?;
    outputs.sort_by_key(|output| output.seq);
    let status = latest_file_download_status(&outputs)
        .ok_or_else(|| ApiError::not_found("file_download_output_not_found"))?;
    let payload_outputs = outputs
        .iter()
        .filter(|output| output.stream == "stdout")
        .collect::<Vec<_>>();
    enforce_output_export_budget(
        &payload_outputs,
        state.artifact_max_bytes(),
        "file_download_output_too_large",
    )?;
    let payload = spool_file_download_payload(&state, &outputs).await?;
    validate_spooled_file_download_payload(&status, &payload)?;
    let filename = safe_tar_component(status.filename.as_deref().unwrap_or("download.bin"));
    let content_type = status
        .content_type
        .as_deref()
        .and_then(|value| HeaderValue::from_str(value).ok())
        .unwrap_or_else(|| HeaderValue::from_static("application/octet-stream"));
    streaming_payload_response(
        payload,
        content_type,
        &filename,
        "file_download_output_filename_invalid",
        "file_download_output_hash_invalid",
        "file_download_output_size_invalid",
    )
    .await
}

pub(crate) async fn download_job_output_stream(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((job_id, client_id)): Path<(Uuid, String)>,
    Query(query): Query<JobOutputDownloadQuery>,
) -> Result<Response<Body>, ApiError> {
    let _operator = state
        .require_operator_scope(&headers, SCOPE_JOBS_READ)
        .await?;
    let stream = match query.stream.as_str() {
        "stdout" => JobOutputStreamSelection::Single("stdout"),
        "stderr" => JobOutputStreamSelection::Single("stderr"),
        "combined" => JobOutputStreamSelection::Combined,
        _ => return Err(ApiError::bad_request("job_output_download_stream_invalid")),
    };
    let mut outputs = match &stream {
        JobOutputStreamSelection::Single(selected) => {
            load_job_outputs_for_export(
                &state,
                job_id,
                Some(&client_id),
                Some(selected),
                MAX_JOB_OUTPUT_EXPORT_ROWS,
                "job_output_download_output_limit_exceeded",
            )
            .await?
        }
        JobOutputStreamSelection::Combined => {
            let mut outputs = load_job_outputs_for_export(
                &state,
                job_id,
                Some(&client_id),
                Some("stdout"),
                MAX_JOB_OUTPUT_EXPORT_ROWS,
                "job_output_download_output_limit_exceeded",
            )
            .await?;
            let stderr_outputs = load_job_outputs_for_export(
                &state,
                job_id,
                Some(&client_id),
                Some("stderr"),
                MAX_JOB_OUTPUT_EXPORT_ROWS.saturating_sub(outputs.len()),
                "job_output_download_output_limit_exceeded",
            )
            .await?;
            outputs.extend(stderr_outputs);
            outputs
        }
    };
    outputs.sort_by_key(|output| output.seq);
    if outputs.is_empty() {
        return Err(ApiError::not_found("job_output_download_not_found"));
    }
    let output_refs = outputs.iter().collect::<Vec<_>>();
    enforce_output_export_budget(
        &output_refs,
        state.artifact_max_bytes(),
        "job_output_download_too_large",
    )?;
    let payload =
        spool_selected_job_outputs(&state, &output_refs, "job_output_download_too_large").await?;
    let filename = safe_tar_component(&format!(
        "job-output-{job_id}-{}-{}.bin",
        client_id,
        stream.filename_label()
    ));
    streaming_payload_response(
        payload,
        HeaderValue::from_static("application/octet-stream"),
        &filename,
        "job_output_download_filename_invalid",
        "job_output_download_hash_invalid",
        "job_output_download_size_invalid",
    )
    .await
}

struct TempDownloadFile {
    path: PathBuf,
}

impl TempDownloadFile {
    fn new(prefix: &str, extension: &str) -> Result<Self, ApiError> {
        let root = std::env::temp_dir().join("vpsman-api-download-spool");
        ensure_private_dir(&root).map_err(|error| {
            ApiError::internal(
                "job_download_spool_unavailable",
                "The job download workspace is unavailable.",
                anyhow::anyhow!(error),
            )
        })?;
        Ok(Self {
            path: root.join(format!("{prefix}-{}.{}", Uuid::new_v4(), extension)),
        })
    }

    fn path(&self) -> &FsPath {
        &self.path
    }
}

impl Drop for TempDownloadFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

struct SpooledFileDownloadPayload {
    temp: TempDownloadFile,
    size_bytes: u64,
    sha256_hex: String,
}

struct SpooledFileDownloadBundleEntry {
    client_id: String,
    status: FileDownloadStatus,
    payload: SpooledFileDownloadPayload,
}

struct SpooledJobOutputArchiveEntry {
    client_id: String,
    stream: String,
    payload: SpooledFileDownloadPayload,
}

enum JobOutputStreamSelection {
    Single(&'static str),
    Combined,
}

impl JobOutputStreamSelection {
    fn filename_label(&self) -> &'static str {
        match self {
            Self::Single(stream) => stream,
            Self::Combined => "combined",
        }
    }
}

async fn spool_job_output_archive_entries(
    state: &AppState,
    client_id: &str,
    outputs: &[JobOutputView],
) -> Result<Vec<SpooledJobOutputArchiveEntry>, ApiError> {
    let mut by_stream: BTreeMap<String, Vec<&JobOutputView>> = BTreeMap::new();
    for output in outputs {
        by_stream
            .entry(output.stream.clone())
            .or_default()
            .push(output);
    }

    let mut entries = Vec::new();
    for (stream, stream_outputs) in by_stream {
        let payload = spool_selected_job_outputs(
            state,
            &stream_outputs,
            "job_output_archive_stream_too_large",
        )
        .await?;
        entries.push(SpooledJobOutputArchiveEntry {
            client_id: client_id.to_string(),
            stream,
            payload,
        });
    }
    Ok(entries)
}

async fn spool_selected_job_outputs(
    state: &AppState,
    outputs: &[&JobOutputView],
    too_large_code: &'static str,
) -> Result<SpooledFileDownloadPayload, ApiError> {
    let temp = TempDownloadFile::new("vpsman-job-output-stream", "bin")?;
    let mut file = create_private_file_new_async(temp.path())
        .await
        .map_err(job_download_spool_error)?;
    let mut hasher = Sha256::new();
    let mut size_bytes = 0_u64;
    for output in outputs {
        let bytes = materialize_output_bytes(state, output).await?;
        size_bytes = size_bytes
            .checked_add(bytes.len() as u64)
            .ok_or_else(|| ApiError::bad_request(too_large_code))?;
        if size_bytes > MAX_JOB_OUTPUT_ARCHIVE_STREAM_BYTES {
            return Err(ApiError::bad_request(too_large_code));
        }
        hasher.update(&bytes);
        file.write_all(&bytes)
            .await
            .map_err(job_download_spool_error)?;
    }
    file.flush().await.map_err(job_download_spool_error)?;
    drop(file);
    Ok(SpooledFileDownloadPayload {
        temp,
        size_bytes,
        sha256_hex: hex::encode(hasher.finalize()),
    })
}

async fn spool_file_download_payload(
    state: &AppState,
    outputs: &[JobOutputView],
) -> Result<SpooledFileDownloadPayload, ApiError> {
    let temp = TempDownloadFile::new("vpsman-file-download-entry", "bin")?;
    let mut file = create_private_file_new_async(temp.path())
        .await
        .map_err(job_download_spool_error)?;
    let mut hasher = Sha256::new();
    let mut size_bytes = 0_u64;
    for output in outputs.iter().filter(|output| output.stream == "stdout") {
        let bytes = materialize_output_bytes(state, output).await?;
        size_bytes = size_bytes
            .checked_add(bytes.len() as u64)
            .ok_or_else(|| ApiError::bad_request("file_download_bundle_entry_too_large"))?;
        if size_bytes > MAX_FILE_DOWNLOAD_BUNDLE_ENTRY_BYTES {
            return Err(ApiError::bad_request(
                "file_download_bundle_entry_too_large",
            ));
        }
        hasher.update(&bytes);
        file.write_all(&bytes)
            .await
            .map_err(job_download_spool_error)?;
    }
    file.flush().await.map_err(job_download_spool_error)?;
    drop(file);
    Ok(SpooledFileDownloadPayload {
        temp,
        size_bytes,
        sha256_hex: hex::encode(hasher.finalize()),
    })
}

fn validate_spooled_file_download_payload(
    status: &FileDownloadStatus,
    payload: &SpooledFileDownloadPayload,
) -> Result<(), ApiError> {
    let expected_size = status
        .size_bytes
        .ok_or_else(|| ApiError::conflict("file_download_status_incomplete"))?;
    if expected_size != payload.size_bytes {
        return Err(ApiError::conflict(
            "file_download_output_integrity_mismatch",
        ));
    }
    let expected_sha256 = status
        .sha256_hex
        .as_deref()
        .ok_or_else(|| ApiError::conflict("file_download_status_incomplete"))?
        .to_ascii_lowercase();
    if expected_sha256.len() != 64
        || !expected_sha256
            .chars()
            .all(|value| value.is_ascii_hexdigit())
    {
        return Err(ApiError::conflict("file_download_status_invalid"));
    }
    if expected_sha256 != payload.sha256_hex {
        return Err(ApiError::conflict(
            "file_download_output_integrity_mismatch",
        ));
    }
    Ok(())
}

fn write_file_download_bundle_archive(
    archive_path: &FsPath,
    entries: Vec<SpooledFileDownloadBundleEntry>,
) -> anyhow::Result<u64> {
    let archive_file = create_private_file_new(archive_path)?;
    let mut builder = tar::Builder::new(archive_file);
    for entry in entries {
        append_file_download_bundle_entry(&mut builder, &entry, "")?;
    }
    builder.finish()?;
    let archive_file = builder.into_inner()?;
    archive_file.sync_data()?;
    Ok(archive_file.metadata()?.len())
}

fn append_file_download_bundle_entry(
    builder: &mut tar::Builder<std::fs::File>,
    entry: &SpooledFileDownloadBundleEntry,
    prefix: &str,
) -> anyhow::Result<()> {
    let filename = entry.status.filename.as_deref().unwrap_or("download.bin");
    let entry_name = format!(
        "{prefix}{}/{}",
        archive_client_component(&entry.client_id),
        safe_tar_component(filename)
    );
    let mut payload_file = std::fs::File::open(entry.payload.temp.path())?;
    let mut header = tar::Header::new_gnu();
    header.set_size(entry.payload.size_bytes);
    header.set_mode(0o644);
    header.set_cksum();
    builder.append_data(&mut header, entry_name, &mut payload_file)?;
    append_json_archive_entry(
        builder,
        &format!("{prefix}{}", target_status_entry_name(&entry.client_id)),
        &entry.status,
    )?;
    Ok(())
}

fn write_job_target_status_archive(
    archive_path: &FsPath,
    targets: Vec<JobTargetView>,
) -> anyhow::Result<u64> {
    let archive_file = create_private_file_new(archive_path)?;
    let mut builder = tar::Builder::new(archive_file);
    append_job_target_status_entries(&mut builder, &targets)?;
    builder.finish()?;
    let archive_file = builder.into_inner()?;
    archive_file.sync_data()?;
    Ok(archive_file.metadata()?.len())
}

fn append_job_target_status_entries(
    builder: &mut tar::Builder<std::fs::File>,
    targets: &[JobTargetView],
) -> anyhow::Result<()> {
    append_json_archive_entry(builder, "targets.json", &targets)?;
    for target in targets {
        append_json_archive_entry(
            builder,
            &target_status_entry_name(&target.client_id),
            target,
        )?;
    }
    Ok(())
}

fn append_json_archive_entry<T: Serialize>(
    builder: &mut tar::Builder<std::fs::File>,
    entry_name: &str,
    value: &T,
) -> anyhow::Result<()> {
    let payload = serde_json::to_vec_pretty(value)?;
    let mut header = tar::Header::new_gnu();
    header.set_size(payload.len() as u64);
    header.set_mode(0o644);
    header.set_cksum();
    builder.append_data(&mut header, entry_name, &mut std::io::Cursor::new(payload))?;
    Ok(())
}

fn write_job_output_archive(
    archive_path: &FsPath,
    entries: Vec<SpooledJobOutputArchiveEntry>,
) -> anyhow::Result<u64> {
    let archive_file = create_private_file_new(archive_path)?;
    let mut builder = tar::Builder::new(archive_file);
    for entry in entries {
        append_job_output_archive_entry(&mut builder, &entry, "")?;
    }
    builder.finish()?;
    let archive_file = builder.into_inner()?;
    archive_file.sync_data()?;
    Ok(archive_file.metadata()?.len())
}

fn append_job_output_archive_entry(
    builder: &mut tar::Builder<std::fs::File>,
    entry: &SpooledJobOutputArchiveEntry,
    prefix: &str,
) -> anyhow::Result<()> {
    let entry_name = format!(
        "{prefix}{}/{}",
        archive_client_component(&entry.client_id),
        safe_output_stream_filename(&entry.stream)
    );
    let mut payload_file = std::fs::File::open(entry.payload.temp.path())?;
    let mut header = tar::Header::new_gnu();
    header.set_size(entry.payload.size_bytes);
    header.set_mode(0o644);
    header.set_cksum();
    builder.append_data(&mut header, entry_name, &mut payload_file)?;
    Ok(())
}

fn write_job_archive(
    archive_path: &FsPath,
    targets: Vec<JobTargetView>,
    outputs: Vec<SpooledJobOutputArchiveEntry>,
    files: Vec<SpooledFileDownloadBundleEntry>,
) -> anyhow::Result<u64> {
    let archive_file = create_private_file_new(archive_path)?;
    let mut builder = tar::Builder::new(archive_file);
    append_job_target_status_entries(&mut builder, &targets)?;
    for output in outputs {
        append_job_output_archive_entry(&mut builder, &output, "outputs/")?;
    }
    for file in files {
        append_file_download_bundle_entry(&mut builder, &file, "files/")?;
    }
    builder.finish()?;
    let archive_file = builder.into_inner()?;
    archive_file.sync_data()?;
    Ok(archive_file.metadata()?.len())
}

fn safe_output_stream_filename(stream: &str) -> String {
    format!("{}.bin", safe_tar_component(stream))
}

fn target_status_entry_name(client_id: &str) -> String {
    format!("{}_status.json", archive_client_component(client_id))
}

fn archive_client_component(client_id: &str) -> String {
    // Escape bytes instead of replacing them: distinct valid IDs such as
    // "edge:a" and "edge_a" must never overwrite each other's evidence.
    let dot_segment = matches!(client_id, "." | "..");
    let mut component = String::new();
    for byte in client_id.bytes() {
        if byte.is_ascii_alphanumeric()
            || matches!(byte, b'-' | b'_')
            || (byte == b'.' && !dot_segment)
        {
            component.push(char::from(byte));
        } else {
            component.push_str(&format!("%{byte:02X}"));
        }
    }
    component
}

async fn streaming_temp_file_body(temp: TempDownloadFile) -> Result<Body, ApiError> {
    let file = tokio::fs::File::open(temp.path())
        .await
        .map_err(job_download_spool_error)?;
    let stream = stream::try_unfold(
        (
            file,
            vec![0_u8; FILE_DOWNLOAD_BUNDLE_STREAM_CHUNK_BYTES],
            temp,
        ),
        |(mut file, mut buffer, temp)| async move {
            let read = file.read(&mut buffer).await?;
            if read == 0 {
                return Ok::<_, std::io::Error>(None);
            }
            let bytes = Bytes::copy_from_slice(&buffer[..read]);
            Ok(Some((bytes, (file, buffer, temp))))
        },
    );
    Ok(Body::from_stream(stream))
}

async fn streaming_payload_response(
    payload: SpooledFileDownloadPayload,
    content_type: HeaderValue,
    filename: &str,
    filename_error_code: &'static str,
    hash_error_code: &'static str,
    size_error_code: &'static str,
) -> Result<Response<Body>, ApiError> {
    let size_bytes = payload.size_bytes;
    let sha256_hex = payload.sha256_hex.clone();
    let body = streaming_temp_file_body(payload.temp).await?;
    let mut response = Response::new(body);
    response
        .headers_mut()
        .insert(header::CONTENT_TYPE, content_type);
    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_str(&format!("attachment; filename=\"{filename}\""))
            .map_err(|_| ApiError::conflict(filename_error_code))?,
    );
    response.headers_mut().insert(
        "x-vpsman-artifact-sha256",
        HeaderValue::from_str(&sha256_hex).map_err(|_| ApiError::conflict(hash_error_code))?,
    );
    response.headers_mut().insert(
        header::CONTENT_LENGTH,
        HeaderValue::from_str(&size_bytes.to_string())
            .map_err(|_| ApiError::conflict(size_error_code))?,
    );
    response.headers_mut().insert(
        "x-vpsman-artifact-delivery",
        HeaderValue::from_static("spooled-filesystem"),
    );
    Ok(response)
}

fn parse_client_filter(value: Option<&str>) -> Option<BTreeSet<String>> {
    let clients = value?
        .split(',')
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
        .collect::<BTreeSet<_>>();
    if clients.is_empty() {
        None
    } else {
        Some(clients)
    }
}

fn normalized_job_output_stream(value: Option<&str>) -> Result<Option<String>, ApiError> {
    let Some(value) = value.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    if matches!(value, "stdout" | "stderr" | "status" | "pty") {
        Ok(Some(value.to_string()))
    } else {
        Err(ApiError::bad_request("job_output_stream_invalid"))
    }
}

fn decode_job_output_cursor(value: Option<&str>) -> Result<Option<JobOutputCursor>, ApiError> {
    let Some(value) = value.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    let bytes = BASE64_URL
        .decode(value.as_bytes())
        .map_err(|_| ApiError::bad_request("job_output_cursor_invalid"))?;
    let payload = serde_json::from_slice::<JobOutputCursorPayload>(&bytes)
        .map_err(|_| ApiError::bad_request("job_output_cursor_invalid"))?;
    if payload.client_id.is_empty() || payload.client_id.len() > 128 || payload.seq < 0 {
        return Err(ApiError::bad_request("job_output_cursor_invalid"));
    }
    Ok(Some(JobOutputCursor {
        client_id: payload.client_id,
        seq: payload.seq,
    }))
}

fn encode_job_output_cursor(output: &JobOutputListItemView) -> Result<String, ApiError> {
    let payload = JobOutputCursorPayload {
        client_id: output.client_id.clone(),
        seq: output.seq,
    };
    let bytes = serde_json::to_vec(&payload).map_err(|error| {
        ApiError::internal(
            "job_output_cursor_failed",
            "The job output cursor could not be prepared.",
            anyhow::anyhow!(error),
        )
    })?;
    Ok(BASE64_URL.encode(bytes))
}

fn job_download_spool_error(error: std::io::Error) -> ApiError {
    ApiError::internal(
        "job_download_spool_failed",
        "The job download could not be prepared.",
        anyhow::anyhow!(error),
    )
}

async fn load_job_outputs_for_export(
    state: &AppState,
    job_id: Uuid,
    client_id: Option<&str>,
    stream: Option<&str>,
    row_limit: usize,
    too_many_code: &'static str,
) -> Result<Vec<JobOutputView>, ApiError> {
    let mut outputs = Vec::new();
    let mut cursor = None::<JobOutputCursor>;
    loop {
        let remaining = row_limit.saturating_sub(outputs.len()).saturating_add(1);
        let page_limit = remaining.min(JOB_OUTPUT_LIST_MAX_LIMIT as usize) as i64;
        let items = state
            .repo
            .list_job_outputs_page(
                job_id,
                JobOutputListFilter {
                    client_id: client_id.map(ToString::to_string),
                    stream: stream.map(ToString::to_string),
                    seq_after: None,
                    cursor: cursor.clone(),
                    include_data: true,
                    limit: page_limit,
                },
            )
            .await
            .map_err(ApiError::internal_mapper(
                "job_outputs_unavailable",
                "Job outputs could not be loaded.",
            ))?;
        if items.is_empty() {
            break;
        }
        let item_count = items.len();
        for item in items {
            cursor = Some(JobOutputCursor {
                client_id: item.client_id.clone(),
                seq: item.seq,
            });
            outputs.push(job_output_list_item_into_view(item)?);
            if outputs.len() > row_limit {
                return Err(ApiError::bad_request(too_many_code));
            }
        }
        if item_count < page_limit as usize {
            break;
        }
    }
    Ok(outputs)
}

fn job_output_list_item_into_view(item: JobOutputListItemView) -> Result<JobOutputView, ApiError> {
    Ok(JobOutputView {
        job_id: item.job_id,
        client_id: item.client_id,
        seq: item.seq,
        stream: item.stream,
        data_base64: item
            .data_base64
            .ok_or_else(|| ApiError::conflict("job_output_data_not_loaded"))?,
        storage: item.storage,
        artifact_object_key: item.artifact_object_key,
        artifact_sha256_hex: item.artifact_sha256_hex,
        artifact_size_bytes: item.artifact_size_bytes,
        exit_code: item.exit_code,
        done: item.done,
        received_at: item.received_at,
        created_at: item.created_at,
    })
}

fn enforce_output_export_budget(
    outputs: &[&JobOutputView],
    max_bytes: usize,
    too_large_code: &'static str,
) -> Result<(), ApiError> {
    let max_bytes = u64::try_from(max_bytes).unwrap_or(u64::MAX);
    let mut total = 0_u64;
    for output in outputs {
        let size = job_output_payload_size(output)?;
        total = total
            .checked_add(size)
            .ok_or_else(|| ApiError::bad_request(too_large_code))?;
        if total > max_bytes {
            return Err(ApiError::bad_request(too_large_code));
        }
    }
    Ok(())
}

fn job_output_payload_size(output: &JobOutputView) -> Result<u64, ApiError> {
    if let Some(size) = output.artifact_size_bytes {
        return u64::try_from(size)
            .map_err(|_| ApiError::conflict("job_output_artifact_integrity_mismatch"));
    }
    let bytes = BASE64
        .decode(&output.data_base64)
        .map_err(|_| ApiError::conflict("job_output_data_invalid"))?;
    Ok(bytes.len() as u64)
}

fn max_u64_as_usize(value: u64) -> usize {
    usize::try_from(value).unwrap_or(usize::MAX)
}

fn latest_file_download_status(outputs: &[JobOutputView]) -> Option<FileDownloadStatus> {
    outputs
        .iter()
        .rev()
        .filter(|output| output.stream == "status")
        .filter_map(|output| BASE64.decode(&output.data_base64).ok())
        .filter_map(|data| serde_json::from_slice::<FileDownloadStatus>(&data).ok())
        .find(|status| {
            status.kind == "file_download"
                && status
                    .status
                    .as_deref()
                    .map(|value| value == "completed")
                    .unwrap_or(true)
        })
}

pub(crate) async fn materialize_output_bytes(
    state: &AppState,
    output: &JobOutputView,
) -> Result<Vec<u8>, ApiError> {
    if output.storage == "object_store" {
        let store = state
            .backup_object_store
            .as_ref()
            .ok_or_else(|| ApiError::not_found("job_output_artifact_not_available"))?;
        let object_key = output
            .artifact_object_key
            .as_deref()
            .ok_or_else(|| ApiError::not_found("job_output_artifact_not_found"))?;
        let bytes = store
            .get_with_limit(object_key, state.artifact_max_bytes())
            .await
            .map_err(ApiError::internal_mapper(
                "job_output_artifact_load_failed",
                "The job-output artifact could not be loaded.",
            ))?;
        if let Some(expected_hash) = output.artifact_sha256_hex.as_deref() {
            if vpsman_common::payload_hash(&bytes) != expected_hash {
                return Err(ApiError::conflict("job_output_artifact_integrity_mismatch"));
            }
        }
        if let Some(expected_size) = output.artifact_size_bytes {
            if bytes.len() as i64 != expected_size {
                return Err(ApiError::conflict("job_output_artifact_integrity_mismatch"));
            }
        }
        return Ok(bytes);
    }
    if output.storage == "artifact_deleted" {
        return Err(ApiError::gone("job_output_artifact_deleted"));
    }
    BASE64
        .decode(&output.data_base64)
        .map_err(|_| ApiError::conflict("job_output_data_invalid"))
}

fn safe_tar_component(value: &str) -> String {
    let sanitized = value
        .trim_matches('/')
        .replace("..", "_")
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() || matches!(character, '.' | '_' | '-' | '=' | '@')
            {
                character
            } else {
                '_'
            }
        })
        .collect::<String>();
    if sanitized.is_empty() {
        "download".to_string()
    } else {
        sanitized
    }
}

pub(crate) async fn compare_job_outputs(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(job_id): Path<Uuid>,
    Query(query): Query<JobOutputComparisonQuery>,
) -> Result<Json<JobOutputComparisonView>, ApiError> {
    let operator = state
        .require_operator_scope(&headers, SCOPE_JOBS_READ)
        .await?;
    let mode = query
        .mode
        .as_deref()
        .unwrap_or(&operator.operator.preferences.bulk_output_compare_mode);
    validate_output_compare_mode(mode)?;
    Ok(Json(
        state
            .repo
            .compare_job_outputs(
                job_id,
                mode,
                state.backup_object_store.as_ref(),
                state.artifact_max_bytes(),
            )
            .await
            .map_err(ApiError::internal_mapper(
                "job_output_comparison_unavailable",
                "The job-output comparison could not be loaded.",
            ))?,
    ))
}

fn validate_output_compare_mode(mode: &str) -> Result<(), ApiError> {
    if matches!(mode.trim(), "binary" | "text") {
        Ok(())
    } else {
        Err(ApiError::bad_request("invalid_output_compare_mode"))
    }
}

pub(crate) async fn download_job_output_chunk(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((job_id, client_id, seq)): Path<(Uuid, String, i32)>,
) -> Result<Response<Body>, ApiError> {
    let _operator = state
        .require_operator_scope(&headers, SCOPE_JOBS_READ)
        .await?;
    let output = state
        .repo
        .get_job_output(job_id, &client_id, seq)
        .await
        .map_err(ApiError::internal_mapper(
            "job_output_unavailable",
            "The job output could not be loaded.",
        ))?
        .ok_or_else(|| ApiError::not_found("job_output_download_not_found"))?;
    if !matches!(output.stream.as_str(), "stdout" | "stderr") {
        return Err(ApiError::bad_request("job_output_status_not_downloadable"));
    }
    if output.storage == "artifact_deleted" {
        return Err(ApiError::gone("job_output_artifact_deleted"));
    }
    if output.storage != "object_store" {
        let bytes = BASE64
            .decode(&output.data_base64)
            .map_err(|_| ApiError::conflict("job_output_data_invalid"))?;
        let sha256_hex = vpsman_common::payload_hash(&bytes);
        let mut response = Response::new(Body::from(bytes.clone()));
        response.headers_mut().insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/octet-stream"),
        );
        response.headers_mut().insert(
            header::CONTENT_DISPOSITION,
            HeaderValue::from_str(&format!(
                "attachment; filename=\"job-output-{job_id}-{seq}.bin\""
            ))
            .map_err(|_| ApiError::conflict("job_output_download_filename_invalid"))?,
        );
        response.headers_mut().insert(
            "x-vpsman-artifact-sha256",
            HeaderValue::from_str(&sha256_hex)
                .map_err(|_| ApiError::conflict("job_output_download_hash_invalid"))?,
        );
        response.headers_mut().insert(
            header::CONTENT_LENGTH,
            HeaderValue::from_str(&bytes.len().to_string())
                .map_err(|_| ApiError::conflict("job_output_download_size_invalid"))?,
        );
        response.headers_mut().insert(
            "x-vpsman-artifact-delivery",
            HeaderValue::from_static("inline"),
        );
        return Ok(response);
    }
    let store = state
        .backup_object_store
        .as_ref()
        .ok_or_else(|| ApiError::not_found("job_output_artifact_not_available"))?;
    let artifact = state
        .repo
        .get_job_output_artifact_ref(job_id, &client_id, seq)
        .await
        .map_err(ApiError::internal_mapper(
            "job_output_artifact_unavailable",
            "The job-output artifact could not be loaded.",
        ))?
        .ok_or_else(|| ApiError::not_found("job_output_artifact_not_found"))?;
    let expected_size = u64::try_from(artifact.size_bytes)
        .map_err(|_| ApiError::conflict("job_output_artifact_integrity_mismatch"))?;
    let object_file = store
        .verified_object_file(
            &artifact.object_key,
            &artifact.sha256_hex,
            expected_size,
            state.artifact_max_bytes(),
        )
        .await
        .map_err(|error| {
            map_verified_object_error(
                error,
                "job_output_artifact_not_found",
                "job_output_artifact_integrity_mismatch",
            )
        })?;
    let body = streaming_artifact_file_body(object_file, "job_output_artifact_not_found").await?;
    let mut response = Response::new(body);
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/octet-stream"),
    );
    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_str(&format!(
            "attachment; filename=\"job-output-{job_id}-{seq}.bin\""
        ))
        .map_err(|_| ApiError::conflict("job_output_download_filename_invalid"))?,
    );
    response.headers_mut().insert(
        "x-vpsman-artifact-sha256",
        HeaderValue::from_str(&artifact.sha256_hex)
            .map_err(|_| ApiError::conflict("job_output_download_hash_invalid"))?,
    );
    response.headers_mut().insert(
        header::CONTENT_LENGTH,
        HeaderValue::from_str(&expected_size.to_string())
            .map_err(|_| ApiError::conflict("job_output_download_size_invalid"))?,
    );
    Ok(response)
}

#[derive(Deserialize)]
pub(crate) struct ManagedInventoryQuery {
    limit: Option<i64>,
    client_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ManagedServerSelection {
    pub(crate) client_ids: Vec<String>,
}

pub(crate) async fn list_process_supervisor_inventory(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<ManagedInventoryQuery>,
) -> Result<Json<Vec<ProcessSupervisorInventoryView>>, ApiError> {
    state
        .require_operator_scope(&headers, SCOPE_JOBS_READ)
        .await?;
    let limit = limit_or_default(query.limit) as usize;
    let ids = query.client_id.map(|id| vec![id]);
    Ok(Json(
        managed_inventory(&state, ids, Some(limit)).await?.processes,
    ))
}

/// The console needs all names, including a positive indication of a server
/// that reported an empty list. Request exact IDs in bounded fleet batches.
pub(crate) async fn selected_process_supervisor_inventory(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(query): Json<ManagedServerSelection>,
) -> Result<Json<ManagedInventory>, ApiError> {
    state
        .require_operator_scope(&headers, SCOPE_JOBS_READ)
        .await?;
    if query.client_ids.len() > crate::routes_fleet_snapshot::FLEET_DETAIL_LIMIT as usize {
        return Err(ApiError::bad_request_with_message(
            "process_inventory_scope_too_large",
            "Read up to 200 servers at a time.",
        ));
    }
    Ok(Json(
        managed_inventory(&state, Some(query.client_ids), None).await?,
    ))
}

async fn managed_inventory(
    state: &AppState,
    ids: Option<Vec<String>>,
    limit: Option<usize>,
) -> Result<ManagedInventory, ApiError> {
    let ids = ids
        .map(crate::util::exact_client_ids)
        .transpose()
        .map_err(|why| {
            ApiError::bad_request_with_message("process_inventory_scope_invalid", why)
        })?;
    let read = state
        .repo
        .list_process_supervisor_inventory(limit, ids.as_deref())
        .await
        .map_err(map_process_supervisor_inventory_error)?;
    let mut inventory = read.inventory;
    // Each deferred report's position refers to the inline observations,
    // so insert from the back to leave all earlier positions intact.
    for report in read.stored.into_iter().rev() {
        let client_id = report.client_id.clone();
        let job_id = report.job_id;
        let payload = crate::routes_host_management::materialize_job_stdout_payload(
            state, job_id, &client_id,
        )
        .await;
        if let Ok((data, _)) = payload {
            if inventory.merge_report(report, data).is_ok() {
                continue;
            }
        }
        inventory.unavailable.insert(client_id, job_id);
    }
    for id in inventory.unavailable.keys() {
        inventory.checked.remove(id);
    }
    if let Some(limit) = limit {
        // The legacy list cannot describe a partially available result.
        if let Some(id) = inventory.unavailable.keys().next() {
            return Err(ApiError::conflict_with_message(
                "process_inventory_report_unavailable",
                format!("The saved process report for {id} is unavailable. Refresh managed processes on that server."),
            ));
        }
        inventory.processes.truncate(limit);
    }
    Ok(inventory)
}

fn map_process_supervisor_inventory_error(error: anyhow::Error) -> ApiError {
    if error
        .chain()
        .any(|cause| cause.to_string() == PROCESS_SUPERVISOR_INVENTORY_SCAN_LIMIT_ERROR)
    {
        ApiError::conflict_with_message(
            PROCESS_SUPERVISOR_INVENTORY_SCAN_LIMIT_ERROR,
            "Exact process inventory exceeds the history scan limit. Choose fewer servers or refresh their managed processes.",
        )
    } else {
        ApiError::internal(
            "process_supervisor_inventory_unavailable",
            "The process-supervisor inventory could not be loaded.",
            error,
        )
    }
}

pub(crate) async fn list_audit_logs(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<ListQuery>,
    Query(asked): Query<AuditQuery>,
) -> Result<Json<Vec<AuditLogView>>, ApiError> {
    let _operator = state
        .require_operator_scope(&headers, SCOPE_AUDIT_READ)
        .await?;
    let filter = audit_filter(asked)?;
    Ok(Json(
        state
            .repo
            .query_audit_logs(&query, &filter)
            .await
            .map_err(ApiError::internal_mapper(
                "audit_logs_unavailable",
                "Audit records could not be loaded.",
            ))?,
    ))
}

/// An event has to match all that is given.
#[derive(Debug, Deserialize)]
pub(crate) struct AuditQuery {
    /// How the action begins, such as `job.` or `schedule.due`. Several are
    /// separated by commas; an event needs to match one of them.
    action: Option<String>,
    /// The account of who did it.
    actor: Option<Uuid>,
    /// What it was done to, such as `client:edge-1`, or the beginning of that
    /// with a colon at its end, such as `terminal:edge-1:`.
    target: Option<String>,
}

fn audit_filter(asked: AuditQuery) -> Result<AuditFilter, ApiError> {
    let target = asked.target;
    if target
        .as_deref()
        .is_some_and(|target| !(1..=1024).contains(&target.len()) || target.contains('\0'))
    {
        return Err(ApiError::bad_request("audit_target_invalid"));
    }
    Ok(AuditFilter {
        kinds: audit_kinds(asked.action.as_deref())?,
        actor: asked.actor,
        target,
    })
}

/// More would be the complete log. An action has no other characters.
const MAX_AUDIT_KINDS: usize = 64;

fn audit_kinds(action: Option<&str>) -> Result<Vec<String>, ApiError> {
    let Some(action) = action else {
        return Ok(Vec::new());
    };
    let kinds = action.split(',').map(str::to_owned).collect::<Vec<_>>();
    let valid = |kind: &String| {
        (1..=128).contains(&kind.len())
            && kind
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
    };
    if kinds.len() > MAX_AUDIT_KINDS || !kinds.iter().all(valid) {
        return Err(ApiError::bad_request("audit_action_invalid"));
    }
    Ok(kinds)
}

pub(crate) async fn get_audit_log(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(audit_id): Path<Uuid>,
) -> Result<Json<AuditLogView>, ApiError> {
    let _operator = state
        .require_operator_scope(&headers, SCOPE_AUDIT_READ)
        .await?;
    let audit = state
        .repo
        .get_audit_log(audit_id)
        .await
        .map_err(ApiError::internal_mapper(
            "audit_log_unavailable",
            "The audit record could not be loaded.",
        ))?
        .ok_or_else(|| ApiError::not_found("audit_event_not_found"))?;
    Ok(Json(audit))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum NetworkObservationFormat {
    Compact,
}

#[derive(Debug, Default, Deserialize)]
pub(crate) struct NetworkObservationFormatQuery {
    pub(crate) format: Option<NetworkObservationFormat>,
}

// Keep the compact schema explicit and stable. The roundtrip test compares every
// field against the default object representation, including nulls and metadata.
const NETWORK_OBSERVATION_FIELDS: [&str; 30] = [
    "id",
    "job_id",
    "client_id",
    "seq",
    "kind",
    "source",
    "role",
    "plan_id",
    "topology_identity_hash",
    "plan_name",
    "interface_name",
    "peer_client_id",
    "target",
    "endpoint_side",
    "address_family",
    "stale_after_secs",
    "healthy",
    "transmitted",
    "received",
    "latency_min_ms",
    "latency_avg_ms",
    "latency_max_ms",
    "latency_mdev_ms",
    "packet_loss_ratio",
    "reason",
    "throughput_mbps",
    "bytes",
    "metadata",
    "observed_at",
    "received_at",
];

#[derive(Serialize)]
#[serde(untagged)]
pub(crate) enum NetworkObservationsResponse {
    Records(Vec<NetworkObservationView>),
    Compact {
        fields: &'static [&'static str],
        rows: NetworkObservationRows,
    },
}

impl NetworkObservationsResponse {
    fn new(
        observations: Vec<NetworkObservationView>,
        format: Option<NetworkObservationFormat>,
    ) -> Self {
        match format {
            None => Self::Records(observations),
            Some(NetworkObservationFormat::Compact) => Self::Compact {
                fields: &NETWORK_OBSERVATION_FIELDS,
                rows: NetworkObservationRows(observations),
            },
        }
    }
}

pub(crate) struct NetworkObservationRows(Vec<NetworkObservationView>);

impl Serialize for NetworkObservationRows {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut rows = serializer.serialize_seq(Some(self.0.len()))?;
        for observation in &self.0 {
            rows.serialize_element(&NetworkObservationRow(observation))?;
        }
        rows.end()
    }
}

struct NetworkObservationRow<'a>(&'a NetworkObservationView);

impl Serialize for NetworkObservationRow<'_> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        // Directly serialize borrowed values: no per-row JSON object or array is
        // built. Exhaustive destructuring also catches newly added model fields.
        let NetworkObservationView {
            id,
            job_id,
            client_id,
            seq,
            kind,
            source,
            role,
            plan_id,
            topology_identity_hash,
            plan_name,
            interface_name,
            peer_client_id,
            target,
            endpoint_side,
            address_family,
            stale_after_secs,
            healthy,
            transmitted,
            received,
            latency_min_ms,
            latency_avg_ms,
            latency_max_ms,
            latency_mdev_ms,
            packet_loss_ratio,
            reason,
            throughput_mbps,
            bytes,
            metadata,
            observed_at,
            received_at,
        } = self.0;
        let mut row = serializer.serialize_seq(Some(NETWORK_OBSERVATION_FIELDS.len()))?;
        row.serialize_element(id)?;
        row.serialize_element(job_id)?;
        row.serialize_element(client_id)?;
        row.serialize_element(seq)?;
        row.serialize_element(kind)?;
        row.serialize_element(source)?;
        row.serialize_element(role)?;
        row.serialize_element(plan_id)?;
        row.serialize_element(topology_identity_hash)?;
        row.serialize_element(plan_name)?;
        row.serialize_element(interface_name)?;
        row.serialize_element(peer_client_id)?;
        row.serialize_element(target)?;
        row.serialize_element(endpoint_side)?;
        row.serialize_element(address_family)?;
        row.serialize_element(stale_after_secs)?;
        row.serialize_element(healthy)?;
        row.serialize_element(transmitted)?;
        row.serialize_element(received)?;
        row.serialize_element(latency_min_ms)?;
        row.serialize_element(latency_avg_ms)?;
        row.serialize_element(latency_max_ms)?;
        row.serialize_element(latency_mdev_ms)?;
        row.serialize_element(packet_loss_ratio)?;
        row.serialize_element(reason)?;
        row.serialize_element(throughput_mbps)?;
        row.serialize_element(bytes)?;
        row.serialize_element(metadata)?;
        row.serialize_element(observed_at)?;
        row.serialize_element(received_at)?;
        row.end()
    }
}

pub(crate) async fn list_network_observations(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<NetworkEvidenceQuery>,
    Query(format): Query<NetworkObservationFormatQuery>,
) -> Result<Json<NetworkObservationsResponse>, ApiError> {
    let _operator = state
        .require_operator_scope(&headers, SCOPE_NETWORK_READ)
        .await?;
    let filter = network_observation_filter(&query, 100_000, true)?;
    let observations = state
        .repo
        .list_network_observations_filtered(&filter)
        .await
        .map_err(ApiError::internal_mapper(
            "network_observations_unavailable",
            "Network observations could not be loaded.",
        ))?;
    Ok(Json(NetworkObservationsResponse::new(
        observations,
        format.format,
    )))
}

pub(crate) async fn list_network_observation_trends(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<NetworkEvidenceQuery>,
) -> Result<Json<Vec<NetworkObservationTrendView>>, ApiError> {
    let _operator = state
        .require_operator_scope(&headers, SCOPE_FLEET_READ)
        .await?;
    let filter = network_observation_filter(&query, 10_000, true)?;
    Ok(Json(
        state
            .repo
            .list_network_observation_trends_filtered(&filter)
            .await
            .map_err(ApiError::internal_mapper(
                "network_observation_trends_unavailable",
                "Network observation trends could not be loaded.",
            ))?,
    ))
}

pub(crate) fn network_observation_filter(
    query: &NetworkEvidenceQuery,
    default_limit: i64,
    visible_only: bool,
) -> Result<NetworkObservationFilter, ApiError> {
    let now = crate::unix_now() as i64;
    let end_unix = query.end_unix.unwrap_or(now);
    if end_unix > now.saturating_add(300) {
        return Err(ApiError::bad_request("network_evidence_end_in_future"));
    }
    let window = query.window.as_deref().unwrap_or("1d");
    let fixed_secs = match window {
        "15m" => Some(15 * 60),
        "1h" => Some(60 * 60),
        "8h" => Some(8 * 60 * 60),
        "1d" => Some(24 * 60 * 60),
        "7d" => Some(7 * 24 * 60 * 60),
        "30d" => Some(30 * 24 * 60 * 60),
        "90d" => Some(90 * 24 * 60 * 60),
        "180d" => Some(180 * 24 * 60 * 60),
        "1y" => Some(365 * 24 * 60 * 60),
        "all" | "custom" => None,
        _ => return Err(ApiError::bad_request("network_evidence_window_invalid")),
    };
    let start_unix = match (window, fixed_secs) {
        (_, Some(seconds)) => end_unix.saturating_sub(seconds),
        ("all", None) => 0,
        ("custom", None) => query
            .start_unix
            .ok_or_else(|| ApiError::bad_request("network_evidence_custom_start_required"))?,
        _ => unreachable!(),
    };
    if start_unix < 0 || start_unix > end_unix {
        return Err(ApiError::bad_request("network_evidence_range_invalid"));
    }
    let plan_ids = query
        .plan_ids
        .as_deref()
        .map(|value| {
            value
                .split(',')
                .filter(|value| !value.trim().is_empty())
                .map(|value| {
                    Uuid::parse_str(value.trim())
                        .map_err(|_| ApiError::bad_request("network_evidence_plan_id_invalid"))
                })
                .collect::<Result<Vec<_>, _>>()
        })
        .transpose()?
        .unwrap_or_default();
    if plan_ids.len() > 500 {
        return Err(ApiError::bad_request(
            "network_evidence_plan_limit_exceeded",
        ));
    }
    let source = normalized_choice(
        query.source.as_deref(),
        &["automatic", "manual"],
        "network_evidence_source_invalid",
    )?;
    let kind = normalized_choice(
        query.kind.as_deref(),
        &[
            "tunnel_reachability",
            "network_speed_test",
            "network_status",
        ],
        "network_evidence_kind_invalid",
    )?;
    let health = normalized_choice(
        query.health.as_deref(),
        &["healthy", "unhealthy", "unknown"],
        "network_evidence_health_invalid",
    )?;
    let client_id = normalized_filter_text(
        query.client_id.as_deref(),
        128,
        "network_evidence_client_invalid",
    )?;
    let search = normalized_filter_text(query.q.as_deref(), 256, "network_evidence_query_invalid")?;
    Ok(NetworkObservationFilter {
        start_unix,
        end_unix,
        plan_ids,
        client_id,
        source,
        kind,
        health,
        search,
        limit: query.limit.unwrap_or(default_limit).clamp(1, 250_000),
        visible_only,
    })
}

fn normalized_choice(
    value: Option<&str>,
    allowed: &[&str],
    error_code: &'static str,
) -> Result<Option<String>, ApiError> {
    let Some(value) = value.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    if allowed.contains(&value) {
        Ok(Some(value.to_string()))
    } else {
        Err(ApiError::bad_request(error_code))
    }
}

fn normalized_filter_text(
    value: Option<&str>,
    max_len: usize,
    error_code: &'static str,
) -> Result<Option<String>, ApiError> {
    let Some(value) = value.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    if value.len() > max_len || value.chars().any(char::is_control) {
        return Err(ApiError::bad_request(error_code));
    }
    Ok(Some(value.to_string()))
}

#[cfg(test)]
#[path = "tests_routes_job_history.rs"]
mod tests;
