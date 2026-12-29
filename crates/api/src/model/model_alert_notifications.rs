use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Clone, Debug, Serialize)]
pub(crate) struct FleetAlertNotificationChannelView {
    pub(crate) id: Uuid,
    pub(crate) name: String,
    pub(crate) scope_kind: String,
    pub(crate) scope_value: Option<String>,
    pub(crate) min_severity: String,
    pub(crate) categories: Vec<String>,
    pub(crate) operator_states: Vec<String>,
    pub(crate) delivery_kind: String,
    pub(crate) target: String,
    pub(crate) cooldown_secs: i64,
    pub(crate) enabled: bool,
    pub(crate) configuration_error: Option<String>,
    pub(crate) notes: Option<String>,
    pub(crate) actor_id: Option<Uuid>,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
}

/// A normalized notification-channel predicate pushed into each alert owner
/// before its source cap. `client_ids = None` represents a global channel;
/// provider/tag scopes are resolved from the current visible fleet and remain
/// fail-closed when their subjects disappear.
#[derive(Clone, Debug, Serialize)]
pub(crate) struct FleetAlertNotificationMatchRule {
    pub(crate) min_severity_rank: u8,
    pub(crate) categories: Vec<String>,
    pub(crate) operator_states: Vec<String>,
    pub(crate) client_ids: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct FleetAlertNotificationChannelQuery {
    pub(crate) limit: Option<i64>,
    pub(crate) enabled: Option<bool>,
    pub(crate) scope_kind: Option<String>,
    pub(crate) scope_value: Option<String>,
    pub(crate) delivery_kind: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CreateFleetAlertNotificationChannelRequest {
    pub(crate) id: Option<Uuid>,
    pub(crate) name: String,
    pub(crate) scope_kind: String,
    pub(crate) scope_value: Option<String>,
    pub(crate) min_severity: Option<String>,
    pub(crate) categories: Option<Vec<String>>,
    pub(crate) operator_states: Option<Vec<String>>,
    pub(crate) delivery_kind: String,
    pub(crate) target: String,
    pub(crate) cooldown_secs: Option<i64>,
    pub(crate) enabled: Option<bool>,
    pub(crate) notes: Option<String>,
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct DeleteFleetAlertNotificationChannelRequest {
    #[serde(default)]
    pub(crate) confirmed: bool,
    pub(crate) reviewed_name: String,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, Eq, PartialEq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum FleetAlertNotificationChannelBulkAction {
    Enable,
    Disable,
    Delete,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct FleetAlertNotificationChannelBulkItem {
    pub(crate) id: Uuid,
    pub(crate) reviewed_name: String,
    pub(crate) expected_updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct FleetAlertNotificationChannelBulkRequest {
    pub(crate) action: FleetAlertNotificationChannelBulkAction,
    #[serde(default)]
    pub(crate) confirmed: bool,
    pub(crate) items: Vec<FleetAlertNotificationChannelBulkItem>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct FleetAlertNotificationChannelBulkOutcome {
    pub(crate) id: Uuid,
    pub(crate) name: String,
    pub(crate) result: String,
    pub(crate) record: Option<FleetAlertNotificationChannelView>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct FleetAlertNotificationChannelBulkResponse {
    pub(crate) action: FleetAlertNotificationChannelBulkAction,
    pub(crate) outcomes: Vec<FleetAlertNotificationChannelBulkOutcome>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct FleetAlertNotificationDeliveryView {
    pub(crate) id: Uuid,
    pub(crate) channel_id: Uuid,
    pub(crate) channel_name: String,
    pub(crate) alert_id: String,
    pub(crate) alert_severity: String,
    pub(crate) alert_category: String,
    pub(crate) status: String,
    pub(crate) delivery_kind: String,
    pub(crate) target: String,
    pub(crate) dedupe_key: String,
    pub(crate) payload: serde_json::Value,
    pub(crate) error: Option<String>,
    pub(crate) attempt_count: i32,
    pub(crate) next_attempt_at: Option<String>,
    pub(crate) last_attempt_at: Option<String>,
    pub(crate) cooldown_until_unix: i64,
    pub(crate) actor_id: Option<Uuid>,
    pub(crate) created_at: String,
    pub(crate) delivered_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) review_preview_hash: Option<String>,
    /// Request-local outcome for a reviewed process operation. This is never
    /// persisted as delivery state; normal list and dry-run responses omit it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) process_outcome: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
pub(crate) struct FleetAlertNotificationDeliveryQuery {
    pub(crate) limit: Option<i64>,
    pub(crate) offset: Option<i64>,
    pub(crate) delivery_id: Option<Uuid>,
    pub(crate) channel_id: Option<Uuid>,
    pub(crate) alert_id: Option<String>,
    pub(crate) status: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct FleetAlertNotificationDispatchRequest {
    pub(crate) limit: Option<i64>,
    pub(crate) client_id: Option<String>,
    pub(crate) severity: Option<String>,
    pub(crate) category: Option<String>,
    pub(crate) operator_state: Option<String>,
    pub(crate) include_muted: Option<bool>,
    pub(crate) dry_run: Option<bool>,
    pub(crate) preview_hash: Option<String>,
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct FleetAlertNotificationProcessRequest {
    pub(crate) delivery_ids: Option<Vec<Uuid>>,
    pub(crate) limit: Option<i64>,
    pub(crate) status: Option<String>,
    pub(crate) delivery_kind: Option<String>,
    pub(crate) dry_run: Option<bool>,
    pub(crate) preview_hash: Option<String>,
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Clone, Debug)]
pub(crate) struct FleetAlertNotificationCandidate {
    pub(crate) channel_id: Uuid,
    pub(crate) channel_revision_hash: String,
    pub(crate) channel_name: String,
    pub(crate) alert_id: String,
    pub(crate) alert_severity: String,
    pub(crate) alert_category: String,
    pub(crate) status: String,
    pub(crate) delivery_kind: String,
    pub(crate) target: String,
    pub(crate) dedupe_key: String,
    pub(crate) payload: serde_json::Value,
    pub(crate) cooldown_until_unix: i64,
}
