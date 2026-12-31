use uuid::Uuid;
use vpsman_common::{
    plan_tunnel, AgentCapabilitySnapshot, AgentPrivilegeMode, AgentRuntimeConfig,
    AgentRuntimeStatusTelemetryPlan, ProcessResourceLimits, ProcessRunPolicy, TunnelAddressPair,
    TunnelKind, TunnelPlanInput,
};

use super::*;
use crate::job_request::validate_job_command;

#[test]
fn rollout_resume_keeps_the_backend_confirmation_fence() {
    let error = crate::routes_job_rollouts::require_rollout_resume_confirmation(false)
        .expect_err("an unconfirmed resume must not reach repository mutation");
    assert_eq!(error.status, axum::http::StatusCode::CONFLICT);
    assert_eq!(error.code, "job_rollout_resume_requires_confirmation");
    assert_eq!(
        error.error.to_string(),
        "job_rollout_resume_requires_confirmation"
    );
    assert_eq!(error.public_message, None);
    crate::routes_job_rollouts::require_rollout_resume_confirmation(true)
        .expect("a confirmed resume may proceed to the repository owner");
}

#[test]
fn gateway_timeout_output_maps_to_timed_out_target_status() {
    let job_id = Uuid::new_v4();
    let outcome = target_outcome_from_gateway(GatewayCommandDispatchResult {
        client_id: "client-a".to_string(),
        job_id,
        command_version: 1,
        accepted: true,
        message: "accepted".to_string(),
        outputs: vec![CommandOutput {
            job_id,
            stream: OutputStream::Status,
            data: serde_json::to_vec(&serde_json::json!({
                "type": "command_timeout",
                "max_timeout_secs": 1,
            }))
            .unwrap(),
            exit_code: Some(124),
            done: true,
        }],
    });

    assert_eq!(outcome.status, "agent_timeout");
    assert_eq!(outcome.exit_code, Some(124));
    assert!(outcome.accepted);
    assert_eq!(
        aggregate_job_status_from_statuses(&[outcome.status], 1),
        "agent_timeout"
    );
}

#[test]
fn gateway_unsupported_command_output_maps_to_rejected_target_status() {
    let job_id = Uuid::new_v4();
    let outcome = target_outcome_from_gateway(GatewayCommandDispatchResult {
        client_id: "client-a".to_string(),
        job_id,
        command_version: 1,
        accepted: true,
        message: "accepted".to_string(),
        outputs: vec![CommandOutput {
            job_id,
            stream: OutputStream::Status,
            data: serde_json::to_vec(&serde_json::json!({
                "type": "unsupported_command_version",
                "status": "rejected",
                "command_type": "shell_argv",
            }))
            .unwrap(),
            exit_code: Some(1),
            done: true,
        }],
    });

    assert_eq!(outcome.status, "rejected");
    assert_eq!(outcome.exit_code, Some(1));
    assert!(outcome.accepted);
    assert_eq!(
        aggregate_job_status_from_statuses(&[outcome.status], 1),
        "rejected"
    );
}

#[test]
fn gateway_failed_status_output_sets_target_message_from_agent_reason() {
    let job_id = Uuid::new_v4();
    let outcome = target_outcome_from_gateway(GatewayCommandDispatchResult {
        client_id: "client-a".to_string(),
        job_id,
        command_version: 1,
        accepted: true,
        message: "accepted".to_string(),
        outputs: vec![CommandOutput {
            job_id,
            stream: OutputStream::Status,
            data: serde_json::to_vec(&serde_json::json!({
                "type": "file_write_text",
                "status": "failed",
                "reason": "permission denied",
            }))
            .unwrap(),
            exit_code: Some(13),
            done: true,
        }],
    });

    assert_eq!(outcome.status, "failed");
    assert_eq!(outcome.exit_code, Some(13));
    assert_eq!(outcome.message, "file_write_text: permission denied");
}

#[test]
fn gateway_failed_plain_status_output_preserves_agent_reason() {
    let job_id = Uuid::new_v4();
    let outcome = target_outcome_from_gateway(GatewayCommandDispatchResult {
        client_id: "client-a".to_string(),
        job_id,
        command_version: 1,
        accepted: true,
        message: "failed".to_string(),
        outputs: vec![CommandOutput {
            job_id,
            stream: OutputStream::Status,
            data: b"command failed: file changed since it was opened".to_vec(),
            exit_code: Some(127),
            done: true,
        }],
    });

    assert_eq!(outcome.status, "failed");
    assert_eq!(outcome.exit_code, Some(127));
    assert_eq!(
        outcome.message,
        "command failed: file changed since it was opened"
    );
}

#[test]
fn suspended_target_precompletion_is_neutral_and_canonical() {
    let job_id = Uuid::new_v4();
    let outcome = suspended_target_skip_outcome(
        job_id,
        &SuspendedTargetSkip {
            client_id: "suspended-a".to_string(),
        },
        &JobCommand::ConfigRead,
    )
    .unwrap();
    assert_eq!(outcome.status, TARGET_STATUS_SKIPPED);
    assert_eq!(outcome.exit_code, Some(0));
    assert!(!outcome.accepted);
    assert_eq!(
        outcome.message,
        "target_suspended: target skipped because VPS is suspended"
    );
    let payload: serde_json::Value = serde_json::from_slice(&outcome.outputs[0].data).unwrap();
    assert_eq!(payload["type"], "target_suspended");
    assert_eq!(payload["reason"], "target_suspended");
    assert_eq!(payload["status"], TARGET_STATUS_SKIPPED);
}

#[test]
fn busy_update_skip_uses_shared_reason_code() {
    let job_id = Uuid::new_v4();
    let outcome = busy_update_skip_outcome(
        job_id,
        &BusyUpdateSkip {
            client_id: "client-a".to_string(),
        },
        &JobCommand::AgentUpdateCheck {
            version_url: None,
            activate: false,
            restart_agent: false,
        },
    )
    .unwrap();

    assert_eq!(outcome.status, TARGET_STATUS_SKIPPED);
    assert_eq!(
        outcome.message,
        "busy_agent_active_jobs: target has another active job; update skipped"
    );
    let status: serde_json::Value = serde_json::from_slice(&outcome.outputs[0].data).unwrap();
    assert_eq!(status["type"], "busy_update_skipped");
    assert_eq!(status["reason"], "busy_agent_active_jobs");
}

#[test]
fn gateway_done_output_without_exit_code_maps_to_failed() {
    let job_id = Uuid::new_v4();
    let outcome = target_outcome_from_gateway(GatewayCommandDispatchResult {
        client_id: "client-a".to_string(),
        job_id,
        command_version: 1,
        accepted: true,
        message: "accepted".to_string(),
        outputs: vec![CommandOutput {
            job_id,
            stream: OutputStream::Status,
            data: Vec::new(),
            exit_code: None,
            done: true,
        }],
    });

    assert_eq!(outcome.status, "failed");
    assert_eq!(outcome.exit_code, None);
    assert_eq!(outcome.message, COMMAND_COMPLETED_WITHOUT_EXIT_CODE_MESSAGE);
}

#[test]
fn gateway_output_without_done_marker_stays_running() {
    let job_id = Uuid::new_v4();
    let outcome = target_outcome_from_gateway(GatewayCommandDispatchResult {
        client_id: "client-a".to_string(),
        job_id,
        command_version: 1,
        accepted: true,
        message: "accepted".to_string(),
        outputs: vec![CommandOutput {
            job_id,
            stream: OutputStream::Stdout,
            data: b"still running".to_vec(),
            exit_code: None,
            done: false,
        }],
    });

    assert_eq!(outcome.status, "running");
    assert_eq!(outcome.exit_code, None);
    assert_eq!(outcome.message, "accepted");
}

#[test]
fn protocol_mismatch_detects_unsupported_command_status_output() {
    let job_id = Uuid::new_v4();
    let outcome = TargetDispatchOutcome {
        status: "failed".to_string(),
        exit_code: Some(1),
        command_version: Some(2),
        accepted: true,
        message: "failed".to_string(),
        received_at: None,
        outputs: vec![CommandOutput {
            job_id,
            stream: OutputStream::Status,
            data: serde_json::to_vec(&serde_json::json!({
                "type": "unsupported_command_version",
                "command_type": "shell_argv",
                "requested_version": 2,
                "supported_min_version": 1,
                "supported_max_version": 1,
            }))
            .unwrap(),
            exit_code: Some(1),
            done: true,
        }],
    };

    assert_eq!(
        protocol_mismatch_reason(
            &outcome,
            2,
            &JobCommand::Shell {
                argv: vec!["/bin/true".to_string()],
                pty: false,
            },
        )
        .as_deref(),
        Some("agent_rejected_unsupported_shell_argv_command_version")
    );
}

#[test]
fn protocol_mismatch_detects_lower_response_command_version() {
    let job_id = Uuid::new_v4();
    let outcome = TargetDispatchOutcome {
        status: "completed".to_string(),
        exit_code: Some(0),
        command_version: Some(1),
        accepted: true,
        message: "ok".to_string(),
        received_at: None,
        outputs: vec![CommandOutput {
            job_id,
            stream: OutputStream::Status,
            data: serde_json::to_vec(&serde_json::json!({
                "type": "command_status",
                "command_version": 1,
            }))
            .unwrap(),
            exit_code: Some(0),
            done: true,
        }],
    };

    assert_eq!(
        protocol_mismatch_reason(
            &outcome,
            2,
            &JobCommand::Shell {
                argv: vec!["/bin/true".to_string()],
                pty: false,
            },
        )
        .as_deref(),
        Some("agent_returned_lower_command_version")
    );
}

#[test]
fn stale_target_message_keeps_failure_reason_explicit() {
    assert_eq!(
        stale_target_message(
            "unsupported_command_version",
            "agent_rejected_unsupported_shell_argv_command_version",
        ),
        "stale: agent_rejected_unsupported_shell_argv_command_version; unsupported_command_version",
    );
    assert_eq!(
        stale_target_message(
            "stale: prior detail",
            "agent_returned_lower_command_version"
        ),
        "stale: prior detail",
    );
}

#[test]
fn aggregate_job_status_uses_terminal_target_states() {
    assert_eq!(
        aggregate_job_status_from_statuses(&["completed".to_string(), "completed".to_string()], 2),
        "completed"
    );
    assert_eq!(
        aggregate_job_status_from_statuses(&["completed".to_string(), "failed".to_string()], 2),
        "partial_success"
    );
    assert_eq!(
        aggregate_job_status_from_statuses(&["failed".to_string(), "failed".to_string()], 2),
        "failed"
    );
    assert_eq!(
        aggregate_job_status_from_statuses(&["control_timeout".to_string()], 1),
        "control_timeout"
    );
    assert_eq!(
        aggregate_job_status_from_statuses(&["skipped".to_string()], 1),
        "skipped"
    );
    assert_eq!(
        aggregate_job_status_from_statuses(&["completed".to_string(), "skipped".to_string()], 2,),
        "partial_success"
    );
}

#[test]
fn committed_job_creation_state_uses_the_persisted_target_snapshot() {
    let resolved_targets = vec!["edge-a".to_string(), "edge-b".to_string()];
    let completed = PrecompletedJobTarget {
        client_id: "edge-a".to_string(),
        outcome: TargetDispatchOutcome {
            status: TARGET_STATUS_COMPLETED.to_string(),
            exit_code: Some(0),
            command_version: None,
            accepted: true,
            message: "completed before dispatch".to_string(),
            received_at: None,
            outputs: Vec::new(),
        },
    };

    let (active_status, active_counts) =
        committed_job_creation_state(&resolved_targets, std::slice::from_ref(&completed));
    assert_eq!(active_status, JOB_STATUS_QUEUED);
    assert_eq!(active_counts.total, 2);
    assert_eq!(active_counts.queued, 1);
    assert_eq!(active_counts.completed, 1);

    let failed = PrecompletedJobTarget {
        client_id: "edge-b".to_string(),
        outcome: TargetDispatchOutcome {
            status: TARGET_STATUS_FAILED.to_string(),
            exit_code: Some(1),
            command_version: None,
            accepted: false,
            message: "failed before dispatch".to_string(),
            received_at: None,
            outputs: Vec::new(),
        },
    };
    let (terminal_status, terminal_counts) =
        committed_job_creation_state(&resolved_targets, &[completed, failed]);
    assert_eq!(terminal_status, "partial_success");
    assert_eq!(terminal_counts.total, 2);
    assert_eq!(terminal_counts.completed, 1);
    assert_eq!(terminal_counts.failed, 1);
}

#[test]
fn capability_split_does_not_gate_non_network_commands() {
    let command = JobCommand::Shell {
        argv: vec!["uptime".to_string()],
        pty: false,
    };
    let targets = vec!["user-b".to_string()];
    let agents = vec![test_agent(
        "user-b",
        AgentCapabilitySnapshot {
            privilege_mode: AgentPrivilegeMode::Unprivileged,
            ..Default::default()
        },
    )];

    let (dispatch, skipped) = split_targets_by_capability(&command, &targets, &agents, false);

    assert_eq!(dispatch, targets);
    assert!(skipped.is_empty());
}

#[test]
fn capability_split_skips_process_starts_with_limits_when_target_cannot_apply_them() {
    let command = process_start_with_limits();
    let targets = vec![
        "root-a".to_string(),
        "user-b".to_string(),
        "legacy-c".to_string(),
    ];
    let agents = vec![
        test_agent(
            "root-a",
            AgentCapabilitySnapshot {
                privilege_mode: AgentPrivilegeMode::Root,
                can_apply_process_limits: true,
                ..Default::default()
            },
        ),
        test_agent(
            "user-b",
            AgentCapabilitySnapshot {
                privilege_mode: AgentPrivilegeMode::Unprivileged,
                effective_uid: Some(1000),
                can_attempt_privileged_ops: true,
                can_apply_process_limits: false,
                ..Default::default()
            },
        ),
        test_agent("legacy-c", AgentCapabilitySnapshot::default()),
    ];

    let (dispatch, skipped) = split_targets_by_capability(&command, &targets, &agents, false);

    assert_eq!(dispatch, vec!["root-a".to_string(), "legacy-c".to_string()]);
    assert_eq!(skipped_client_ids(&skipped), vec!["user-b"]);
    assert_eq!(
        skipped[0].failure.reason,
        "target_agent_lacks_process_limit_capability"
    );
}

#[test]
fn capability_split_allows_unlimited_process_starts_for_unprivileged_targets() {
    let command = JobCommand::ProcessStart {
        name: "worker".to_string(),
        argv: vec!["/bin/sleep".to_string(), "60".to_string()],
        cwd: None,
        env: Default::default(),
        policy: ProcessRunPolicy::default(),
        limits: ProcessResourceLimits::default(),
    };
    let targets = vec!["user-b".to_string()];
    let agents = vec![test_agent(
        "user-b",
        AgentCapabilitySnapshot {
            privilege_mode: AgentPrivilegeMode::Unprivileged,
            effective_uid: Some(1000),
            can_apply_process_limits: false,
            ..Default::default()
        },
    )];

    let (dispatch, skipped) = split_targets_by_capability(&command, &targets, &agents, false);

    assert_eq!(dispatch, targets);
    assert!(skipped.is_empty());
}

#[test]
fn capability_split_force_sends_process_limit_best_effort() {
    let command = process_start_with_limits();
    let targets = vec!["user-b".to_string()];
    let agents = vec![test_agent(
        "user-b",
        AgentCapabilitySnapshot {
            privilege_mode: AgentPrivilegeMode::Unprivileged,
            effective_uid: Some(1000),
            can_apply_process_limits: false,
            ..Default::default()
        },
    )];

    let (dispatch, skipped) = split_targets_by_capability(&command, &targets, &agents, true);

    assert_eq!(dispatch, targets);
    assert!(skipped.is_empty());
}

#[test]
fn capability_split_skips_agent_update_for_unprivileged_targets() {
    let command = JobCommand::AgentUpdateActivate {
        staged_sha256_hex: "ab".repeat(32),
        restart_agent: false,
    };
    let targets = vec![
        "root-a".to_string(),
        "user-b".to_string(),
        "legacy-c".to_string(),
    ];
    let agents = vec![
        test_agent(
            "root-a",
            AgentCapabilitySnapshot {
                privilege_mode: AgentPrivilegeMode::Root,
                can_attempt_privileged_ops: true,
                ..Default::default()
            },
        ),
        test_agent(
            "user-b",
            AgentCapabilitySnapshot {
                privilege_mode: AgentPrivilegeMode::Unprivileged,
                effective_uid: Some(1000),
                can_attempt_privileged_ops: false,
                ..Default::default()
            },
        ),
        test_agent("legacy-c", AgentCapabilitySnapshot::default()),
    ];

    let (dispatch, skipped) = split_targets_by_capability(&command, &targets, &agents, false);

    assert_eq!(dispatch, vec!["root-a".to_string(), "legacy-c".to_string()]);
    assert_eq!(skipped_client_ids(&skipped), vec!["user-b"]);
    assert_eq!(
        skipped[0].failure.reason,
        "target_agent_lacks_agent_update_capability"
    );
}

#[test]
fn capability_split_allows_config_read_for_unprivileged_targets() {
    let command = JobCommand::ConfigRead;
    let targets = vec!["user-b".to_string()];
    let agents = vec![test_agent(
        "user-b",
        AgentCapabilitySnapshot {
            privilege_mode: AgentPrivilegeMode::Unprivileged,
            effective_uid: Some(1000),
            can_attempt_privileged_ops: false,
            ..Default::default()
        },
    )];

    let (dispatch, skipped) = split_targets_by_capability(&command, &targets, &agents, false);

    assert_eq!(dispatch, targets);
    assert!(skipped.is_empty());
}

#[test]
fn unprivileged_submission_allowlist_keeps_server_routing_status_read_only() {
    assert!(job_allows_unprivileged_submission(&JobCommand::ConfigRead));
    let routing_status = network_routing_command(false);
    let network_status = match &routing_status {
        JobCommand::NetworkRoutingStatus {
            plan_id,
            plan,
            side,
            ..
        } => JobCommand::NetworkStatus {
            plan_id: plan_id.clone(),
            plan: plan.clone(),
            side: *side,
            runtime_adapter: None,
        },
        _ => unreachable!("test fixture must be routing status"),
    };
    assert!(job_allows_unprivileged_submission(&network_status));
    let routing_apply = network_routing_command(true);
    assert!(job_allows_unprivileged_submission(&routing_status));
    assert!(!job_allows_unprivileged_submission(&routing_apply));
    assert!(validate_job_command_source(
        &routing_status,
        &JobPrivilegeSource::InternalOperatorMutation,
    )
    .is_ok());
    assert_eq!(
        validate_job_command_source(&routing_status, &JobPrivilegeSource::RequestAssertion)
            .unwrap_err()
            .code,
        "network_routing_jobs_are_server_issued"
    );
    assert!(!job_allows_unprivileged_submission(
        &mutating_runtime_config_sync_command()
    ));
}

#[test]
fn unprivileged_submission_allowlist_includes_read_only_storage_inventory() {
    assert!(job_allows_unprivileged_submission(
        &JobCommand::StorageInventory {
            include_pseudo_mounts: true,
            limit: 2048,
        }
    ));
}

#[test]
fn agent_lifecycle_commands_are_validated_and_require_privileged_confirmation() {
    for command in [JobCommand::AgentStop, JobCommand::AgentRestart] {
        validate_job_command(&command).unwrap();
        assert!(vpsman_common::job_command_requires_confirmation(&command));
        assert!(!job_allows_unprivileged_submission(&command));
        assert_eq!(
            confirmation_error_code(&command),
            "agent_lifecycle_confirmation_required"
        );
    }
}

#[test]
fn routing_jobs_require_the_direct_argv_protocol() {
    for command in [
        network_routing_command(false),
        network_routing_command(true),
    ] {
        assert_eq!(vpsman_common::job_command_protocol_version(&command), 3);
        assert_eq!(
            vpsman_common::job_command_min_supported_protocol_version(&command),
            3
        );
    }
}

#[test]
fn changed_network_wire_shapes_require_their_exact_protocol_generation() {
    let routing_status = network_routing_command(false);
    let network_status = match &routing_status {
        JobCommand::NetworkRoutingStatus {
            plan_id,
            plan,
            side,
            ..
        } => JobCommand::NetworkStatus {
            plan_id: plan_id.clone(),
            plan: plan.clone(),
            side: *side,
            runtime_adapter: None,
        },
        _ => unreachable!("test fixture must be routing status"),
    };
    assert_eq!(
        vpsman_common::job_command_protocol_version(&network_status),
        vpsman_common::NETWORK_COMMAND_PROTOCOL_VERSION
    );
    assert_eq!(
        vpsman_common::job_command_min_supported_protocol_version(&network_status),
        vpsman_common::NETWORK_COMMAND_PROTOCOL_VERSION
    );

    let runtime_config = mutating_runtime_config_sync_command();
    assert_eq!(
        vpsman_common::job_command_protocol_version(&runtime_config),
        vpsman_common::INDEPENDENT_LINK_LOCAL_PROTOCOL_VERSION
    );
    assert_eq!(
        vpsman_common::job_command_min_supported_protocol_version(&runtime_config),
        vpsman_common::INDEPENDENT_LINK_LOCAL_PROTOCOL_VERSION
    );
}

#[test]
fn internal_operator_mutations_accept_only_server_issued_commands() {
    let shell = JobCommand::Shell {
        argv: vec!["/bin/true".to_string()],
        pty: false,
    };
    assert_eq!(
        validate_job_command_source(&shell, &JobPrivilegeSource::InternalOperatorMutation)
            .unwrap_err()
            .code,
        "internal_operator_job_not_server_issued"
    );
    assert!(validate_job_command_source(
        &mutating_runtime_config_sync_command(),
        &JobPrivilegeSource::InternalOperatorMutation,
    )
    .is_ok());
    assert!(validate_job_command_source(
        &network_routing_command(false),
        &JobPrivilegeSource::InternalOperatorMutation,
    )
    .is_ok());
    assert!(validate_job_command_source(
        &network_routing_command(true),
        &JobPrivilegeSource::InternalOperatorMutation,
    )
    .is_ok());
}

#[test]
fn capability_split_allows_runtime_config_sync_for_unprivileged_targets() {
    let command = JobCommand::RuntimeConfigSync {
        desired_version: 1,
        reason: "test-runtime-config-sync".to_string(),
        config: Box::default(),
    };
    let targets = vec!["user-b".to_string()];
    let agents = vec![test_agent(
        "user-b",
        AgentCapabilitySnapshot {
            privilege_mode: AgentPrivilegeMode::Unprivileged,
            effective_uid: Some(1000),
            can_attempt_privileged_ops: false,
            ..Default::default()
        },
    )];

    let (dispatch, skipped) = split_targets_by_capability(&command, &targets, &agents, false);

    assert_eq!(dispatch, targets);
    assert!(skipped.is_empty());
}

#[test]
fn capability_split_skips_mutating_runtime_config_sync_for_unprivileged_targets() {
    let command = mutating_runtime_config_sync_command();
    let targets = vec!["left-a".to_string()];
    let agents = vec![test_agent(
        "left-a",
        AgentCapabilitySnapshot {
            privilege_mode: AgentPrivilegeMode::Unprivileged,
            effective_uid: Some(1000),
            can_attempt_privileged_ops: false,
            can_manage_runtime_tunnels: false,
            ..Default::default()
        },
    )];

    let (dispatch, skipped) = split_targets_by_capability(&command, &targets, &agents, false);

    assert!(dispatch.is_empty());
    assert_eq!(skipped_client_ids(&skipped), vec!["left-a"]);
    assert_eq!(
        skipped[0].failure.reason,
        "target_agent_lacks_root_runtime_network_capability"
    );

    let (forced_dispatch, forced_skipped) =
        split_targets_by_capability(&command, &targets, &agents, true);
    assert_eq!(forced_dispatch, targets);
    assert!(forced_skipped.is_empty());
}

#[test]
fn capability_split_dispatches_mutating_runtime_config_sync_for_root_capable_targets() {
    let command = mutating_runtime_config_sync_command();
    let targets = vec!["left-a".to_string()];
    let agents = vec![test_agent(
        "left-a",
        AgentCapabilitySnapshot {
            privilege_mode: AgentPrivilegeMode::Root,
            effective_uid: Some(0),
            can_attempt_privileged_ops: true,
            can_manage_runtime_tunnels: true,
            ..Default::default()
        },
    )];

    let (dispatch, skipped) = split_targets_by_capability(&command, &targets, &agents, false);

    assert_eq!(dispatch, targets);
    assert!(skipped.is_empty());
}

#[test]
fn capability_split_skips_restore_for_unprivileged_targets() {
    let command = restore_rollback_command();
    let targets = vec!["user-b".to_string()];
    let agents = vec![test_agent(
        "user-b",
        AgentCapabilitySnapshot {
            privilege_mode: AgentPrivilegeMode::Unprivileged,
            effective_uid: Some(1000),
            can_attempt_privileged_ops: false,
            ..Default::default()
        },
    )];

    let (dispatch, skipped) = split_targets_by_capability(&command, &targets, &agents, false);

    assert!(dispatch.is_empty());
    assert_eq!(skipped_client_ids(&skipped), vec!["user-b"]);
    assert_eq!(
        skipped[0].failure.reason,
        "target_agent_lacks_restore_capability"
    );
}

#[test]
fn capability_split_force_sends_update_and_restore_best_effort() {
    let targets = vec!["user-b".to_string()];
    let agents = vec![test_agent(
        "user-b",
        AgentCapabilitySnapshot {
            privilege_mode: AgentPrivilegeMode::Unprivileged,
            effective_uid: Some(1000),
            ..Default::default()
        },
    )];

    for command in [
        JobCommand::AgentUpdateRollback {
            rollback_sha256_hex: None,
        },
        restore_rollback_command(),
    ] {
        let (dispatch, skipped) = split_targets_by_capability(&command, &targets, &agents, true);
        assert_eq!(dispatch, targets);
        assert!(skipped.is_empty());
    }
}

#[test]
fn max_timeout_accepts_configured_max_above_default() {
    assert_eq!(
        effective_job_max_timeout_secs(Some(7_200), 7_200).unwrap(),
        7_200
    );
}

#[test]
fn omitted_max_timeout_uses_default_agent_timeout() {
    assert_eq!(
        effective_job_max_timeout_secs(None, 7_200).unwrap(),
        DEFAULT_MAX_JOB_TIMEOUT_SECS
    );
}

#[test]
fn max_timeout_rejects_above_configured_max() {
    let error = effective_job_max_timeout_secs(Some(7_201), 7_200).unwrap_err();

    assert_eq!(error.code, "max_timeout_exceeds_configured_job_max");
}

#[test]
fn explicit_max_timeout_overrides_agent_advertised_default() {
    let agents = [test_agent(
        "short-default",
        AgentCapabilitySnapshot {
            max_job_timeout_secs: 12,
            ..AgentCapabilitySnapshot::default()
        },
    )];

    assert_eq!(effective_job_max_timeout_secs(Some(90), 600).unwrap(), 90);
    assert_eq!(agents[0].capabilities.max_job_timeout_secs, 12);
}

#[test]
fn job_selector_expression_is_audit_text_not_target_parser_input() {
    validate_job_audit_selector("operator note: prod wave 1 (ticket OPS-123)").unwrap();
    assert_eq!(
        validate_job_audit_selector("bad\nselector")
            .unwrap_err()
            .code,
        "invalid_selector_expression"
    );
}

fn mutating_runtime_config_sync_command() -> JobCommand {
    let plan = plan_tunnel(&TunnelPlanInput {
        name: "left-a-right-b".to_string(),
        interface_name: "tunab".to_string(),
        kind: TunnelKind::Gre,
        runtime_control: Default::default(),
        runtime_topology: Default::default(),
        left_client_id: "left-a".to_string(),
        right_client_id: "right-b".to_string(),
        left_remote_underlay: "198.51.100.10".to_string(),
        right_remote_underlay: "203.0.113.20".to_string(),
        left_local_underlay: None,
        right_local_underlay: None,
        address_pool_cidr: "10.255.0.0/30".to_string(),
        reserved_addresses: Vec::new(),
        ipv4_tunnel: Some(TunnelAddressPair {
            left: "10.255.0.1".to_string(),
            right: "10.255.0.2".to_string(),
            prefix_len: 30,
        }),
        ipv6_address_pool_cidr: None,
        ipv6_tunnel: None,
        additional_addresses: Default::default(),
        manage_link_local: true,
        latency_primary_family: Default::default(),
        bandwidth_mbps: 100,
        dynamic_bandwidth: false,
        left_mtu: vpsman_common::default_tunnel_mtu(TunnelKind::Gre),
        right_mtu: vpsman_common::default_tunnel_mtu(TunnelKind::Gre),
        ospf: None,
    })
    .unwrap();
    let mut config = AgentRuntimeConfig {
        version: 1,
        ..AgentRuntimeConfig::default()
    };
    config.network.apply_enabled = true;
    config.network.runtime_reconcile_enabled = true;
    config
        .network
        .runtime_status_telemetry_plans
        .push(AgentRuntimeStatusTelemetryPlan {
            plan_id: Some("plan-left-right".to_string()),
            topology_identity_hash: "0".repeat(64),
            runtime_evidence_identity_hash: "1".repeat(64),
            endpoint_side: vpsman_common::TunnelEndpointSide::Left,
            plan,
            builtin_credentials: None,
            runtime_adapter: None,
            latency_monitoring_enabled: true,
        });
    JobCommand::RuntimeConfigSync {
        desired_version: 1,
        reason: "test-mutating-runtime-config-sync".to_string(),
        config: Box::new(config),
    }
}

fn network_routing_command(apply: bool) -> JobCommand {
    let plan = plan_tunnel(&TunnelPlanInput {
        name: "routing-status".to_string(),
        interface_name: "tunrs".to_string(),
        kind: TunnelKind::Gre,
        runtime_control: Default::default(),
        runtime_topology: Default::default(),
        left_client_id: "left-a".to_string(),
        right_client_id: "right-b".to_string(),
        left_remote_underlay: "198.51.100.10".to_string(),
        right_remote_underlay: "203.0.113.20".to_string(),
        left_local_underlay: None,
        right_local_underlay: None,
        address_pool_cidr: "10.255.1.0/30".to_string(),
        reserved_addresses: Vec::new(),
        ipv4_tunnel: Some(TunnelAddressPair {
            left: "10.255.1.1".to_string(),
            right: "10.255.1.2".to_string(),
            prefix_len: 30,
        }),
        ipv6_address_pool_cidr: None,
        ipv6_tunnel: None,
        additional_addresses: Default::default(),
        manage_link_local: true,
        latency_primary_family: Default::default(),
        bandwidth_mbps: 100,
        dynamic_bandwidth: false,
        left_mtu: vpsman_common::default_tunnel_mtu(TunnelKind::Gre),
        right_mtu: vpsman_common::default_tunnel_mtu(TunnelKind::Gre),
        ospf: None,
    })
    .unwrap();
    let command = vpsman_common::RuntimeTunnelCommand {
        argv: vec!["/opt/routing-adapter".to_string()],
        max_timeout_secs: 10,
        max_output_bytes: 4096,
    };
    let adapter = vpsman_common::RoutingCostAdapterCommands {
        source: vpsman_common::RoutingCostCommandSource::PlanOverride,
        definition_id: Uuid::new_v4().to_string(),
        definition_name: "routing-adapter".to_string(),
        definition_hash: "a".repeat(64),
        status: command.clone(),
        update: command,
    };
    if apply {
        JobCommand::NetworkRoutingApply {
            plan_id: Uuid::new_v4().to_string(),
            plan: Box::new(plan),
            side: vpsman_common::TunnelEndpointSide::Left,
            adapter,
            expected_current_cost: Some(100),
            desired_cost: 90,
        }
    } else {
        JobCommand::NetworkRoutingStatus {
            plan_id: Uuid::new_v4().to_string(),
            plan: Box::new(plan),
            side: vpsman_common::TunnelEndpointSide::Left,
            adapter,
        }
    }
}

fn skipped_client_ids(skipped: &[CapabilitySkip]) -> Vec<&str> {
    skipped.iter().map(|skip| skip.client_id.as_str()).collect()
}

fn test_agent(id: &str, capabilities: AgentCapabilitySnapshot) -> AgentView {
    AgentView {
        id: id.to_string(),
        display_name: id.to_string(),
        status: "online".to_string(),
        tags: Vec::new(),
        registration_ip: None,
        last_ip: None,
        last_seen_at: None,
        arch: Some("x86_64".to_string()),
        agent_version: None,
        internal_build_number: 1,
        process_incarnation_id: None,
        stale_since: None,
        stale_reason: None,
        capabilities,
    }
}

fn process_start_with_limits() -> JobCommand {
    JobCommand::ProcessStart {
        name: "worker".to_string(),
        argv: vec!["/bin/sleep".to_string(), "60".to_string()],
        cwd: None,
        env: Default::default(),
        policy: ProcessRunPolicy::default(),
        limits: ProcessResourceLimits {
            memory_max_bytes: Some(128 * 1024 * 1024),
            pids_max: Some(32),
            open_files_max: Some(256),
            cpu_shares: Some(1024),
            no_new_privileges: true,
        },
    }
}

fn restore_rollback_command() -> JobCommand {
    JobCommand::RestoreRollback {
        source_restore_job_id: Uuid::new_v4(),
        restored_files: vec![vpsman_common::RestoreRollbackFile {
            archive_path: "/etc/hostname".to_string(),
            destination_path: "/restore/etc/hostname".to_string(),
            rollback_path: Some("/restore/etc/.vpsman-restore-hostname.bak".to_string()),
            restored_size_bytes: 8,
            restored_sha256_hex: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
                .to_string(),
        }],
    }
}
