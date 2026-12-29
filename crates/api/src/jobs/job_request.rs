use anyhow::Result;
use uuid::Uuid;
use vpsman_common::{
    job_command_dispatch_protocol_version as common_job_command_dispatch_protocol_version,
    job_command_min_supported_protocol_version as common_job_command_min_supported_protocol_version,
    render_tunnel_endpoint_config, validate_runtime_topology_intent,
    validate_runtime_tunnel_control, JobCommand, ProcessResourceLimits, ProcessRunPolicy,
    RestoreRollbackFile, MAX_SHELL_SCRIPT_BYTES, NETWORK_SPEED_TEST_MAX_CONNECT_TIMEOUT_MS,
    NETWORK_SPEED_TEST_MAX_DURATION_SECS, NETWORK_SPEED_TEST_MAX_MAX_BYTES,
    NETWORK_SPEED_TEST_MAX_PORT, NETWORK_SPEED_TEST_MAX_RATE_LIMIT_KBPS,
    NETWORK_SPEED_TEST_MIN_CONNECT_TIMEOUT_MS, NETWORK_SPEED_TEST_MIN_DURATION_SECS,
    NETWORK_SPEED_TEST_MIN_MAX_BYTES, NETWORK_SPEED_TEST_MIN_PORT,
    NETWORK_SPEED_TEST_MIN_RATE_LIMIT_KBPS, NETWORK_SPEED_TEST_UNLIMITED_MAX_BYTES,
    NETWORK_SPEED_TEST_UNLIMITED_RATE_LIMIT_KBPS, NETWORK_TRAFFIC_IMPORT_MAX_INTERFACES,
};

use crate::{
    job_files::validate_file_command,
    job_terminal::{validate_terminal_open, TerminalOpenValidation},
    model::{BulkResolveRequest, CreateJobRequest},
    ApiError,
};

pub(crate) use crate::job_files::validate_file_path;

const MAX_BACKUP_PATHS: usize = 64;
const MAX_RESTORE_PATHS: usize = 64;
const MAX_RESTORE_ROLLBACK_FILE_BYTES: u64 = 16 * 1024 * 1024;

impl CreateJobRequest {
    pub(crate) fn fixed_target_ids(&self) -> Result<Vec<String>, ApiError> {
        normalized_target_client_ids(&self.target_client_ids)
    }

    pub(crate) fn target_selection(&self) -> Result<BulkResolveRequest, ApiError> {
        fixed_target_selection(&self.target_client_ids)
    }

    pub(crate) fn job_command(&self) -> Result<JobCommand, ApiError> {
        if let Some(command) = &self.operation {
            validate_job_command(command)?;
            if let JobCommand::PackageUpdateBatch { plans } = command {
                let targets = self.fixed_target_ids()?;
                // Bind each plan once to its exact reviewed server. Never
                // select by position when a rollout reorders the targets.
                let ids: std::collections::HashSet<_> =
                    plans.iter().map(|plan| plan.client_id.as_str()).collect();
                if ids.len() != plans.len()
                    || ids.len() != targets.len()
                    || targets.iter().any(|id| !ids.contains(id.as_str()))
                {
                    return Err(ApiError::bad_request("package_update_target_mismatch"));
                }
            }
            return Ok(command.clone());
        }
        let argv = if self.argv.is_empty() {
            if self.command.trim().is_empty() {
                return Err(ApiError::bad_request("command_required"));
            }
            vec![self.command.clone()]
        } else {
            self.argv.clone()
        };
        if argv.iter().any(|part| part.is_empty()) {
            return Err(ApiError::bad_request("argv_contains_empty_part"));
        }
        let command = JobCommand::Shell { argv, pty: false };
        validate_job_command(&command)?;
        Ok(command)
    }

    pub(crate) fn command_type_label(&self) -> &'static str {
        match &self.operation {
            Some(command) => job_command_type_label(command),
            None => "shell_argv",
        }
    }
}

/// The signed job keeps every reviewed binding. An agent and its replay
/// ledger only see the operation for that exact ID. Dispatch and reconnect
/// must therefore agree on the hash of the single-host wire command.
pub(crate) fn target_command(
    command: JobCommand,
    job_hash: String,
    client_id: &str,
) -> Result<(JobCommand, String), String> {
    let JobCommand::PackageUpdateBatch { plans } = command else {
        return Ok((command, job_hash));
    };
    let mut matched = plans.into_iter().filter(|plan| plan.client_id == client_id);
    let Some(plan) = matched.next() else {
        return Err("server has no reviewed package plan".to_string());
    };
    if matched.next().is_some() {
        return Err("server has more than one reviewed package plan".to_string());
    }
    let apply = JobCommand::PackageUpdateApply {
        provider: plan.provider,
        plan_hash: plan.plan_hash,
    };
    let bytes = vpsman_common::encode_json(&apply).map_err(|error| error.to_string())?;
    Ok((apply, vpsman_common::payload_hash(&bytes)))
}

pub(crate) fn normalized_target_client_ids(raw: &[String]) -> Result<Vec<String>, ApiError> {
    let ids = normalized_target_client_ids_allow_empty(raw)?;
    if ids.is_empty() {
        return Err(ApiError::bad_request("fixed_targets_required"));
    }
    Ok(ids)
}

pub(crate) fn normalized_target_client_ids_allow_empty(
    raw: &[String],
) -> Result<Vec<String>, ApiError> {
    let mut ids = Vec::new();
    for value in raw {
        let id = value.trim();
        if id.is_empty() {
            continue;
        }
        if id.len() > 200 || id.chars().any(|ch| ch.is_control() || ch.is_whitespace()) {
            return Err(ApiError::bad_request("target_client_id_invalid"));
        }
        if !ids.iter().any(|stored| stored == id) {
            ids.push(id.to_string());
        }
    }
    if ids.len() > 1_000 {
        return Err(ApiError::bad_request("too_many_fixed_targets"));
    }
    Ok(ids)
}

pub(crate) fn fixed_target_selection(raw: &[String]) -> Result<BulkResolveRequest, ApiError> {
    let ids = normalized_target_client_ids(raw)?;
    Ok(BulkResolveRequest {
        selector_expression: ids
            .iter()
            .map(|id| vpsman_common::id_selector_expression(id))
            .collect::<Vec<_>>()
            .join(" || "),
    })
}

pub(crate) fn job_command_type_label(command: &JobCommand) -> &'static str {
    vpsman_server_core::job_command_type_label(command)
}

pub(crate) fn job_command_dispatch_protocol_version(command: &JobCommand) -> u16 {
    common_job_command_dispatch_protocol_version(command)
}

pub(crate) fn job_command_min_supported_protocol_version(_command: &JobCommand) -> u16 {
    common_job_command_min_supported_protocol_version(_command)
}

pub(crate) fn validate_job_command(command: &JobCommand) -> Result<(), ApiError> {
    if let Some(result) = validate_file_command(command) {
        return result;
    }
    match command {
        JobCommand::Shell { argv, .. } => {
            if argv.is_empty() {
                return Err(ApiError::bad_request("argv_command_is_empty"));
            }
            if argv.iter().any(|part| part.is_empty()) {
                return Err(ApiError::bad_request("argv_contains_empty_part"));
            }
            Ok(())
        }
        JobCommand::ShellScript { script } => validate_shell_script(script),
        JobCommand::TerminalOpen {
            session_id,
            argv,
            cwd,
            user,
            user_policy,
            cols,
            rows,
            idle_timeout_secs,
            flow_window_bytes,
            ..
        } => validate_terminal_open(TerminalOpenValidation {
            session_id: *session_id,
            argv,
            cwd: cwd.as_deref(),
            user: user.as_deref(),
            user_policy: *user_policy,
            cols: *cols,
            rows: *rows,
            idle_timeout_secs: *idle_timeout_secs,
            flow_window_bytes: *flow_window_bytes,
        }),
        JobCommand::FilePull { .. }
        | JobCommand::FilePush { .. }
        | JobCommand::FilePushChunked { .. }
        | JobCommand::FileTransferStart { .. }
        | JobCommand::FileTransferChunk { .. }
        | JobCommand::FileTransferCommit { .. }
        | JobCommand::FileTransferAbort { .. }
        | JobCommand::FileTransferDownloadStart { .. }
        | JobCommand::FileTransferDownloadChunk { .. }
        | JobCommand::FileStat { .. }
        | JobCommand::FileListDir { .. }
        | JobCommand::FileReadText { .. }
        | JobCommand::FileWriteText { .. }
        | JobCommand::FileMkdir { .. }
        | JobCommand::FileRename { .. }
        | JobCommand::FileDelete { .. }
        | JobCommand::FileChmod { .. }
        | JobCommand::FileChown { .. }
        | JobCommand::FileCopy { .. }
        | JobCommand::FileDownload { .. }
        | JobCommand::FileArchiveTar { .. } => {
            unreachable!("file commands are validated by job_files")
        }
        JobCommand::UserSessions => Ok(()),
        JobCommand::ProcessList { limit } => {
            if *limit == 0 || *limit > 512 {
                return Err(ApiError::bad_request("process_list_limit_out_of_range"));
            }
            Ok(())
        }
        JobCommand::StorageInventory { limit, .. } => {
            if *limit == 0 || *limit > 2048 {
                return Err(ApiError::bad_request(
                    "storage_inventory_limit_out_of_range",
                ));
            }
            Ok(())
        }
        JobCommand::ProcessStart {
            name,
            argv,
            cwd,
            env,
            policy,
            limits,
        } => validate_process_start(name, argv, cwd.as_deref(), env, policy, limits),
        JobCommand::ProcessStop { name } | JobCommand::ProcessRestart { name } => {
            validate_process_name(name)
        }
        JobCommand::ProcessStatus { name } => {
            if let Some(name) = name {
                validate_process_name(name)?;
            }
            Ok(())
        }
        JobCommand::ProcessLogs { name, max_bytes } => {
            validate_process_name(name)?;
            if *max_bytes == 0 || *max_bytes > 512 * 1024 {
                return Err(ApiError::bad_request("process_logs_max_bytes_out_of_range"));
            }
            Ok(())
        }
        JobCommand::ServiceInventory {
            expected_provider: _,
            limit,
        } => {
            if *limit == 0 || *limit > 1024 {
                return Err(ApiError::bad_request(
                    "service_inventory_limit_out_of_range",
                ));
            }
            Ok(())
        }
        JobCommand::ServiceAction {
            provider,
            service,
            expected_active_state,
            expected_enabled_state,
            ..
        } => {
            validate_host_service_name(*provider, service)?;
            validate_observed_service_state(expected_active_state)?;
            validate_observed_service_state(expected_enabled_state)
        }
        JobCommand::ServiceLogs {
            provider,
            service,
            max_lines,
        } => {
            validate_host_service_name(*provider, service)?;
            if *max_lines == 0 || *max_lines > 2000 {
                return Err(ApiError::bad_request(
                    "service_logs_line_limit_out_of_range",
                ));
            }
            Ok(())
        }
        JobCommand::PackageUpdatePlan { .. } => Ok(()),
        JobCommand::PackageUpdateApply { plan_hash, .. } => {
            validate_sha256_hex(plan_hash, "package_update_plan_hash_invalid")
        }
        JobCommand::PackageUpdateBatch { plans } => {
            for plan in plans {
                validate_sha256_hex(&plan.plan_hash, "package_update_plan_hash_invalid")?;
            }
            Ok(())
        }
        JobCommand::ConfigRead => Ok(()),
        JobCommand::RuntimeConfigSync {
            desired_version,
            reason,
            config,
        } => {
            if *desired_version == 0 || config.version != *desired_version {
                return Err(ApiError::bad_request("runtime_config_version_invalid"));
            }
            if reason.trim().is_empty()
                || reason.len() > vpsman_common::MAX_RUNTIME_CONFIG_REASON_BYTES
                || reason.chars().any(char::is_control)
            {
                return Err(ApiError::bad_request("runtime_config_reason_invalid"));
            }
            Ok(())
        }
        JobCommand::UpdateAgent {
            artifact_url,
            sha256_hex,
        } => validate_update_agent(artifact_url, sha256_hex),
        JobCommand::AgentUpdateActivate {
            staged_sha256_hex, ..
        } => validate_sha256_hex(staged_sha256_hex, "agent_update_activate_sha256_invalid"),
        JobCommand::AgentUpdateRollback {
            rollback_sha256_hex,
        } => {
            if let Some(rollback_sha256_hex) = rollback_sha256_hex {
                validate_sha256_hex(rollback_sha256_hex, "agent_update_rollback_sha256_invalid")?;
            }
            Ok(())
        }
        JobCommand::AgentUpdateCheck { version_url, .. } => {
            if let Some(version_url) = version_url {
                validate_update_manifest_url(version_url)?;
            }
            Ok(())
        }
        JobCommand::AgentStop | JobCommand::AgentRestart => Ok(()),
        JobCommand::Backup {
            paths,
            include_config,
            follow_symlinks: _,
            missing_path_policy: _,
        } => validate_backup_operation(paths, *include_config),
        JobCommand::Restore {
            archive_transfer_session_id,
            paths,
            include_config,
            destination_root,
            archive_path,
            archive_size_bytes,
            archive_sha256_hex,
            dry_run: _,
            post_restore_argv,
            ..
        } => validate_restore_operation(RestoreOperationValidation {
            paths,
            include_config: *include_config,
            destination_root: destination_root.as_deref(),
            archive_path: archive_path.as_deref(),
            archive_size_bytes: *archive_size_bytes,
            archive_sha256_hex: archive_sha256_hex.as_deref(),
            archive_transfer_session_id: *archive_transfer_session_id,
            post_restore_argv,
        }),
        JobCommand::RestoreRollback { restored_files, .. } => {
            validate_restore_rollback_operation(restored_files)
        }
        JobCommand::NetworkStatus {
            plan_id,
            plan,
            side,
            runtime_adapter,
        } => {
            validate_network_diagnostic_plan_id(plan_id)?;
            validate_network_status_operation(plan, *side, runtime_adapter.as_ref())
        }
        JobCommand::NetworkInterfaces => Ok(()),
        JobCommand::NetworkTrafficImportVnstat {
            interfaces,
            start_unix,
        } => validate_network_traffic_import_vnstat(interfaces, *start_unix),
        JobCommand::NetworkProbe {
            plan_id,
            plan,
            side,
            count,
            interval_ms,
        } => {
            validate_network_diagnostic_plan_id(plan_id)?;
            validate_network_probe_operation(plan, *side, *count, *interval_ms)
        }
        JobCommand::NetworkSpeedTest {
            plan_id,
            plan,
            server_side,
            duration_secs,
            max_bytes,
            rate_limit_kbps,
            port,
            connect_timeout_ms,
        } => {
            validate_network_diagnostic_plan_id(plan_id)?;
            validate_network_speed_test_operation(
                plan,
                *server_side,
                *duration_secs,
                *max_bytes,
                *rate_limit_kbps,
                *port,
                *connect_timeout_ms,
            )
        }
        JobCommand::NetworkRoutingStatus {
            plan_id,
            plan,
            side,
            adapter,
        } => validate_network_routing_adapter_operation(plan_id, plan, *side, adapter, None),
        JobCommand::NetworkRoutingApply {
            plan_id,
            plan,
            side,
            adapter,
            desired_cost,
            ..
        } => validate_network_routing_adapter_operation(
            plan_id,
            plan,
            *side,
            adapter,
            Some(*desired_cost),
        ),
    }
}

fn validate_network_traffic_import_vnstat(
    interfaces: &[String],
    start_unix: u64,
) -> Result<(), ApiError> {
    if interfaces.len() > NETWORK_TRAFFIC_IMPORT_MAX_INTERFACES {
        return Err(ApiError::bad_request(
            "network_traffic_import_interface_count_out_of_range",
        ));
    }
    let mut normalized = interfaces
        .iter()
        .map(|interface| interface.trim())
        .collect::<Vec<_>>();
    if normalized
        .iter()
        .any(|interface| !vpsman_common::valid_network_traffic_import_selector(interface))
    {
        return Err(ApiError::bad_request(
            "network_traffic_import_interface_invalid",
        ));
    }
    normalized.sort_unstable();
    normalized.dedup();
    if normalized.len() != interfaces.len() {
        return Err(ApiError::bad_request(
            "network_traffic_import_interface_duplicate",
        ));
    }
    if start_unix < 60 || !start_unix.is_multiple_of(60) {
        return Err(ApiError::bad_request(
            "network_traffic_import_start_not_minute_aligned",
        ));
    }
    let now_unix = crate::unix_now();
    let current_minute = now_unix - now_unix % 60;
    if start_unix >= current_minute {
        return Err(ApiError::bad_request(
            "network_traffic_import_start_not_in_past",
        ));
    }
    Ok(())
}

fn validate_host_service_name(
    provider: vpsman_common::HostServiceProvider,
    service: &str,
) -> Result<(), ApiError> {
    let service = service.trim();
    let valid = !service.is_empty()
        && service.len() <= 255
        && service.chars().enumerate().all(|(index, ch)| {
            ch.is_ascii_alphanumeric()
                || (index > 0 && matches!(ch, '.' | '_' | '@' | ':' | '+' | '-' | '\\'))
        });
    if !valid {
        return Err(ApiError::bad_request("host_service_name_invalid"));
    }
    if provider == vpsman_common::HostServiceProvider::Systemd && !service.ends_with(".service") {
        return Err(ApiError::bad_request(
            "systemd_service_unit_suffix_required",
        ));
    }
    Ok(())
}

fn validate_observed_service_state(value: &str) -> Result<(), ApiError> {
    let value = value.trim();
    if value.is_empty()
        || value.len() > 64
        || value
            .chars()
            .any(|ch| ch.is_control() || ch.is_whitespace())
    {
        return Err(ApiError::bad_request("host_service_expected_state_invalid"));
    }
    Ok(())
}

fn validate_restore_rollback_operation(
    restored_files: &[RestoreRollbackFile],
) -> Result<(), ApiError> {
    if restored_files.is_empty() {
        return Err(ApiError::bad_request("restore_rollback_files_required"));
    }
    if restored_files.len() > vpsman_common::MAX_RESTORE_ROLLBACK_FILES {
        return Err(ApiError::bad_request(
            "restore_rollback_file_limit_exceeded",
        ));
    }
    for file in restored_files {
        if file.archive_path.trim().is_empty() || file.archive_path.len() > 4096 {
            return Err(ApiError::bad_request(
                "restore_rollback_archive_path_invalid",
            ));
        }
        if path_contains_dot_segment(&file.destination_path) {
            return Err(ApiError::bad_request(
                "restore_rollback_destination_path_invalid",
            ));
        }
        validate_file_path(&file.destination_path)?;
        if let Some(rollback_path) = &file.rollback_path {
            if path_contains_dot_segment(rollback_path) {
                return Err(ApiError::bad_request(
                    "restore_rollback_snapshot_path_invalid",
                ));
            }
            validate_file_path(rollback_path)?;
        }
        if file.restored_size_bytes > MAX_RESTORE_ROLLBACK_FILE_BYTES {
            return Err(ApiError::bad_request("restore_rollback_size_invalid"));
        }
        if !is_sha256_hex(&file.restored_sha256_hex) {
            return Err(ApiError::bad_request("restore_rollback_sha256_invalid"));
        }
    }
    Ok(())
}

fn validate_shell_script(script: &str) -> Result<(), ApiError> {
    if script.trim().is_empty() {
        return Err(ApiError::bad_request("shell_script_is_empty"));
    }
    if script.len() > MAX_SHELL_SCRIPT_BYTES {
        return Err(ApiError::bad_request("shell_script_too_large"));
    }
    if script
        .chars()
        .any(|value| value.is_control() && !matches!(value, '\n' | '\r' | '\t'))
    {
        return Err(ApiError::bad_request(
            "shell_script_contains_control_character",
        ));
    }
    Ok(())
}

fn validate_backup_operation(paths: &[String], include_config: bool) -> Result<(), ApiError> {
    if !include_config && paths.is_empty() {
        return Err(ApiError::bad_request("backup_scope_required"));
    }
    if paths.len() > MAX_BACKUP_PATHS {
        return Err(ApiError::bad_request("backup_path_limit_exceeded"));
    }
    for path in paths {
        validate_file_path(path)?;
    }
    Ok(())
}

struct RestoreOperationValidation<'a> {
    paths: &'a [String],
    include_config: bool,
    destination_root: Option<&'a str>,
    archive_path: Option<&'a str>,
    archive_size_bytes: Option<u64>,
    archive_sha256_hex: Option<&'a str>,
    archive_transfer_session_id: Uuid,
    post_restore_argv: &'a [String],
}

fn validate_restore_operation(input: RestoreOperationValidation<'_>) -> Result<(), ApiError> {
    let RestoreOperationValidation {
        paths,
        include_config,
        destination_root,
        archive_path,
        archive_size_bytes,
        archive_sha256_hex,
        archive_transfer_session_id,
        post_restore_argv,
    } = input;
    if !include_config && paths.is_empty() {
        return Err(ApiError::bad_request("restore_scope_required"));
    }
    if paths.len() > MAX_RESTORE_PATHS {
        return Err(ApiError::bad_request("restore_path_limit_exceeded"));
    }
    for path in paths {
        if path_contains_dot_segment(path) {
            return Err(ApiError::bad_request("restore_path_invalid"));
        }
        validate_file_path(path)?;
    }
    if let Some(destination_root) = destination_root {
        if path_contains_dot_segment(destination_root) {
            return Err(ApiError::bad_request("restore_destination_root_invalid"));
        }
        validate_file_path(destination_root)?;
    }
    if include_config && destination_root.is_none() {
        return Err(ApiError::bad_request(
            "restore_config_requires_destination_root",
        ));
    }
    if archive_transfer_session_id.is_nil() {
        return Err(ApiError::bad_request(
            "restore_archive_transfer_session_required",
        ));
    }
    let archive_path = archive_path
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let archive_path =
        archive_path.ok_or_else(|| ApiError::bad_request("restore_archive_path_required"))?;
    if path_contains_dot_segment(archive_path) {
        return Err(ApiError::bad_request("restore_archive_path_invalid"));
    }
    validate_file_path(archive_path)?;
    let archive_size_bytes =
        archive_size_bytes.ok_or_else(|| ApiError::bad_request("restore_archive_size_required"))?;
    if archive_size_bytes == 0 {
        return Err(ApiError::bad_request("restore_archive_size_invalid"));
    }
    let archive_sha256_hex = archive_sha256_hex
        .ok_or_else(|| ApiError::bad_request("restore_archive_sha256_required"))?;
    validate_sha256_hex(archive_sha256_hex, "restore_archive_sha256_invalid")?;
    validate_post_restore_argv(post_restore_argv)?;
    Ok(())
}

fn validate_post_restore_argv(argv: &[String]) -> Result<(), ApiError> {
    if argv.is_empty() {
        return Ok(());
    }
    if argv.len() > 32 {
        return Err(ApiError::bad_request("restore_post_restore_argv_too_long"));
    }
    if argv[0].trim().is_empty() || !argv[0].starts_with('/') {
        return Err(ApiError::bad_request(
            "restore_post_restore_executable_invalid",
        ));
    }
    if argv
        .iter()
        .any(|part| part.is_empty() || part.len() > 4096 || part.contains('\0'))
    {
        return Err(ApiError::bad_request("restore_post_restore_argv_invalid"));
    }
    Ok(())
}

fn validate_network_plan_side(
    plan: &vpsman_common::TunnelPlan,
    side: vpsman_common::TunnelEndpointSide,
    mutating_error: &'static str,
    invalid_error: &'static str,
) -> Result<(), ApiError> {
    let _ = mutating_error;
    validate_runtime_tunnel_control(&plan.runtime_control)
        .map_err(|_| ApiError::bad_request("network_runtime_control_invalid"))?;
    validate_runtime_topology_intent(&plan.runtime_topology, &plan.interface_name)
        .map_err(|_| ApiError::bad_request("network_runtime_topology_invalid"))?;
    render_tunnel_endpoint_config(plan, side).map_err(|_| ApiError::bad_request(invalid_error))?;
    Ok(())
}

fn validate_network_status_operation(
    plan: &vpsman_common::TunnelPlan,
    side: vpsman_common::TunnelEndpointSide,
    adapter: Option<&vpsman_common::RuntimeTunnelAdapterCommands>,
) -> Result<(), ApiError> {
    validate_network_plan_side(
        plan,
        side,
        "network_status_plan_must_be_observe_plan",
        "network_status_plan_invalid",
    )?;
    match plan.runtime_control.manager {
        vpsman_common::RuntimeTunnelManager::CustomAdapter => {
            let adapter = adapter
                .ok_or_else(|| ApiError::bad_request("network_status_adapter_snapshot_required"))?;
            let expected_definition_id = match side {
                vpsman_common::TunnelEndpointSide::Left => {
                    plan.runtime_control.left_adapter_definition_id.as_deref()
                }
                vpsman_common::TunnelEndpointSide::Right => {
                    plan.runtime_control.right_adapter_definition_id.as_deref()
                }
            };
            if expected_definition_id != Some(adapter.definition_id.as_str()) {
                return Err(ApiError::bad_request(
                    "network_status_adapter_binding_mismatch",
                ));
            }
            validate_runtime_adapter_snapshot(
                adapter,
                !plan.runtime_control.traffic_limit.is_default(),
            )
        }
        vpsman_common::RuntimeTunnelManager::AgentBuiltin
        | vpsman_common::RuntimeTunnelManager::ExternalObserved => {
            if adapter.is_some() {
                return Err(ApiError::bad_request(
                    "network_status_adapter_snapshot_forbidden",
                ));
            }
            Ok(())
        }
    }
}

fn validate_network_diagnostic_plan_id(plan_id: &str) -> Result<(), ApiError> {
    uuid::Uuid::parse_str(plan_id)
        .map(|_| ())
        .map_err(|_| ApiError::bad_request("network_diagnostic_plan_id_invalid"))
}

fn validate_runtime_adapter_snapshot(
    adapter: &vpsman_common::RuntimeTunnelAdapterCommands,
    traffic_limit_required: bool,
) -> Result<(), ApiError> {
    uuid::Uuid::parse_str(&adapter.definition_id)
        .map_err(|_| ApiError::bad_request("network_status_adapter_definition_id_invalid"))?;
    if adapter.definition_name.trim().is_empty()
        || adapter.definition_hash.len() != 64
        || !adapter
            .definition_hash
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit())
        || (adapter.startup.is_none() && adapter.restart.is_none())
        || (adapter.stop.is_none() && adapter.cleanup.is_none())
        || (traffic_limit_required && adapter.traffic_limit_apply.is_none())
    {
        return Err(ApiError::bad_request(
            "network_status_adapter_snapshot_invalid",
        ));
    }
    validate_routing_adapter_command(&adapter.status)?;
    for command in [
        adapter.startup.as_ref(),
        adapter.stop.as_ref(),
        adapter.cleanup.as_ref(),
        adapter.restart.as_ref(),
        adapter.traffic_limit_apply.as_ref(),
    ]
    .into_iter()
    .flatten()
    {
        validate_routing_adapter_command(command)?;
    }
    Ok(())
}

fn validate_network_routing_adapter_operation(
    plan_id: &str,
    plan: &vpsman_common::TunnelPlan,
    side: vpsman_common::TunnelEndpointSide,
    adapter: &vpsman_common::RoutingCostAdapterCommands,
    desired_cost: Option<u16>,
) -> Result<(), ApiError> {
    uuid::Uuid::parse_str(plan_id)
        .map_err(|_| ApiError::bad_request("network_routing_plan_id_invalid"))?;
    validate_network_plan_side(
        plan,
        side,
        "network_routing_plan_invalid",
        "network_routing_plan_invalid",
    )?;
    let ospf = plan
        .ospf
        .as_ref()
        .ok_or_else(|| ApiError::bad_request("network_routing_ospf_disabled"))?;
    let expected_definition_id = match side {
        vpsman_common::TunnelEndpointSide::Left => ospf.left_adapter_definition_id.as_deref(),
        vpsman_common::TunnelEndpointSide::Right => ospf.right_adapter_definition_id.as_deref(),
    };
    match expected_definition_id {
        Some(expected) if adapter.definition_id == expected => {}
        _ => {
            return Err(ApiError::bad_request(
                "network_routing_adapter_binding_mismatch",
            ));
        }
    }
    if adapter.definition_hash.len() != 64
        || !adapter
            .definition_hash
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit())
    {
        return Err(ApiError::bad_request(
            "network_routing_adapter_hash_invalid",
        ));
    }
    validate_routing_adapter_command(&adapter.status)?;
    validate_routing_adapter_command(&adapter.update)?;
    if desired_cost == Some(0) {
        return Err(ApiError::bad_request("network_routing_cost_invalid"));
    }
    Ok(())
}

fn validate_routing_adapter_command(
    command: &vpsman_common::RuntimeTunnelCommand,
) -> Result<(), ApiError> {
    if command.argv.is_empty()
        || command.argv.len() > 32
        || !command.argv[0].starts_with('/')
        || command
            .argv
            .iter()
            .any(|part| part.is_empty() || part.len() > 4096 || part.contains('\0'))
        || !(1..=120).contains(&command.max_timeout_secs)
        || !(1024..=64 * 1024).contains(&command.max_output_bytes)
    {
        return Err(ApiError::bad_request(
            "network_routing_adapter_command_invalid",
        ));
    }
    Ok(())
}

fn validate_network_probe_operation(
    plan: &vpsman_common::TunnelPlan,
    side: vpsman_common::TunnelEndpointSide,
    count: u8,
    interval_ms: u16,
) -> Result<(), ApiError> {
    validate_network_plan_side(
        plan,
        side,
        "network_probe_plan_must_be_observe_plan",
        "network_probe_plan_invalid",
    )?;
    if !(1..=20).contains(&count) {
        return Err(ApiError::bad_request("network_probe_count_out_of_range"));
    }
    if !(200..=10_000).contains(&interval_ms) {
        return Err(ApiError::bad_request(
            "network_probe_interval_ms_out_of_range",
        ));
    }
    Ok(())
}

fn validate_network_speed_test_operation(
    plan: &vpsman_common::TunnelPlan,
    server_side: vpsman_common::TunnelEndpointSide,
    duration_secs: u8,
    max_bytes: u64,
    rate_limit_kbps: u32,
    port: u16,
    connect_timeout_ms: u16,
) -> Result<(), ApiError> {
    validate_network_plan_side(
        plan,
        server_side,
        "network_speed_test_plan_must_be_observe_plan",
        "network_speed_test_plan_invalid",
    )?;
    if !(NETWORK_SPEED_TEST_MIN_DURATION_SECS..=NETWORK_SPEED_TEST_MAX_DURATION_SECS)
        .contains(&duration_secs)
    {
        return Err(ApiError::bad_request(
            "network_speed_test_duration_secs_out_of_range",
        ));
    }
    if max_bytes != NETWORK_SPEED_TEST_UNLIMITED_MAX_BYTES
        && !(NETWORK_SPEED_TEST_MIN_MAX_BYTES..=NETWORK_SPEED_TEST_MAX_MAX_BYTES)
            .contains(&max_bytes)
    {
        return Err(ApiError::bad_request(
            "network_speed_test_max_bytes_out_of_range",
        ));
    }
    if rate_limit_kbps != NETWORK_SPEED_TEST_UNLIMITED_RATE_LIMIT_KBPS
        && !(NETWORK_SPEED_TEST_MIN_RATE_LIMIT_KBPS..=NETWORK_SPEED_TEST_MAX_RATE_LIMIT_KBPS)
            .contains(&rate_limit_kbps)
    {
        return Err(ApiError::bad_request(
            "network_speed_test_rate_limit_kbps_out_of_range",
        ));
    }
    if !(NETWORK_SPEED_TEST_MIN_PORT..=NETWORK_SPEED_TEST_MAX_PORT).contains(&port) {
        return Err(ApiError::bad_request(
            "network_speed_test_port_out_of_range",
        ));
    }
    if !(NETWORK_SPEED_TEST_MIN_CONNECT_TIMEOUT_MS..=NETWORK_SPEED_TEST_MAX_CONNECT_TIMEOUT_MS)
        .contains(&connect_timeout_ms)
    {
        return Err(ApiError::bad_request(
            "network_speed_test_connect_timeout_ms_out_of_range",
        ));
    }
    Ok(())
}

fn path_contains_dot_segment(path: &str) -> bool {
    path.split('/')
        .any(|segment| segment == "." || segment == "..")
}

fn validate_process_start(
    name: &str,
    argv: &[String],
    cwd: Option<&str>,
    env: &std::collections::BTreeMap<String, String>,
    policy: &ProcessRunPolicy,
    limits: &ProcessResourceLimits,
) -> Result<(), ApiError> {
    validate_process_name(name)?;
    if argv.is_empty() {
        return Err(ApiError::bad_request("process_argv_required"));
    }
    if argv.len() > 64 {
        return Err(ApiError::bad_request("process_argv_too_large"));
    }
    if argv
        .iter()
        .any(|part| part.is_empty() || part.len() > 4096 || part.as_bytes().contains(&0))
    {
        return Err(ApiError::bad_request("invalid_process_argv"));
    }
    if !argv[0].starts_with('/') {
        return Err(ApiError::bad_request("process_executable_must_be_absolute"));
    }
    if let Some(cwd) = cwd {
        if cwd.len() > 4096 || !cwd.starts_with('/') || cwd.as_bytes().contains(&0) {
            return Err(ApiError::bad_request("invalid_process_cwd"));
        }
    }
    if env.len() > 32 {
        return Err(ApiError::bad_request("process_env_too_large"));
    }
    for (key, value) in env {
        if key.is_empty()
            || key.len() > 128
            || !key
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
        {
            return Err(ApiError::bad_request("invalid_process_env_key"));
        }
        if value.len() > 4096 || value.as_bytes().contains(&0) {
            return Err(ApiError::bad_request("invalid_process_env_value"));
        }
    }
    validate_process_policy(policy)?;
    validate_process_limits(limits)?;
    Ok(())
}

fn validate_process_policy(policy: &ProcessRunPolicy) -> Result<(), ApiError> {
    if policy.restart_max_retries > 100 {
        return Err(ApiError::bad_request(
            "process_restart_retries_out_of_range",
        ));
    }
    if policy.restart_backoff_secs > 3600 {
        return Err(ApiError::bad_request(
            "process_restart_backoff_secs_out_of_range",
        ));
    }
    if !(1..=300).contains(&policy.graceful_stop_secs) {
        return Err(ApiError::bad_request(
            "process_graceful_stop_secs_out_of_range",
        ));
    }
    Ok(())
}

fn validate_process_limits(limits: &ProcessResourceLimits) -> Result<(), ApiError> {
    if let Some(value) = limits.memory_max_bytes {
        if !(1024 * 1024..=1024_u64.pow(4)).contains(&value) {
            return Err(ApiError::bad_request("process_memory_limit_out_of_range"));
        }
    }
    if let Some(value) = limits.pids_max {
        if !(1..=65_535).contains(&value) {
            return Err(ApiError::bad_request("process_pids_limit_out_of_range"));
        }
    }
    if let Some(value) = limits.open_files_max {
        if !(16..=1_048_576).contains(&value) {
            return Err(ApiError::bad_request(
                "process_open_files_limit_out_of_range",
            ));
        }
    }
    if let Some(value) = limits.cpu_shares {
        if !(2..=262_144).contains(&value) {
            return Err(ApiError::bad_request(
                "process_cpu_shares_limit_out_of_range",
            ));
        }
    }
    Ok(())
}

fn validate_process_name(name: &str) -> Result<(), ApiError> {
    if name.is_empty()
        || name.len() > 64
        || !name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.'))
    {
        return Err(ApiError::bad_request("invalid_process_name"));
    }
    Ok(())
}

fn validate_update_agent(artifact_url: &str, sha256_hex: &str) -> Result<(), ApiError> {
    if artifact_url.is_empty() || artifact_url.len() > 2048 || artifact_url.as_bytes().contains(&0)
    {
        return Err(ApiError::bad_request("invalid_update_artifact_url"));
    }
    if !artifact_url.starts_with("https://") {
        return Err(ApiError::bad_request("update_artifact_url_must_be_https"));
    }
    if !is_sha256_hex(sha256_hex) {
        return Err(ApiError::bad_request("invalid_update_sha256"));
    }
    Ok(())
}

fn validate_update_manifest_url(version_url: &str) -> Result<(), ApiError> {
    if version_url.is_empty() || version_url.len() > 2048 || version_url.as_bytes().contains(&0) {
        return Err(ApiError::bad_request("invalid_update_manifest_url"));
    }
    if version_url.starts_with("https://") {
        return Ok(());
    }
    if let Some(rest) = version_url.strip_prefix("http://") {
        if is_localhost_http_authority(rest) {
            return Ok(());
        }
        return Err(ApiError::bad_request(
            "update_manifest_url_http_must_be_localhost",
        ));
    }
    if let Some(path) = version_url.strip_prefix("file://") {
        if path.starts_with('/') {
            return Ok(());
        }
        return Err(ApiError::bad_request(
            "update_manifest_url_file_must_be_absolute",
        ));
    }
    Err(ApiError::bad_request("update_manifest_url_must_be_https"))
}

fn is_localhost_http_authority(rest: &str) -> bool {
    let authority_end = rest.find(['/', '?']).unwrap_or(rest.len());
    let authority = &rest[..authority_end];
    if authority.is_empty() || authority.contains('@') {
        return false;
    }
    let host = if let Some(rest) = authority.strip_prefix('[') {
        let Some((host, _suffix)) = rest.split_once(']') else {
            return false;
        };
        host
    } else {
        match authority.rsplit_once(':') {
            Some((host, _port)) if !host.contains(':') => host,
            _ => authority,
        }
    };
    matches!(host, "localhost" | "127.0.0.1" | "::1")
}

fn is_sha256_hex(value: &str) -> bool {
    is_fixed_hex(value, 64)
}

fn validate_sha256_hex(value: &str, error_code: &'static str) -> Result<(), ApiError> {
    if is_sha256_hex(value) {
        Ok(())
    } else {
        Err(ApiError::bad_request(error_code))
    }
}

fn is_fixed_hex(value: &str, len: usize) -> bool {
    value.len() == len && value.as_bytes().iter().all(u8::is_ascii_hexdigit)
}

#[cfg(test)]
mod network_traffic_import_tests {
    use super::*;

    #[test]
    fn accepts_an_import_start_older_than_thirty_five_days() {
        assert!(validate_network_traffic_import_vnstat(&["eth0".to_string()], 60).is_ok());
    }

    #[test]
    fn accepts_an_empty_interface_list_for_agent_discovery() {
        assert!(validate_network_traffic_import_vnstat(&[], 60).is_ok());
    }

    #[test]
    fn retains_alignment_and_past_time_validation() {
        assert!(validate_network_traffic_import_vnstat(&["eth0".to_string()], 61).is_err());
        let now_minute = crate::unix_now() / 60 * 60;
        assert!(validate_network_traffic_import_vnstat(&["eth0".to_string()], now_minute).is_err());
    }
}
