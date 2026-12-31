use anyhow::{Context, Result};
use serde::Deserialize;
use uuid::Uuid;
use vpsman_common::{job_command_requires_confirmation, JobCommand};

use crate::{
    commands_schedules::selector_expression_from_targets,
    http::http_post_json,
    privilege::{build_privilege_for_job_command, load_super_password, load_super_salt_hex},
};

#[derive(Debug, Deserialize)]
pub(crate) struct BulkResolveResponse {
    pub(crate) targets: Vec<BulkTarget>,
    pub(crate) max_job_timeout_secs: Option<u64>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct BulkTarget {
    pub(crate) id: String,
    #[serde(default)]
    pub(crate) status: String,
    pub(crate) capabilities: Option<vpsman_common::AgentCapabilitySnapshot>,
}

pub(crate) fn resolve_target_ids(
    api_url: &str,
    token: Option<&str>,
    clients: &[String],
    tags: &[String],
) -> Result<Vec<String>> {
    let expression = selector_expression_from_targets(clients, tags);
    Ok(resolve_expression(api_url, token, &expression, clients)?
        .targets
        .into_iter()
        .map(|target| target.id)
        .collect())
}

/// The servers that match right now. There may be none.
pub(crate) fn resolve_selector(
    api_url: &str,
    token: Option<&str>,
    expression: &str,
) -> Result<BulkResolveResponse> {
    let body = http_post_json(
        api_url,
        "/api/v1/bulk/resolve",
        token,
        &serde_json::json!({"selector_expression":expression}),
    )?;
    serde_json::from_str(&body).context("failed to parse bulk target response")
}

/// The servers of an authored selection: every named one, and at least one.
pub(crate) fn resolve_expression(
    api_url: &str,
    token: Option<&str>,
    expression: &str,
    required: &[String],
) -> Result<BulkResolveResponse> {
    anyhow::ensure!(
        !expression.trim().is_empty(),
        "choose at least one client or tag"
    );
    let response = resolve_selector(api_url, token, expression)?;
    for id in required {
        anyhow::ensure!(
            response.targets.iter().any(|target| target.id == id.trim()),
            "server ID {id:?} was not found in the selected inventory"
        );
    }
    anyhow::ensure!(
        !response.targets.is_empty(),
        "no server matches the requested client IDs or selector"
    );
    Ok(response)
}

/// Job audit text is a single line of at most 2,048 bytes. Resolve the
/// original selector (including authored comments), then sign the exact same
/// note that is sent with the immutable target IDs.
pub(crate) fn job_selector_note(expression: &str, ids: &[String]) -> String {
    let fits = |value: &str| value.len() <= 2048 && !value.chars().any(char::is_control);
    let value = expression.trim();
    if fits(value) {
        return value.to_string();
    }
    let exact = vpsman_common::exact_client_selector(ids);
    if fits(&exact) {
        return exact;
    }
    format!("{} fixed servers (see job targets)", ids.len())
}

pub(crate) fn resolve_job_targets(
    api_url: &str,
    token: Option<&str>,
    clients: &[String],
    tags: &[String],
) -> Result<(String, Vec<String>)> {
    let ids = resolve_target_ids(api_url, token, clients, tags)?;
    let note = job_selector_note(&selector_expression_from_targets(clients, tags), &ids);
    Ok((note, ids))
}

pub(crate) struct PrivilegedOperationRequest<'a> {
    pub(crate) api_url: &'a str,
    pub(crate) token: Option<&'a str>,
    pub(crate) operation: &'a JobCommand,
    pub(crate) command_label: &'a str,
    pub(crate) clients: &'a [String],
    pub(crate) tags: &'a [String],
    pub(crate) password_env: &'a str,
    pub(crate) super_salt_hex: Option<&'a str>,
    pub(crate) privilege_ttl_secs: u64,
    pub(crate) max_timeout_secs: u64,
    pub(crate) confirmed: bool,
    pub(crate) force_unprivileged: bool,
}

pub(crate) fn submit_privileged_operation(
    request: PrivilegedOperationRequest<'_>,
) -> Result<String> {
    let password = load_super_password(request.password_env)?;
    let salt_hex = load_super_salt_hex(request.super_salt_hex)?;
    let (selector_expression, target_ids) = resolve_job_targets(
        request.api_url,
        request.token,
        request.clients,
        request.tags,
    )?;
    let privilege = build_privilege_for_job_command(
        &target_ids,
        request.operation,
        request.command_label,
        &selector_expression,
        &password,
        &salt_hex,
        request.privilege_ttl_secs,
        request.max_timeout_secs,
        request.force_unprivileged,
        true,
    )?;
    http_post_json(
        request.api_url,
        "/api/v1/jobs",
        request.token,
        &serde_json::json!({
            "job_id": Uuid::new_v4(),
            "command": request.command_label,
            "argv": [],
            "operation": request.operation,
            "selector_expression": selector_expression,
            "target_client_ids": target_ids,
            "privileged": true,
            "destructive": job_command_requires_confirmation(request.operation),
            "confirmed": request.confirmed,
            "force_unprivileged": request.force_unprivileged,
            "max_timeout_secs": request.max_timeout_secs,
            "privilege_assertion": privilege.privilege_assertion,
        }),
    )
}

pub(crate) fn submit_unprivileged_operation(
    api_url: &str,
    token: Option<&str>,
    operation: &JobCommand,
    command_label: &str,
    clients: &[String],
    tags: &[String],
    max_timeout_secs: u64,
) -> Result<String> {
    let (selector_expression, target_ids) = resolve_job_targets(api_url, token, clients, tags)?;
    http_post_json(
        api_url,
        "/api/v1/jobs",
        token,
        &serde_json::json!({
            "job_id": Uuid::new_v4(),
            "command": command_label,
            "argv": [],
            "operation": operation,
            "selector_expression": selector_expression,
            "target_client_ids": target_ids,
            "privileged": false,
            "destructive": job_command_requires_confirmation(operation),
            "confirmed": false,
            "force_unprivileged": false,
            "max_timeout_secs": max_timeout_secs,
        }),
    )
}
