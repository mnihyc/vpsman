use axum::{
    extract::DefaultBodyLimit,
    http::{header::CONTENT_TYPE, Extensions, HeaderMap, StatusCode, Version},
    routing::{delete, get, patch, post, put},
    Json, Router,
};
use tower_http::{
    compression::{
        predicate::{Predicate, SizeAbove},
        CompressionLayer,
    },
    CompressionLevel,
};

use crate::{
    backup_upload_sessions::MAX_BACKUP_ARTIFACT_UPLOAD_CHUNK_BYTES,
    privilege::verify_privilege_unlock,
    routes_alerts::{
        bulk_mutate_fleet_alert_notification_channels, bulk_mutate_fleet_alert_policies,
        bulk_resolve_fleet_alerts, bulk_unset_vps_rules, bulk_update_fleet_alert_states,
        bulk_upsert_vps_rules, delete_fleet_alert_notification_channel, delete_fleet_alert_policy,
        dispatch_fleet_alert_notifications, dry_run_fleet_alert_policy, dry_run_vps_rules,
        export_fleet_alerts, get_effective_vps_rules, get_fleet_alert, get_fleet_alert_policy,
        get_traffic_accounting, list_fleet_alert_events, list_fleet_alert_history,
        list_fleet_alert_notification_channels, list_fleet_alert_notifications,
        list_fleet_alert_policies, list_fleet_alert_states, list_fleet_alerts, list_policy_alerts,
        list_traffic_accounting, list_vps_rules, process_fleet_alert_notifications,
        resolve_fleet_alert, search_fleet_alerts, sync_fleet_alert_events,
        update_fleet_alert_state, upsert_fleet_alert_notification_channel,
        upsert_fleet_alert_policy,
    },
    routes_auth::{
        bootstrap_operator, bootstrap_status, bulk_clear_operator_totps,
        bulk_revoke_operator_sessions, bulk_set_operator_statuses, clear_operator_totp,
        confirm_operator_totp, create_operator, current_operator, delete_operator,
        disable_operator, disable_operator_totp, enable_operator, list_operator_auth_events,
        list_operator_sessions, list_operators, login_operator, logout_operator_session,
        refresh_operator_session, reset_operator_password, revoke_operator_session,
        setup_operator_totp, update_operator, update_operator_preferences,
    },
    routes_backups::{
        abort_backup_artifact_upload_session, commit_backup_artifact_upload_session,
        create_backup_artifact_handoff, create_backup_artifact_upload_session,
        create_backup_policy, create_backup_request, download_backup_artifact, get_backup_record,
        list_backup_artifacts, list_backup_policies, list_backup_requests, prune_backup_policies,
        record_backup_artifact_metadata, update_backup_policy, upload_backup_artifact,
        upload_backup_artifact_session_chunk, MAX_BACKUP_ARTIFACT_UPLOAD_BODY_BYTES,
    },
    routes_command_templates::{
        delete_command_template, list_command_templates, search_command_templates,
        upsert_command_template,
    },
    routes_configuration_presets::{
        apply_configuration_source_override, clone_configuration_preset,
        create_configuration_preset, create_network_adapter_definition,
        delete_configuration_preset, delete_network_adapter_definition, effective_agent_config,
        get_network_adapter_usage, list_configuration_presets, list_configuration_sources,
        list_network_adapter_definitions, preview_configuration_preset,
        preview_configuration_source_override, preview_network_adapter_definition,
        update_configuration_preset, update_network_adapter_definition,
        update_network_adapter_metadata,
    },
    routes_dashboard::{dashboard_overview, selected_dashboard_overview},
    routes_file_transfers::{
        create_file_transfer_handoff, download_file_transfer_handoff,
        download_file_transfer_source_artifact, get_saved_file, list_file_transfer_sessions,
        list_file_transfer_source_artifacts, upload_file_transfer_source_artifact,
        MAX_FILE_TRANSFER_SOURCE_UPLOAD_BODY_BYTES,
    },
    routes_fleet_snapshot::fleet_snapshot,
    routes_history::{
        export_history, list_history_retention_policies, prune_history_retention,
        upsert_history_retention_policy,
    },
    routes_home_snapshot::home_snapshot,
    routes_host_management::{
        get_host_package_update_plan, get_host_process_inventory, get_host_service_inventory,
        get_host_storage_inventory, list_host_package_update_plans,
    },
    routes_ingest::{
        ingest_agent_hello, ingest_command_output, ingest_gateway_session_ended, ingest_telemetry,
        ingest_terminal_output, request_runtime_config_reload, validate_agent_identity,
        verify_agent_update_artifact,
    },
    routes_inventory::{
        assign_agent_tag, bulk_agent_suspensions, bulk_delete_agents, bulk_mutate_tags, create_tag,
        delete_agent, delete_runtime_config_patch_generator, delete_tag, fleet_summary,
        get_tag_order, list_agents, list_gateway_sessions, list_runtime_config_apply_states,
        list_runtime_config_patch_generators, list_tags, list_telemetry_network_rates,
        list_telemetry_rollups, list_telemetry_samples, list_telemetry_tunnels,
        render_runtime_config_patch_generator, resolve_bulk_targets, resolve_many_bulk_targets,
        suspend_agent, unsuspend_agent, update_agent_alias, update_tag_order,
        upsert_runtime_config_patch_generator,
    },
    routes_job_history::{
        compare_job_outputs, download_file_download_bundle, download_file_download_for_client,
        download_job_archive, download_job_output_archive, download_job_output_chunk,
        download_job_output_stream, download_job_target_statuses, get_audit_log, get_job,
        get_job_submitted_request, get_restore_undo_paths, list_audit_logs,
        list_exact_job_target_statuses, list_job_outputs, list_job_targets, list_jobs,
        list_network_observation_trends, list_network_observations,
        list_process_supervisor_inventory, selected_process_supervisor_inventory,
    },
    routes_job_rollouts::{
        get_job_rollout, list_job_rollouts, pause_job_rollout, resume_job_rollout,
    },
    routes_job_search::{
        approval_counts, backup_coverage, job_search_fields, job_search_values, linked_job_events,
        search_approvals, search_artifacts, search_backups, search_gateway_sessions, search_jobs,
        search_operator_sessions, search_restores, search_terminals, terminal_history,
        transfer_history,
    },
    routes_jobs::{
        approve_job_approval, cancel_job, create_job, create_job_approval,
        get_job_approval_submitted_request, list_job_approvals, reject_job_approval,
    },
    routes_key_lifecycle::{
        key_lifecycle_report, list_client_key_revocations, revoke_current_client_key,
        upsert_agent_identity,
    },
    routes_migrations::{create_migration_link, create_migration_run, list_migration_links},
    routes_monitoring::{
        bulk_ping_target_lifecycle, bulk_update_monitoring_share_targets, bulk_update_ping_targets,
        create_monitoring_share, create_ping_target, delete_ping_target, extend_monitoring_shares,
        get_client_monitoring, get_monitoring_share_url, get_ping_target, list_monitoring_cards,
        list_monitoring_shares, list_ping_targets, make_primary_ping_target,
        public_monitoring_share_bootstrap, public_monitoring_share_data, revoke_monitoring_shares,
        update_monitoring_share, update_ping_target, update_ping_target_display,
    },
    routes_network::{
        allocate_tunnel_endpoints, bulk_tunnel_plan_lifecycle, clear_tunnel_plan_evidence,
        create_tunnel_plan, delete_tunnel_plan, disable_tunnel_plan, enable_tunnel_plan,
        export_tunnel_plan, get_topology_graph, list_network_ospf_recommendations,
        list_network_ospf_update_plans, list_tunnel_plans, preview_tunnel_plan,
        refresh_tunnel_plan_ospf_status, rotate_tunnel_plan_credentials,
        update_tunnel_connection_assessment, update_tunnel_plan, update_tunnel_plan_ospf_cost,
    },
    routes_port_forwarding::{
        bulk_mutate_port_forward_rules, create_port_forward_rule, delete_port_forward_rule,
        disable_port_forward_rule, enable_port_forward_rule, forget_port_forward_rule,
        list_port_forward_rules, reapply_port_forward_rule, resolve_network_hostname,
        update_port_forward_rule,
    },
    routes_restores::{create_restore_plan, get_restore_plan, list_restore_plans},
    routes_runtime_config_workspace::{
        apply_bulk_runtime_config_overrides, apply_single_runtime_config_override,
        get_runtime_config_workspace, preview_bulk_runtime_config_overrides,
        preview_single_runtime_config_override, retry_runtime_config,
    },
    routes_schedules::{
        apply_schedule_now, bulk_update_schedule_targets, create_schedule, defer_schedule,
        delete_schedule, disable_schedule, enable_schedule, get_schedule, list_schedules,
        preview_event_schedule_template, update_schedule, update_schedule_targets,
    },
    routes_server_jobs::{
        cancel_server_job, create_artifact_cleanup_job, list_server_jobs, preview_artifact_cleanup,
    },
    routes_suite_config::{get_suite_config, update_suite_config, validate_suite_config},
    routes_system::system_dashboard,
    routes_terminal_sessions::{
        control_terminal_session, list_terminal_sessions, terminal_session_replay,
        terminal_ws_handler,
    },
    routes_update_releases::{
        create_agent_update_release, get_agent_update_release, latest_agent_update_release,
        list_agent_update_releases,
    },
    routes_webhook_rules::{
        bulk_mutate_webhook_rules, delete_webhook_rule, dispatch_webhook_rules,
        dry_run_webhook_rule, list_webhook_rule_deliveries, list_webhook_rules,
        process_webhook_rule_deliveries, rotate_webhook_delivery_history, upsert_webhook_rule,
    },
    routes_ws::ws_handler,
    state::AppState,
};
use vpsman_common::{MAX_CHUNKED_FILE_PUSH_BYTES, MAX_RUNTIME_CONFIG_PATCH_BYTES};

const JSON_BODY_OVERHEAD_BYTES: usize = 1024 * 1024;
pub(crate) const MAX_BACKUP_ARTIFACT_UPLOAD_CHUNK_BODY_BYTES: usize =
    base64_json_body_limit(MAX_BACKUP_ARTIFACT_UPLOAD_CHUNK_BYTES, 64 * 1024);
pub(crate) const MAX_JOB_CREATE_BODY_BYTES: usize =
    base64_json_body_limit(MAX_CHUNKED_FILE_PUSH_BYTES, JSON_BODY_OVERHEAD_BYTES);
// Runtime TOML is carried as a JSON string; escaping can double the HTTP body
// while the validated TOML payload remains capped at MAX_RUNTIME_CONFIG_PATCH_BYTES.
pub(crate) const MAX_RUNTIME_CONFIG_PATCH_BODY_BYTES: usize =
    (MAX_RUNTIME_CONFIG_PATCH_BYTES * 2) + JSON_BODY_OVERHEAD_BYTES;

const fn base64_json_body_limit(raw_payload_bytes: usize, json_overhead_bytes: usize) -> usize {
    (raw_payload_bytes.div_ceil(3) * 4) + json_overhead_bytes
}

/// Lists repeat their field names for every server and job and shrink to about
/// a tenth, most of it at the lowest level. Files and archives are sent as they
/// are, and so is what fits into one packet anyway.
fn compressed_json() -> CompressionLayer<impl Predicate> {
    let json = |_: StatusCode, _: Version, headers: &HeaderMap, _: &Extensions| {
        headers
            .get(CONTENT_TYPE)
            .is_some_and(|kind| kind.as_bytes().starts_with(b"application/json"))
    };
    CompressionLayer::new()
        .quality(CompressionLevel::Fastest)
        .compress_when(SizeAbove::new(1024).and(json))
}

pub(crate) fn build_router(state: AppState) -> Router {
    Router::new()
        .route("/health", get(health))
        .route("/api/v1/build-info", get(build_info))
        .route("/api/v1/auth/bootstrap-status", get(bootstrap_status))
        .route("/api/v1/auth/bootstrap", post(bootstrap_operator))
        .route("/api/v1/auth/login", post(login_operator))
        .route("/api/v1/auth/logout", post(logout_operator_session))
        .route("/api/v1/auth/refresh", post(refresh_operator_session))
        .route("/api/v1/auth/me", get(current_operator))
        .route(
            "/api/v1/auth/privilege/verify",
            post(verify_privilege_unlock),
        )
        .route("/api/v1/auth/preferences", put(update_operator_preferences))
        .route("/api/v1/auth/totp/setup", post(setup_operator_totp))
        .route("/api/v1/auth/totp/confirm", post(confirm_operator_totp))
        .route("/api/v1/auth/totp/disable", post(disable_operator_totp))
        .route(
            "/api/v1/operators",
            get(list_operators).post(create_operator),
        )
        .route(
            "/api/v1/operators/statuses",
            post(bulk_set_operator_statuses),
        )
        .route(
            "/api/v1/operators/totp-clears",
            post(bulk_clear_operator_totps),
        )
        .route("/api/v1/operators/{operator_id}", put(update_operator))
        .route(
            "/api/v1/operators/{operator_id}/disable",
            post(disable_operator),
        )
        .route(
            "/api/v1/operators/{operator_id}/enable",
            post(enable_operator),
        )
        .route(
            "/api/v1/operators/{operator_id}/delete",
            post(delete_operator),
        )
        .route(
            "/api/v1/operators/{operator_id}/password-reset",
            post(reset_operator_password),
        )
        .route(
            "/api/v1/operators/{operator_id}/totp-clear",
            post(clear_operator_totp),
        )
        .route(
            "/api/v1/operator-auth-events",
            get(list_operator_auth_events),
        )
        .route("/api/v1/operator-sessions", get(list_operator_sessions))
        .route(
            "/api/v1/operator-sessions/search",
            post(search_operator_sessions),
        )
        .route(
            "/api/v1/operator-sessions/revocations",
            post(bulk_revoke_operator_sessions),
        )
        .route(
            "/api/v1/operator-sessions/{session_id}/revoke",
            post(revoke_operator_session),
        )
        .route("/api/v1/agent-identities", post(upsert_agent_identity))
        .route(
            "/api/v1/client-key-revocations",
            get(list_client_key_revocations),
        )
        .route(
            "/api/v1/clients/{client_id}/key-revocations",
            post(revoke_current_client_key),
        )
        .route("/api/v1/key-lifecycle/report", get(key_lifecycle_report))
        .route(
            "/api/v1/admin/suite-config",
            get(get_suite_config).put(update_suite_config),
        )
        .route(
            "/api/v1/admin/suite-config/validate",
            post(validate_suite_config),
        )
        .route(
            "/api/v1/dashboard/overview",
            get(dashboard_overview).post(selected_dashboard_overview),
        )
        .route("/api/v1/home/snapshot", get(home_snapshot))
        .route("/api/v1/system/dashboard", get(system_dashboard))
        .route("/api/v1/fleet/summary", get(fleet_summary))
        .route("/api/v1/fleet/snapshot", get(fleet_snapshot))
        .route("/api/v1/fleet-alerts", get(list_fleet_alerts))
        .route("/api/v1/fleet-alerts/search", post(search_fleet_alerts))
        .route("/api/v1/fleet-alerts/{alert_id}", get(get_fleet_alert))
        .route(
            "/api/v1/fleet-alerts/resolve",
            post(bulk_resolve_fleet_alerts),
        )
        .route("/api/v1/fleet-alert-events", get(list_fleet_alert_events))
        .route(
            "/api/v1/fleet-alert-events/sync",
            post(sync_fleet_alert_events),
        )
        .route("/api/v1/fleet-alert-history", get(list_fleet_alert_history))
        .route(
            "/api/v1/fleet-alerts/{alert_id}/resolve",
            post(resolve_fleet_alert),
        )
        .route("/api/v1/fleet-alerts/export", get(export_fleet_alerts))
        .route(
            "/api/v1/fleet-alert-states",
            get(list_fleet_alert_states).post(update_fleet_alert_state),
        )
        .route(
            "/api/v1/fleet-alert-states/bulk",
            post(bulk_update_fleet_alert_states),
        )
        .route(
            "/api/v1/fleet-alert-policies",
            get(list_fleet_alert_policies).post(upsert_fleet_alert_policy),
        )
        .route(
            "/api/v1/fleet-alert-policies/dry-run",
            post(dry_run_fleet_alert_policy),
        )
        .route(
            "/api/v1/fleet-alert-policies/bulk-mutate",
            post(bulk_mutate_fleet_alert_policies),
        )
        .route(
            "/api/v1/fleet-alert-policies/{policy_id}",
            get(get_fleet_alert_policy)
                .put(upsert_fleet_alert_policy)
                .delete(delete_fleet_alert_policy),
        )
        .route(
            "/api/v1/fleet-alert-policies/{policy_id}/dry-run",
            post(dry_run_fleet_alert_policy),
        )
        .route("/api/v1/policy-alerts", get(list_policy_alerts))
        .route("/api/v1/vps-rules", get(list_vps_rules))
        .route(
            "/api/v1/vps-rules/effective/{client_id}",
            get(get_effective_vps_rules),
        )
        .route("/api/v1/vps-rules/dry-run", post(dry_run_vps_rules))
        .route("/api/v1/vps-rules/bulk-upsert", post(bulk_upsert_vps_rules))
        .route("/api/v1/vps-rules/bulk-unset", post(bulk_unset_vps_rules))
        .route("/api/v1/traffic-accounting", get(list_traffic_accounting))
        .route(
            "/api/v1/traffic-accounting/{client_id}",
            get(get_traffic_accounting),
        )
        .route(
            "/api/v1/fleet-alert-notification-channels",
            get(list_fleet_alert_notification_channels)
                .post(upsert_fleet_alert_notification_channel),
        )
        .route(
            "/api/v1/fleet-alert-notification-channels/{channel_id}",
            delete(delete_fleet_alert_notification_channel),
        )
        .route(
            "/api/v1/fleet-alert-notification-channels/bulk-mutate",
            post(bulk_mutate_fleet_alert_notification_channels),
        )
        .route(
            "/api/v1/fleet-alert-notifications",
            get(list_fleet_alert_notifications),
        )
        .route(
            "/api/v1/fleet-alert-notifications/dispatch",
            post(dispatch_fleet_alert_notifications),
        )
        .route(
            "/api/v1/fleet-alert-notifications/process",
            post(process_fleet_alert_notifications),
        )
        .route(
            "/api/v1/webhook-rules",
            get(list_webhook_rules).post(upsert_webhook_rule),
        )
        .route(
            "/api/v1/webhook-rules/{rule_id}",
            delete(delete_webhook_rule),
        )
        .route(
            "/api/v1/webhook-rules/bulk-mutate",
            post(bulk_mutate_webhook_rules),
        )
        .route("/api/v1/webhook-rules/dry-run", post(dry_run_webhook_rule))
        .route(
            "/api/v1/webhook-rules/dispatch",
            post(dispatch_webhook_rules),
        )
        .route(
            "/api/v1/webhook-deliveries",
            get(list_webhook_rule_deliveries),
        )
        .route(
            "/api/v1/webhook-deliveries/process",
            post(process_webhook_rule_deliveries),
        )
        .route(
            "/api/v1/webhook-deliveries/rotate",
            post(rotate_webhook_delivery_history),
        )
        .route("/api/v1/agents", get(list_agents))
        .route("/api/v1/agents/suspensions", post(bulk_agent_suspensions))
        .route("/api/v1/agents/deletions", post(bulk_delete_agents))
        .route("/api/v1/agents/{client_id}/suspend", post(suspend_agent))
        .route(
            "/api/v1/agents/{client_id}/unsuspend",
            post(unsuspend_agent),
        )
        .route("/api/v1/agents/{client_id}/delete", post(delete_agent))
        .route("/api/v1/gateway-sessions", get(list_gateway_sessions))
        .route(
            "/api/v1/gateway-sessions/search",
            post(search_gateway_sessions),
        )
        .route("/api/v1/telemetry/rollups", get(list_telemetry_rollups))
        .route("/api/v1/telemetry/samples", get(list_telemetry_samples))
        .route(
            "/api/v1/telemetry/network-rates",
            get(list_telemetry_network_rates),
        )
        .route("/api/v1/telemetry/tunnels", get(list_telemetry_tunnels))
        .route(
            "/api/v1/ping-targets",
            get(list_ping_targets).post(create_ping_target),
        )
        .route(
            "/api/v1/ping-targets/display",
            put(update_ping_target_display),
        )
        .route(
            "/api/v1/ping-targets/{target_id}",
            get(get_ping_target).put(update_ping_target),
        )
        .route(
            "/api/v1/ping-targets/{target_id}/primary",
            post(make_primary_ping_target),
        )
        .route(
            "/api/v1/ping-targets/{target_id}/delete",
            post(delete_ping_target),
        )
        .route(
            "/api/v1/ping-targets/update-targets",
            post(bulk_update_ping_targets),
        )
        .route(
            "/api/v1/ping-targets/lifecycle",
            post(bulk_ping_target_lifecycle),
        )
        .route("/api/v1/monitoring/cards", get(list_monitoring_cards))
        .route(
            "/api/v1/clients/{client_id}/monitoring",
            get(get_client_monitoring),
        )
        .route(
            "/api/v1/monitoring-shares",
            get(list_monitoring_shares).post(create_monitoring_share),
        )
        .route(
            "/api/v1/monitoring-shares/extend",
            post(extend_monitoring_shares),
        )
        .route(
            "/api/v1/monitoring-shares/update-targets",
            post(bulk_update_monitoring_share_targets),
        )
        .route(
            "/api/v1/monitoring-shares/revoke",
            post(revoke_monitoring_shares),
        )
        .route(
            "/api/v1/monitoring-shares/{share_id}/url",
            get(get_monitoring_share_url),
        )
        .route(
            "/api/v1/monitoring-shares/{share_id}",
            put(update_monitoring_share),
        )
        .route(
            "/api/v1/public/monitoring-shares/{share_id}/bootstrap",
            get(public_monitoring_share_bootstrap),
        )
        .route(
            "/api/v1/public/monitoring-shares/{share_id}/data",
            get(public_monitoring_share_data),
        )
        .route(
            "/api/v1/history/retention-policies",
            get(list_history_retention_policies).post(upsert_history_retention_policy),
        )
        .route(
            "/api/v1/history/retention-prune",
            post(prune_history_retention),
        )
        .route("/api/v1/history/export", get(export_history))
        .route("/api/v1/tags", get(list_tags).post(create_tag))
        .route("/api/v1/tags/bulk", post(bulk_mutate_tags))
        .route(
            "/api/v1/tags/order",
            get(get_tag_order).put(update_tag_order),
        )
        .route("/api/v1/tags/{tag}", delete(delete_tag))
        .route(
            "/api/v1/configuration-presets",
            get(list_configuration_presets).post(create_configuration_preset),
        )
        .route(
            "/api/v1/configuration-presets/{preset_id}",
            put(update_configuration_preset).delete(delete_configuration_preset),
        )
        .route(
            "/api/v1/configuration-presets/{preset_id}/clone",
            post(clone_configuration_preset),
        )
        .route(
            "/api/v1/configuration-presets/{preset_id}/preview",
            post(preview_configuration_preset),
        )
        .route(
            "/api/v1/configuration-sources",
            get(list_configuration_sources),
        )
        .route(
            "/api/v1/configuration-source-overrides/preview",
            post(preview_configuration_source_override),
        )
        .route(
            "/api/v1/configuration-source-overrides/apply",
            post(apply_configuration_source_override),
        )
        .route(
            "/api/v1/effective-agent-config",
            get(effective_agent_config),
        )
        .route(
            "/api/v1/network-adapter-definitions",
            get(list_network_adapter_definitions).post(create_network_adapter_definition),
        )
        .route(
            "/api/v1/network-adapter-definitions/{definition_id}",
            get(get_network_adapter_usage)
                .put(update_network_adapter_definition)
                .delete(delete_network_adapter_definition),
        )
        .route(
            "/api/v1/network-adapter-definitions/{definition_id}/preview",
            post(preview_network_adapter_definition),
        )
        .route(
            "/api/v1/network-adapter-definitions/{definition_id}/metadata",
            patch(update_network_adapter_metadata),
        )
        .route(
            "/api/v1/runtime-config/clients/{client_id}/workspace",
            get(get_runtime_config_workspace),
        )
        .route(
            "/api/v1/runtime-config/clients/{client_id}/override/preview",
            post(preview_single_runtime_config_override)
                .layer(DefaultBodyLimit::max(MAX_RUNTIME_CONFIG_PATCH_BODY_BYTES)),
        )
        .route(
            "/api/v1/runtime-config/clients/{client_id}/override/apply",
            post(apply_single_runtime_config_override)
                .layer(DefaultBodyLimit::max(MAX_RUNTIME_CONFIG_PATCH_BODY_BYTES)),
        )
        .route(
            "/api/v1/runtime-config/overrides/bulk/preview",
            post(preview_bulk_runtime_config_overrides)
                .layer(DefaultBodyLimit::max(MAX_RUNTIME_CONFIG_PATCH_BODY_BYTES)),
        )
        .route(
            "/api/v1/runtime-config/overrides/bulk/apply",
            post(apply_bulk_runtime_config_overrides)
                .layer(DefaultBodyLimit::max(MAX_RUNTIME_CONFIG_PATCH_BODY_BYTES)),
        )
        .route("/api/v1/runtime-config/retry", post(retry_runtime_config))
        .route(
            "/api/v1/runtime-config/apply-state",
            get(list_runtime_config_apply_states),
        )
        .route(
            "/api/v1/runtime-config/patch-generators",
            get(list_runtime_config_patch_generators).post(upsert_runtime_config_patch_generator),
        )
        .route(
            "/api/v1/runtime-config/patch-generators/{generator_id}",
            delete(delete_runtime_config_patch_generator),
        )
        .route(
            "/api/v1/runtime-config/patch-generators/{generator_id}/render",
            post(render_runtime_config_patch_generator),
        )
        .route("/api/v1/agents/{client_id}/tags", post(assign_agent_tag))
        .route("/api/v1/agents/{client_id}/alias", post(update_agent_alias))
        .route("/api/v1/bulk/resolve", post(resolve_bulk_targets))
        .route("/api/v1/bulk/resolve-many", post(resolve_many_bulk_targets))
        .route(
            "/api/v1/jobs",
            get(list_jobs)
                .post(create_job)
                .layer(DefaultBodyLimit::max(MAX_JOB_CREATE_BODY_BYTES)),
        )
        .route(
            "/api/v1/job-approvals",
            get(list_job_approvals)
                .post(create_job_approval)
                .layer(DefaultBodyLimit::max(MAX_JOB_CREATE_BODY_BYTES)),
        )
        .route(
            "/api/v1/job-approvals/{approval_id}/request",
            get(get_job_approval_submitted_request),
        )
        .route(
            "/api/v1/job-approvals/{approval_id}/approve",
            post(approve_job_approval),
        )
        .route(
            "/api/v1/job-approvals/{approval_id}/reject",
            post(reject_job_approval),
        )
        .route("/api/v1/server-jobs", get(list_server_jobs))
        .route(
            "/api/v1/server-jobs/{job_id}/cancel",
            post(cancel_server_job),
        )
        .route(
            "/api/v1/server-jobs/artifact-cleanup/preview",
            post(preview_artifact_cleanup),
        )
        .route(
            "/api/v1/server-jobs/artifact-cleanup",
            post(create_artifact_cleanup_job),
        )
        .route(
            "/api/v1/command-templates/search",
            post(search_command_templates),
        )
        .route(
            "/api/v1/command-templates",
            get(list_command_templates).post(upsert_command_template),
        )
        .route(
            "/api/v1/command-templates/{template_id}",
            delete(delete_command_template),
        )
        .route(
            "/api/v1/agent-update-releases",
            get(list_agent_update_releases).post(create_agent_update_release),
        )
        .route(
            "/api/v1/agent-update-releases/latest",
            get(latest_agent_update_release),
        )
        .route(
            "/api/v1/agent-update-releases/{release_id}",
            get(get_agent_update_release),
        )
        .route(
            "/api/v1/file-transfer-sources/{artifact_id}",
            get(get_saved_file),
        )
        .route(
            "/api/v1/backups/{backup_request_id}",
            get(get_backup_record),
        )
        .route("/api/v1/terminal-sessions/search", post(search_terminals))
        .route("/api/v1/terminal-sessions/history", post(terminal_history))
        .route("/api/v1/file-transfers/search", post(transfer_history))
        .route("/api/v1/job-approvals/search", post(search_approvals))
        .route("/api/v1/job-approvals/counts", post(approval_counts))
        .route("/api/v1/job-artifacts/search", post(search_artifacts))
        .route("/api/v1/backups/search", post(search_backups))
        .route("/api/v1/backups/restores/search", post(search_restores))
        .route("/api/v1/backups/coverage", post(backup_coverage))
        .route("/api/v1/jobs/{job_id}/audit", get(linked_job_events))
        .route("/api/v1/jobs/search", post(search_jobs))
        .route("/api/v1/jobs/search/fields", get(job_search_fields))
        .route("/api/v1/jobs/search/values", get(job_search_values))
        .route("/api/v1/jobs/{job_id}", get(get_job))
        .route(
            "/api/v1/jobs/{job_id}/request",
            get(get_job_submitted_request),
        )
        .route("/api/v1/job-rollouts", get(list_job_rollouts))
        .route("/api/v1/job-rollouts/{job_id}", get(get_job_rollout))
        .route(
            "/api/v1/job-rollouts/{job_id}/pause",
            post(pause_job_rollout),
        )
        .route(
            "/api/v1/job-rollouts/{job_id}/resume",
            post(resume_job_rollout),
        )
        .route("/api/v1/jobs/{job_id}/cancel", post(cancel_job))
        .route(
            "/api/v1/job-targets/statuses",
            post(list_exact_job_target_statuses),
        )
        .route("/api/v1/jobs/{job_id}/targets", get(list_job_targets))
        .route(
            "/api/v1/jobs/{job_id}/targets/{client_id}/restore-undos",
            get(get_restore_undo_paths),
        )
        .route("/api/v1/jobs/{job_id}/download", get(download_job_archive))
        .route(
            "/api/v1/jobs/{job_id}/targets/download",
            get(download_job_target_statuses),
        )
        .route("/api/v1/jobs/{job_id}/outputs", get(list_job_outputs))
        .route(
            "/api/v1/jobs/{job_id}/outputs/download-bundle",
            get(download_file_download_bundle),
        )
        .route(
            "/api/v1/jobs/{job_id}/outputs/archive",
            get(download_job_output_archive),
        )
        .route(
            "/api/v1/jobs/{job_id}/outputs/{client_id}/file-download",
            get(download_file_download_for_client),
        )
        .route(
            "/api/v1/jobs/{job_id}/outputs/{client_id}/download",
            get(download_job_output_stream),
        )
        .route(
            "/api/v1/jobs/{job_id}/output-comparison",
            get(compare_job_outputs),
        )
        .route(
            "/api/v1/jobs/{job_id}/outputs/{client_id}/{seq}/download",
            get(download_job_output_chunk),
        )
        .route(
            "/api/v1/process-supervisor/inventory",
            get(list_process_supervisor_inventory).post(selected_process_supervisor_inventory),
        )
        .route(
            "/api/v1/host-processes/{client_id}",
            get(get_host_process_inventory),
        )
        .route(
            "/api/v1/host-services/{client_id}",
            get(get_host_service_inventory),
        )
        .route(
            "/api/v1/host-storage/{client_id}",
            get(get_host_storage_inventory),
        )
        .route("/api/v1/os-updates", get(list_host_package_update_plans))
        .route(
            "/api/v1/os-updates/{client_id}",
            get(get_host_package_update_plan),
        )
        .route("/api/v1/file-transfers", get(list_file_transfer_sessions))
        .route(
            "/api/v1/file-transfer-sources",
            get(list_file_transfer_source_artifacts)
                .post(upload_file_transfer_source_artifact)
                .layer(DefaultBodyLimit::max(
                    MAX_FILE_TRANSFER_SOURCE_UPLOAD_BODY_BYTES,
                )),
        )
        .route(
            "/api/v1/file-transfer-sources/{artifact_id}/artifact",
            get(download_file_transfer_source_artifact),
        )
        .route(
            "/api/v1/file-transfers/{client_id}/{session_id}/handoff",
            post(create_file_transfer_handoff),
        )
        .route(
            "/api/v1/file-transfers/{client_id}/{session_id}/handoff/artifact",
            get(download_file_transfer_handoff),
        )
        .route("/api/v1/terminal-sessions", get(list_terminal_sessions))
        .route(
            "/api/v1/terminal-sessions/{client_id}/{session_id}/replay",
            get(terminal_session_replay),
        )
        .route(
            "/ws/terminal/{client_id}/{session_id}",
            get(terminal_ws_handler),
        )
        .route(
            "/api/v1/terminal-sessions/{client_id}/{session_id}/control",
            post(control_terminal_session),
        )
        .route(
            "/api/v1/network/observations",
            get(list_network_observations),
        )
        .route(
            "/api/v1/network/observation-trends",
            get(list_network_observation_trends),
        )
        .route(
            "/api/v1/network/ospf-recommendations",
            get(list_network_ospf_recommendations),
        )
        .route(
            "/api/v1/network/ospf-update-plans",
            get(list_network_ospf_update_plans),
        )
        .route("/api/v1/network/topology-graph", get(get_topology_graph))
        .route(
            "/api/v1/schedules",
            get(list_schedules).post(create_schedule),
        )
        .route(
            "/api/v1/schedules/preview-event-template",
            post(preview_event_schedule_template),
        )
        .route(
            "/api/v1/schedules/update-targets",
            post(bulk_update_schedule_targets),
        )
        .route(
            "/api/v1/schedules/{schedule_id}",
            get(get_schedule)
                .put(update_schedule)
                .delete(delete_schedule),
        )
        .route(
            "/api/v1/schedules/{schedule_id}/enable",
            post(enable_schedule),
        )
        .route(
            "/api/v1/schedules/{schedule_id}/disable",
            post(disable_schedule),
        )
        .route(
            "/api/v1/schedules/{schedule_id}/defer",
            post(defer_schedule),
        )
        .route(
            "/api/v1/schedules/{schedule_id}/apply-now",
            post(apply_schedule_now),
        )
        .route(
            "/api/v1/schedules/{schedule_id}/targets",
            post(update_schedule_targets),
        )
        .route(
            "/api/v1/tunnel-plans",
            get(list_tunnel_plans).post(create_tunnel_plan),
        )
        .route(
            "/api/v1/tunnel-plans/allocate",
            post(allocate_tunnel_endpoints),
        )
        .route("/api/v1/tunnel-plans/preview", post(preview_tunnel_plan))
        .route(
            "/api/v1/tunnel-plans/evidence/clear",
            post(clear_tunnel_plan_evidence),
        )
        .route(
            "/api/v1/tunnel-plans/lifecycle",
            post(bulk_tunnel_plan_lifecycle),
        )
        .route(
            "/api/v1/tunnel-plans/{plan_id}/plan",
            get(export_tunnel_plan),
        )
        .route("/api/v1/tunnel-plans/{plan_id}", put(update_tunnel_plan))
        .route(
            "/api/v1/tunnel-plans/{plan_id}/enable",
            post(enable_tunnel_plan),
        )
        .route(
            "/api/v1/tunnel-plans/{plan_id}/disable",
            post(disable_tunnel_plan),
        )
        .route(
            "/api/v1/tunnel-plans/{plan_id}/delete",
            post(delete_tunnel_plan),
        )
        .route(
            "/api/v1/tunnel-plans/{plan_id}/credentials/rotate",
            post(rotate_tunnel_plan_credentials),
        )
        .route(
            "/api/v1/tunnel-plans/{plan_id}/connection-assessment",
            put(update_tunnel_connection_assessment),
        )
        .route(
            "/api/v1/tunnel-plans/{plan_id}/ospf-cost",
            post(update_tunnel_plan_ospf_cost),
        )
        .route(
            "/api/v1/tunnel-plans/{plan_id}/ospf-status",
            post(refresh_tunnel_plan_ospf_status),
        )
        .route(
            "/api/v1/port-forward-rules",
            get(list_port_forward_rules).post(create_port_forward_rule),
        )
        .route(
            "/api/v1/port-forward-rules/bulk",
            post(bulk_mutate_port_forward_rules),
        )
        .route(
            "/api/v1/port-forward-rules/{rule_id}",
            put(update_port_forward_rule),
        )
        .route(
            "/api/v1/port-forward-rules/{rule_id}/enable",
            post(enable_port_forward_rule),
        )
        .route(
            "/api/v1/port-forward-rules/{rule_id}/disable",
            post(disable_port_forward_rule),
        )
        .route(
            "/api/v1/port-forward-rules/{rule_id}/delete",
            post(delete_port_forward_rule),
        )
        .route(
            "/api/v1/port-forward-rules/{rule_id}/forget",
            post(forget_port_forward_rule),
        )
        .route(
            "/api/v1/port-forward-rules/{rule_id}/reapply",
            post(reapply_port_forward_rule),
        )
        .route(
            "/api/v1/network/resolve-hostname",
            post(resolve_network_hostname),
        )
        .route(
            "/api/v1/backups",
            get(list_backup_requests).post(create_backup_request),
        )
        .route("/api/v1/backup-artifacts", get(list_backup_artifacts))
        .route(
            "/api/v1/backup-policies",
            get(list_backup_policies).post(create_backup_policy),
        )
        .route(
            "/api/v1/backup-policies/{schedule_id}",
            put(update_backup_policy),
        )
        .route("/api/v1/backup-policies/prune", post(prune_backup_policies))
        .route(
            "/api/v1/backups/{backup_request_id}/artifact-metadata",
            post(record_backup_artifact_metadata),
        )
        .route(
            "/api/v1/backups/{backup_request_id}/artifact-handoff",
            post(create_backup_artifact_handoff),
        )
        .route(
            "/api/v1/backups/{backup_request_id}/artifact-upload-sessions",
            post(create_backup_artifact_upload_session),
        )
        .route(
            "/api/v1/backups/{backup_request_id}/artifact-upload-sessions/{upload_id}/chunks",
            post(upload_backup_artifact_session_chunk).layer(DefaultBodyLimit::max(
                MAX_BACKUP_ARTIFACT_UPLOAD_CHUNK_BODY_BYTES,
            )),
        )
        .route(
            "/api/v1/backups/{backup_request_id}/artifact-upload-sessions/{upload_id}/commit",
            post(commit_backup_artifact_upload_session),
        )
        .route(
            "/api/v1/backups/{backup_request_id}/artifact-upload-sessions/{upload_id}/abort",
            post(abort_backup_artifact_upload_session),
        )
        .route(
            "/api/v1/backups/{backup_request_id}/artifact",
            get(download_backup_artifact)
                .post(upload_backup_artifact)
                .layer(DefaultBodyLimit::max(MAX_BACKUP_ARTIFACT_UPLOAD_BODY_BYTES)),
        )
        .route(
            "/api/v1/restore-plans",
            get(list_restore_plans).post(create_restore_plan),
        )
        .route("/api/v1/restore-plans/{id}", get(get_restore_plan))
        .route(
            "/api/v1/migration-links",
            get(list_migration_links).post(create_migration_link),
        )
        .route("/api/v1/migration-runs", post(create_migration_run))
        .route("/api/v1/audit", get(list_audit_logs))
        .route("/api/v1/audit/{audit_id}", get(get_audit_log))
        .route(
            "/internal/v1/gateway/agent-identity",
            post(validate_agent_identity),
        )
        .route("/internal/v1/gateway/agent-hello", post(ingest_agent_hello))
        .route(
            "/internal/v1/gateway/runtime-config-reload",
            post(request_runtime_config_reload),
        )
        .route(
            "/internal/v1/gateway/session-ended",
            post(ingest_gateway_session_ended),
        )
        .route("/internal/v1/gateway/telemetry", post(ingest_telemetry))
        .route(
            "/internal/v1/gateway/command-output",
            post(ingest_command_output),
        )
        .route(
            "/internal/v1/gateway/terminal-output",
            post(ingest_terminal_output),
        )
        .route(
            "/internal/v1/gateway/agent-update-verification",
            post(verify_agent_update_artifact),
        )
        .route("/ws", get(ws_handler))
        .with_state(state)
        .layer(compressed_json())
}

async fn health() -> &'static str {
    "ok"
}

async fn build_info() -> Json<crate::build_info::BuildInfoView> {
    Json(crate::build_info::server_build_info())
}
