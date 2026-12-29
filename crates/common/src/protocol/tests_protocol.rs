use std::collections::BTreeSet;

use super::{
    agent_update_release_statuses, backup_request_statuses, canonical_db_privilege_intent,
    canonical_schedule_privilege_intent, file_transfer_command_types, file_transfer_session_events,
    file_transfer_session_status, file_transfer_session_statuses,
    fleet_alert_notification_delivery_process_statuses, fleet_alert_notification_delivery_statuses,
    is_file_transfer_command_type, is_file_transfer_session_event,
    is_fleet_alert_notification_delivery_process_status,
    is_fleet_alert_notification_delivery_status, is_server_job_status, is_server_job_type,
    is_terminal_command_type, is_terminal_session_event, is_topology_edge_health_status,
    is_topology_neighbor_state, is_topology_node_status, is_topology_observation_state,
    is_topology_probe_state, is_topology_runtime_state, is_webhook_rule_delivery_history_status,
    is_webhook_rule_delivery_process_status, is_webhook_rule_delivery_status,
    job_command_confirmation_required_by_operation_type,
    job_command_requires_confirmation_by_operation_type, job_command_safety_by_operation_type,
    job_command_type_by_operation_type, job_command_type_label_from_operation_type,
    job_command_type_labels, job_command_variant_names, job_status_class_by_status,
    job_status_classes, job_statuses, job_target_status_class_by_status, job_target_status_classes,
    job_target_statuses, migration_link_statuses, parse_build_number, restore_plan_statuses,
    schedule_privilege_intent_fields, server_job_statuses, server_job_types,
    terminal_command_types, terminal_session_events, terminal_session_state,
    terminal_session_states, terminal_session_statuses, topology_edge_health_statuses,
    topology_neighbor_states, topology_node_statuses, topology_observation_states,
    topology_probe_states, topology_runtime_states, webhook_rule_delivery_history_statuses,
    webhook_rule_delivery_process_statuses, webhook_rule_delivery_statuses, AgentHello,
    AgentRuntimeConfigReloadRequest, AgentUpdateReleaseStatus, BackupRequestStatus, JobCommand,
    JobStatus, JobStatusClass, JobTargetStatus, JobTargetStatusClass, MigrationLinkStatus,
    RestorePlanStatus, SchedulePrivilegeIntentInput, ServerHello, JOB_COMMAND_SAFETY_EXCLUSIVE,
    JOB_COMMAND_SAFETY_EXEC, JOB_COMMAND_SAFETY_READ, JOB_COMMAND_SAFETY_WRITE, JOB_STATUS_CLASSES,
    JOB_STATUS_PARTIAL_SUCCESS, JOB_STATUS_SKIPPED, JOB_TARGET_STATUS_CLASSES,
    TARGET_STATUS_SKIPPED,
};

#[test]
fn parses_positive_build_numbers_with_default_fallback() {
    assert_eq!(parse_build_number(Some("42")), 42);
    assert_eq!(parse_build_number(Some(" 7 ")), 7);
    assert_eq!(parse_build_number(Some("0")), 1);
    assert_eq!(parse_build_number(Some("not-a-number")), 1);
    assert_eq!(parse_build_number(None), 1);
}

#[test]
fn server_hello_carries_server_version_and_build_number() {
    let hello = ServerHello {
        server_id: "gateway-a".to_string(),
        server_version: "0.1.0".to_string(),
        server_build_number: 1001,
        accepted: true,
        message: "accepted".to_string(),
        telemetry_interval_secs: 15,
    };

    let encoded = serde_json::to_value(&hello).unwrap();
    assert_eq!(encoded["server_version"], "0.1.0");
    assert_eq!(encoded["server_build_number"], 1001);
}

#[test]
fn runtime_reload_request_defaults_to_no_sync() {
    let request: AgentRuntimeConfigReloadRequest = serde_json::from_value(serde_json::json!({
        "client_id": "edge-a",
        "current_content_hash": "ab",
        "reason": "agent-reconnect"
    }))
    .unwrap();

    assert!(!request.requires_authoritative_sync);
    assert!(request.reconcile_resources.is_empty());
}

#[test]
fn runtime_reload_scope_uses_the_explicit_resource_set() {
    let request: AgentRuntimeConfigReloadRequest = serde_json::from_value(serde_json::json!({
        "client_id": "edge-a",
        "current_content_hash": "ab",
        "reason": "reconnect",
        "reconcile_resources": ["runtime_tunnels", "port_forwarding"]
    }))
    .unwrap();
    let scope = super::RuntimeConfigReconcileScope::from_reload_request(&request);

    assert!(scope.includes(super::RuntimeConfigReconcileResource::RuntimeTunnels));
    assert!(scope.includes(super::RuntimeConfigReconcileResource::PortForwarding));
    assert!(!scope.authoritative);
}

#[test]
fn dispatch_fence_batch_protocol_preserves_request_and_result_order() {
    let first_token = uuid::Uuid::new_v4();
    let second_token = uuid::Uuid::new_v4();
    let gateway_epoch = uuid::Uuid::new_v4();
    let request = super::GatewayClientDispatchFencePrepareBatchRequest {
        items: vec![
            super::GatewayClientDispatchFencePrepare {
                client_id: "client-b".to_string(),
                token: first_token,
                gateway_epoch,
                generation: 1,
                renewal: false,
                lease_secs: 60,
                purpose: super::GatewayClientDispatchFencePurpose::Suspension,
            },
            super::GatewayClientDispatchFencePrepare {
                client_id: "client-a".to_string(),
                token: second_token,
                gateway_epoch,
                generation: 2,
                renewal: false,
                lease_secs: 60,
                purpose: super::GatewayClientDispatchFencePurpose::Deletion,
            },
        ],
    };
    let encoded = serde_json::to_value(request).unwrap();
    assert_eq!(encoded["items"][0]["client_id"], "client-b");
    assert_eq!(encoded["items"][1]["client_id"], "client-a");
    assert_eq!(encoded["items"][0]["token"], first_token.to_string());
    assert_eq!(encoded["items"][1]["token"], second_token.to_string());

    let decoded: super::GatewayClientDispatchFenceBatchResult =
        serde_json::from_value(serde_json::json!({
            "results": [
                {
                    "client_id": "client-b",
                    "accepted": false,
                    "fenced": true,
                    "message": "dispatch_fence_conflict"
                },
                {
                    "client_id": "client-a",
                    "accepted": true,
                    "fenced": true,
                    "ownership_continuous": true,
                    "message": "dispatch_fence_prepared"
                }
            ]
        }))
        .unwrap();
    assert_eq!(decoded.results[0].client_id, "client-b");
    assert_eq!(decoded.results[1].client_id, "client-a");
    assert!(!decoded.results[0].ownership_continuous);
    assert!(decoded.results[1].ownership_continuous);
}

#[test]
fn lifecycle_batch_protocol_preserves_target_order() {
    let disconnect = super::GatewaySessionDisconnectBatchRequest {
        items: vec![
            super::GatewaySessionDisconnect {
                client_id: "client-b".to_string(),
                reason: "vps_deleted".to_string(),
                required_dispatch_fence_owner: None,
            },
            super::GatewaySessionDisconnect {
                client_id: "client-a".to_string(),
                reason: "vps_deleted".to_string(),
                required_dispatch_fence_owner: None,
            },
        ],
    };
    let encoded = serde_json::to_value(disconnect).unwrap();
    assert_eq!(encoded["items"][0]["client_id"], "client-b");
    assert_eq!(encoded["items"][1]["client_id"], "client-a");

    let result: super::GatewaySessionDisconnectBatchResult =
        serde_json::from_value(serde_json::json!({
            "results": [
                {
                    "client_id": "client-b",
                    "accepted": true,
                    "disconnected": true,
                    "message": "disconnect_requested"
                },
                {
                    "client_id": "client-a",
                    "accepted": true,
                    "disconnected": false,
                    "message": "agent_not_online"
                }
            ]
        }))
        .unwrap();
    assert_eq!(result.results[0].client_id, "client-b");
    assert_eq!(result.results[1].client_id, "client-a");

    let privilege = super::GatewayPrivilegeVerificationBatchRequest {
        items: vec![super::GatewayPrivilegeVerificationBatchItem {
            request_id: "schedule:00000000-0000-0000-0000-000000000001".to_string(),
            verification: super::GatewayPrivilegeVerification {
                intent: "opaque-intent".to_string(),
                assertion: super::PrivilegeAssertion {
                    nonce_hex: "00".repeat(16),
                    issued_unix: 1,
                    expires_unix: 2,
                    assertion_hex: "00".repeat(32),
                },
            },
        }],
    };
    let encoded = serde_json::to_value(privilege).unwrap();
    assert_eq!(
        encoded["items"][0]["request_id"],
        "schedule:00000000-0000-0000-0000-000000000001"
    );
    assert!(encoded["items"][0].get("client_id").is_none());
}

#[test]
fn tunnel_deletion_reason_covers_runtime_tunnel_reconciliation() {
    let scope = super::runtime_config_reconcile_scope_from_reason("tunnel_plan_deleted");

    assert!(scope.includes(super::RuntimeConfigReconcileResource::RuntimeTunnels));
    assert!(!scope.authoritative);
}

#[test]
fn hello_payloads_require_build_identity_and_accept_optional_capabilities() {
    let process_incarnation_id = uuid::Uuid::new_v4();
    let missing_agent_build = serde_json::json!({
        "client_id": "edge-a",
        "process_incarnation_id": process_incarnation_id,
        "agent_version": "0.5.0",
        "os_release": "Linux",
        "arch": "x86_64"
    });
    assert!(serde_json::from_value::<AgentHello>(missing_agent_build).is_err());

    let current_agent = serde_json::json!({
        "client_id": "edge-a",
        "process_incarnation_id": process_incarnation_id,
        "agent_version": "0.5.0",
        "internal_build_number": 2000,
        "os_release": "Linux",
        "arch": "x86_64",
        "cpu_model": "Example CPU",
        "kernel_release": "6.12.0",
        "virtualization": "kvm",
        "capabilities": {},
        "future_optional_capability": { "enabled": true }
    });
    let decoded_agent: AgentHello = serde_json::from_value(current_agent).unwrap();
    assert_eq!(decoded_agent.internal_build_number, 2000);
    assert_eq!(decoded_agent.cpu_model.as_deref(), Some("Example CPU"));
    assert_eq!(decoded_agent.kernel_release.as_deref(), Some("6.12.0"));
    assert_eq!(decoded_agent.virtualization.as_deref(), Some("kvm"));

    let missing_server_build = serde_json::json!({
        "server_id": "gateway-a",
        "server_version": "0.5.0",
        "accepted": true,
        "message": "accepted",
        "telemetry_interval_secs": 15
    });
    assert!(serde_json::from_value::<ServerHello>(missing_server_build).is_err());

    let mut future_server = serde_json::json!({
        "server_id": "gateway-a",
        "server_version": "0.5.0",
        "server_build_number": 3000,
        "accepted": true,
        "message": "accepted",
        "telemetry_interval_secs": 15
    });
    future_server["future_optional_policy"] = serde_json::json!("ignored");
    let decoded_server: ServerHello = serde_json::from_value(future_server).unwrap();
    assert!(decoded_server.accepted);
}

#[test]
fn command_frames_require_an_explicit_protocol_generation() {
    let request = serde_json::from_value::<super::JobRequest>(serde_json::json!({
        "job_id": uuid::Uuid::new_v4(),
        "command": {
            "type": "shell",
            "argv": ["/bin/true"],
            "pty": false
        },
        "max_timeout_secs": 30
    }));

    assert!(request.is_err());

    let resume = serde_json::from_value::<super::CommandResume>(serde_json::json!({
        "job_id": uuid::Uuid::new_v4(),
        "payload_hash": "sha256:example",
        "next_output_seq": 4
    }));
    assert!(resume.is_err());

    let dispatch_result =
        serde_json::from_value::<super::GatewayCommandDispatchResult>(serde_json::json!({
            "client_id": "edge-a",
            "job_id": uuid::Uuid::new_v4(),
            "accepted": false,
            "message": "rejected",
            "outputs": []
        }));
    assert!(dispatch_result.is_err());
}

#[test]
fn update_commands_use_the_frozen_dispatch_protocol() {
    let command = JobCommand::AgentUpdateCheck {
        version_url: Some("https://updates.example/version.json".to_string()),
        activate: false,
        restart_agent: false,
    };

    assert_eq!(
        super::job_command_dispatch_protocol_version(&command),
        super::MIN_COMMAND_PROTOCOL_VERSION
    );
}

#[test]
fn agent_lifecycle_commands_use_the_new_exclusive_confirmed_protocol() {
    for (command, operation_type) in [
        (JobCommand::AgentStop, "agent_stop"),
        (JobCommand::AgentRestart, "agent_restart"),
    ] {
        assert_eq!(
            super::job_command_protocol_version(&command),
            super::AGENT_LIFECYCLE_COMMAND_PROTOCOL_VERSION
        );
        assert_eq!(
            super::job_command_dispatch_protocol_version(&command),
            super::AGENT_LIFECYCLE_COMMAND_PROTOCOL_VERSION
        );
        assert_eq!(
            super::job_command_min_supported_protocol_version(&command),
            super::AGENT_LIFECYCLE_COMMAND_PROTOCOL_VERSION
        );
        assert_eq!(super::job_command_operation_type(&command), operation_type);
        assert_eq!(
            super::job_command_safety(&command),
            super::JobCommandSafety::Exclusive
        );
        assert!(super::job_command_requires_confirmation(&command));
        assert_eq!(
            serde_json::to_value(&command).unwrap(),
            serde_json::json!({ "type": operation_type })
        );
    }
}

#[test]
fn network_interfaces_read_uses_its_original_dispatch_protocol() {
    let command = JobCommand::NetworkInterfaces;
    assert_eq!(
        super::job_command_dispatch_protocol_version(&command),
        super::MIN_COMMAND_PROTOCOL_VERSION
    );
    assert!(
        super::job_command_protocol_version(&command)
            > super::job_command_dispatch_protocol_version(&command)
    );
}

#[test]
fn best_effort_vnstat_import_requires_a_compatible_collector() {
    for interfaces in [vec![], vec!["eth0".into()], vec!["e*".into()]] {
        let command = JobCommand::NetworkTrafficImportVnstat {
            interfaces,
            start_unix: 60,
        };
        assert_eq!(super::job_command_dispatch_protocol_version(&command), 10);
        assert_eq!(
            super::job_command_min_supported_protocol_version(&command),
            10
        );
    }
    for valid in ["eth0", "ens3", "eth0:1", "e*", "*", "br-*"] {
        assert!(
            super::valid_network_traffic_import_selector(valid),
            "{valid}"
        );
    }
    for invalid in ["", "e**", "*e", "e*h", "eth 0", "../eth0", "e?"] {
        assert!(
            !super::valid_network_traffic_import_selector(invalid),
            "{invalid}"
        );
    }
    assert!(!super::valid_network_traffic_import_selector(
        &"e".repeat(65)
    ));
}

#[test]
fn runtime_config_commands_require_the_current_dispatch_protocol() {
    let config_read = JobCommand::ConfigRead;
    assert_eq!(
        super::job_command_dispatch_protocol_version(&config_read),
        super::CONFIG_COMMAND_PROTOCOL_VERSION
    );
    assert_eq!(
        super::job_command_min_supported_protocol_version(&config_read),
        super::CONFIG_COMMAND_PROTOCOL_VERSION
    );

    let command = JobCommand::RuntimeConfigSync {
        desired_version: 2,
        reason: "protocol-dispatch-test".to_string(),
        config: Box::default(),
    };

    assert_eq!(
        super::job_command_dispatch_protocol_version(&command),
        super::CONFIG_COMMAND_PROTOCOL_VERSION
    );
    assert_eq!(super::CONFIG_COMMAND_PROTOCOL_VERSION, 3);
    assert_eq!(
        super::job_command_min_supported_protocol_version(&command),
        3
    );
}

#[test]
fn fou_defaults_and_explicit_types_require_typed_protocol_support() {
    let input: crate::TunnelPlanInput = serde_json::from_value(serde_json::json!({
        "name":"fou-protocol", "interface_name":"tun-fou", "kind":"fou",
        "left_client_id":"left", "right_client_id":"right",
        "left_remote_underlay":"192.0.2.1", "right_remote_underlay":"192.0.2.2",
        "address_pool_cidr":"", "bandwidth_mbps":100,
        "ipv4_tunnel":{"left":"10.0.0.0","right":"10.0.0.1","prefix_len":31},
        "left_mtu":1468,"right_mtu":1468
    }))
    .unwrap();
    let baseline = crate::plan_tunnel(&input).unwrap();
    // No serialized FOU object still means GRE, so the default needs the gate too.
    assert!(serde_json::to_value(&baseline)
        .unwrap()
        .get("runtime_control")
        .is_none());
    for (plan_kind, kind) in crate::RuntimeTunnelFouKind::ALL
        .into_iter()
        .map(|kind| (crate::TunnelKind::Fou, kind))
        .chain(std::iter::once((
            crate::TunnelKind::Gre6,
            crate::RuntimeTunnelFouKind::Gre,
        )))
    {
        let mut plan = baseline.clone();
        plan.kind = plan_kind;
        plan.runtime_control.fou.tunnel_kind = kind;
        let gre6 =
            plan_kind == crate::TunnelKind::Gre6 || kind == crate::RuntimeTunnelFouKind::Gre6;
        if kind == crate::RuntimeTunnelFouKind::Sit {
            plan.ipv4_tunnel = None;
            plan.ipv6_tunnel = Some(crate::TunnelAddressPair {
                left: "fd00::".into(),
                right: "fd00::1".into(),
                prefix_len: 127,
            });
            plan.left_tunnel_address = "fd00::".into();
            plan.right_tunnel_address = "fd00::1".into();
            plan.tunnel_prefix_len = 127;
            plan.latency_primary_family = crate::TunnelAddressFamily::Ipv6;
        }
        let status = JobCommand::NetworkStatus {
            plan_id: uuid::Uuid::from_u128(1).to_string(),
            plan: Box::new(plan.clone()),
            side: crate::TunnelEndpointSide::Left,
            runtime_adapter: None,
        };
        let mut config = crate::AgentRuntimeConfig::default();
        config.network.runtime_status_telemetry_plans.push(
            crate::AgentRuntimeStatusTelemetryPlan {
                plan_id: Some(uuid::Uuid::from_u128(1).to_string()),
                topology_identity_hash: String::new(),
                runtime_evidence_identity_hash: String::new(),
                endpoint_side: crate::TunnelEndpointSide::Left,
                plan,
                builtin_credentials: None,
                runtime_adapter: None,
                latency_monitoring_enabled: true,
            },
        );
        let sync = JobCommand::RuntimeConfigSync {
            desired_version: 1,
            reason: "fou-test".into(),
            config: Box::new(config),
        };
        let status_version = if gre6 {
            super::GRE6_TUNNEL_PROTOCOL_VERSION
        } else {
            super::FOU_TUNNEL_KIND_PROTOCOL_VERSION
        };
        let sync_version = if gre6 {
            super::GRE6_TUNNEL_PROTOCOL_VERSION
        } else if kind == crate::RuntimeTunnelFouKind::Sit {
            super::FOU_TUNNEL_KIND_PROTOCOL_VERSION
        } else {
            super::INDEPENDENT_LINK_LOCAL_PROTOCOL_VERSION
        };
        for (command, expected) in [(status, status_version), (sync, sync_version)] {
            assert_eq!(super::job_command_protocol_version(&command), expected);
            assert_eq!(
                super::job_command_dispatch_protocol_version(&command),
                expected
            );
            assert_eq!(
                super::job_command_min_supported_protocol_version(&command),
                expected
            );
            assert!(super::job_command_min_supported_protocol_version(&command) > 6);
        }
    }
    assert_eq!(
        super::job_command_min_supported_protocol_version(&JobCommand::ConfigRead),
        3
    );
}

#[test]
fn port_forward_pools_require_protocol_twelve_without_raising_legacy_syncs() {
    let mut config = crate::AgentRuntimeConfig::default();
    for schema in [1, 2, 3] {
        config.network.port_forwarding.schema_version = schema;
        let command = JobCommand::RuntimeConfigSync {
            desired_version: 1,
            reason: "pool-protocol".into(),
            config: Box::new(config.clone()),
        };
        let expected = if schema == 3 { 12 } else { 3 };
        assert_eq!(
            super::job_command_dispatch_protocol_version(&command),
            expected
        );
        assert_eq!(
            super::job_command_min_supported_protocol_version(&command),
            expected
        );
    }
}

#[test]
fn directional_ospf_commands_require_updated_agents_but_preserve_legacy_replay_bytes() {
    let legacy_plan = serde_json::json!({
        "name":"ospf-protocol", "interface_name":"tun-ospf", "kind":"gre",
        "left_client_id":"left", "right_client_id":"right",
        "left_remote_underlay":"192.0.2.1",
        "right_remote_underlay":"192.0.2.2",
        "left_tunnel_address":"10.0.0.0", "right_tunnel_address":"10.0.0.1",
        "tunnel_prefix_len":31, "latency_primary_family":"ipv4", "bandwidth_mbps":100,
        "left_mtu":1476,"right_mtu":1476,
        "ospf":{"mode":"reviewed", "planned_latency_ms":20.0,"planned_packet_loss_ratio":0.0,
            "preference":1.0,"policy":{"latency_weight":1.0,"loss_weight":400.0,
                "bandwidth_weight":10.0,"preference_bias":1.0,"min_cost":5,"max_cost":65535},
            "min_cost_delta":5,"healthy_windows":2},
        "recommended_ospf_cost":30,"conflicts":[]
    });
    let legacy: crate::TunnelPlan = serde_json::from_value(legacy_plan.clone()).unwrap();
    assert!(!legacy.ospf.as_ref().unwrap().has_directional_cost_fields());
    assert_eq!(serde_json::to_value(&legacy).unwrap(), legacy_plan);
    // This is the exact pre-upgrade typed encoding, including f64 spelling and
    // field order; it is covered by already accepted command payload hashes.
    assert_eq!(
        serde_json::to_string(legacy.ospf.as_ref().unwrap()).unwrap(),
        r#"{"mode":"reviewed","planned_latency_ms":20.0,"planned_packet_loss_ratio":0.0,"preference":1.0,"policy":{"latency_weight":1.0,"loss_weight":400.0,"bandwidth_weight":10.0,"preference_bias":1.0,"min_cost":5,"max_cost":65535},"min_cost_delta":5,"healthy_windows":2}"#
    );
    let mut edited_legacy = legacy.ospf.as_ref().unwrap().clone();
    edited_legacy.left_cost_offset = 1.0;
    assert!(edited_legacy.has_directional_cost_fields());
    assert_eq!(
        serde_json::to_value(&edited_legacy).unwrap()["left_cost_offset"],
        1.0
    );
    let legacy_status = JobCommand::NetworkStatus {
        plan_id: uuid::Uuid::from_u128(1).to_string(),
        plan: Box::new(legacy.clone()),
        side: crate::TunnelEndpointSide::Left,
        runtime_adapter: None,
    };
    assert_eq!(
        super::job_command_protocol_version(&legacy_status),
        super::NETWORK_COMMAND_PROTOCOL_VERSION
    );
    // A saved legacy command has the original ordered plan/config encoding.
    // Compare exact bytes rather than only JSON equality (the ledger hashes bytes).
    let serialized = serde_json::to_string(&legacy_status).unwrap();
    let frozen: JobCommand = serde_json::from_str(&serialized).unwrap();
    assert_eq!(serde_json::to_string(&frozen).unwrap(), serialized);
    assert!(!serialized.contains("cost_floor"));
    assert!(!serialized.contains("cost_multiplier"));

    let mut current = legacy;
    current.ospf.as_mut().unwrap().legacy_cost_wire = false;
    let status = JobCommand::NetworkStatus {
        plan_id: uuid::Uuid::from_u128(1).to_string(),
        plan: Box::new(current.clone()),
        side: crate::TunnelEndpointSide::Left,
        runtime_adapter: None,
    };
    let mut config = crate::AgentRuntimeConfig::default();
    config
        .network
        .runtime_status_telemetry_plans
        .push(crate::AgentRuntimeStatusTelemetryPlan {
            plan_id: Some(uuid::Uuid::from_u128(1).to_string()),
            topology_identity_hash: String::new(),
            runtime_evidence_identity_hash: String::new(),
            endpoint_side: crate::TunnelEndpointSide::Left,
            plan: current,
            builtin_credentials: None,
            runtime_adapter: None,
            latency_monitoring_enabled: true,
        });
    let sync = JobCommand::RuntimeConfigSync {
        desired_version: 1,
        reason: "ospf-test".into(),
        config: Box::new(config),
    };
    for command in [status, sync] {
        assert_eq!(
            super::job_command_protocol_version(&command),
            super::OSPF_DIRECTIONAL_COST_PROTOCOL_VERSION
        );
        assert_eq!(
            super::job_command_dispatch_protocol_version(&command),
            super::OSPF_DIRECTIONAL_COST_PROTOCOL_VERSION
        );
        assert_eq!(
            super::job_command_min_supported_protocol_version(&command),
            super::OSPF_DIRECTIONAL_COST_PROTOCOL_VERSION
        );
    }
}

#[test]
fn only_configs_and_commands_with_new_address_requirements_need_new_agent_support() {
    let input: crate::TunnelPlanInput = serde_json::from_value(serde_json::json!({
        "name": "protocol-address-test", "interface_name": "tun-test", "kind": "gre",
        "left_client_id": "left", "right_client_id": "right",
        "left_remote_underlay": "192.0.2.1", "right_remote_underlay": "192.0.2.2",
        "address_pool_cidr": "", "bandwidth_mbps": 100,
        "ipv4_tunnel": {"left": "10.0.0.0", "right": "10.0.0.1", "prefix_len": 31},
        "left_mtu": 1476, "right_mtu": 1476
    }))
    .unwrap();
    let baseline = crate::plan_tunnel(&input).unwrap();
    for (additional, primary_ipv6, manage, manager, expected) in [
        (
            false,
            false,
            true,
            crate::RuntimeTunnelManager::AgentBuiltin,
            super::INDEPENDENT_LINK_LOCAL_PROTOCOL_VERSION,
        ),
        (
            true,
            false,
            false,
            crate::RuntimeTunnelManager::AgentBuiltin,
            super::TUNNEL_ADDRESS_MANAGEMENT_PROTOCOL_VERSION,
        ),
        (
            false,
            true,
            true,
            crate::RuntimeTunnelManager::AgentBuiltin,
            super::TUNNEL_ADDRESS_MANAGEMENT_PROTOCOL_VERSION,
        ),
        (
            false,
            true,
            false,
            crate::RuntimeTunnelManager::AgentBuiltin,
            super::TUNNEL_ADDRESS_MANAGEMENT_PROTOCOL_VERSION,
        ),
        (
            true,
            true,
            true,
            crate::RuntimeTunnelManager::ExternalObserved,
            super::TUNNEL_ADDRESS_MANAGEMENT_PROTOCOL_VERSION,
        ),
        (
            true,
            true,
            true,
            crate::RuntimeTunnelManager::CustomAdapter,
            super::TUNNEL_ADDRESS_MANAGEMENT_PROTOCOL_VERSION,
        ),
        (
            false,
            true,
            true,
            crate::RuntimeTunnelManager::ExternalObserved,
            super::CONFIG_COMMAND_PROTOCOL_VERSION,
        ),
    ] {
        let mut plan = baseline.clone();
        if additional {
            plan.additional_addresses
                .right
                .ipv4
                .push("10.2.0.1/32".into());
        }
        if primary_ipv6 {
            plan.ipv6_tunnel = Some(crate::TunnelAddressPair {
                left: "fd00::".into(),
                right: "fd00::1".into(),
                prefix_len: 127,
            });
        }
        plan.manage_link_local = manage;
        plan.runtime_control.manager = manager;
        let mut config = crate::AgentRuntimeConfig::default();
        config.network.runtime_status_telemetry_plans.push(
            crate::AgentRuntimeStatusTelemetryPlan {
                plan_id: None,
                topology_identity_hash: String::new(),
                runtime_evidence_identity_hash: String::new(),
                endpoint_side: crate::TunnelEndpointSide::Left,
                plan: plan.clone(),
                builtin_credentials: None,
                runtime_adapter: None,
                latency_monitoring_enabled: true,
            },
        );
        let command = JobCommand::RuntimeConfigSync {
            desired_version: 1,
            reason: "address-test".into(),
            config: Box::new(config),
        };
        assert_eq!(super::job_command_protocol_version(&command), expected);
        assert_eq!(
            super::job_command_dispatch_protocol_version(&command),
            expected
        );
        assert_eq!(
            super::job_command_min_supported_protocol_version(&command),
            expected
        );
        let status = JobCommand::NetworkStatus {
            plan_id: "plan".into(),
            plan: Box::new(plan),
            side: crate::TunnelEndpointSide::Left,
            runtime_adapter: None,
        };
        let network_expected = if additional || !manage {
            super::TUNNEL_ADDRESS_MANAGEMENT_PROTOCOL_VERSION
        } else {
            super::NETWORK_COMMAND_PROTOCOL_VERSION
        };
        assert_eq!(
            super::job_command_min_supported_protocol_version(&status),
            network_expected
        );
        assert_eq!(
            super::job_command_dispatch_protocol_version(&status),
            network_expected
        );
    }
}

#[test]
fn independent_link_local_protocol_gate_is_endpoint_and_behavior_scoped() {
    use crate::{RuntimeTunnelManager, TunnelEndpointSide, TunnelKind};
    let input: crate::TunnelPlanInput = serde_json::from_value(serde_json::json!({
        "name":"link-local-gate", "interface_name":"tun-gate", "kind":"gre",
        "left_client_id":"left", "right_client_id":"right",
        "left_remote_underlay":"192.0.2.1", "right_remote_underlay":"192.0.2.2",
        "address_pool_cidr":"", "bandwidth_mbps":100,
        "ipv4_tunnel":{"left":"10.0.0.0","right":"10.0.0.1","prefix_len":31},
        "left_mtu":1476, "right_mtu":1476
    }))
    .unwrap();
    let baseline = crate::plan_tunnel(&input).unwrap();
    for kind in [TunnelKind::Gre, TunnelKind::Wireguard] {
        for left_ipv6 in [false, true] {
            for right_ipv6 in [false, true] {
                for side in [TunnelEndpointSide::Left, TunnelEndpointSide::Right] {
                    let mut plan = baseline.clone();
                    plan.kind = kind;
                    if left_ipv6 {
                        plan.additional_addresses.left.ipv6 = vec!["fd00::1/64".into()];
                    }
                    if right_ipv6 {
                        plan.additional_addresses.right.ipv6 = vec!["fd00::2/64".into()];
                    }
                    let local_ipv6 = match side {
                        TunnelEndpointSide::Left => left_ipv6,
                        TunnelEndpointSide::Right => right_ipv6,
                    };
                    for managed in [false, true] {
                        for manager in [
                            RuntimeTunnelManager::AgentBuiltin,
                            RuntimeTunnelManager::ExternalObserved,
                        ] {
                            plan.manage_link_local = managed;
                            plan.runtime_control.manager = manager;
                            let mut config = crate::AgentRuntimeConfig::default();
                            config.network.runtime_status_telemetry_plans.push(
                                crate::AgentRuntimeStatusTelemetryPlan {
                                    plan_id: Some(uuid::Uuid::from_u128(1).to_string()),
                                    topology_identity_hash: String::new(),
                                    runtime_evidence_identity_hash: String::new(),
                                    endpoint_side: side,
                                    plan: plan.clone(),
                                    builtin_credentials: None,
                                    runtime_adapter: None,
                                    latency_monitoring_enabled: true,
                                },
                            );
                            let changed = manager == RuntimeTunnelManager::AgentBuiltin
                                && managed
                                && (!local_ipv6
                                    || (kind == TunnelKind::Wireguard
                                        && (!left_ipv6 || !right_ipv6)));
                            let expected = if changed {
                                super::INDEPENDENT_LINK_LOCAL_PROTOCOL_VERSION
                            } else if left_ipv6 || right_ipv6 || !managed {
                                super::TUNNEL_ADDRESS_MANAGEMENT_PROTOCOL_VERSION
                            } else {
                                super::CONFIG_COMMAND_PROTOCOL_VERSION
                            };
                            assert_eq!(super::runtime_config_protocol_version(&config), expected);
                        }
                    }
                }
            }
        }
    }
}

#[test]
fn network_plan_operations_keep_the_current_dispatch_protocol() {
    let command = JobCommand::NetworkStatus {
        plan_id: "00000000-0000-0000-0000-000000000001".to_string(),
        plan: Box::new(crate::TunnelPlan {
            name: "protocol-dispatch-test".to_string(),
            interface_name: "vpsman-test".to_string(),
            kind: crate::TunnelKind::Gre,
            runtime_control: Default::default(),
            runtime_topology: Default::default(),
            left_client_id: "left".to_string(),
            right_client_id: "right".to_string(),
            left_remote_underlay: "192.0.2.10".to_string(),
            left_local_underlay: None,
            right_remote_underlay: "198.51.100.20".to_string(),
            right_local_underlay: None,
            left_tunnel_address: "10.0.0.0".to_string(),
            right_tunnel_address: "10.0.0.1".to_string(),
            tunnel_prefix_len: 31,
            ipv4_tunnel: None,
            ipv6_tunnel: None,
            additional_addresses: Default::default(),
            manage_link_local: true,
            latency_primary_family: Default::default(),
            bandwidth_mbps: 100,
            left_mtu: Some(1476),
            right_mtu: Some(1476),
            ospf: None,
            recommended_ospf_cost: None,
            left_recommended_ospf_cost: None,
            right_recommended_ospf_cost: None,
            conflicts: Vec::new(),
        }),
        side: crate::TunnelEndpointSide::Left,
        runtime_adapter: None,
    };

    assert_eq!(
        super::job_command_dispatch_protocol_version(&command),
        super::NETWORK_COMMAND_PROTOCOL_VERSION
    );
}

#[test]
fn update_command_wire_shape_rejects_unversioned_field_drift() {
    let command = serde_json::from_value::<JobCommand>(serde_json::json!({
        "type": "agent_update",
        "artifact_url": "https://updates.example/vpsman-agent",
        "sha256_hex": "ab".repeat(32),
        "future_optional_policy": "must-use-a-new-command-variant"
    }));

    assert!(command.is_err());
}

#[test]
fn job_status_model_is_total_and_strict() {
    let mut mapped_statuses = BTreeSet::new();
    let mut used_classes = BTreeSet::new();
    for (status, status_class) in job_status_class_by_status() {
        mapped_statuses.insert(*status);
        used_classes.insert(*status_class);
        let parsed_status = JobStatus::parse(status).expect("canonical job status parses");
        let parsed_class =
            JobStatusClass::parse(status_class).expect("canonical job status class parses");
        assert_eq!(parsed_status.as_str(), *status);
        assert_eq!(parsed_status.class(), parsed_class);
        assert_eq!(
            parsed_status.is_in_progress(),
            parsed_class.is_in_progress()
        );
        assert_eq!(parsed_status.is_terminal(), parsed_class.is_terminal());
        assert_eq!(
            parsed_status.is_success(),
            parsed_class.is_successful_outcome()
        );
        assert_eq!(
            parsed_status.is_unsuccessful_terminal(),
            parsed_class.is_unsuccessful_outcome()
        );
    }
    assert_eq!(
        mapped_statuses,
        job_statuses().iter().copied().collect::<BTreeSet<_>>()
    );
    assert_eq!(
        used_classes,
        job_status_classes()
            .iter()
            .copied()
            .collect::<BTreeSet<_>>()
    );
    assert_eq!(
        job_status_classes(),
        &JOB_STATUS_CLASSES,
        "generated helper must expose the canonical class array"
    );
    assert!(JobStatus::parse("not_canonical_job_status").is_none());
    assert_eq!(
        JobStatus::parse(JOB_STATUS_PARTIAL_SUCCESS)
            .unwrap()
            .class(),
        JobStatusClass::PartialSuccess
    );
    assert_eq!(
        JobStatus::parse(JOB_STATUS_SKIPPED).unwrap().class(),
        JobStatusClass::Skipped
    );
}

#[test]
fn target_status_model_is_total_and_strict() {
    let mut mapped_statuses = BTreeSet::new();
    let mut used_classes = BTreeSet::new();
    for (status, status_class) in job_target_status_class_by_status() {
        mapped_statuses.insert(*status);
        used_classes.insert(*status_class);
        let parsed_status = JobTargetStatus::parse(status).expect("canonical target status parses");
        let parsed_class = JobTargetStatusClass::parse(status_class)
            .expect("canonical target status class parses");
        assert_eq!(parsed_status.as_str(), *status);
        assert_eq!(parsed_status.class(), parsed_class);
        assert_eq!(parsed_status.is_active(), parsed_class.is_in_progress());
        assert_eq!(parsed_status.is_terminal(), parsed_class.is_terminal());
        assert_eq!(
            parsed_status.is_success(),
            parsed_class.is_successful_outcome()
        );
        assert_eq!(
            parsed_status.is_unsuccessful_terminal(),
            parsed_class.is_unsuccessful_outcome()
        );
    }
    assert_eq!(
        mapped_statuses,
        job_target_statuses()
            .iter()
            .copied()
            .collect::<BTreeSet<_>>()
    );
    assert_eq!(
        used_classes,
        job_target_status_classes()
            .iter()
            .copied()
            .collect::<BTreeSet<_>>()
    );
    assert_eq!(
        job_target_status_classes(),
        &JOB_TARGET_STATUS_CLASSES,
        "generated helper must expose the canonical target class array"
    );
    assert!(JobTargetStatus::parse("not_canonical_target_status").is_none());
    assert_eq!(
        JobTargetStatus::parse(TARGET_STATUS_SKIPPED)
            .unwrap()
            .class(),
        JobTargetStatusClass::Skipped
    );
}

#[test]
fn command_contracts_are_total_and_strict() {
    let operation_types = job_command_variant_names()
        .iter()
        .copied()
        .collect::<BTreeSet<_>>();
    let safety_keys = job_command_safety_by_operation_type()
        .iter()
        .map(|(operation_type, _)| *operation_type)
        .collect::<BTreeSet<_>>();
    let command_type_keys = job_command_type_by_operation_type()
        .iter()
        .map(|(operation_type, _)| *operation_type)
        .collect::<BTreeSet<_>>();
    let confirmation_keys = job_command_confirmation_required_by_operation_type()
        .iter()
        .map(|(operation_type, _)| *operation_type)
        .collect::<BTreeSet<_>>();
    assert_eq!(operation_types, safety_keys);
    assert_eq!(operation_types, command_type_keys);
    assert_eq!(operation_types, confirmation_keys);
    assert!(job_command_type_labels().contains(&"shell_pty"));
    assert_eq!(
        job_command_requires_confirmation_by_operation_type("shell"),
        Some(true)
    );
    assert_eq!(
        job_command_requires_confirmation_by_operation_type("file_transfer_download_start"),
        Some(false)
    );
    assert_eq!(
        job_command_requires_confirmation_by_operation_type("process_logs"),
        Some(false)
    );
    assert_eq!(
        job_command_requires_confirmation_by_operation_type("network_speed_test"),
        Some(true)
    );
    assert_eq!(
        job_command_requires_confirmation_by_operation_type("agent_stop"),
        Some(true)
    );
    assert_eq!(
        job_command_requires_confirmation_by_operation_type("agent_restart"),
        Some(true)
    );
    assert_eq!(
        job_command_type_label_from_operation_type("shell"),
        Some("shell_argv")
    );
    assert_eq!(
        job_command_safety_by_operation_type()
            .iter()
            .find(|(operation_type, _)| *operation_type == "backup")
            .map(|(_, safety)| *safety),
        Some(JOB_COMMAND_SAFETY_READ)
    );
    assert_eq!(
        job_command_safety_by_operation_type()
            .iter()
            .find(|(operation_type, _)| *operation_type == "network_status")
            .map(|(_, safety)| *safety),
        Some(JOB_COMMAND_SAFETY_READ)
    );
    assert_eq!(
        job_command_safety_by_operation_type()
            .iter()
            .find(|(operation_type, _)| *operation_type == "network_speed_test")
            .map(|(_, safety)| *safety),
        Some(JOB_COMMAND_SAFETY_EXEC)
    );
    assert_eq!(
        job_command_safety_by_operation_type()
            .iter()
            .find(|(operation_type, _)| *operation_type == "restore")
            .map(|(_, safety)| *safety),
        Some(JOB_COMMAND_SAFETY_WRITE)
    );
    assert_eq!(
        job_command_safety_by_operation_type()
            .iter()
            .find(|(operation_type, _)| *operation_type == "agent_update")
            .map(|(_, safety)| *safety),
        Some(JOB_COMMAND_SAFETY_EXCLUSIVE)
    );
    for operation_type in ["agent_stop", "agent_restart"] {
        assert_eq!(
            job_command_safety_by_operation_type()
                .iter()
                .find(|(candidate, _)| *candidate == operation_type)
                .map(|(_, safety)| *safety),
            Some(JOB_COMMAND_SAFETY_EXCLUSIVE)
        );
    }
}

#[test]
fn terminal_and_file_transfer_contracts_are_closed() {
    for command_type in terminal_command_types() {
        assert!(is_terminal_command_type(command_type));
    }
    for event in terminal_session_events() {
        assert!(is_terminal_session_event(event));
    }
    for command_type in file_transfer_command_types() {
        assert!(is_file_transfer_command_type(command_type));
    }
    for event in file_transfer_session_events() {
        assert!(is_file_transfer_session_event(event));
    }
    assert!(terminal_session_states().contains(&terminal_session_state(
        "terminal_open",
        "opened",
        false
    )));
    assert!(terminal_session_statuses().contains(&"idle_timeout"));
    assert_eq!(
        terminal_session_state("terminal_stream", "failed", true),
        "failed"
    );
    assert!(
        file_transfer_session_statuses().contains(&file_transfer_session_status(
            "file_transfer_download_chunk",
            true
        ))
    );
}

#[test]
fn topology_contracts_are_closed_and_separate_observation_from_probe_states() {
    for status in topology_node_statuses() {
        assert!(is_topology_node_status(status));
    }
    for status in topology_edge_health_statuses() {
        assert!(is_topology_edge_health_status(status));
    }
    for status in topology_neighbor_states() {
        assert!(is_topology_neighbor_state(status));
    }
    for status in topology_probe_states() {
        assert!(is_topology_probe_state(status));
    }
    for status in topology_runtime_states() {
        assert!(is_topology_runtime_state(status));
    }
    for status in topology_observation_states() {
        assert!(is_topology_observation_state(status));
    }
    assert!(is_topology_observation_state("recorded"));
    assert!(!is_topology_probe_state("recorded"));
}

#[test]
fn operator_queue_contracts_are_closed() {
    for job_type in server_job_types() {
        assert!(is_server_job_type(job_type));
    }
    for status in server_job_statuses() {
        assert!(is_server_job_status(status));
    }
    for status in fleet_alert_notification_delivery_statuses() {
        assert!(is_fleet_alert_notification_delivery_status(status));
    }
    for status in fleet_alert_notification_delivery_process_statuses() {
        assert!(is_fleet_alert_notification_delivery_process_status(status));
        assert!(is_fleet_alert_notification_delivery_status(status));
    }
    for status in webhook_rule_delivery_statuses() {
        assert!(is_webhook_rule_delivery_status(status));
    }
    for status in webhook_rule_delivery_history_statuses() {
        assert!(is_webhook_rule_delivery_history_status(status));
        assert!(is_webhook_rule_delivery_status(status));
    }
    for status in webhook_rule_delivery_process_statuses() {
        assert!(is_webhook_rule_delivery_process_status(status));
        assert!(is_webhook_rule_delivery_status(status));
    }
    assert!(is_webhook_rule_delivery_status("permanently_failed"));
    assert!(is_webhook_rule_delivery_history_status(
        "permanently_failed"
    ));
    assert!(!is_webhook_rule_delivery_process_status(
        "permanently_failed"
    ));
    assert!(!is_webhook_rule_delivery_history_status("matched_dry_run"));
    assert!(is_fleet_alert_notification_delivery_status(
        "matched_dry_run"
    ));
    assert!(!is_fleet_alert_notification_delivery_process_status(
        "matched_dry_run"
    ));
}

#[test]
fn domain_status_class_maps_are_total() {
    assert_status_class_map_total(
        terminal_session_states(),
        super::terminal_session_state_class_by_state(),
    );
    assert_status_class_map_total(
        terminal_session_statuses(),
        super::terminal_session_status_class_by_status(),
    );
    assert_status_class_map_total(
        file_transfer_session_statuses(),
        super::file_transfer_session_status_class_by_status(),
    );
    assert_status_class_map_total(
        backup_request_statuses(),
        super::backup_request_status_class_by_status(),
    );
    assert_status_class_map_total(
        restore_plan_statuses(),
        super::restore_plan_status_class_by_status(),
    );
    assert_status_class_map_total(
        migration_link_statuses(),
        super::migration_link_status_class_by_status(),
    );
    assert_status_class_map_total(
        super::agent_update_release_statuses(),
        super::agent_update_release_status_class_by_status(),
    );
    assert_status_class_map_total(
        server_job_statuses(),
        super::server_job_status_class_by_status(),
    );
    assert_status_class_map_total(
        fleet_alert_notification_delivery_statuses(),
        super::fleet_alert_notification_delivery_status_class_by_status(),
    );
    assert_status_class_map_total(
        fleet_alert_notification_delivery_process_statuses(),
        super::fleet_alert_notification_delivery_process_status_class_by_status(),
    );
    assert_status_class_map_total(
        webhook_rule_delivery_statuses(),
        super::webhook_rule_delivery_status_class_by_status(),
    );
    assert_status_class_map_total(
        webhook_rule_delivery_history_statuses(),
        super::webhook_rule_delivery_history_status_class_by_status(),
    );
    assert_status_class_map_total(
        webhook_rule_delivery_process_statuses(),
        super::webhook_rule_delivery_process_status_class_by_status(),
    );
    assert_status_class_map_total(
        topology_node_statuses(),
        super::topology_node_status_class_by_status(),
    );
    assert_status_class_map_total(
        topology_edge_health_statuses(),
        super::topology_edge_health_status_class_by_status(),
    );
    assert_status_class_map_total(
        topology_neighbor_states(),
        super::topology_neighbor_state_class_by_state(),
    );
    assert_status_class_map_total(
        topology_probe_states(),
        super::topology_probe_state_class_by_state(),
    );
    assert_status_class_map_total(
        topology_runtime_states(),
        super::topology_runtime_state_class_by_state(),
    );
    assert_status_class_map_total(
        topology_observation_states(),
        super::topology_observation_state_class_by_state(),
    );
}

fn assert_status_class_map_total(statuses: &[&str], status_class_by_status: &[(&str, &str)]) {
    let expected = statuses.iter().copied().collect::<BTreeSet<_>>();
    let actual = status_class_by_status
        .iter()
        .map(|(status, _)| *status)
        .collect::<BTreeSet<_>>();
    assert_eq!(expected, actual);
    for (_, status_class) in status_class_by_status {
        assert!(super::workflow_status_classes().contains(status_class));
    }
}

#[test]
fn finite_storage_status_contracts_parse() {
    for status in backup_request_statuses() {
        assert_eq!(
            BackupRequestStatus::from_storage(status).map(BackupRequestStatus::as_str),
            Some(*status)
        );
    }
    for status in restore_plan_statuses() {
        assert_eq!(
            RestorePlanStatus::from_storage(status).map(RestorePlanStatus::as_str),
            Some(*status)
        );
    }
    for status in migration_link_statuses() {
        assert_eq!(
            MigrationLinkStatus::from_storage(status).map(MigrationLinkStatus::as_str),
            Some(*status)
        );
    }
    for status in agent_update_release_statuses() {
        assert_eq!(
            AgentUpdateReleaseStatus::from_storage(status).map(AgentUpdateReleaseStatus::as_str),
            Some(*status)
        );
    }
    assert!(BackupRequestStatus::from_storage("old_backup_status").is_none());
}

#[test]
fn serializes_agent_update_with_canonical_name_and_rejects_legacy_alias() {
    let command = JobCommand::UpdateAgent {
        artifact_url: "https://updates.example/vpsman-agent".to_string(),
        sha256_hex: "ab".repeat(32),
    };
    let encoded = serde_json::to_value(&command).unwrap();
    assert_eq!(encoded["type"], "agent_update");

    let legacy = serde_json::json!({
        "type": "update_agent",
        "artifact_url": "https://updates.example/vpsman-agent",
        "sha256_hex": "ab".repeat(32),
    });
    assert!(serde_json::from_value::<JobCommand>(legacy).is_err());
}

#[test]
fn omits_false_agent_update_restart_flag_from_payload_hash_shape() {
    let command = JobCommand::AgentUpdateActivate {
        staged_sha256_hex: "ab".repeat(32),
        restart_agent: false,
    };
    let encoded = serde_json::to_value(&command).unwrap();
    assert_eq!(encoded["type"], "agent_update_activate");
    assert!(encoded.get("restart_agent").is_none());

    let restart = JobCommand::AgentUpdateActivate {
        staged_sha256_hex: "ab".repeat(32),
        restart_agent: true,
    };
    let encoded = serde_json::to_value(&restart).unwrap();
    assert_eq!(encoded["restart_agent"], true);
}

#[test]
fn db_privilege_intent_binds_optional_payload_hash() {
    let resolved_targets = vec!["client-b".to_string(), "client-a".to_string()];
    let intent = canonical_db_privilege_intent(
        "suite_config.update",
        "suite_config",
        None,
        &resolved_targets,
        true,
        Some("ab"),
    )
    .unwrap();

    assert_eq!(
        intent,
        r#"{"version":1,"action":"suite_config.update","target":"suite_config","selector_expression":null,"resolved_targets":["client-a","client-b"],"confirmed":true,"payload_hash":"ab"}"#
    );
}

#[test]
fn job_privilege_intent_preserves_long_timeout_values() {
    let resolved_targets = vec!["client-b".to_string(), "client-a".to_string()];
    let job_intent = super::canonical_job_privilege_intent(super::JobPrivilegeIntentInput {
        selector_expression: "tag:prod",
        command_type: "shell",
        operation_payload_hash: "ab",
        rollout_policy_hash: None,
        resolved_targets: &resolved_targets,
        max_timeout_secs: 7_200,
        force_unprivileged: false,
        privileged: true,
    })
    .unwrap();
    assert!(job_intent.contains(r#""max_timeout_secs":7200"#));
}

#[test]
fn job_privilege_intent_binds_rollout_policy_hash() {
    let resolved_targets = vec!["client-b".to_string(), "client-a".to_string()];
    let intent = super::canonical_job_privilege_intent(super::JobPrivilegeIntentInput {
        selector_expression: " tag:prod ",
        command_type: "shell_argv",
        operation_payload_hash: "ab",
        rollout_policy_hash: Some("cd"),
        resolved_targets: &resolved_targets,
        max_timeout_secs: 30,
        force_unprivileged: false,
        privileged: true,
    })
    .unwrap();

    assert_eq!(
        intent,
        r#"{"version":1,"action":"job.dispatch","selector_expression":"tag:prod","command_type":"shell_argv","operation_payload_hash":"ab","rollout_policy_hash":"cd","resolved_targets":["client-a","client-b"],"max_timeout_secs":30,"force_unprivileged":false,"privileged":true}"#
    );
}

#[test]
fn schedule_privilege_intent_fields_match_canonical_v3_payload() {
    let resolved_targets = vec!["client-b".to_string(), "client-a".to_string()];
    let build_intent = |max_failures, max_timeout_secs| {
        canonical_schedule_privilege_intent(SchedulePrivilegeIntentInput {
            action: "schedule.update",
            schedule_id: Some("schedule-a"),
            definition_revision: Some(7),
            name: " Alert handler ",
            command_type: "shell",
            operation_payload_hash: "ab",
            selector_expression: " tag:edge ",
            resolved_targets: &resolved_targets,
            trigger_kind: "event",
            run_on: "triggered_only",
            cron_expr: None,
            timezone: None,
            event_expression: Some(" alert.triggered "),
            enabled: true,
            catch_up_policy: None,
            catch_up_limit: None,
            retry_delay_secs: None,
            max_failures,
            max_timeout_secs,
            deferred_until: None,
            deleted: false,
        })
        .unwrap()
    };
    let intent = build_intent(3, None);
    for max_failures in [-1, 0, 100] {
        assert_eq!(
            build_intent(max_failures, None),
            intent.replace(
                "\"max_failures\":3,",
                &format!("\"max_failures\":{max_failures},")
            )
        );
    }
    assert_eq!(
        build_intent(3, Some(120)),
        intent.replace(
            "\"max_failures\":3,",
            "\"max_failures\":3,\"max_timeout_secs\":120,"
        )
    );

    assert_eq!(
        schedule_privilege_intent_fields(),
        &[
            "version",
            "action",
            "schedule_id",
            "definition_revision",
            "name",
            "command_type",
            "operation_payload_hash",
            "selector_expression",
            "resolved_targets",
            "trigger_kind",
            "run_on",
            "cron_expr",
            "timezone",
            "event_expression",
            "enabled",
            "catch_up_policy",
            "catch_up_limit",
            "retry_delay_secs",
            "max_failures",
            "max_timeout_secs",
            "deferred_until",
            "deleted",
        ]
    );
    assert_eq!(
        intent,
        r#"{"version":3,"action":"schedule.update","schedule_id":"schedule-a","definition_revision":7,"name":"Alert handler","command_type":"shell","operation_payload_hash":"ab","selector_expression":"tag:edge","resolved_targets":["client-a","client-b"],"trigger_kind":"event","run_on":"triggered_only","cron_expr":null,"timezone":null,"event_expression":"alert.triggered","enabled":true,"catch_up_policy":null,"catch_up_limit":null,"retry_delay_secs":null,"max_failures":3,"deferred_until":null,"deleted":false}"#
    );
}

#[test]
fn operator_db_payload_hash_uses_stable_non_secret_shape() {
    let scopes = vec!["jobs:write".to_string(), "fleet:read".to_string()];
    let payload_hash = super::operator_db_payload_hash(super::OperatorDbPayloadInput {
        action: "operator.update",
        target: "operator-id",
        username: None,
        role: Some("operator"),
        scopes: &scopes,
        session_refresh_ttl_secs: Some(86_400),
        status: None,
        admin_risk_acknowledged: false,
    })
    .unwrap();

    assert_eq!(payload_hash.len(), 64);
}

#[test]
fn agent_identity_payload_hash_normalizes_operator_input() {
    let tags = vec![" edge ".to_string(), "bgp".to_string(), "edge".to_string()];
    let hash = super::agent_identity_payload_hash(super::AgentIdentityPayloadInput {
        client_id: " v-16 ",
        public_key: &[0x11; 32],
        display_name: Some(" Edge 16 "),
        tags: &tags,
        replace_existing_key: false,
    });
    let normalized_tags = vec!["bgp".to_string(), "edge".to_string()];
    assert_eq!(
        hash,
        super::agent_identity_payload_hash(super::AgentIdentityPayloadInput {
            client_id: "v-16",
            public_key: &[0x11; 32],
            display_name: Some("Edge 16"),
            tags: &normalized_tags,
            replace_existing_key: false,
        })
    );
}

#[test]
fn rollback_budgets_the_encoded_file_list_and_rejects_duplicate_destinations() {
    use crate::{validate_rollback_manifest, RestoreRollbackFile, MAX_BACKUP_FILES};
    let mut files = (0..MAX_BACKUP_FILES)
        .map(|i| RestoreRollbackFile {
            archive_path: format!("/src/{i}"),
            destination_path: format!("/restored/{i}"),
            rollback_path: None,
            restored_size_bytes: 4,
            restored_sha256_hex: "a".repeat(64),
        })
        .collect::<Vec<_>>();
    validate_rollback_manifest(&files).unwrap();
    files[0].destination_path = "/restored/1".into();
    assert_eq!(
        validate_rollback_manifest(&files),
        Err("restore_rollback_duplicate_destination")
    );
    files[0].destination_path = "/restored/0".into();
    for file in &mut files {
        file.archive_path = format!("/{}", "文".repeat(128));
    }
    assert_eq!(
        validate_rollback_manifest(&files),
        Err("restore_rollback_manifest_too_large")
    );
}
