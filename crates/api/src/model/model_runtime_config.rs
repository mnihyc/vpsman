use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;
use vpsman_common::{AgentRuntimeConfig, PrivilegeAssertion};

use crate::model::RuntimeConfigDispatchView;

#[derive(Clone, Debug, Serialize)]
pub(crate) struct RuntimeConfigOverrideView {
    pub(crate) client_id: String,
    pub(crate) toml: String,
    pub(crate) reason: String,
    pub(crate) updated_at: String,
    pub(crate) updated_by: Option<Uuid>,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum RuntimeRetryScope {
    Settings,
    Tunnels,
    Forwarding,
    TunnelsAndForwarding,
}

impl RuntimeRetryScope {
    // An agent accepts a new snapshot even when its hooks fail. Sending the
    // same document again would otherwise skip the failed resources.
    pub(crate) fn for_failure(
        previous: Option<&AgentRuntimeConfig>,
        failed: &AgentRuntimeConfig,
        reason: &str,
    ) -> Self {
        use vpsman_common::{
            port_forwarding_snapshots_match, runtime_config_reconcile_scope_from_reason,
            runtime_tunnel_snapshot_sets_match, RuntimeConfigReconcileResource as Resource,
        };
        let previous = previous.map(|config| &config.network);
        let scope = runtime_config_reconcile_scope_from_reason(reason);
        let tunnels = scope.includes(Resource::RuntimeTunnels)
            || !runtime_tunnel_snapshot_sets_match(
                previous.map_or(&[][..], |network| {
                    network.runtime_status_telemetry_plans.as_slice()
                }),
                &failed.network.runtime_status_telemetry_plans,
            );
        let forwarding = scope.includes(Resource::PortForwarding)
            || !port_forwarding_snapshots_match(
                previous
                    .map(|network| &network.port_forwarding)
                    .unwrap_or(&Default::default()),
                &failed.network.port_forwarding,
            );
        match (tunnels, forwarding) {
            (false, false) => Self::Settings,
            (true, false) => Self::Tunnels,
            (false, true) => Self::Forwarding,
            (true, true) => Self::TunnelsAndForwarding,
        }
    }

    /// Reuse the resource requests understood by installed agents. Preserve
    /// explicit table repair and authoritative reconnect semantics.
    pub(crate) fn reason(self, originally: &str) -> &'static str {
        match (self, originally) {
            (Self::Settings, _) => "operator_runtime_config_retry",
            (Self::Tunnels, _) => "agent_reconnect_runtime_tunnels_sync",
            (Self::Forwarding, "port_forward_table_reapply" | "port_forward_bulk_reapply") => {
                "port_forward_table_reapply"
            }
            (Self::Forwarding, _) => "agent_reconnect_port_forwarding_sync",
            (Self::TunnelsAndForwarding, "agent_reconnect_authoritative_sync") => {
                "agent_reconnect_authoritative_sync"
            }
            (Self::TunnelsAndForwarding, "agent_reconnect_authoritative_port_forwarding_sync") => {
                "agent_reconnect_authoritative_port_forwarding_sync"
            }
            (Self::TunnelsAndForwarding, _) => "agent_reconnect_network_resources_sync",
        }
    }
}

/// Signed in this field order. The failed job, desired state and scope are
/// a single unit. A stale selection must be reviewed again.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RuntimeRetryTarget {
    pub(crate) client_id: String,
    pub(crate) revision: String,
    pub(crate) failed_job_id: Uuid,
    pub(crate) scope: RuntimeRetryScope,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RuntimeRetryRequest {
    pub(crate) targets: Vec<RuntimeRetryTarget>,
    pub(crate) confirmed: bool,
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct RuntimeConfigApplyStateView {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) retry_scope: Option<RuntimeRetryScope>,
    pub(crate) source_revision: Option<String>,
    pub(crate) reconciled_revision: Option<String>,
    pub(crate) client_id: String,
    pub(crate) applied_version: Option<u64>,
    pub(crate) applied_content_hash: Option<String>,
    pub(crate) applied_job_id: Option<Uuid>,
    pub(crate) applied_at: Option<String>,
    pub(crate) pending_version: Option<u64>,
    pub(crate) pending_content_hash: Option<String>,
    pub(crate) pending_job_id: Option<Uuid>,
    pub(crate) pending_reason: Option<String>,
    pub(crate) pending_status: Option<String>,
    pub(crate) pending_error: Option<String>,
    pub(crate) pending_updated_at: Option<String>,
    pub(crate) updated_at: String,
}

#[derive(Clone, Debug)]
pub(crate) struct RuntimeConfigApplyStateRecord {
    pub(crate) source_revision: Option<String>,
    pub(crate) reconciled_revision: Option<String>,
    pub(crate) client_id: String,
    pub(crate) applied_version: Option<u64>,
    pub(crate) applied_content_hash: Option<String>,
    pub(crate) applied_config: Option<AgentRuntimeConfig>,
    pub(crate) applied_job_id: Option<Uuid>,
    pub(crate) applied_at: Option<String>,
    pub(crate) pending_version: Option<u64>,
    pub(crate) pending_content_hash: Option<String>,
    pub(crate) pending_config: Option<AgentRuntimeConfig>,
    pub(crate) pending_job_id: Option<Uuid>,
    pub(crate) pending_reason: Option<String>,
    pub(crate) pending_status: Option<String>,
    pub(crate) pending_error: Option<String>,
    pub(crate) pending_updated_at: Option<String>,
    pub(crate) updated_at: String,
}

impl RuntimeConfigApplyStateRecord {
    pub(crate) fn view(&self) -> RuntimeConfigApplyStateView {
        let retry_scope = if self.pending_status.as_deref() == Some("failed")
            && self.pending_job_id.is_some()
            && self.source_revision.is_some()
            && self.source_revision == self.reconciled_revision
        {
            self.pending_config.as_ref().map(|pending| {
                RuntimeRetryScope::for_failure(
                    self.applied_config.as_ref(),
                    pending,
                    self.pending_reason.as_deref().unwrap_or_default(),
                )
            })
        } else {
            None
        };
        RuntimeConfigApplyStateView {
            retry_scope,
            source_revision: self.source_revision.clone(),
            reconciled_revision: self.reconciled_revision.clone(),
            client_id: self.client_id.clone(),
            applied_version: self.applied_version,
            applied_content_hash: self.applied_content_hash.clone(),
            applied_job_id: self.applied_job_id,
            applied_at: self.applied_at.clone(),
            pending_version: self.pending_version,
            pending_content_hash: self.pending_content_hash.clone(),
            pending_job_id: self.pending_job_id,
            pending_reason: self.pending_reason.clone(),
            pending_status: self.pending_status.clone(),
            pending_error: self.pending_error.clone(),
            pending_updated_at: self.pending_updated_at.clone(),
            updated_at: self.updated_at.clone(),
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum RuntimeConfigOverrideCandidate {
    Toml { toml: String },
    Structured { value: Value },
    Reset,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RuntimeConfigOverridePreviewRequest {
    pub(crate) candidate: RuntimeConfigOverrideCandidate,
    #[serde(default)]
    pub(crate) reason: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RuntimeConfigOverrideApplyRequest {
    pub(crate) candidate: RuntimeConfigOverrideCandidate,
    #[serde(default)]
    pub(crate) reason: Option<String>,
    pub(crate) expected_override_revision: String,
    pub(crate) expected_desired_hash: String,
    pub(crate) preview_hash: String,
    #[serde(default)]
    pub(crate) confirmed: bool,
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RuntimeConfigBulkPreviewRequest {
    #[serde(default)]
    pub(crate) selector_expression: String,
    pub(crate) target_client_ids: Vec<String>,
    pub(crate) patch: String,
    #[serde(default)]
    pub(crate) reason: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RuntimeConfigBulkApplyRequest {
    #[serde(default)]
    pub(crate) selector_expression: String,
    pub(crate) target_client_ids: Vec<String>,
    pub(crate) patch: String,
    #[serde(default)]
    pub(crate) reason: Option<String>,
    pub(crate) preview_hash: String,
    #[serde(default)]
    pub(crate) confirmed: bool,
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct RuntimeConfigSavedOverrideView {
    pub(crate) exists: bool,
    pub(crate) toml: String,
    pub(crate) parsed: Option<Value>,
    pub(crate) diagnostic: Option<String>,
    pub(crate) reason: Option<String>,
    pub(crate) updated_at: Option<String>,
    pub(crate) updated_by: Option<Uuid>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct RuntimeConfigFieldPolicyView {
    pub(crate) pointer: String,
    pub(crate) path: String,
    pub(crate) label: String,
    pub(crate) value_type: String,
    pub(crate) control: String,
    pub(crate) editable: bool,
    pub(crate) collection: bool,
    pub(crate) owner: String,
    pub(crate) owner_link: Option<String>,
    pub(crate) allowed_operations: Vec<String>,
    pub(crate) enum_values: Vec<String>,
    pub(crate) unit: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct RuntimeConfigProvenanceView {
    pub(crate) pointer: String,
    pub(crate) path: String,
    pub(crate) source: String,
    pub(crate) source_chain: Vec<String>,
    pub(crate) locked: bool,
    pub(crate) owner: String,
    pub(crate) owner_link: Option<String>,
    pub(crate) shadowed_override: bool,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct RuntimeConfigWorkspaceView {
    pub(crate) client_id: String,
    pub(crate) inherited: Value,
    pub(crate) desired: Value,
    pub(crate) desired_toml: String,
    pub(crate) saved_override: RuntimeConfigSavedOverrideView,
    pub(crate) apply_state: Option<RuntimeConfigApplyStateView>,
    pub(crate) override_revision: String,
    pub(crate) desired_content_hash: String,
    pub(crate) desired_hash: String,
    pub(crate) provenance: Vec<RuntimeConfigProvenanceView>,
    pub(crate) field_schema: Vec<RuntimeConfigFieldPolicyView>,
    pub(crate) generated_at: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct RuntimeConfigPathChangeView {
    pub(crate) pointer: String,
    pub(crate) path: String,
    pub(crate) before: Option<Value>,
    pub(crate) after: Option<Value>,
    pub(crate) kind: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct RuntimeConfigOverridePreviewView {
    pub(crate) client_id: String,
    pub(crate) canonical_toml: Option<String>,
    pub(crate) candidate_override: Value,
    pub(crate) desired: Value,
    pub(crate) desired_toml: String,
    pub(crate) provenance: Vec<RuntimeConfigProvenanceView>,
    pub(crate) changes: Vec<RuntimeConfigPathChangeView>,
    pub(crate) storage_only: bool,
    pub(crate) recovery_sync_required: bool,
    pub(crate) override_revision: String,
    pub(crate) desired_hash: String,
    pub(crate) preview_hash: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct RuntimeConfigOverrideApplyResponse {
    pub(crate) preview: RuntimeConfigOverridePreviewView,
    pub(crate) override_record: Option<RuntimeConfigOverrideView>,
    pub(crate) sync: Vec<RuntimeConfigDispatchView>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct RuntimeConfigPatchOperationView {
    pub(crate) operation: String,
    pub(crate) path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) value: Option<Value>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct RuntimeConfigBulkTargetPreviewView {
    pub(crate) client_id: String,
    pub(crate) candidate_override_hash: String,
    pub(crate) override_revision: String,
    pub(crate) desired_hash: String,
    pub(crate) changes: Vec<RuntimeConfigPathChangeView>,
    pub(crate) no_op: bool,
    pub(crate) storage_only: bool,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct RuntimeConfigBulkPreviewView {
    pub(crate) selector_expression: String,
    pub(crate) target_client_ids: Vec<String>,
    pub(crate) operations: Vec<RuntimeConfigPatchOperationView>,
    pub(crate) targets: Vec<RuntimeConfigBulkTargetPreviewView>,
    pub(crate) changed_target_count: usize,
    pub(crate) preview_hash: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct RuntimeConfigBulkApplyResponse {
    pub(crate) preview: RuntimeConfigBulkPreviewView,
    pub(crate) overrides: Vec<RuntimeConfigOverrideView>,
    pub(crate) sync_job_ids: Vec<Uuid>,
    pub(crate) sync: Vec<RuntimeConfigDispatchView>,
}

#[derive(Clone, Debug)]
pub(crate) struct RuntimeConfigOverrideReplacement {
    pub(crate) client_id: String,
    pub(crate) expected_revision: String,
    pub(crate) toml: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct RuntimeConfigPatchGeneratorView {
    pub(crate) id: Uuid,
    pub(crate) name: String,
    pub(crate) category: String,
    pub(crate) domain: String,
    pub(crate) description: String,
    pub(crate) field_schema: serde_json::Value,
    pub(crate) raw_generator_body: String,
    pub(crate) docs_metadata: serde_json::Value,
    pub(crate) built_in: bool,
    pub(crate) actor_id: Option<Uuid>,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
}

#[derive(Clone, Debug, Deserialize)]
pub(crate) struct UpsertRuntimeConfigPatchGeneratorRequest {
    pub(crate) id: Option<Uuid>,
    pub(crate) name: String,
    pub(crate) category: String,
    pub(crate) domain: String,
    pub(crate) description: String,
    pub(crate) field_schema: serde_json::Value,
    pub(crate) raw_generator_body: String,
    pub(crate) docs_metadata: serde_json::Value,
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct DeleteRuntimeConfigPatchGeneratorRequest {
    #[serde(default)]
    pub(crate) confirmed: bool,
    pub(crate) reviewed_name: String,
}

#[derive(Clone, Debug, Deserialize)]
pub(crate) struct RenderRuntimeConfigPatchGeneratorRequest {
    #[serde(default)]
    pub(crate) values: serde_json::Value,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct RuntimeConfigPatchGeneratorRenderView {
    pub(crate) generator_id: Uuid,
    pub(crate) name: String,
    pub(crate) toml: String,
    pub(crate) patch: serde_json::Value,
    pub(crate) affected_sections: Vec<String>,
    pub(crate) docs_metadata: serde_json::Value,
    pub(crate) generated_at: String,
}
