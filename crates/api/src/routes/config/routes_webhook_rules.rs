use std::collections::HashSet;

use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    Json,
};

use crate::{
    error::ApiError,
    model_webhook_rules::{
        CreateWebhookRuleRequest, DeleteWebhookRuleRequest, WebhookDeliveryRotationRequest,
        WebhookDeliveryRotationResponse, WebhookRuleBulkRequest, WebhookRuleBulkResponse,
        WebhookRuleDeliveryQuery, WebhookRuleDeliveryView, WebhookRuleDispatchRequest,
        WebhookRuleDryRunRequest, WebhookRuleDryRunView, WebhookRuleProcessRequest,
        WebhookRuleQuery, WebhookRuleView,
    },
    repository_webhook_rules::validate_webhook_rule_target,
    security::{
        operator_has_scope, require_vps_rule_selector_scope, SCOPE_CONFIG_READ,
        SCOPE_INTEGRATIONS_READ, SCOPE_INTEGRATIONS_WRITE, SCOPE_JOBS_READ,
    },
    selector_expression::parse_selector_expression,
    state::AppState,
    util::{limit_or_default, parse_timestamp_utc},
};

const WEBHOOK_RULE_BULK_ITEM_LIMIT: usize = 1_000;
use vpsman_common::{
    is_webhook_rule_delivery_history_status, is_webhook_rule_delivery_process_status,
    validate_template,
};

pub(crate) async fn list_webhook_rules(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<WebhookRuleQuery>,
) -> Result<Json<Vec<WebhookRuleView>>, ApiError> {
    let operator = state
        .require_operator_scope(&headers, SCOPE_INTEGRATIONS_READ)
        .await?;
    require_webhook_jobs_scope(&operator.operator.scopes)?;
    validate_webhook_rule_query(&query)?;
    Ok(Json(
        state
            .repo
            .list_webhook_rules(limit_or_default(query.limit), query.enabled)
            .await
            .map_err(ApiError::internal_mapper(
                "webhook_rules_unavailable",
                "The webhook rules could not be loaded.",
            ))?,
    ))
}

pub(crate) async fn upsert_webhook_rule(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<CreateWebhookRuleRequest>,
) -> Result<Json<WebhookRuleView>, ApiError> {
    let operator = state
        .require_operator_role_and_scope(&headers, "operator", SCOPE_INTEGRATIONS_WRITE)
        .await?;
    require_webhook_jobs_scope(&operator.operator.scopes)?;
    validate_webhook_rule_request(&request)?;
    let expression = parse_selector_expression(&request.expression)
        .map_err(|_| ApiError::bad_request("webhook_rule_expression_invalid"))?
        .ok_or_else(|| ApiError::bad_request("webhook_rule_expression_invalid"))?;
    require_vps_rule_selector_scope(&operator.operator.scopes, &expression)?;
    Ok(Json(
        state
            .repo
            .upsert_webhook_rule(&request, &operator)
            .await
            .map_err(webhook_rule_upsert_error)?,
    ))
}

pub(crate) async fn bulk_mutate_webhook_rules(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<WebhookRuleBulkRequest>,
) -> Result<Json<WebhookRuleBulkResponse>, ApiError> {
    let operator = state
        .require_operator_role_and_scope(&headers, "operator", SCOPE_INTEGRATIONS_WRITE)
        .await?;
    require_webhook_jobs_scope(&operator.operator.scopes)?;
    validate_webhook_rule_bulk_request(&request)?;
    Ok(Json(
        state
            .repo
            .bulk_mutate_webhook_rules(
                &request,
                &operator,
                operator_has_scope(&operator.operator.scopes, SCOPE_CONFIG_READ),
            )
            .await
            .map_err(webhook_rule_bulk_error)?,
    ))
}

fn webhook_rule_upsert_error(error: anyhow::Error) -> ApiError {
    if error.to_string().contains("webhook_rule_name_conflict") {
        return ApiError::conflict("webhook_rule_name_conflict");
    }
    ApiError::internal(
        "webhook_rule_upsert_failed",
        "The webhook rule could not be saved.",
        error,
    )
}

pub(crate) async fn delete_webhook_rule(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(rule_id): Path<uuid::Uuid>,
    Json(request): Json<DeleteWebhookRuleRequest>,
) -> Result<StatusCode, ApiError> {
    let operator = state
        .require_operator_role_and_scope(&headers, "operator", SCOPE_INTEGRATIONS_WRITE)
        .await?;
    require_webhook_jobs_scope(&operator.operator.scopes)?;
    if !request.confirmed {
        return Err(ApiError::bad_request(
            "webhook_rule_delete_confirmation_required",
        ));
    }
    validate_required_text(
        &request.reviewed_name,
        128,
        "webhook_rule_delete_review_invalid",
    )?;
    state
        .repo
        .delete_webhook_rule(rule_id, &request.reviewed_name, &operator)
        .await
        .map_err(webhook_rule_delete_error)?;
    Ok(StatusCode::NO_CONTENT)
}

fn webhook_rule_delete_error(error: anyhow::Error) -> ApiError {
    let message = error.to_string();
    if message.contains("webhook_rule_not_found") {
        return ApiError::not_found("webhook_rule_not_found");
    }
    if message.contains("webhook_rule_delete_review_stale") {
        return ApiError::conflict("webhook_rule_delete_review_stale");
    }
    ApiError::internal(
        "webhook_rule_delete_failed",
        "The webhook rule could not be deleted.",
        error,
    )
}

fn webhook_rule_bulk_error(error: anyhow::Error) -> ApiError {
    let message = error.to_string();
    if message.contains("webhook_rule_not_found") {
        return ApiError::not_found("webhook_rule_not_found");
    }
    if message.contains("vps_rule_selector_scope_required") {
        return ApiError::forbidden("operator_scope_insufficient");
    }
    for code in [
        "webhook_rule_bulk_review_stale",
        "webhook_rule_bulk_state_stale",
        "webhook_rule_bulk_snapshot_stale",
    ] {
        if message.contains(code) {
            return ApiError::conflict(code);
        }
    }
    ApiError::internal(
        "webhook_rule_bulk_mutation_failed",
        "The webhook rule changes could not be completed.",
        error,
    )
}

pub(crate) async fn dry_run_webhook_rule(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<WebhookRuleDryRunRequest>,
) -> Result<Json<WebhookRuleDryRunView>, ApiError> {
    let operator = state
        .require_operator_scope(&headers, SCOPE_INTEGRATIONS_READ)
        .await?;
    require_webhook_jobs_scope(&operator.operator.scopes)?;
    validate_webhook_rule_dry_run_request(&request)?;
    let expression = parse_selector_expression(&request.expression)
        .map_err(|_| ApiError::bad_request("webhook_rule_expression_invalid"))?
        .ok_or_else(|| ApiError::bad_request("webhook_rule_expression_invalid"))?;
    require_vps_rule_selector_scope(&operator.operator.scopes, &expression)?;
    Ok(Json(
        state
            .dry_run_webhook_rule(&request, &operator)
            .await
            .map_err(webhook_rule_preview_error)?,
    ))
}

pub(crate) async fn dispatch_webhook_rules(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<WebhookRuleDispatchRequest>,
) -> Result<Json<Vec<WebhookRuleDeliveryView>>, ApiError> {
    let operator = state
        .require_operator_role_and_scope(&headers, "operator", SCOPE_INTEGRATIONS_WRITE)
        .await?;
    require_webhook_jobs_scope(&operator.operator.scopes)?;
    validate_webhook_rule_dispatch_request(&request)?;
    Ok(Json(
        state
            .dispatch_webhook_rules(&request, &operator)
            .await
            .map_err(webhook_delivery_error)?,
    ))
}

pub(crate) async fn rotate_webhook_delivery_history(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<WebhookDeliveryRotationRequest>,
) -> Result<Json<WebhookDeliveryRotationResponse>, ApiError> {
    let operator = state
        .require_operator_role_and_scope(&headers, "operator", SCOPE_INTEGRATIONS_WRITE)
        .await?;
    require_webhook_jobs_scope(&operator.operator.scopes)?;
    validate_webhook_delivery_rotation_request(&request)?;
    Ok(Json(
        state
            .repo
            .rotate_webhook_delivery_history(&request)
            .await
            .map_err(webhook_delivery_error)?,
    ))
}

pub(crate) async fn list_webhook_rule_deliveries(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<WebhookRuleDeliveryQuery>,
) -> Result<Json<Vec<WebhookRuleDeliveryView>>, ApiError> {
    let operator = state
        .require_operator_scope(&headers, SCOPE_INTEGRATIONS_READ)
        .await?;
    require_webhook_jobs_scope(&operator.operator.scopes)?;
    validate_webhook_rule_delivery_query(&query)?;
    Ok(Json(
        state
            .repo
            .query_webhook_rule_deliveries(&query, None)
            .await
            .map_err(ApiError::internal_mapper(
                "webhook_rule_deliveries_unavailable",
                "The webhook delivery history could not be loaded.",
            ))?,
    ))
}

pub(crate) async fn process_webhook_rule_deliveries(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<WebhookRuleProcessRequest>,
) -> Result<Json<Vec<WebhookRuleDeliveryView>>, ApiError> {
    let operator = state
        .require_operator_role_and_scope(&headers, "operator", SCOPE_INTEGRATIONS_WRITE)
        .await?;
    require_webhook_jobs_scope(&operator.operator.scopes)?;
    validate_webhook_rule_process_request(&request)?;
    Ok(Json(
        state
            .process_webhook_rule_deliveries(&request, &operator)
            .await
            .map_err(webhook_delivery_error)?,
    ))
}

fn require_webhook_jobs_scope(scopes: &[String]) -> Result<(), ApiError> {
    if !operator_has_scope(scopes, SCOPE_JOBS_READ) {
        return Err(ApiError::forbidden("operator_scope_insufficient"));
    }
    Ok(())
}

fn webhook_preview_request_error(error: &anyhow::Error) -> Option<ApiError> {
    let message = error.to_string();
    for (code, explanation) in [
        (
            "webhook_rule_output_event_required",
            "To preview job output, select a retained job event by entering its event kind and event ID. No output is invented for a synthetic test event.",
        ),
        (
            "webhook_rule_preview_event_not_found",
            "The selected job event is not retained. Check both its event kind and event ID, or choose another retained job event.",
        ),
    ] {
        if message.contains(code) {
            return Some(ApiError::bad_request_with_message(code, explanation));
        }
    }
    None
}

fn webhook_rule_preview_error(error: anyhow::Error) -> ApiError {
    webhook_preview_request_error(&error).unwrap_or_else(|| {
        ApiError::internal(
            "webhook_rule_dry_run_failed",
            "The webhook-rule dry run could not be completed.",
            error,
        )
    })
}

fn webhook_delivery_error(error: anyhow::Error) -> ApiError {
    if let Some(error) = webhook_preview_request_error(&error) {
        return error;
    }
    let message = error.to_string();
    if message.contains("webhook_rule_not_found") {
        return ApiError::not_found("webhook_rule_not_found");
    }
    if message.contains("preview_hash_mismatch") {
        return ApiError::conflict("webhook_rule_delivery_preview_hash_mismatch");
    }
    if message.contains("vps_rule_selector_scope_required") {
        return ApiError::forbidden("operator_scope_insufficient");
    }
    if message.contains("webhook_delivery_rotation_changed_during_confirmation") {
        return ApiError::conflict("webhook_delivery_rotation_confirmation_stale");
    }
    ApiError::internal(
        "webhook_delivery_operation_failed",
        "The webhook delivery operation could not be completed.",
        error,
    )
}

fn validate_webhook_rule_query(query: &WebhookRuleQuery) -> Result<(), ApiError> {
    if let Some(limit) = query.limit {
        if !(1..=1000).contains(&limit) {
            return Err(ApiError::bad_request("webhook_rule_limit_invalid"));
        }
    }
    Ok(())
}

fn validate_webhook_rule_request(request: &CreateWebhookRuleRequest) -> Result<(), ApiError> {
    if !request.confirmed {
        return Err(ApiError::bad_request("webhook_rule_confirmation_required"));
    }
    validate_required_text(&request.name, 128, "webhook_rule_name_invalid")?;
    validate_required_text(&request.expression, 4096, "webhook_rule_expression_invalid")?;
    parse_selector_expression(&request.expression).map_err(|error| {
        ApiError::bad_request_with_message("webhook_rule_expression_invalid", error.to_string())
    })?;
    validate_webhook_rule_target(&request.target).map_err(|error| {
        ApiError::bad_request_with_message("webhook_rule_target_invalid", error.to_string())
    })?;
    if request.body_template.len() > 4096 {
        return Err(ApiError::bad_request("webhook_rule_body_template_too_long"));
    }
    if !request.body_template.trim().is_empty() {
        validate_template(&request.body_template).map_err(|error| {
            ApiError::bad_request_with_message("webhook_rule_template_invalid", error.to_string())
        })?;
    }
    if request.clear_signing_secret
        && request
            .signing_secret
            .as_deref()
            .is_some_and(|value| !value.trim().is_empty())
    {
        return Err(ApiError::bad_request(
            "webhook_rule_signing_secret_conflict",
        ));
    }
    if let Some(signing_secret) = request.signing_secret.as_deref() {
        validate_optional_text(signing_secret, 1024, "webhook_rule_signing_secret_invalid")?;
    }
    if let Some(cooldown_secs) = request.cooldown_secs {
        if !(0..=30 * 24 * 60 * 60).contains(&cooldown_secs) {
            return Err(ApiError::bad_request("webhook_rule_cooldown_invalid"));
        }
    }
    if let Some(notes) = request.notes.as_deref() {
        if notes.len() > 1024 {
            return Err(ApiError::bad_request("webhook_rule_notes_too_long"));
        }
    }
    Ok(())
}

fn validate_webhook_rule_bulk_request(request: &WebhookRuleBulkRequest) -> Result<(), ApiError> {
    if !request.confirmed {
        return Err(ApiError::bad_request(
            "webhook_rule_bulk_confirmation_required",
        ));
    }
    if !(1..=WEBHOOK_RULE_BULK_ITEM_LIMIT).contains(&request.items.len()) {
        return Err(ApiError::bad_request("webhook_rule_bulk_items_invalid"));
    }
    let mut ids = HashSet::with_capacity(request.items.len());
    for item in &request.items {
        if !ids.insert(item.id) {
            return Err(ApiError::bad_request("webhook_rule_bulk_duplicate_item"));
        }
        validate_required_text(&item.reviewed_name, 128, "webhook_rule_bulk_review_invalid")?;
        if parse_timestamp_utc(&item.expected_updated_at).is_none() {
            return Err(ApiError::bad_request(
                "webhook_rule_bulk_expected_updated_at_invalid",
            ));
        }
    }
    Ok(())
}

fn validate_webhook_rule_dry_run_request(
    request: &WebhookRuleDryRunRequest,
) -> Result<(), ApiError> {
    if let Some(name) = request.name.as_deref() {
        validate_required_text(name, 128, "webhook_rule_name_invalid")?;
    }
    validate_required_text(&request.expression, 4096, "webhook_rule_expression_invalid")?;
    parse_selector_expression(&request.expression).map_err(|error| {
        ApiError::bad_request_with_message("webhook_rule_expression_invalid", error.to_string())
    })?;
    if let Some(target) = request.target.as_deref() {
        validate_webhook_rule_target(target).map_err(|error| {
            ApiError::bad_request_with_message("webhook_rule_target_invalid", error.to_string())
        })?;
    }
    validate_required_text(&request.event_kind, 128, "webhook_rule_event_kind_invalid")?;
    if let Some(event_id) = request.event_id.as_deref() {
        validate_required_text(event_id, 256, "webhook_rule_event_id_invalid")?;
    }
    if request.body_template.len() > 4096 {
        return Err(ApiError::bad_request("webhook_rule_body_template_too_long"));
    }
    if !request.body_template.trim().is_empty() {
        validate_template(&request.body_template).map_err(|error| {
            ApiError::bad_request_with_message("webhook_rule_template_invalid", error.to_string())
        })?;
    }
    if let Some(cooldown_secs) = request.cooldown_secs {
        if !(0..=30 * 24 * 60 * 60).contains(&cooldown_secs) {
            return Err(ApiError::bad_request("webhook_rule_cooldown_invalid"));
        }
    }
    if let Some(notes) = request.notes.as_deref() {
        if notes.len() > 1024 {
            return Err(ApiError::bad_request("webhook_rule_notes_too_long"));
        }
    }
    Ok(())
}

fn validate_webhook_rule_dispatch_request(
    request: &WebhookRuleDispatchRequest,
) -> Result<(), ApiError> {
    if !request.dry_run.unwrap_or(false) && !request.confirmed {
        return Err(ApiError::bad_request(
            "webhook_rule_dispatch_confirmation_required",
        ));
    }
    if !request.dry_run.unwrap_or(false)
        && request
            .preview_hash
            .as_deref()
            .unwrap_or("")
            .trim()
            .is_empty()
    {
        return Err(ApiError::bad_request(
            "webhook_rule_dispatch_preview_hash_required",
        ));
    }
    if !request.dry_run.unwrap_or(false)
        && request.event_id.as_deref().unwrap_or("").trim().is_empty()
    {
        return Err(ApiError::bad_request(
            "webhook_rule_dispatch_event_id_required",
        ));
    }
    validate_required_text(&request.event_kind, 128, "webhook_rule_event_kind_invalid")?;
    if let Some(event_id) = request.event_id.as_deref() {
        validate_required_text(event_id, 256, "webhook_rule_event_id_invalid")?;
    }
    if let Some(limit) = request.limit {
        if !(1..=1000).contains(&limit) {
            return Err(ApiError::bad_request("webhook_rule_limit_invalid"));
        }
    }
    Ok(())
}

fn validate_webhook_rule_delivery_query(query: &WebhookRuleDeliveryQuery) -> Result<(), ApiError> {
    if query.offset.is_some_and(|offset| offset < 0) {
        return Err(ApiError::bad_request("delivery_offset_invalid"));
    }
    if let Some(id) = &query.alert_id {
        validate_required_text(id, 192, "fleet_alert_id_invalid")?;
    }
    if let Some(limit) = query.limit {
        if !(1..=1000).contains(&limit) {
            return Err(ApiError::bad_request("webhook_rule_delivery_limit_invalid"));
        }
    }
    if let Some(event_kind) = query.event_kind.as_deref() {
        validate_required_text(event_kind, 128, "webhook_rule_event_kind_invalid")?;
    }
    if let Some(status) = query.status.as_deref() {
        if !is_webhook_rule_delivery_history_status(status) {
            return Err(ApiError::bad_request(
                "webhook_rule_delivery_status_invalid",
            ));
        }
    }
    Ok(())
}

fn validate_webhook_delivery_rotation_request(
    request: &WebhookDeliveryRotationRequest,
) -> Result<(), ApiError> {
    if request.older_than.is_none() && request.older_than_days.is_none() {
        return Err(ApiError::bad_request(
            "webhook_delivery_rotation_age_required",
        ));
    }
    if request.older_than.is_some() && request.older_than_days.is_some() {
        return Err(ApiError::bad_request(
            "webhook_delivery_rotation_age_conflict",
        ));
    }
    if let Some(older_than) = request.older_than.as_deref() {
        validate_required_text(
            older_than,
            64,
            "webhook_delivery_rotation_older_than_invalid",
        )?;
        chrono::DateTime::parse_from_rfc3339(older_than)
            .map_err(|_| ApiError::bad_request("webhook_delivery_rotation_older_than_invalid"))?;
    }
    if let Some(days) = request.older_than_days {
        if !(1..=3650).contains(&days) {
            return Err(ApiError::bad_request(
                "webhook_delivery_rotation_days_invalid",
            ));
        }
    }
    if let Some(status) = request.status.as_deref() {
        if !is_webhook_rule_delivery_history_status(status) {
            return Err(ApiError::bad_request(
                "webhook_delivery_rotation_status_invalid",
            ));
        }
    }
    if request.confirmed
        && request
            .preview_hash
            .as_deref()
            .unwrap_or("")
            .trim()
            .is_empty()
    {
        return Err(ApiError::bad_request(
            "webhook_delivery_rotation_preview_hash_required",
        ));
    }
    Ok(())
}

fn validate_webhook_rule_process_request(
    request: &WebhookRuleProcessRequest,
) -> Result<(), ApiError> {
    crate::util::validate_delivery_selection(request.delivery_ids.as_deref(), request.limit)?;
    if !request.dry_run.unwrap_or(false) && !request.confirmed {
        return Err(ApiError::bad_request(
            "webhook_rule_delivery_process_confirmation_required",
        ));
    }
    if !request.dry_run.unwrap_or(false)
        && request
            .preview_hash
            .as_deref()
            .unwrap_or("")
            .trim()
            .is_empty()
    {
        return Err(ApiError::bad_request(
            "webhook_rule_delivery_process_preview_hash_required",
        ));
    }
    if let Some(limit) = request.limit {
        if !(1..=200).contains(&limit) {
            return Err(ApiError::bad_request(
                "webhook_rule_delivery_process_limit_invalid",
            ));
        }
    }
    if let Some(status) = request.status.as_deref() {
        if !is_webhook_rule_delivery_process_status(status) {
            return Err(ApiError::bad_request(
                "webhook_rule_delivery_process_status_invalid",
            ));
        }
    }
    Ok(())
}

fn validate_required_text(
    value: &str,
    max_bytes: usize,
    code: &'static str,
) -> Result<(), ApiError> {
    let value = value.trim();
    if value.is_empty() || value.len() > max_bytes || value.as_bytes().contains(&0) {
        return Err(ApiError::bad_request(code));
    }
    Ok(())
}

fn validate_optional_text(
    value: &str,
    max_bytes: usize,
    code: &'static str,
) -> Result<(), ApiError> {
    if value.len() > max_bytes || value.as_bytes().contains(&0) {
        return Err(ApiError::bad_request(code));
    }
    Ok(())
}

#[cfg(test)]
#[path = "tests_routes_webhook_rules.rs"]
mod tests;
