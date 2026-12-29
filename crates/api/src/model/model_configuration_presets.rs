use serde::{Deserialize, Serialize};
use uuid::Uuid;
use vpsman_common::{PrivilegeAssertion, RuntimeTunnelCommand};

use crate::model::RuntimeConfigDispatchView;

pub(crate) const CONFIGURATION_BEHAVIORS: &[&str] = &[
    "host_metrics",
    "latency_probe",
    "ospf_update_command",
    "process_inventory",
    "user_sessions",
    "command_execution",
];

#[derive(Clone, Debug)]
pub(crate) struct ResolvedOspfCommandSource {
    pub(crate) origin: String,
    pub(crate) id: Uuid,
    pub(crate) name: String,
    pub(crate) definition_hash: String,
    pub(crate) status: RuntimeTunnelCommand,
    pub(crate) update: RuntimeTunnelCommand,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct ConfigurationPresetView {
    pub(crate) id: Uuid,
    pub(crate) behavior: String,
    pub(crate) name: String,
    pub(crate) kind: String,
    pub(crate) is_default: bool,
    pub(crate) description: Option<String>,
    pub(crate) definition: serde_json::Value,
    pub(crate) effective_vps_count: i64,
    pub(crate) override_vps_count: i64,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
}

#[derive(Clone, Debug)]
pub(crate) struct ConfigurationPresetOverrideRecord {
    pub(crate) client_id: String,
    pub(crate) behavior: String,
    pub(crate) preset_id: Uuid,
    pub(crate) updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ConfigurationPresetQuery {
    pub(crate) behavior: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CreateConfigurationPresetRequest {
    pub(crate) behavior: String,
    pub(crate) name: String,
    pub(crate) description: Option<String>,
    pub(crate) definition: serde_json::Value,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CloneConfigurationPresetRequest {
    pub(crate) name: String,
    pub(crate) description: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct PreviewConfigurationPresetRequest {
    pub(crate) description: Option<String>,
    pub(crate) definition: serde_json::Value,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct UpdateConfigurationPresetRequest {
    pub(crate) description: Option<String>,
    pub(crate) definition: serde_json::Value,
    pub(crate) preview_hash: String,
    #[serde(default)]
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct ConfigurationPresetPreviewView {
    pub(crate) preset_id: Uuid,
    pub(crate) behavior: String,
    pub(crate) name: String,
    pub(crate) current_description: Option<String>,
    #[serde(skip_serializing)]
    pub(crate) current_updated_at: String,
    pub(crate) candidate_description: Option<String>,
    pub(crate) current_definition: serde_json::Value,
    pub(crate) candidate_definition: serde_json::Value,
    pub(crate) changed_keys: Vec<String>,
    pub(crate) affected_client_ids: Vec<String>,
    pub(crate) affected_client_count: i64,
    pub(crate) sections: serde_json::Value,
    pub(crate) toml: String,
    pub(crate) preview_hash: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct UpdateConfigurationPresetResponse {
    pub(crate) preset: ConfigurationPresetView,
    pub(crate) preview: ConfigurationPresetPreviewView,
    pub(crate) sync: Vec<RuntimeConfigDispatchView>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ConfigurationSourceQuery {
    pub(crate) client_id: Option<String>,
    pub(crate) behavior: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct ConfigurationRuntimeSyncView {
    pub(crate) state: String,
    pub(crate) reason: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct ConfigurationReadinessView {
    pub(crate) state: String,
    pub(crate) reason: String,
    pub(crate) evidence: serde_json::Value,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct ConfigurationSourceView {
    pub(crate) client_id: String,
    pub(crate) behavior: String,
    pub(crate) effective_preset_id: Uuid,
    pub(crate) effective_preset_name: String,
    pub(crate) effective_preset_kind: String,
    pub(crate) selection_origin: String,
    pub(crate) override_updated_at: Option<String>,
    pub(crate) runtime_sync: ConfigurationRuntimeSyncView,
    pub(crate) readiness: ConfigurationReadinessView,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ConfigurationOverrideAction {
    Set,
    Reset,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct PreviewConfigurationSourceOverrideRequest {
    pub(crate) action: ConfigurationOverrideAction,
    pub(crate) behavior: String,
    pub(crate) preset_id: Option<Uuid>,
    #[serde(default)]
    pub(crate) selector_expression: String,
    pub(crate) target_client_ids: Vec<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ApplyConfigurationSourceOverrideRequest {
    pub(crate) action: ConfigurationOverrideAction,
    pub(crate) behavior: String,
    pub(crate) preset_id: Option<Uuid>,
    #[serde(default)]
    pub(crate) selector_expression: String,
    pub(crate) target_client_ids: Vec<String>,
    pub(crate) preview_hash: String,
    #[serde(default)]
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct ConfigurationSourceChangeView {
    pub(crate) client_id: String,
    pub(crate) before_preset_id: Uuid,
    pub(crate) before_preset_name: String,
    pub(crate) before_origin: String,
    pub(crate) after_preset_id: Uuid,
    pub(crate) after_preset_name: String,
    pub(crate) after_origin: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct ConfigurationSourceOverridePreviewView {
    pub(crate) action: ConfigurationOverrideAction,
    pub(crate) behavior: String,
    pub(crate) preset: Option<ConfigurationPresetView>,
    pub(crate) selector_expression: String,
    pub(crate) target_count: usize,
    pub(crate) targets: Vec<ConfigurationSourceChangeView>,
    pub(crate) preview_hash: String,
}

impl ConfigurationSourceChangeView {
    pub(crate) fn changes_assignment(&self) -> bool {
        self.before_preset_id != self.after_preset_id || self.before_origin != self.after_origin
    }
}

impl ConfigurationSourceOverridePreviewView {
    /// A mixed selection is reviewed as a whole. Servers already at the
    /// requested assignment need no write and no new application attempt.
    /// Repeating an entirely identical explicit assignment retains the
    /// existing check-again operation for an out-of-date server.
    pub(crate) fn application_clients(&self) -> Vec<String> {
        let check_only = self.check_only();
        self.targets
            .iter()
            .filter(|target| check_only || target.changes_assignment())
            .map(|target| target.client_id.clone())
            .collect()
    }
    pub(crate) fn check_only(&self) -> bool {
        matches!(self.action, ConfigurationOverrideAction::Set)
            && !self
                .targets
                .iter()
                .any(ConfigurationSourceChangeView::changes_assignment)
    }
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct ApplyConfigurationSourceOverrideResponse {
    #[serde(flatten)]
    pub(crate) preview: ConfigurationSourceOverridePreviewView,
    pub(crate) sync: Vec<RuntimeConfigDispatchView>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct EffectiveAgentConfigQuery {
    pub(crate) client_id: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct EffectiveAgentConfigView {
    pub(crate) client_id: String,
    pub(crate) sections: serde_json::Value,
    pub(crate) toml: String,
    pub(crate) sources: Vec<ConfigurationSourceView>,
    pub(crate) generated_at: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct NetworkAdapterDefinitionView {
    pub(crate) id: Uuid,
    pub(crate) adapter_kind: String,
    pub(crate) name: String,
    pub(crate) description: Option<String>,
    pub(crate) definition: serde_json::Value,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
    #[serde(default)]
    pub(crate) port_forward_rule_count: i64,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct NetworkAdapterDefinitionQuery {
    pub(crate) adapter_kind: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct UpsertNetworkAdapterDefinitionRequest {
    pub(crate) adapter_kind: String,
    pub(crate) name: String,
    pub(crate) description: Option<String>,
    pub(crate) definition: serde_json::Value,
}

#[derive(Clone, Debug, Deserialize)]
pub(crate) struct UpdateNetworkAdapterDefinitionRequest {
    #[serde(flatten)]
    pub(crate) candidate: UpsertNetworkAdapterDefinitionRequest,
    pub(crate) review_hash: String,
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct UpdateNetworkAdapterMetadataRequest {
    pub(crate) expected_updated_at: String,
    pub(crate) name: String,
    pub(crate) description: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct NetworkAdapterEndpointView {
    pub(crate) side: &'static str,
    pub(crate) client_id: String,
    pub(crate) peer_id: String,
    pub(crate) verification: Option<String>,
    pub(crate) observed_cost: Option<i32>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct NetworkAdapterAffectedResourceView {
    pub(crate) revision: i64,
    pub(crate) endpoints: Vec<NetworkAdapterEndpointView>,
    pub(crate) mapping_count: Option<usize>,
    pub(crate) protocol: Option<String>,
    pub(crate) kind: String,
    pub(crate) resource_id: Uuid,
    pub(crate) resource_name: String,
    pub(crate) client_ids: Vec<String>,
    pub(crate) enabled: bool,
    pub(crate) cleanup_pending: bool,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct NetworkAdapterPreviewResponse {
    pub(crate) current_updated_at: String,
    pub(crate) review_hash: String,
    pub(crate) change_kind: String,
    pub(crate) affected_resources: Vec<NetworkAdapterAffectedResourceView>,
    pub(crate) target_client_ids: Vec<String>,
}

#[derive(Debug, Serialize)]
pub(crate) struct NetworkAdapterUsageView {
    pub(crate) definition: NetworkAdapterDefinitionView,
    pub(crate) affected_resources: Vec<NetworkAdapterAffectedResourceView>,
    pub(crate) target_client_ids: Vec<String>,
}

#[derive(Debug, Serialize)]
pub(crate) struct NetworkAdapterMutationResponse {
    pub(crate) definition: NetworkAdapterDefinitionView,
    pub(crate) sync: Vec<RuntimeConfigDispatchView>,
}
