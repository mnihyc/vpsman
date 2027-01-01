use serde::{Deserialize, Serialize, Serializer};
use uuid::Uuid;
use vpsman_common::{
    AgentCapabilitySnapshot, JobCommand, PrivilegeAssertion, TunnelAddressFamily,
    TunnelAddressPair, TunnelBuiltinCredentials, TunnelEndpointSide, TunnelKind, TunnelPlan,
    TunnelPlanInput,
};

pub(crate) use crate::auth_model::*;
pub(crate) use crate::model_agent_updates::*;
pub(crate) use crate::model_backups::*;
pub(crate) use crate::model_configuration_presets::*;
pub(crate) use crate::model_dashboard::*;
pub(crate) use crate::model_monitoring::*;
pub(crate) use crate::model_runtime_config::*;
pub(crate) use crate::model_server_jobs::*;
pub(crate) use vpsman_common::JobRolloutPolicy;

#[derive(Clone, Debug, Serialize)]
pub(crate) struct FleetSummary {
    pub(crate) total: usize,
    pub(crate) online: usize,
    pub(crate) offline: usize,
    pub(crate) never: usize,
    pub(crate) suspended: usize,
    pub(crate) revoked: usize,
    pub(crate) unknown: usize,
    pub(crate) stale: usize,
    pub(crate) warnings: usize,
    pub(crate) running_jobs: usize,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct FleetAlertLifecycleView {
    pub(crate) state: String,
    pub(crate) trigger_generation: i64,
    pub(crate) triggered_at: String,
    pub(crate) last_confirmed_at: String,
    pub(crate) resolved_at: Option<String>,
    pub(crate) resolution_reason: Option<String>,
    pub(crate) resolution_note: Option<String>,
    pub(crate) resolution_actor_id: Option<Uuid>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct FleetAlertView {
    pub(crate) id: String,
    pub(crate) record_kind: String,
    pub(crate) lifecycle: FleetAlertLifecycleView,
    pub(crate) severity: String,
    pub(crate) category: String,
    pub(crate) target_kind: String,
    pub(crate) target_id: String,
    pub(crate) client_id: Option<String>,
    pub(crate) title: String,
    pub(crate) detail: String,
    pub(crate) status: String,
    pub(crate) evidence: serde_json::Value,
    pub(crate) observed_at: String,
    pub(crate) operator_state: String,
    pub(crate) muted_until_unix: Option<i64>,
    pub(crate) escalation_level: i32,
    pub(crate) state_revision: i64,
    pub(crate) state_reason: Option<String>,
    pub(crate) state_actor_id: Option<Uuid>,
    pub(crate) state_updated_at: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct OperationalAlertEpisodeRecord {
    pub(crate) id: Uuid,
    pub(crate) public_id: String,
    pub(crate) producer_kind: String,
    pub(crate) natural_key: String,
    pub(crate) record_kind: String,
    pub(crate) trigger_generation: i64,
    pub(crate) trigger_severity: String,
    pub(crate) trigger_category: String,
    pub(crate) severity: String,
    pub(crate) category: String,
    pub(crate) target_kind: String,
    pub(crate) target_id: String,
    pub(crate) client_id: Option<String>,
    pub(crate) title: String,
    pub(crate) detail: String,
    pub(crate) source_status: String,
    pub(crate) evidence: serde_json::Value,
    pub(crate) lifecycle_state: String,
    pub(crate) triggered_at: String,
    pub(crate) last_confirmed_at: String,
    pub(crate) resolved_at: Option<String>,
    pub(crate) resolution_reason: Option<String>,
    pub(crate) resolution_note: Option<String>,
    pub(crate) resolution_actor_id: Option<Uuid>,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
}

#[derive(Debug, Deserialize)]
pub(crate) struct FleetAlertQuery {
    pub(crate) limit: Option<i64>,
    pub(crate) client_id: Option<String>,
    pub(crate) severity: Option<String>,
    pub(crate) category: Option<String>,
    pub(crate) operator_state: Option<String>,
    pub(crate) include_muted: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct FleetAlertHistoryQuery {
    pub(crate) limit: Option<i64>,
    pub(crate) client_id: Option<String>,
    pub(crate) severity: Option<String>,
    pub(crate) category: Option<String>,
    pub(crate) operator_state: Option<String>,
    pub(crate) include_muted: Option<bool>,
    pub(crate) start_unix: Option<u64>,
    pub(crate) end_unix: Option<u64>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct FleetAlertEventQuery {
    pub(crate) limit: Option<i64>,
    pub(crate) cursor: Option<String>,
    pub(crate) client_id: Option<String>,
    pub(crate) severity: Option<String>,
    pub(crate) category: Option<String>,
    pub(crate) operator_state: Option<String>,
    pub(crate) include_muted: Option<bool>,
}

#[derive(Debug, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum FleetAlertList {
    /// All retained episodes, including completed incidents.
    History,
    /// Unresolved episodes on the selected servers.
    Current,
    /// Ongoing checks are distinct from the one-time event review feed.
    Conditions,
    Events,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct FleetAlertPageRequest {
    pub(crate) view: FleetAlertList,
    pub(crate) limit: Option<i64>,
    pub(crate) cursor: Option<String>,
    /// None means fleet-wide. An empty selection contains no servers.
    pub(crate) client_ids: Option<Vec<String>>,
    pub(crate) severity: Option<String>,
    pub(crate) category: Option<String>,
    pub(crate) operator_state: Option<String>,
    pub(crate) include_muted: Option<bool>,
    pub(crate) start_unix: Option<u64>,
    pub(crate) end_unix: Option<u64>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct FleetAlertEventPage {
    pub(crate) items: Vec<FleetAlertView>,
    pub(crate) next_cursor: Option<String>,
    pub(crate) has_more: bool,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct FleetAlertEventSyncRequest {
    #[serde(default)]
    pub(crate) known_alert_ids: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct FleetAlertEventSyncResponse {
    pub(crate) head: FleetAlertEventPage,
    pub(crate) current_items: Vec<FleetAlertView>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ResolveFleetAlertRequest {
    pub(crate) reason: String,
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BulkResolveFleetAlertItem {
    pub(crate) alert_id: String,
    pub(crate) expected_trigger_generation: i64,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BulkResolveFleetAlertsRequest {
    pub(crate) items: Vec<BulkResolveFleetAlertItem>,
    pub(crate) reason: String,
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Debug, Serialize)]
pub(crate) struct BulkResolveFleetAlertsResponse {
    pub(crate) alerts: Vec<FleetAlertView>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct AgentView {
    pub(crate) id: String,
    pub(crate) display_name: String,
    pub(crate) status: String,
    pub(crate) tags: Vec<String>,
    pub(crate) registration_ip: Option<String>,
    pub(crate) last_ip: Option<String>,
    pub(crate) last_seen_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) arch: Option<String>,
    /// Published agents share one build number, so only this tells releases apart.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) agent_version: Option<String>,
    pub(crate) internal_build_number: u64,
    pub(crate) process_incarnation_id: Option<Uuid>,
    pub(crate) stale_since: Option<String>,
    pub(crate) stale_reason: Option<String>,
    pub(crate) capabilities: AgentCapabilitySnapshot,
}

impl AgentView {
    pub(crate) fn is_monitoring_visible(&self) -> bool {
        self.status != "suspended"
    }
}

#[derive(Clone, Debug)]
pub(crate) struct AgentSuspensionRecord {
    pub(crate) suspended_at: String,
    pub(crate) suspended_by: Option<Uuid>,
    pub(crate) suspended_reason: Option<String>,
    pub(crate) suspended_from_status: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct SuspendAgentRequest {
    #[serde(default)]
    pub(crate) confirmed: bool,
    pub(crate) reason: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct UnsuspendAgentRequest {
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum AgentSuspensionAction {
    Suspend,
    Unsuspend,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BulkAgentSuspensionRequest {
    pub(crate) action: AgentSuspensionAction,
    pub(crate) client_ids: Vec<String>,
    #[serde(default)]
    pub(crate) confirmed: bool,
    pub(crate) reason: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct AgentSuspensionMutationResponse {
    pub(crate) agent: AgentView,
    pub(crate) suspended_at: Option<String>,
    pub(crate) suspended_by: Option<Uuid>,
    pub(crate) suspended_reason: Option<String>,
    pub(crate) suspended_from_status: Option<String>,
    pub(crate) skipped_unstarted_job_ids: Vec<Uuid>,
    pub(crate) resolved_alert_count: usize,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct BulkAgentSuspensionOutcome {
    pub(crate) client_id: String,
    pub(crate) status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) result: Option<AgentSuspensionMutationResponse>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) error_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) error_message: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct BulkAgentSuspensionResponse {
    pub(crate) outcomes: Vec<BulkAgentSuspensionOutcome>,
}

#[derive(Clone, Debug)]
pub(crate) struct AgentSuspensionMutationResult {
    pub(crate) record: Option<AgentSuspensionRecord>,
    pub(crate) skipped_unstarted_job_ids: Vec<Uuid>,
    pub(crate) resolved_alert_count: usize,
}

#[derive(Clone, Debug, Deserialize)]
pub(crate) struct DeleteAgentRequest {
    #[serde(default)]
    pub(crate) confirmed: bool,
    pub(crate) reason: Option<String>,
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BulkDeleteAgentItem {
    pub(crate) client_id: String,
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BulkDeleteAgentsRequest {
    pub(crate) items: Vec<BulkDeleteAgentItem>,
    #[serde(default)]
    pub(crate) confirmed: bool,
    pub(crate) reason: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct DeleteAgentResponse {
    pub(crate) client_id: String,
    pub(crate) deleted: bool,
    pub(crate) deleted_at: String,
    pub(crate) post_commit: Vec<LifecycleOutcomeView>,
    pub(crate) runtime_sync: Vec<RuntimeConfigDispatchView>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct BulkDeleteAgentOutcome {
    pub(crate) client_id: String,
    pub(crate) status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) result: Option<DeleteAgentResponse>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) error_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) error_message: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct BulkDeleteAgentsResponse {
    pub(crate) outcomes: Vec<BulkDeleteAgentOutcome>,
}

#[derive(Clone, Debug)]
pub(crate) struct DeleteAgentResult {
    pub(crate) client_id: String,
    pub(crate) deleted_at: String,
    pub(crate) retired_tunnel_endpoint_pairs: Vec<(String, String)>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct LifecycleOutcomeView {
    pub(crate) operation: String,
    pub(crate) status: String,
    pub(crate) error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct RuntimeConfigDispatchView {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) desired_revision: Option<String>,
    pub(crate) client_id: String,
    pub(crate) status: String,
    pub(crate) job_id: Option<Uuid>,
    pub(crate) error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct AgentIdentityMutationResponse {
    pub(crate) identity: AgentIdentityView,
    pub(crate) post_commit: Vec<LifecycleOutcomeView>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct ClientKeyRevocationMutationResponse {
    pub(crate) revocation: ClientKeyRevocationView,
    pub(crate) post_commit: Vec<LifecycleOutcomeView>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct GatewaySessionView {
    pub(crate) internal_build_number: Option<i64>,
    pub(crate) id: Uuid,
    pub(crate) gateway_id: String,
    pub(crate) client_id: String,
    pub(crate) status: String,
    pub(crate) noise_public_key_hex: Option<String>,
    pub(crate) remote_ip: Option<String>,
    pub(crate) agent_version: String,
    pub(crate) started_at: String,
    pub(crate) last_seen_at: String,
    pub(crate) ended_at: Option<String>,
    pub(crate) end_reason: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct TelemetryRollupView {
    pub(crate) client_id: String,
    pub(crate) bucket_start: String,
    pub(crate) bucket_secs: i32,
    pub(crate) sample_count: i32,
    pub(crate) cpu_usage_sample_count: i32,
    pub(crate) cpu_usage_avg: Option<f64>,
    pub(crate) cpu_usage_max: Option<f64>,
    pub(crate) cpu_cores_max: i32,
    pub(crate) cpu_load_1_avg: f64,
    pub(crate) cpu_load_1_max: f64,
    pub(crate) cpu_load_5_avg: f64,
    pub(crate) cpu_load_5_max: f64,
    pub(crate) cpu_load_15_avg: f64,
    pub(crate) cpu_load_15_max: f64,
    pub(crate) memory_total_bytes_max: i64,
    pub(crate) memory_available_bytes_avg: i64,
    pub(crate) memory_available_bytes_min: i64,
    pub(crate) memory_used_ratio_avg: f64,
    pub(crate) memory_used_ratio_max: f64,
    pub(crate) swap_sample_count: i32,
    pub(crate) swap_total_bytes_max: Option<i64>,
    pub(crate) swap_available_bytes_avg: Option<i64>,
    pub(crate) swap_available_bytes_min: Option<i64>,
    pub(crate) swap_used_ratio_avg: Option<f64>,
    pub(crate) swap_used_ratio_max: Option<f64>,
    pub(crate) disk_sample_count: i32,
    pub(crate) disk_total_bytes_max: i64,
    pub(crate) disk_available_bytes_avg: i64,
    pub(crate) disk_available_bytes_min: i64,
    pub(crate) disk_used_ratio_avg: f64,
    pub(crate) disk_used_ratio_max: f64,
    pub(crate) connections_sample_count: i32,
    pub(crate) tcp_sockets_latest: Option<i64>,
    pub(crate) udp_sockets_latest: Option<i64>,
    pub(crate) connections_observed_at: Option<String>,
    pub(crate) latest_observed_at: String,
    pub(crate) updated_at: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct TelemetrySampleView {
    pub(crate) id: Uuid,
    pub(crate) client_id: String,
    pub(crate) observed_at: String,
    pub(crate) cpu_load_1: f64,
    pub(crate) memory_total_bytes: i64,
    pub(crate) memory_available_bytes: i64,
    pub(crate) payload: serde_json::Value,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct TelemetryUptimeView {
    pub(crate) client_id: String,
    pub(crate) uptime_secs: u64,
    pub(crate) observed_at: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct TelemetryNetworkRateView {
    pub(crate) client_id: String,
    pub(crate) interface: String,
    pub(crate) bucket_start: String,
    pub(crate) bucket_secs: i32,
    pub(crate) sample_count: i32,
    pub(crate) rx_bytes_avg: i64,
    pub(crate) tx_bytes_avg: i64,
    #[serde(skip_serializing)]
    pub(crate) latest_observed_at: String,
    pub(crate) rx_bytes_delta: i64,
    pub(crate) tx_bytes_delta: i64,
    pub(crate) rx_bps_avg: f64,
    pub(crate) tx_bps_avg: f64,
    pub(crate) updated_at: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct TelemetryTunnelAdapterHealthView {
    pub(crate) status: String,
    pub(crate) checked_unix: i64,
    pub(crate) configured: bool,
    pub(crate) success: bool,
    pub(crate) exit_code: Option<i32>,
    pub(crate) reason: Option<String>,
    pub(crate) duration_ms: i64,
    pub(crate) command_sha256_hex: Option<String>,
    pub(crate) timed_out: bool,
    pub(crate) output_truncated: bool,
    pub(crate) stdout_sha256_hex: Option<String>,
    pub(crate) stderr_sha256_hex: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct TelemetryTunnelView {
    pub(crate) client_id: String,
    pub(crate) observed_at: String,
    pub(crate) accepted_at: String,
    pub(crate) interface: String,
    pub(crate) kind: String,
    pub(crate) ownership_mode: String,
    pub(crate) mutation_policy: String,
    pub(crate) plan_id: Option<Uuid>,
    pub(crate) topology_identity_hash: Option<String>,
    pub(crate) runtime_evidence_identity_hash: Option<String>,
    pub(crate) plan_name: Option<String>,
    pub(crate) plan_runtime_manager: Option<String>,
    pub(crate) endpoint_side: Option<String>,
    pub(crate) peer_client_id: Option<String>,
    pub(crate) source: String,
    pub(crate) operstate: Option<String>,
    pub(crate) mtu: Option<i64>,
    pub(crate) link_type: Option<i64>,
    pub(crate) address: Option<String>,
    pub(crate) rx_bytes: Option<i64>,
    pub(crate) tx_bytes: Option<i64>,
    pub(crate) traffic_source: Option<String>,
    pub(crate) traffic_status: Option<String>,
    pub(crate) traffic_reason: Option<String>,
    pub(crate) traffic_checked_unix: Option<i64>,
    pub(crate) adapter_health: Option<TelemetryTunnelAdapterHealthView>,
    pub(crate) latency_monitoring_enabled: Option<bool>,
    pub(crate) latency_status: Option<String>,
    pub(crate) latency_reason: Option<String>,
    pub(crate) latency_primary_family: Option<String>,
    pub(crate) latency_target: Option<String>,
    pub(crate) latency_checked_unix: Option<i64>,
    pub(crate) latency_avg_ms: Option<f64>,
    pub(crate) packet_loss_ratio: Option<f64>,
    pub(crate) latency_healthy_windows: Option<i32>,
    pub(crate) latency_missed_windows: Option<i32>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct TagView {
    pub(crate) name: String,
    pub(crate) display_order: i64,
    pub(crate) clients: Vec<AgentView>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct JobHistoryView {
    pub(crate) id: Uuid,
    /// Delivery order is fixed at creation. Only job readers may see it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) has_rollout: Option<bool>,
    pub(crate) actor_id: Option<Uuid>,
    pub(crate) command_type: String,
    pub(crate) source_schedule_id: Option<Uuid>,
    pub(crate) causation_id: Option<Uuid>,
    pub(crate) schedule_lineage: Vec<Uuid>,
    pub(crate) privileged: bool,
    pub(crate) status: String,
    pub(crate) target_count: i32,
    /// A search result can name the first hosts without fetching every
    /// target. Only the complete target list may be used for a repeat.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(crate) preview_target_client_ids: Vec<String>,
    pub(crate) payload_hash: String,
    pub(crate) max_timeout_secs: u64,
    pub(crate) created_at: String,
    pub(crate) completed_at: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct JobSubmittedRequestView {
    pub(crate) operation: Option<serde_json::Value>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct JobTargetView {
    pub(crate) job_id: Uuid,
    pub(crate) client_id: String,
    pub(crate) display_name: Option<String>,
    pub(crate) status: String,
    pub(crate) message: Option<String>,
    pub(crate) exit_code: Option<i32>,
    pub(crate) started_at: Option<String>,
    pub(crate) deadline_at: Option<String>,
    pub(crate) completed_at: Option<String>,
    pub(crate) process_incarnation_id: Option<Uuid>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct JobTargetStatusBatchItem {
    pub(crate) job_id: Uuid,
    pub(crate) client_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct JobTargetStatusBatchRequest {
    pub(crate) items: Vec<JobTargetStatusBatchItem>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct JobOutputView {
    pub(crate) job_id: Uuid,
    pub(crate) client_id: String,
    pub(crate) seq: i32,
    pub(crate) stream: String,
    pub(crate) data_base64: String,
    pub(crate) storage: String,
    pub(crate) artifact_object_key: Option<String>,
    pub(crate) artifact_sha256_hex: Option<String>,
    pub(crate) artifact_size_bytes: Option<i64>,
    pub(crate) exit_code: Option<i32>,
    pub(crate) done: bool,
    pub(crate) received_at: Option<String>,
    pub(crate) created_at: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct JobOutputListItemView {
    pub(crate) job_id: Uuid,
    pub(crate) client_id: String,
    pub(crate) seq: i32,
    pub(crate) stream: String,
    pub(crate) data_base64: Option<String>,
    pub(crate) storage: String,
    pub(crate) artifact_object_key: Option<String>,
    pub(crate) artifact_sha256_hex: Option<String>,
    pub(crate) artifact_size_bytes: Option<i64>,
    pub(crate) exit_code: Option<i32>,
    pub(crate) done: bool,
    pub(crate) received_at: Option<String>,
    pub(crate) created_at: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct JobOutputListPageView {
    pub(crate) items: Vec<JobOutputListItemView>,
    pub(crate) limit: i64,
    pub(crate) next_cursor: Option<String>,
    pub(crate) has_more: bool,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct ProcessSupervisorInventoryView {
    pub(crate) client_id: String,
    pub(crate) name: String,
    pub(crate) status: String,
    pub(crate) pid: Option<i64>,
    pub(crate) process_exit_code: Option<i32>,
    pub(crate) source_job_id: Uuid,
    pub(crate) source_command_type: String,
    pub(crate) stdout_log: Option<String>,
    pub(crate) stderr_log: Option<String>,
    pub(crate) started_unix: Option<u64>,
    pub(crate) restart_attempts: Option<u16>,
    pub(crate) last_exit_code: Option<i32>,
    pub(crate) last_exit_unix: Option<u64>,
    pub(crate) last_restart_unix: Option<u64>,
    pub(crate) limit_effectiveness_status: Option<String>,
    pub(crate) cgroup_status: Option<String>,
    pub(crate) cgroup_process_count: Option<u64>,
    pub(crate) cgroup_cpu_weight: Option<u64>,
    pub(crate) cgroup_memory_current_bytes: Option<u64>,
    pub(crate) cgroup_pids_current: Option<u64>,
    pub(crate) observed_at: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct NetworkObservationView {
    pub(crate) id: Uuid,
    pub(crate) job_id: Option<Uuid>,
    pub(crate) client_id: String,
    pub(crate) seq: Option<i32>,
    pub(crate) kind: String,
    pub(crate) source: String,
    pub(crate) role: Option<String>,
    pub(crate) plan_id: Option<Uuid>,
    pub(crate) topology_identity_hash: Option<String>,
    pub(crate) plan_name: Option<String>,
    pub(crate) interface_name: Option<String>,
    pub(crate) peer_client_id: Option<String>,
    pub(crate) target: Option<String>,
    pub(crate) endpoint_side: Option<String>,
    pub(crate) address_family: Option<String>,
    pub(crate) stale_after_secs: Option<i64>,
    pub(crate) healthy: Option<bool>,
    pub(crate) transmitted: Option<i32>,
    pub(crate) received: Option<i32>,
    pub(crate) latency_min_ms: Option<f64>,
    pub(crate) latency_avg_ms: Option<f64>,
    pub(crate) latency_max_ms: Option<f64>,
    pub(crate) latency_mdev_ms: Option<f64>,
    pub(crate) packet_loss_ratio: Option<f64>,
    pub(crate) reason: Option<String>,
    pub(crate) throughput_mbps: Option<f64>,
    pub(crate) bytes: Option<i64>,
    pub(crate) metadata: serde_json::Value,
    pub(crate) observed_at: String,
    pub(crate) received_at: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct NetworkObservationTrendView {
    pub(crate) kind: String,
    pub(crate) plan_id: Option<Uuid>,
    pub(crate) topology_identity_hash: Option<String>,
    pub(crate) plan_name: Option<String>,
    pub(crate) interface_name: Option<String>,
    pub(crate) client_id: String,
    pub(crate) peer_client_id: Option<String>,
    pub(crate) bucket_start: Option<String>,
    pub(crate) bucket_secs: Option<i64>,
    pub(crate) retained: bool,
    pub(crate) sample_count: i64,
    /// Number of exact samples or retained source buckets represented by this trend.
    pub(crate) source_bucket_count: i64,
    /// Coarsest retained bucket used by the result; `None` means exact evidence only.
    pub(crate) effective_resolution_secs: Option<i64>,
    pub(crate) automatic_count: i64,
    pub(crate) manual_count: i64,
    pub(crate) healthy_count: i64,
    pub(crate) degraded_count: i64,
    pub(crate) latency_avg_ms: Option<f64>,
    pub(crate) latency_min_ms: Option<f64>,
    pub(crate) latency_max_ms: Option<f64>,
    pub(crate) packet_loss_avg_ratio: Option<f64>,
    pub(crate) throughput_avg_mbps: Option<f64>,
    pub(crate) throughput_max_mbps: Option<f64>,
    pub(crate) bytes_total: i64,
    pub(crate) latest_observed_at: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct NetworkOspfRecommendationView {
    pub(crate) recommendation_id: String,
    pub(crate) plan_id: Uuid,
    pub(crate) plan_name: String,
    pub(crate) interface_name: String,
    pub(crate) left_client_id: String,
    pub(crate) right_client_id: String,
    pub(crate) configured_bandwidth_mbps: u32,
    pub(crate) effective_bandwidth_mbps: u32,
    pub(crate) plan_ospf_cost: i32,
    pub(crate) recommended_ospf_cost: i32,
    pub(crate) left_recommended_ospf_cost: i32,
    pub(crate) right_recommended_ospf_cost: i32,
    pub(crate) cost_delta: i32,
    pub(crate) latency_avg_ms: Option<f64>,
    pub(crate) packet_loss_avg_ratio: Option<f64>,
    pub(crate) throughput_avg_mbps: Option<f64>,
    pub(crate) throughput_max_mbps: Option<f64>,
    pub(crate) sample_count: i64,
    pub(crate) degraded_count: i64,
    pub(crate) latest_observed_at: Option<String>,
    pub(crate) confidence: String,
    pub(crate) reason: String,
    pub(crate) evidence_summary: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct NetworkOspfUpdateEvidenceView {
    pub(crate) configured_bandwidth_mbps: u32,
    pub(crate) effective_bandwidth_mbps: u32,
    pub(crate) latency_avg_ms: Option<f64>,
    pub(crate) packet_loss_avg_ratio: Option<f64>,
    pub(crate) throughput_avg_mbps: Option<f64>,
    pub(crate) throughput_max_mbps: Option<f64>,
    pub(crate) sample_count: i64,
    pub(crate) degraded_count: i64,
    pub(crate) healthy_probe_streak: i64,
    pub(crate) required_healthy_probe_streak: i64,
    pub(crate) latest_observed_at: Option<String>,
    pub(crate) reason: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct NetworkOspfUpdatePlanView {
    pub(crate) recommendation_id: String,
    pub(crate) plan_id: Uuid,
    pub(crate) plan_revision: i64,
    pub(crate) plan_name: String,
    pub(crate) interface_name: String,
    pub(crate) left_client_id: String,
    pub(crate) right_client_id: String,
    pub(crate) control_mode: String,
    pub(crate) left_updater_source: String,
    pub(crate) right_updater_source: String,
    #[serde(rename = "left_adapter_template_id")]
    pub(crate) left_adapter_definition_id: Option<String>,
    #[serde(rename = "right_adapter_template_id")]
    pub(crate) right_adapter_definition_id: Option<String>,
    #[serde(rename = "left_adapter_template_name")]
    pub(crate) left_adapter_definition_name: Option<String>,
    #[serde(rename = "right_adapter_template_name")]
    pub(crate) right_adapter_definition_name: Option<String>,
    pub(crate) left_adapter_definition_hash: Option<String>,
    pub(crate) right_adapter_definition_hash: Option<String>,
    pub(crate) left_current_ospf_cost: Option<i32>,
    pub(crate) right_current_ospf_cost: Option<i32>,
    pub(crate) left_ospf_status: String,
    pub(crate) right_ospf_status: String,
    pub(crate) recommended_ospf_cost: i32,
    pub(crate) left_recommended_ospf_cost: i32,
    pub(crate) right_recommended_ospf_cost: i32,
    pub(crate) maximum_cost_delta: i32,
    pub(crate) status: String,
    pub(crate) confidence: String,
    pub(crate) requires_approval: bool,
    pub(crate) privilege_required: bool,
    pub(crate) mutation_mode: String,
    pub(crate) approval_scope: Vec<String>,
    pub(crate) evidence: NetworkOspfUpdateEvidenceView,
    pub(crate) change_summary: String,
    pub(crate) evidence_summary: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct AuditLogView {
    pub(crate) id: Uuid,
    pub(crate) actor_id: Option<Uuid>,
    pub(crate) action: String,
    pub(crate) target: String,
    pub(crate) command_hash: Option<String>,
    pub(crate) metadata: serde_json::Value,
    pub(crate) created_at: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct TunnelPlanView {
    pub(crate) id: Uuid,
    pub(crate) name: String,
    pub(crate) kind: TunnelKind,
    pub(crate) enabled: bool,
    pub(crate) revision: i64,
    pub(crate) left_client_id: String,
    pub(crate) right_client_id: String,
    pub(crate) recommended_ospf_cost: Option<i32>,
    pub(crate) left_recommended_ospf_cost: Option<i32>,
    pub(crate) right_recommended_ospf_cost: Option<i32>,
    pub(crate) ospf_status: String,
    pub(crate) left_ospf_status: String,
    pub(crate) right_ospf_status: String,
    pub(crate) desired_ospf_cost: Option<i32>,
    pub(crate) left_desired_ospf_cost: Option<i32>,
    pub(crate) right_desired_ospf_cost: Option<i32>,
    pub(crate) left_current_ospf_cost: Option<i32>,
    pub(crate) right_current_ospf_cost: Option<i32>,
    pub(crate) left_ospf_job_id: Option<Uuid>,
    pub(crate) right_ospf_job_id: Option<Uuid>,
    pub(crate) connection_assessment: String,
    pub(crate) connection_assessment_note: Option<String>,
    pub(crate) connection_assessed_at: Option<String>,
    pub(crate) connection_assessed_by: Option<Uuid>,
    pub(crate) left_runtime_config: TunnelPlanEndpointRuntimeConfigView,
    pub(crate) right_runtime_config: TunnelPlanEndpointRuntimeConfigView,
    pub(crate) input: TunnelPlanInput,
    pub(crate) plan: TunnelPlan,
    #[serde(serialize_with = "serialize_tunnel_builtin_credential_evidence")]
    pub(crate) builtin_credentials: Option<TunnelBuiltinCredentials>,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
    pub(crate) deleted_at: Option<String>,
    pub(crate) deleted_by: Option<Uuid>,
    pub(crate) deleted_reason: Option<String>,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum TunnelBuiltinCredentialEvidence<'a> {
    Wireguard {
        generation: u64,
        left: TunnelWireguardPublicEvidence<'a>,
        right: TunnelWireguardPublicEvidence<'a>,
    },
    Openvpn {
        generation: u64,
        left: TunnelOpenvpnPublicEvidence<'a>,
        right: TunnelOpenvpnPublicEvidence<'a>,
    },
}

#[derive(Serialize)]
struct TunnelWireguardPublicEvidence<'a> {
    public_key_base64: &'a str,
}

#[derive(Serialize)]
struct TunnelOpenvpnPublicEvidence<'a> {
    certificate_sha256_fingerprint: &'a str,
}

fn serialize_tunnel_builtin_credential_evidence<S>(
    credentials: &Option<TunnelBuiltinCredentials>,
    serializer: S,
) -> Result<S::Ok, S::Error>
where
    S: Serializer,
{
    let evidence = credentials.as_ref().map(|credentials| match credentials {
        TunnelBuiltinCredentials::Wireguard {
            generation,
            left,
            right,
        } => TunnelBuiltinCredentialEvidence::Wireguard {
            generation: *generation,
            left: TunnelWireguardPublicEvidence {
                public_key_base64: &left.public_key_base64,
            },
            right: TunnelWireguardPublicEvidence {
                public_key_base64: &right.public_key_base64,
            },
        },
        TunnelBuiltinCredentials::Openvpn {
            generation,
            left,
            right,
        } => TunnelBuiltinCredentialEvidence::Openvpn {
            generation: *generation,
            left: TunnelOpenvpnPublicEvidence {
                certificate_sha256_fingerprint: &left.certificate_sha256_fingerprint,
            },
            right: TunnelOpenvpnPublicEvidence {
                certificate_sha256_fingerprint: &right.certificate_sha256_fingerprint,
            },
        },
    });
    evidence.serialize(serializer)
}

#[derive(Clone, Debug, Serialize)]
#[serde(untagged)]
pub(crate) enum TunnelPlanListItem {
    Plan(Box<TunnelPlanView>),
    Corrupt(Box<TunnelPlanCorruptView>),
}

impl From<TunnelPlanView> for TunnelPlanListItem {
    fn from(value: TunnelPlanView) -> Self {
        Self::Plan(Box::new(value))
    }
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct TunnelPlanCorruptView {
    pub(crate) id: Uuid,
    pub(crate) name: String,
    pub(crate) kind: String,
    pub(crate) enabled: bool,
    pub(crate) revision: i64,
    pub(crate) left_client_id: String,
    pub(crate) right_client_id: String,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
    pub(crate) deleted_at: Option<String>,
    pub(crate) configuration_error: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct TunnelPlanEndpointRuntimeConfigView {
    pub(crate) client_id: String,
    pub(crate) desired: String,
    pub(crate) status: String,
    pub(crate) job_id: Option<Uuid>,
    pub(crate) error: Option<String>,
    pub(crate) updated_at: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct TunnelPlanMutationResponse {
    pub(crate) plan: TunnelPlanView,
    pub(crate) sync: Vec<RuntimeConfigDispatchView>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BulkTunnelPlanLifecycleItemRequest {
    pub(crate) plan_id: Uuid,
    pub(crate) expected_revision: i64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BulkTunnelPlanLifecycleRequest {
    #[serde(default)]
    pub(crate) reapply: bool,
    pub(crate) items: Vec<BulkTunnelPlanLifecycleItemRequest>,
    pub(crate) enabled: bool,
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct BulkTunnelPlanLifecycleOutcome {
    pub(crate) plan_id: Uuid,
    pub(crate) status: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) revision: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) error_code: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct BulkTunnelPlanLifecycleResponse {
    pub(crate) outcomes: Vec<BulkTunnelPlanLifecycleOutcome>,
    pub(crate) sync: Vec<RuntimeConfigDispatchView>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct TunnelPlanEvidenceClearTargetRequest {
    pub(crate) plan_id: String,
    pub(crate) expected_revision: i64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ClearTunnelPlanEvidenceRequest {
    pub(crate) targets: Vec<TunnelPlanEvidenceClearTargetRequest>,
    #[serde(default)]
    pub(crate) scope: TunnelPlanEvidenceClearScope,
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum TunnelPlanEvidenceClearScope {
    #[default]
    All,
    Speedtest,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct TunnelPlanEvidenceClearResult {
    pub(crate) plan_id: Uuid,
    pub(crate) name: String,
    pub(crate) reviewed_revision: i64,
    pub(crate) cleared_observation_count: u64,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct ClearTunnelPlanEvidenceResponse {
    pub(crate) results: Vec<TunnelPlanEvidenceClearResult>,
    pub(crate) plan_count: usize,
    pub(crate) cleared_observation_count: u64,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct AgentIdentityView {
    pub(crate) client_id: String,
    pub(crate) display_name: String,
    pub(crate) status: String,
    pub(crate) current_public_key_sha256_hex: String,
    pub(crate) tags: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct UpsertAgentIdentityRequest {
    #[serde(default)]
    pub(crate) client_id: Option<String>,
    pub(crate) client_public_key_hex: String,
    pub(crate) display_name: Option<String>,
    #[serde(default)]
    pub(crate) tags: Vec<String>,
    #[serde(default)]
    pub(crate) replace_existing_key: bool,
    #[serde(default)]
    pub(crate) confirmed: bool,
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct ClientKeyRevocationView {
    pub(crate) id: Uuid,
    pub(crate) client_id: String,
    pub(crate) public_key_sha256_hex: String,
    pub(crate) reason: Option<String>,
    pub(crate) revoked_by: Option<Uuid>,
    pub(crate) created_at: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct KeyLifecycleClientView {
    pub(crate) client_id: String,
    pub(crate) display_name: String,
    pub(crate) status: String,
    pub(crate) current_public_key_sha256_hex: Option<String>,
    pub(crate) current_key_revoked: bool,
    pub(crate) latest_revoked_at: Option<String>,
    pub(crate) latest_revocation_reason: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct KeyLifecycleReportView {
    pub(crate) suggested_client_id: String,
    pub(crate) direct_identity_client_count: usize,
    pub(crate) current_key_revoked_count: usize,
    pub(crate) revocation_count: usize,
    pub(crate) clients: Vec<KeyLifecycleClientView>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct CreateClientKeyRevocationRequest {
    #[serde(default)]
    pub(crate) confirmed: bool,
    pub(crate) reason: Option<String>,
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct GatewayIdentityValidationRequest {
    pub(crate) client_id: String,
    pub(crate) noise_public_key_hex: String,
}

#[derive(Debug, Serialize)]
pub(crate) struct GatewayIdentityValidationResponse {
    pub(crate) accepted: bool,
    pub(crate) message: String,
}

#[derive(Debug, Deserialize)]
pub(crate) struct CreateTunnelPlanRequest {
    #[serde(flatten)]
    pub(crate) input: TunnelPlanInput,
    #[serde(default)]
    pub(crate) enabled: bool,
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Debug)]
pub(crate) struct UpdateTunnelPlanRequest {
    pub(crate) input: TunnelPlanInput,
    pub(crate) expected_revision: i64,
    pub(crate) enabled: Option<bool>,
    pub(crate) confirmed: bool,
}

// Full edits must explicitly carry the new policy controls. Defaulting a missing
// modifier here could reset a saved asymmetric policy sent by an older client.
impl<'de> Deserialize<'de> for UpdateTunnelPlanRequest {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = serde_json::Value::deserialize(deserializer)?;
        if let Some(ospf) = value.get("ospf").and_then(serde_json::Value::as_object) {
            for field in [
                "left_cost_offset",
                "right_cost_offset",
                "left_cost_multiplier",
                "right_cost_multiplier",
                "cost_floor",
            ] {
                if !ospf.contains_key(field) {
                    return Err(serde::de::Error::custom(format!(
                        "ospf.{field} is required when updating a plan; upgrade the client"
                    )));
                }
            }
        }
        #[derive(Deserialize)]
        struct Wire {
            #[serde(flatten)]
            input: TunnelPlanInput,
            expected_revision: i64,
            #[serde(default)]
            enabled: Option<bool>,
            #[serde(default)]
            confirmed: bool,
        }
        let wire: Wire = serde_json::from_value(value).map_err(serde::de::Error::custom)?;
        Ok(Self {
            input: wire.input,
            expected_revision: wire.expected_revision,
            enabled: wire.enabled,
            confirmed: wire.confirmed,
        })
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct UpdateTunnelConnectionAssessmentRequest {
    pub(crate) expected_revision: i64,
    pub(crate) assessment: String,
    pub(crate) note: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct UpdateTunnelPlanOspfCostRequest {
    pub(crate) plan_revision: i64,
    pub(crate) recommendation_id: String,
    pub(crate) left_adapter_definition_hash: String,
    pub(crate) right_adapter_definition_hash: String,
    pub(crate) left_current_ospf_cost: Option<u16>,
    pub(crate) right_current_ospf_cost: Option<u16>,
    pub(crate) left_desired_ospf_cost: u16,
    pub(crate) right_desired_ospf_cost: u16,
    #[serde(default)]
    pub(crate) confirmed: bool,
    #[serde(default)]
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RefreshTunnelPlanOspfStatusRequest {}

#[derive(Debug, Serialize)]
pub(crate) struct TunnelPlanOspfJobsResponse {
    pub(crate) plan: TunnelPlanView,
    pub(crate) jobs: Vec<CreateJobResponse>,
    pub(crate) dispatch: Vec<TunnelPlanOspfDispatchView>,
}

#[derive(Debug, Serialize)]
pub(crate) struct TunnelPlanOspfDispatchView {
    pub(crate) endpoint_side: TunnelEndpointSide,
    pub(crate) client_id: String,
    pub(crate) job_id: Uuid,
    pub(crate) status: String,
    pub(crate) error: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct AllocateTunnelEndpointsRequest {
    #[serde(default)]
    pub(crate) plan_id: Option<Uuid>,
    #[serde(default)]
    pub(crate) ipv4_pool_cidr: Option<String>,
    #[serde(default)]
    pub(crate) ipv6_pool_cidr: Option<String>,
    #[serde(default)]
    pub(crate) reserved_addresses: Vec<String>,
    #[serde(default)]
    pub(crate) include_ipv4: Option<bool>,
    #[serde(default)]
    pub(crate) include_ipv6: Option<bool>,
    #[serde(default)]
    pub(crate) ipv4_prefix_len: Option<u8>,
    #[serde(default)]
    pub(crate) ipv6_prefix_len: Option<u8>,
    #[serde(default)]
    pub(crate) preferred_ipv4_tunnel: Option<TunnelAddressPair>,
    #[serde(default)]
    pub(crate) preferred_ipv6_tunnel: Option<TunnelAddressPair>,
}

#[derive(Debug, Serialize)]
pub(crate) struct AllocateTunnelEndpointsResponse {
    pub(crate) ipv4_tunnel: Option<TunnelAddressPair>,
    pub(crate) ipv6_tunnel: Option<TunnelAddressPair>,
    pub(crate) latency_primary_family: TunnelAddressFamily,
    pub(crate) conflicts: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct HistoryQuery {
    pub(crate) limit: Option<i64>,
}

/// With active_only, enumerate the open roster in immutable ID order.
/// Without it the legacy endpoint returns recent sessions newest first.
#[derive(Debug, Default, Deserialize)]
pub(crate) struct SessionListQuery {
    pub(crate) limit: Option<i64>,
    pub(crate) after_id: Option<Uuid>,
    #[serde(default)]
    pub(crate) active_only: bool,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub(crate) struct NetworkEvidenceQuery {
    pub(crate) limit: Option<i64>,
    pub(crate) window: Option<String>,
    pub(crate) start_unix: Option<i64>,
    pub(crate) end_unix: Option<i64>,
    pub(crate) plan_ids: Option<String>,
    pub(crate) client_id: Option<String>,
    pub(crate) source: Option<String>,
    pub(crate) kind: Option<String>,
    pub(crate) health: Option<String>,
    pub(crate) q: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub(crate) struct ListQuery {
    /// Lists with ascending ID order can seek by immutable ID.
    pub(crate) after_id: Option<Uuid>,
    pub(crate) limit: Option<i64>,
    pub(crate) offset: Option<i64>,
    pub(crate) sort: Option<String>,
    pub(crate) dir: Option<String>,
    pub(crate) q: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct TelemetryRollupQuery {
    pub(crate) limit: Option<i64>,
    pub(crate) client_id: Option<String>,
    pub(crate) bucket_secs: Option<i32>,
    #[serde(default)]
    pub(crate) latest: bool,
}

#[derive(Debug, Deserialize)]
pub(crate) struct TelemetrySampleQuery {
    pub(crate) limit: Option<i64>,
    pub(crate) client_id: Option<String>,
    pub(crate) start_unix: Option<u64>,
    pub(crate) end_unix: Option<u64>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct TelemetryNetworkRateQuery {
    pub(crate) limit: Option<i64>,
    pub(crate) client_id: Option<String>,
    pub(crate) interface: Option<String>,
    pub(crate) bucket_secs: Option<i32>,
    #[serde(default)]
    pub(crate) latest: bool,
}

#[derive(Debug, Deserialize)]
pub(crate) struct TelemetryTunnelQuery {
    pub(crate) limit: Option<i64>,
    pub(crate) client_id: Option<String>,
    pub(crate) interface: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CreateScheduleRequest {
    pub(crate) max_timeout_secs: Option<u64>,
    pub(crate) name: String,
    pub(crate) operation: Option<JobCommand>,
    pub(crate) event_argv_template: Option<Vec<String>>,
    #[serde(default)]
    pub(crate) selector_expression: String,
    pub(crate) target_client_ids: Vec<String>,
    pub(crate) trigger_kind: ScheduleTriggerKind,
    pub(crate) run_on: Option<ScheduleRunOn>,
    pub(crate) cron_expr: Option<String>,
    pub(crate) timezone: Option<String>,
    pub(crate) event_expression: Option<String>,
    #[serde(default = "default_schedule_enabled")]
    pub(crate) enabled: bool,
    pub(crate) catch_up_policy: Option<String>,
    pub(crate) catch_up_limit: Option<i32>,
    pub(crate) retry_delay_secs: Option<i64>,
    #[serde(default = "default_schedule_max_failures")]
    pub(crate) max_failures: i32,
    #[serde(default)]
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct UpdateScheduleRequest {
    pub(crate) max_timeout_secs: Option<u64>,
    pub(crate) name: String,
    pub(crate) operation: Option<JobCommand>,
    pub(crate) event_argv_template: Option<Vec<String>>,
    #[serde(default)]
    pub(crate) selector_expression: String,
    pub(crate) target_client_ids: Vec<String>,
    pub(crate) expected_selector_expression: String,
    pub(crate) expected_target_client_ids: Vec<String>,
    pub(crate) expected_definition_revision: i64,
    pub(crate) trigger_kind: ScheduleTriggerKind,
    pub(crate) run_on: Option<ScheduleRunOn>,
    pub(crate) cron_expr: Option<String>,
    pub(crate) timezone: Option<String>,
    pub(crate) event_expression: Option<String>,
    #[serde(default = "default_schedule_enabled")]
    pub(crate) enabled: bool,
    pub(crate) catch_up_policy: Option<String>,
    pub(crate) catch_up_limit: Option<i32>,
    pub(crate) retry_delay_secs: Option<i64>,
    #[serde(default = "default_schedule_max_failures")]
    pub(crate) max_failures: i32,
    #[serde(default)]
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct DeferScheduleRequest {
    pub(crate) deferred_until: String,
    pub(crate) expected_definition_revision: i64,
    #[serde(default)]
    pub(crate) reason: Option<String>,
    #[serde(default)]
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct SchedulePrivilegeMutationRequest {
    pub(crate) expected_definition_revision: i64,
    #[serde(default)]
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct UpdateScheduleTargetsRequest {
    pub(crate) expected_definition_revision: i64,
    #[serde(default)]
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BulkUpdateScheduleTargetsItemRequest {
    pub(crate) schedule_id: Uuid,
    pub(crate) expected_definition_revision: i64,
    #[serde(default)]
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BulkUpdateScheduleTargetsRequest {
    pub(crate) items: Vec<BulkUpdateScheduleTargetsItemRequest>,
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct BulkUpdateScheduleTargetsOutcome {
    pub(crate) schedule_id: Uuid,
    pub(crate) status: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) schedule: Option<ScheduleView>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) error_code: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct BulkUpdateScheduleTargetsResponse {
    pub(crate) outcomes: Vec<BulkUpdateScheduleTargetsOutcome>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct ScheduleView {
    pub(crate) is_backup_policy: bool,
    pub(crate) last_job_id: Option<Uuid>,
    pub(crate) last_job_status: Option<String>,
    pub(crate) last_job_created_at: Option<String>,
    pub(crate) last_job_completed_at: Option<String>,
    pub(crate) last_job_error: Option<String>,
    pub(crate) max_timeout_secs: Option<u64>,
    pub(crate) id: Uuid,
    pub(crate) name: String,
    pub(crate) enabled: bool,
    pub(crate) trigger_kind: ScheduleTriggerKind,
    pub(crate) run_on: ScheduleRunOn,
    pub(crate) definition_revision: i64,
    pub(crate) command_type: String,
    pub(crate) operation: Option<JobCommand>,
    pub(crate) event_argv_template: Option<Vec<String>>,
    pub(crate) operation_error: Option<String>,
    pub(crate) operation_payload_hash: String,
    pub(crate) selector_expression: String,
    pub(crate) target_client_ids: Vec<String>,
    pub(crate) cron_expr: Option<String>,
    pub(crate) event_expression: Option<String>,
    pub(crate) event_armed_at: Option<String>,
    pub(crate) timezone: Option<String>,
    pub(crate) next_runs: Vec<String>,
    pub(crate) cadence_error: Option<String>,
    pub(crate) catch_up_policy: Option<String>,
    pub(crate) catch_up_limit: Option<i32>,
    pub(crate) retry_delay_secs: Option<i64>,
    pub(crate) max_failures: i32,
    pub(crate) failure_count: i32,
    pub(crate) last_error: Option<String>,
    pub(crate) next_run_at: Option<String>,
    pub(crate) last_run_at: Option<String>,
    pub(crate) deferred_until: Option<String>,
    pub(crate) deleted_at: Option<String>,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ScheduleTriggerKind {
    Cron,
    Event,
}

impl ScheduleTriggerKind {
    pub(crate) fn default_run_on(self) -> ScheduleRunOn {
        match self {
            Self::Cron => ScheduleRunOn::AllAtOnce,
            Self::Event => ScheduleRunOn::TriggeredOnly,
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ScheduleRunOn {
    AllAtOnce,
    TriggeredOnly,
}

impl ScheduleRunOn {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::AllAtOnce => "all_at_once",
            Self::TriggeredOnly => "triggered_only",
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct PreviewEventScheduleTemplateRequest {
    pub(crate) event_expression: String,
    pub(crate) event_argv_template: Option<Vec<String>>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct EventScheduleTemplatePreviewContext {
    pub(crate) event_kind: String,
    pub(crate) alert_title: String,
    pub(crate) alert_category: String,
    pub(crate) alert_severity: String,
    pub(crate) policy_name: String,
    pub(crate) policy_rule_name: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct EventScheduleTemplateElementPreview {
    pub(crate) index: usize,
    pub(crate) template: String,
    pub(crate) rendered: Option<String>,
    pub(crate) error_code: Option<String>,
    pub(crate) error_message: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct EventScheduleTemplateEdgePreview {
    pub(crate) rendered_argv: Option<Vec<String>>,
    pub(crate) context: EventScheduleTemplatePreviewContext,
    pub(crate) elements: Vec<EventScheduleTemplateElementPreview>,
    pub(crate) rendered_hash: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct EventScheduleTemplatePreviewResponse {
    pub(crate) uses_default_noop: bool,
    pub(crate) template_argv: Vec<String>,
    pub(crate) previews: Vec<EventScheduleTemplateEdgePreview>,
    pub(crate) template_hash: String,
}

fn default_schedule_enabled() -> bool {
    true
}

fn default_schedule_max_failures() -> i32 {
    // -1 disables failure-based pausing; nonnegative values count failures
    // tolerated before pausing on the next failure.
    -1
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CreateTagRequest {
    pub(crate) name: String,
    #[serde(default)]
    pub(crate) confirmed: bool,
    #[serde(default)]
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct AssignTagRequest {
    pub(crate) tag: String,
    #[serde(default)]
    pub(crate) confirmed: bool,
    #[serde(default)]
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum BulkTagMutationAction {
    Add,
    Remove,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BulkTagMutationRequest {
    pub(crate) action: BulkTagMutationAction,
    pub(crate) tag: String,
    pub(crate) selector_expression: String,
    pub(crate) target_client_ids: Vec<String>,
    #[serde(default)]
    pub(crate) confirmed: bool,
    #[serde(default)]
    pub(crate) preview_hash: Option<String>,
    #[serde(default)]
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct DeleteTagRequest {
    #[serde(default)]
    pub(crate) confirmed: bool,
    #[serde(default)]
    pub(crate) preview_hash: Option<String>,
    #[serde(default)]
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct UpdateTagOrderRequest {
    pub(crate) ordered_tags: Vec<String>,
    pub(crate) namespace_natural_sort_enabled: bool,
}

/// With the servers of each tag, or only the tags in their order.
#[derive(Clone, Debug, Serialize)]
pub(crate) struct TagOrderState<T = TagView> {
    pub(crate) tags: Vec<T>,
    pub(crate) namespace_natural_sort_enabled: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub(crate) struct TagPlace {
    pub(crate) name: String,
    pub(crate) display_order: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(untagged)]
pub(crate) enum TagOrderAnswer {
    Servers(TagOrderState),
    Places(TagOrderState<TagPlace>),
}

impl From<TagOrderState> for TagOrderState<TagPlace> {
    fn from(order: TagOrderState) -> Self {
        Self {
            tags: order
                .tags
                .into_iter()
                .map(|tag| TagPlace {
                    name: tag.name,
                    display_order: tag.display_order,
                })
                .collect(),
            namespace_natural_sort_enabled: order.namespace_natural_sort_enabled,
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct TagOrderQuery {
    /// `false` leaves out the servers, which repeat once for every tag.
    pub(crate) include_clients: Option<bool>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct TagMutationResponse {
    pub(crate) tag: String,
    pub(crate) action: String,
    pub(crate) preview_hash: String,
    pub(crate) target_count: usize,
    pub(crate) changed_count: usize,
    pub(crate) skipped_count: usize,
    pub(crate) affected: Vec<AgentView>,
    pub(crate) schedule_impacts: Vec<ScheduleImpactView>,
    pub(crate) confirmation_required: bool,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct ScheduleImpactView {
    pub(crate) schedule_id: Uuid,
    pub(crate) name: String,
    pub(crate) command_type: String,
    pub(crate) selector_expression: String,
    pub(crate) before_target_count: usize,
    pub(crate) after_target_count: usize,
    pub(crate) added_target_count: usize,
    pub(crate) removed_target_count: usize,
    pub(crate) unchanged_target_count: usize,
    pub(crate) added_targets: Vec<AgentView>,
    pub(crate) removed_targets: Vec<AgentView>,
    pub(crate) summary: String,
}

#[derive(Debug, Deserialize)]
pub(crate) struct UpdateAgentAliasRequest {
    pub(crate) display_name: String,
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BulkResolveRequest {
    #[serde(default)]
    pub(crate) selector_expression: String,
}

#[derive(Debug, Serialize)]
pub(crate) struct BulkResolveResponse {
    pub(crate) targets: Vec<AgentView>,
    pub(crate) target_count: usize,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BulkResolveManyItem {
    #[serde(default)]
    pub(crate) selector_expression: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BulkResolveManyRequest {
    pub(crate) items: Vec<BulkResolveManyItem>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct BulkResolveManyOutcome {
    pub(crate) selector_expression: String,
    pub(crate) target_client_ids: Vec<String>,
    pub(crate) target_count: usize,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct BulkResolveManyResponse {
    pub(crate) outcomes: Vec<BulkResolveManyOutcome>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub(crate) enum WsEvent {
    Hello {
        service: String,
        stream: String,
    },
    FleetSnapshot {
        summary: FleetSummary,
        agents: Vec<AgentView>,
    },
    AgentUpdated {
        client_id: String,
        gateway_id: String,
    },
    FleetStateInvalidated,
    FleetTelemetryInvalidated,
    JobRejected {
        job_id: Uuid,
        status: String,
    },
    JobDetailsInvalidated {
        job_ids: Vec<Uuid>,
    },
    TerminalOutputRecorded {
        job_id: Uuid,
        client_id: String,
        session_id: Uuid,
        terminal_seq: Option<u64>,
        done: bool,
    },
    JobFinished {
        job_id: Uuid,
        status: String,
    },
    BackupArtifactRecorded {
        backup_request_id: Uuid,
        client_id: String,
        artifact_id: Uuid,
    },
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CreateJobRequest {
    #[serde(default)]
    pub(crate) job_id: Option<Uuid>,
    #[serde(default)]
    pub(crate) selector_expression: String,
    pub(crate) target_client_ids: Vec<String>,
    #[serde(default)]
    pub(crate) destructive: bool,
    #[serde(default)]
    pub(crate) confirmed: bool,
    pub(crate) command: String,
    #[serde(default)]
    pub(crate) argv: Vec<String>,
    #[serde(default)]
    pub(crate) operation: Option<JobCommand>,
    #[serde(default)]
    pub(crate) max_timeout_secs: Option<u64>,
    #[serde(default)]
    pub(crate) force_unprivileged: bool,
    pub(crate) privileged: bool,
    #[serde(default)]
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
    #[serde(default)]
    pub(crate) rollout: Option<JobRolloutPolicy>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct JobRolloutTargetView {
    pub(crate) client_id: String,
    pub(crate) batch_index: u16,
    pub(crate) status: String,
    pub(crate) message: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct JobRolloutView {
    pub(crate) review_hash: Option<String>,
    pub(crate) job_id: Uuid,
    pub(crate) status: String,
    pub(crate) canary_client_ids: Vec<String>,
    pub(crate) batch_size: u16,
    pub(crate) max_failures: u16,
    pub(crate) pause_after_canary: bool,
    pub(crate) batch_delay_secs: u32,
    pub(crate) current_batch: u16,
    pub(crate) total_batches: u16,
    pub(crate) failure_baseline: u16,
    pub(crate) pause_reason: Option<String>,
    pub(crate) next_batch_at: String,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
    pub(crate) completed_at: Option<String>,
    pub(crate) targets: Vec<JobRolloutTargetView>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct UpdateJobRolloutRequest {
    pub(crate) review_hash: Option<String>,
    #[serde(default)]
    pub(crate) confirmed: bool,
    pub(crate) reason: Option<String>,
}

#[derive(Debug, Serialize)]
pub(crate) struct CreateJobTargetCounts {
    pub(crate) total: usize,
    pub(crate) queued: usize,
    pub(crate) dispatching: usize,
    pub(crate) running: usize,
    pub(crate) completed: usize,
    pub(crate) skipped: usize,
    pub(crate) rejected: usize,
    pub(crate) failed: usize,
    pub(crate) agent_lost: usize,
    pub(crate) agent_timeout: usize,
    pub(crate) control_timeout: usize,
    pub(crate) canceled: usize,
}

#[derive(Debug, Serialize)]
pub(crate) struct CreateJobResponse {
    pub(crate) job_id: Uuid,
    pub(crate) target_count: usize,
    pub(crate) status: String,
    pub(crate) max_timeout_secs: u64,
    pub(crate) max_job_timeout_secs: u64,
    pub(crate) control_deadline_extra_secs: u64,
    pub(crate) target_counts: CreateJobTargetCounts,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) recovery: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct JobApprovalView {
    pub(crate) job_recorded: bool,
    pub(crate) id: Uuid,
    pub(crate) status: String,
    pub(crate) job_id: Uuid,
    pub(crate) command_type: String,
    pub(crate) selector_expression: String,
    pub(crate) target_client_ids: Vec<String>,
    pub(crate) target_count: usize,
    pub(crate) privileged: bool,
    pub(crate) destructive: bool,
    pub(crate) force_unprivileged: bool,
    pub(crate) max_timeout_secs: u64,
    pub(crate) payload_hash: String,
    pub(crate) request_fingerprint: String,
    pub(crate) requester_id: Option<Uuid>,
    pub(crate) requester_username: String,
    pub(crate) requester_role: String,
    pub(crate) requested_at: String,
    pub(crate) request_reason: Option<String>,
    pub(crate) risk: String,
    pub(crate) decision_by: Option<Uuid>,
    pub(crate) decision_username: Option<String>,
    pub(crate) decision_reason: Option<String>,
    pub(crate) decided_at: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CreateJobApprovalRequest {
    #[serde(default)]
    pub(crate) approval_id: Option<Uuid>,
    pub(crate) job: CreateJobRequest,
    pub(crate) reason: Option<String>,
    pub(crate) risk: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct DecideJobApprovalRequest {
    #[serde(default)]
    pub(crate) confirmed: bool,
    pub(crate) reason: Option<String>,
}

#[derive(Debug, Serialize)]
pub(crate) struct JobApprovalDecisionResponse {
    pub(crate) approval: JobApprovalView,
    pub(crate) job: Option<CreateJobResponse>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CreateMigrationRunRequest {
    pub(crate) link: CreateMigrationLinkRequest,
    pub(crate) job: CreateJobRequest,
}

#[derive(Debug, Serialize)]
pub(crate) struct CreateMigrationRunResponse {
    pub(crate) migration_link: MigrationLinkView,
    pub(crate) restore_job: CreateJobResponse,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CancelJobRequest {
    #[serde(default)]
    pub(crate) reason: Option<String>,
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Debug, Serialize)]
pub(crate) struct CancelJobTargetResult {
    pub(crate) client_id: String,
    pub(crate) acked: bool,
    pub(crate) accepted: bool,
    pub(crate) applied: bool,
    pub(crate) message: String,
}

#[derive(Debug, Serialize)]
pub(crate) struct CancelJobResponse {
    pub(crate) job_id: Uuid,
    pub(crate) requested_targets: usize,
    pub(crate) pending_canceled: usize,
    pub(crate) cancel_acks: Vec<CancelJobTargetResult>,
    pub(crate) status: Option<String>,
}

#[derive(Debug, Serialize)]
pub(crate) struct ErrorResponse {
    pub(crate) error: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) message: Option<String>,
    pub(crate) recovery: String,
    pub(crate) status: u16,
}
