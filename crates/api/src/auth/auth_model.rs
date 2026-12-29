use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use uuid::Uuid;
use vpsman_common::PrivilegeAssertion;

#[derive(Clone, Debug)]
pub(crate) struct OperatorRecord {
    pub(crate) id: Uuid,
    pub(crate) username: String,
    pub(crate) password_hash: String,
    pub(crate) status: String,
    pub(crate) role: String,
    pub(crate) scopes: Vec<String>,
    pub(crate) preferences: OperatorPreferences,
    pub(crate) totp_enabled: bool,
    pub(crate) totp_secret_ciphertext_hex: Option<String>,
    pub(crate) totp_secret_nonce_hex: Option<String>,
    pub(crate) totp_secret_salt_hex: Option<String>,
    pub(crate) totp_last_accepted_step: Option<u64>,
    pub(crate) session_refresh_ttl_secs: u64,
    pub(crate) created_at: String,
    pub(crate) disabled_at: Option<String>,
    pub(crate) deleted_at: Option<String>,
}

impl OperatorRecord {
    pub(crate) fn view(&self) -> OperatorView {
        OperatorView {
            id: self.id,
            username: self.username.clone(),
            status: self.status.clone(),
            role: self.role.clone(),
            scopes: if self.scopes.is_empty() {
                crate::security::default_operator_scopes(&self.role)
            } else {
                self.scopes.clone()
            },
            preferences: self.preferences.clone().normalized(),
            totp_enabled: self.totp_enabled,
            session_refresh_ttl_secs: self.session_refresh_ttl_secs,
            created_at: self.created_at.clone(),
            disabled_at: self.disabled_at.clone(),
            deleted_at: self.deleted_at.clone(),
        }
    }

    pub(crate) fn encrypted_totp_secret(&self) -> Option<crate::auth_totp::EncryptedTotpSecret> {
        Some(crate::auth_totp::EncryptedTotpSecret {
            ciphertext_hex: self.totp_secret_ciphertext_hex.clone()?,
            nonce_hex: self.totp_secret_nonce_hex.clone()?,
            salt_hex: self.totp_secret_salt_hex.clone()?,
        })
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct OperatorPreferences {
    #[serde(default = "default_vps_name_display_mode")]
    pub(crate) vps_name_display_mode: String,
    #[serde(default)]
    pub(crate) timezone: Option<String>,
    #[serde(default = "default_operator_language")]
    pub(crate) language: String,
    #[serde(default = "default_show_country_flags")]
    pub(crate) show_country_flags: bool,
    #[serde(default = "default_fleet_location_display_mode")]
    pub(crate) fleet_location_display_mode: String,
    #[serde(default = "default_byte_unit_display_mode")]
    pub(crate) byte_unit_display_mode: String,
    #[serde(default)]
    pub(crate) fleet_tag_visibility_overrides: BTreeMap<String, bool>,
    #[serde(default = "default_sidebar_subpanel_default")]
    pub(crate) sidebar_subpanel_default: String,
    #[serde(default = "default_review_prompt_mode")]
    pub(crate) review_prompt_mode: String,
    #[serde(default)]
    pub(crate) dashboard_curve_exclusions: Vec<String>,
    #[serde(default = "default_dashboard_top_limit")]
    pub(crate) dashboard_resource_top_limit: u8,
    #[serde(default = "default_dashboard_top_limit")]
    pub(crate) dashboard_network_top_limit: u8,
    #[serde(default = "default_bulk_output_compare_mode")]
    pub(crate) bulk_output_compare_mode: String,
    #[serde(default)]
    pub(crate) gateway_server_public_key_hex: Option<String>,
    #[serde(default)]
    pub(crate) gateway_endpoints: String,
    #[serde(default = "default_agent_install_mode")]
    pub(crate) agent_install_mode: String,
    #[serde(default)]
    pub(crate) tunnel_ipv4_allocation_pool_cidr: String,
    #[serde(default)]
    pub(crate) tunnel_ipv6_allocation_pool_cidr: String,
}

impl Default for OperatorPreferences {
    fn default() -> Self {
        Self {
            vps_name_display_mode: default_vps_name_display_mode(),
            timezone: None,
            language: default_operator_language(),
            show_country_flags: default_show_country_flags(),
            fleet_location_display_mode: default_fleet_location_display_mode(),
            byte_unit_display_mode: default_byte_unit_display_mode(),
            fleet_tag_visibility_overrides: BTreeMap::new(),
            sidebar_subpanel_default: default_sidebar_subpanel_default(),
            review_prompt_mode: default_review_prompt_mode(),
            dashboard_curve_exclusions: Vec::new(),
            dashboard_resource_top_limit: default_dashboard_top_limit(),
            dashboard_network_top_limit: default_dashboard_top_limit(),
            bulk_output_compare_mode: default_bulk_output_compare_mode(),
            gateway_server_public_key_hex: None,
            gateway_endpoints: String::new(),
            agent_install_mode: default_agent_install_mode(),
            tunnel_ipv4_allocation_pool_cidr: String::new(),
            tunnel_ipv6_allocation_pool_cidr: String::new(),
        }
    }
}

impl OperatorPreferences {
    pub(crate) fn normalized(self) -> Self {
        Self {
            vps_name_display_mode: normalize_choice(
                self.vps_name_display_mode,
                "name_id_suffix",
                &["name", "name_id_suffix"],
            ),
            timezone: self.timezone.and_then(normalize_operator_timezone),
            language: normalize_choice(self.language, "en", &["en"]),
            show_country_flags: self.show_country_flags,
            fleet_location_display_mode: normalize_choice(
                self.fleet_location_display_mode,
                "country_only",
                &["country_only", "country_region"],
            ),
            byte_unit_display_mode: normalize_choice(
                self.byte_unit_display_mode,
                "decimal",
                &["decimal", "binary"],
            ),
            fleet_tag_visibility_overrides: normalize_fleet_tag_visibility_overrides(
                self.fleet_tag_visibility_overrides,
            ),
            sidebar_subpanel_default: normalize_choice(
                self.sidebar_subpanel_default,
                "active",
                &["active", "all"],
            ),
            review_prompt_mode: normalize_choice(
                self.review_prompt_mode,
                "inline",
                &["inline", "overlay"],
            ),
            dashboard_curve_exclusions: normalize_dashboard_curve_exclusions(
                self.dashboard_curve_exclusions,
            ),
            dashboard_resource_top_limit: normalize_dashboard_top_limit(
                self.dashboard_resource_top_limit,
            ),
            dashboard_network_top_limit: normalize_dashboard_top_limit(
                self.dashboard_network_top_limit,
            ),
            bulk_output_compare_mode: normalize_choice(
                self.bulk_output_compare_mode,
                "binary",
                &["binary", "text"],
            ),
            gateway_server_public_key_hex: self
                .gateway_server_public_key_hex
                .map(|value| value.trim().to_ascii_lowercase())
                .filter(|value| !value.is_empty()),
            gateway_endpoints: normalize_gateway_endpoints(&self.gateway_endpoints),
            agent_install_mode: normalize_choice(
                self.agent_install_mode,
                "root",
                &["root", "user", "staged"],
            ),
            tunnel_ipv4_allocation_pool_cidr: self
                .tunnel_ipv4_allocation_pool_cidr
                .trim()
                .to_string(),
            tunnel_ipv6_allocation_pool_cidr: self
                .tunnel_ipv6_allocation_pool_cidr
                .trim()
                .to_string(),
        }
    }
}

fn normalize_gateway_endpoints(value: &str) -> String {
    value
        .split([',', '\n'])
        .map(str::trim)
        .filter(|entry| !entry.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

pub(crate) fn normalize_operator_timezone(value: String) -> Option<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() || !is_valid_operator_timezone(trimmed) {
        None
    } else {
        Some(trimmed.to_string())
    }
}

pub(crate) fn is_valid_operator_timezone(timezone: &str) -> bool {
    let timezone = timezone.trim();
    !timezone.is_empty() && timezone.len() <= 64 && timezone.parse::<chrono_tz::Tz>().is_ok()
}

fn normalize_fleet_tag_visibility_overrides(
    values: BTreeMap<String, bool>,
) -> BTreeMap<String, bool> {
    let mut normalized = BTreeMap::new();
    for (tag, visible) in values {
        let tag = tag.trim();
        if tag.is_empty() || tag.len() > 128 || normalized.len() >= 1_000 {
            continue;
        }
        normalized.insert(tag.to_string(), visible);
    }
    normalized
}

fn normalize_choice(value: String, fallback: &str, allowed: &[&str]) -> String {
    let trimmed = value.trim();
    if allowed.contains(&trimmed) {
        trimmed.to_string()
    } else {
        fallback.to_string()
    }
}

fn default_vps_name_display_mode() -> String {
    "name_id_suffix".to_string()
}

fn default_operator_language() -> String {
    "en".to_string()
}

fn default_show_country_flags() -> bool {
    true
}

fn default_fleet_location_display_mode() -> String {
    "country_only".to_string()
}

fn default_byte_unit_display_mode() -> String {
    "decimal".to_string()
}

fn default_sidebar_subpanel_default() -> String {
    "active".to_string()
}

fn default_review_prompt_mode() -> String {
    "inline".to_string()
}

fn default_dashboard_top_limit() -> u8 {
    8
}

fn default_bulk_output_compare_mode() -> String {
    "binary".to_string()
}

fn default_agent_install_mode() -> String {
    "root".to_string()
}

fn normalize_dashboard_top_limit(value: u8) -> u8 {
    value.clamp(3, 16)
}

fn normalize_dashboard_curve_exclusions(values: Vec<String>) -> Vec<String> {
    let mut normalized = Vec::new();
    for value in values {
        let trimmed = value.trim();
        if trimmed.is_empty()
            || trimmed.len() > 128
            || normalized.iter().any(|stored| stored == trimmed)
            || normalized.len() >= 50
        {
            continue;
        }
        normalized.push(trimmed.to_string());
    }
    normalized
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct OperatorView {
    pub(crate) id: Uuid,
    pub(crate) username: String,
    pub(crate) status: String,
    pub(crate) role: String,
    pub(crate) scopes: Vec<String>,
    pub(crate) preferences: OperatorPreferences,
    pub(crate) totp_enabled: bool,
    pub(crate) session_refresh_ttl_secs: u64,
    pub(crate) created_at: String,
    pub(crate) disabled_at: Option<String>,
    pub(crate) deleted_at: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct OperatorSessionView {
    pub(crate) id: Uuid,
    /// Only a retained successful sign-in with this exact session and actor
    /// can identify the origin. A renewal can have no matching login.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) sign_in_ip: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) sign_in_user_agent: Option<String>,
    pub(crate) operator_id: Uuid,
    pub(crate) operator_username: String,
    pub(crate) operator_role: String,
    pub(crate) current: bool,
    pub(crate) created_at: String,
    pub(crate) expires_at: String,
    pub(crate) refresh_expires_at: String,
    pub(crate) revoked: bool,
    pub(crate) revoked_at: Option<String>,
}

#[derive(Clone, Debug)]
pub(crate) struct AuthContext {
    pub(crate) operator: OperatorView,
    pub(crate) session_id: Option<Uuid>,
}

impl AuthContext {
    pub(crate) fn audit_session_id(&self) -> Option<Uuid> {
        self.session_id
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct BootstrapOperatorRequest {
    pub(crate) username: String,
    pub(crate) password: String,
}

#[derive(Debug, Serialize)]
pub(crate) struct BootstrapStatusResponse {
    pub(crate) bootstrap_required: bool,
}

#[derive(Debug, Deserialize)]
pub(crate) struct LoginRequest {
    pub(crate) username: String,
    pub(crate) password: String,
    pub(crate) totp_code: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct CreateOperatorRequest {
    pub(crate) username: String,
    pub(crate) password: String,
    pub(crate) role: String,
    #[serde(default)]
    pub(crate) scopes: Vec<String>,
    pub(crate) session_refresh_ttl_secs: Option<u64>,
    #[serde(default)]
    pub(crate) confirmed: bool,
    #[serde(default)]
    pub(crate) admin_risk_acknowledged: bool,
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct UpdateOperatorRequest {
    pub(crate) role: String,
    #[serde(default)]
    pub(crate) scopes: Vec<String>,
    pub(crate) session_refresh_ttl_secs: u64,
    #[serde(default)]
    pub(crate) confirmed: bool,
    #[serde(default)]
    pub(crate) admin_risk_acknowledged: bool,
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct OperatorLifecycleRequest {
    #[serde(default)]
    pub(crate) confirmed: bool,
    #[serde(default)]
    pub(crate) admin_risk_acknowledged: bool,
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum OperatorLifecycleStatus {
    Active,
    Disabled,
    Deleted,
}

impl OperatorLifecycleStatus {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Disabled => "disabled",
            Self::Deleted => "deleted",
        }
    }

    pub(crate) fn privilege_action(self) -> &'static str {
        match self {
            Self::Active => "operator.enable",
            Self::Disabled => "operator.disable",
            Self::Deleted => "operator.delete",
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BulkOperatorMutationItem {
    pub(crate) operator_id: Uuid,
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BulkOperatorStatusRequest {
    pub(crate) status: OperatorLifecycleStatus,
    pub(crate) items: Vec<BulkOperatorMutationItem>,
    #[serde(default)]
    pub(crate) confirmed: bool,
    #[serde(default)]
    pub(crate) admin_risk_acknowledged: bool,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct BulkOperatorMutationOutcome {
    pub(crate) operator_id: Uuid,
    pub(crate) status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) result: Option<OperatorView>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) error_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) error_message: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct BulkOperatorMutationResponse {
    pub(crate) outcomes: Vec<BulkOperatorMutationOutcome>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BulkOperatorTotpClearRequest {
    pub(crate) items: Vec<BulkOperatorMutationItem>,
    #[serde(default)]
    pub(crate) confirmed: bool,
    #[serde(default)]
    pub(crate) admin_risk_acknowledged: bool,
}

#[derive(Debug, Deserialize)]
pub(crate) struct OperatorPasswordResetRequest {
    pub(crate) password: String,
    #[serde(default)]
    pub(crate) confirmed: bool,
    #[serde(default)]
    pub(crate) admin_risk_acknowledged: bool,
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct OperatorSessionRevokeRequest {
    #[serde(default)]
    pub(crate) confirmed: bool,
    #[serde(default)]
    pub(crate) admin_risk_acknowledged: bool,
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BulkOperatorSessionRevokeItem {
    pub(crate) session_id: Uuid,
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BulkOperatorSessionRevokeRequest {
    pub(crate) items: Vec<BulkOperatorSessionRevokeItem>,
    #[serde(default)]
    pub(crate) confirmed: bool,
    #[serde(default)]
    pub(crate) admin_risk_acknowledged: bool,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct BulkOperatorSessionRevokeOutcome {
    pub(crate) session_id: Uuid,
    pub(crate) status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) result: Option<OperatorSessionView>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) error_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) error_message: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct BulkOperatorSessionRevokeResponse {
    pub(crate) outcomes: Vec<BulkOperatorSessionRevokeOutcome>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct OperatorAuthEventQuery {
    /// Add each account's latest retained success to the recent activity.
    #[serde(default)]
    pub(crate) include_latest: bool,
    pub(crate) limit: Option<u16>,
    pub(crate) operator_id: Option<Uuid>,
    pub(crate) username: Option<String>,
    pub(crate) result: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct OperatorAuthEventView {
    pub(crate) id: Uuid,
    pub(crate) operator_id: Option<Uuid>,
    pub(crate) username: String,
    pub(crate) result: String,
    pub(crate) reason: Option<String>,
    pub(crate) remote_ip: Option<String>,
    pub(crate) user_agent: Option<String>,
    pub(crate) session_id: Option<Uuid>,
    pub(crate) created_at: String,
}

#[derive(Debug, Deserialize)]
pub(crate) struct RefreshRequest {
    pub(crate) refresh_token: String,
}

#[derive(Debug, Serialize)]
pub(crate) struct AuthResponse {
    pub(crate) token_type: &'static str,
    pub(crate) access_token: String,
    pub(crate) refresh_token: String,
    pub(crate) session_id: Uuid,
    pub(crate) expires_in_secs: u64,
    pub(crate) refresh_expires_in_secs: u64,
    pub(crate) operator: OperatorView,
}

#[derive(Debug, Deserialize)]
pub(crate) struct TotpSetupRequest {
    pub(crate) password: String,
}

#[derive(Debug, Serialize)]
pub(crate) struct TotpSetupResponse {
    pub(crate) operator_id: Uuid,
    pub(crate) secret_base32: String,
    pub(crate) otpauth_uri: String,
    pub(crate) algorithm: &'static str,
    pub(crate) digits: u8,
    pub(crate) period_secs: u64,
}

#[derive(Debug, Deserialize)]
pub(crate) struct TotpConfirmRequest {
    pub(crate) password: String,
    pub(crate) code: String,
}

#[derive(Debug, Deserialize)]
pub(crate) struct TotpDisableRequest {
    pub(crate) password: String,
    pub(crate) code: String,
}

#[derive(Debug)]
pub(crate) enum TotpSetupOutcome {
    Created(TotpSetupResponse),
    AlreadyEnabled,
    InvalidPassword,
    OperatorMissing,
}

#[derive(Debug)]
pub(crate) enum TotpUpdateOutcome {
    Updated(Box<OperatorView>),
    AlreadyEnabled,
    InvalidCredentials,
    NotConfigured,
    OperatorMissing,
}
