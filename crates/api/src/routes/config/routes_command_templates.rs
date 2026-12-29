use axum::{
    extract::{Path, Query, State},
    http::HeaderMap,
    Json,
};
use uuid::Uuid;

use crate::{
    error::ApiError,
    model_command_templates::{
        CommandTemplateQuery, CommandTemplateView, DeleteCommandTemplateRequest,
        UpsertCommandTemplateRequest,
    },
    repository_command_templates::{
        command_template_id_is_builtin, command_template_name_scope_is_builtin,
        validate_command_template_request,
    },
    security::{SCOPE_TEMPLATES_READ, SCOPE_TEMPLATES_WRITE},
    state::AppState,
};

pub(crate) async fn list_command_templates(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<CommandTemplateQuery>,
) -> Result<Json<Vec<CommandTemplateView>>, ApiError> {
    let _operator = state
        .require_operator_scope(&headers, SCOPE_TEMPLATES_READ)
        .await?;
    validate_template_query(&query)?;
    Ok(Json(
        state
            .repo
            .list_command_templates(&query)
            .await
            .map_err(ApiError::internal_mapper(
                "command_templates_unavailable",
                "The command templates could not be loaded.",
            ))?,
    ))
}

/// Search terms can contain command text, so the console sends them in the body.
pub(crate) async fn search_command_templates(
    state: State<AppState>,
    headers: HeaderMap,
    Json(query): Json<CommandTemplateQuery>,
) -> Result<Json<Vec<CommandTemplateView>>, ApiError> {
    list_command_templates(state, headers, Query(query)).await
}

pub(crate) async fn upsert_command_template(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<UpsertCommandTemplateRequest>,
) -> Result<Json<CommandTemplateView>, ApiError> {
    let operator = state
        .require_operator_role_and_scope(&headers, "operator", SCOPE_TEMPLATES_WRITE)
        .await?;
    if !request.confirmed {
        return Err(ApiError::conflict("command_template_confirmation_required"));
    }
    validate_command_template_request(&request)
        .map_err(|_| ApiError::bad_request("command_template_invalid"))?;
    if command_template_name_scope_is_builtin(
        &request.name,
        &request.scope_kind,
        request.scope_value.as_deref(),
    ) {
        return Err(ApiError::conflict("command_template_builtin_immutable"));
    }
    Ok(Json(
        state
            .repo
            .upsert_command_template(&request, &operator)
            .await
            .map_err(|error| {
                let concurrent_insert = error.downcast_ref::<sqlx::Error>()
                    .and_then(sqlx::Error::as_database_error)
                    .is_some_and(|db| db.is_unique_violation());
                if concurrent_insert || error.to_string() == "command_template_review_stale" {
                    return ApiError::conflict_with_message(
                        "command_template_review_stale",
                        "The saved command or its destination changed. Reopen Saved commands or choose another name.",
                    );
                }
                ApiError::internal("command_template_upsert_failed", "The command template could not be saved.",error)
            })?,
    ))
}

pub(crate) async fn delete_command_template(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(template_id): Path<Uuid>,
    Json(request): Json<DeleteCommandTemplateRequest>,
) -> Result<Json<CommandTemplateView>, ApiError> {
    let operator = state
        .require_operator_role_and_scope(&headers, "operator", SCOPE_TEMPLATES_WRITE)
        .await?;
    if !request.confirmed {
        return Err(ApiError::conflict(
            "command_template_delete_confirmation_required",
        ));
    }
    if request.reviewed_name.trim().is_empty() || request.reviewed_name.len() > 128 {
        return Err(ApiError::bad_request(
            "command_template_delete_review_invalid",
        ));
    }
    if command_template_id_is_builtin(template_id) {
        return Err(ApiError::conflict("command_template_builtin_immutable"));
    }
    state
        .repo
        .delete_command_template(
            template_id,
            &request.reviewed_name,
            request.reviewed_updated_at.as_deref(),
            &operator,
        )
        .await
        .map_err(command_template_delete_error)?
        .map(Json)
        .ok_or_else(|| ApiError::not_found("command_template_not_found"))
}

fn command_template_delete_error(error: anyhow::Error) -> ApiError {
    let message = error.to_string();
    if message.contains("command_template_delete_review_stale") {
        return ApiError::conflict("command_template_delete_review_stale");
    }
    if message.contains("command_template_builtin_immutable") {
        return ApiError::conflict("command_template_builtin_immutable");
    }
    ApiError::internal(
        "command_template_delete_failed",
        "The command template could not be deleted.",
        error,
    )
}

fn validate_template_query(query: &CommandTemplateQuery) -> Result<(), ApiError> {
    if let Some(scope_kind) = query.scope_kind.as_deref() {
        if !matches!(scope_kind, "global" | "provider" | "tag" | "client") {
            return Err(ApiError::bad_request("command_template_scope_invalid"));
        }
    }
    // Give free-text lookup the same byte budget as a job selector. Each
    // word is a substring test over the command and its scope.
    if query.q.as_ref().is_some_and(|q| q.len() > 4096) {
        return Err(ApiError::bad_request_with_message(
            "command_template_search_too_long",
            "Use fewer search terms (up to 4096 bytes).",
        ));
    }
    if query.offset.is_some_and(|offset| offset < 0)
        || query.q.as_ref().is_some_and(|q| q.contains('\0'))
        || query
            .name
            .as_ref()
            .is_some_and(|name| name.is_empty() || name.len() > 96 || name.contains('\0'))
        || query.command_type.as_deref().is_some_and(str::is_empty)
        || query.display_group.as_deref().is_some_and(str::is_empty)
    {
        return Err(ApiError::bad_request("command_template_filter_invalid"));
    }
    Ok(())
}
