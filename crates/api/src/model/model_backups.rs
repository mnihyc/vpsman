use serde::{Deserialize, Deserializer, Serialize};
use uuid::Uuid;
use vpsman_common::PrivilegeAssertion;

pub(crate) use vpsman_common::{
    BackupMissingPathPolicy, BackupRequestStatus, MigrationLinkStatus, RestorePlanStatus,
};

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct BackupRequestView {
    pub(crate) artifact_pruned_at: Option<String>,
    pub(crate) artifact_output_job_id: Option<Uuid>,
    pub(crate) artifact_output_at: Option<String>,
    pub(crate) id: Uuid,
    pub(crate) actor_id: Option<Uuid>,
    pub(crate) client_id: String,
    pub(crate) paths: Vec<String>,
    pub(crate) include_config: bool,
    pub(crate) follow_symlinks: bool,
    pub(crate) missing_path_policy: BackupMissingPathPolicy,
    pub(crate) status: String,
    pub(crate) payload_hash: String,
    pub(crate) command_scope: String,
    pub(crate) artifact_id: Option<Uuid>,
    pub(crate) source_job_id: Option<Uuid>,
    pub(crate) source_schedule_id: Option<Uuid>,
    pub(crate) causation_id: Option<Uuid>,
    pub(crate) schedule_lineage: Vec<Uuid>,
    pub(crate) note: Option<String>,
    pub(crate) created_at: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct BackupArtifactView {
    pub(crate) id: Uuid,
    pub(crate) client_id: String,
    pub(crate) object_key: String,
    pub(crate) sha256_hex: String,
    pub(crate) size_bytes: i64,
    pub(crate) status: String,
    pub(crate) content_available: bool,
    pub(crate) created_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CreateBackupRequest {
    pub(crate) client_id: String,
    #[serde(default)]
    pub(crate) paths: Vec<String>,
    #[serde(default)]
    pub(crate) include_config: bool,
    #[serde(default)]
    pub(crate) follow_symlinks: bool,
    #[serde(default)]
    pub(crate) missing_path_policy: BackupMissingPathPolicy,
    #[serde(default)]
    pub(crate) confirmed: bool,
    pub(crate) note: Option<String>,
    #[serde(default)]
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct BackupPolicyView {
    // These are part of the plan's own timing and signed revision. Reading
    // them must not depend on access to other schedules and their commands.
    pub(crate) deferred_until: Option<String>,
    pub(crate) max_timeout_secs: Option<u64>,
    pub(crate) schedule_id: Uuid,
    pub(crate) definition_revision: i64,
    pub(crate) name: String,
    pub(crate) enabled: bool,
    pub(crate) selector_expression: String,
    pub(crate) target_client_ids: Vec<String>,
    pub(crate) paths: Vec<String>,
    pub(crate) include_config: bool,
    pub(crate) follow_symlinks: bool,
    pub(crate) missing_path_policy: BackupMissingPathPolicy,
    pub(crate) retention_days: i32,
    pub(crate) keep_last: i32,
    pub(crate) rotation_generation: Option<String>,
    pub(crate) cron_expr: String,
    pub(crate) timezone: String,
    pub(crate) next_runs: Vec<String>,
    pub(crate) cadence_error: Option<String>,
    pub(crate) catch_up_policy: String,
    pub(crate) catch_up_limit: i32,
    pub(crate) retry_delay_secs: i64,
    pub(crate) max_failures: i32,
    pub(crate) failure_count: i32,
    pub(crate) last_error: Option<String>,
    pub(crate) next_run_at: String,
    pub(crate) last_run_at: Option<String>,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
}

#[derive(Clone, Debug)]
pub(crate) struct BackupPolicyMetadata {
    pub(crate) schedule_id: Uuid,
    pub(crate) retention_days: i32,
    pub(crate) keep_last: i32,
    pub(crate) rotation_generation: Option<String>,
    pub(crate) updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CreateBackupPolicyRequest {
    pub(crate) name: String,
    #[serde(default)]
    pub(crate) selector_expression: String,
    #[serde(default)]
    pub(crate) target_client_ids: Vec<String>,
    #[serde(default)]
    pub(crate) paths: Vec<String>,
    #[serde(default)]
    pub(crate) include_config: bool,
    #[serde(default)]
    pub(crate) follow_symlinks: bool,
    #[serde(default)]
    pub(crate) missing_path_policy: BackupMissingPathPolicy,
    pub(crate) retention_days: Option<i32>,
    pub(crate) keep_last: Option<i32>,
    pub(crate) rotation_generation: Option<String>,
    pub(crate) cron_expr: String,
    #[serde(default = "backup_policy_default_timezone")]
    pub(crate) timezone: String,
    #[serde(default = "backup_policy_default_enabled")]
    pub(crate) enabled: bool,
    #[serde(default = "backup_policy_default_catch_up_policy")]
    pub(crate) catch_up_policy: String,
    #[serde(default = "backup_policy_default_catch_up_limit")]
    pub(crate) catch_up_limit: i32,
    #[serde(default = "backup_policy_default_retry_delay_secs")]
    pub(crate) retry_delay_secs: i64,
    #[serde(default = "backup_policy_default_max_failures")]
    pub(crate) max_failures: i32,
    #[serde(default)]
    pub(crate) confirmed: bool,
    #[serde(default)]
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

fn deserialize_required_nullable_string<'de, D>(deserializer: D) -> Result<Option<String>, D::Error>
where
    D: Deserializer<'de>,
{
    Option::<String>::deserialize(deserializer)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct UpdateBackupPolicyRequest {
    pub(crate) expected_definition_revision: i64,
    pub(crate) name: String,
    pub(crate) selector_expression: String,
    pub(crate) target_client_ids: Vec<String>,
    pub(crate) expected_selector_expression: String,
    pub(crate) expected_target_client_ids: Vec<String>,
    pub(crate) paths: Vec<String>,
    pub(crate) include_config: bool,
    pub(crate) follow_symlinks: bool,
    pub(crate) missing_path_policy: BackupMissingPathPolicy,
    pub(crate) retention_days: i32,
    pub(crate) keep_last: i32,
    #[serde(deserialize_with = "deserialize_required_nullable_string")]
    pub(crate) rotation_generation: Option<String>,
    pub(crate) cron_expr: String,
    pub(crate) timezone: String,
    pub(crate) enabled: bool,
    pub(crate) catch_up_policy: String,
    pub(crate) catch_up_limit: i32,
    pub(crate) retry_delay_secs: i64,
    pub(crate) max_failures: i32,
    pub(crate) confirmed: bool,
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

impl From<UpdateBackupPolicyRequest> for CreateBackupPolicyRequest {
    fn from(request: UpdateBackupPolicyRequest) -> Self {
        Self {
            name: request.name,
            selector_expression: request.selector_expression,
            target_client_ids: request.target_client_ids,
            paths: request.paths,
            include_config: request.include_config,
            follow_symlinks: request.follow_symlinks,
            missing_path_policy: request.missing_path_policy,
            retention_days: Some(request.retention_days),
            keep_last: Some(request.keep_last),
            rotation_generation: request.rotation_generation,
            cron_expr: request.cron_expr,
            timezone: request.timezone,
            enabled: request.enabled,
            catch_up_policy: request.catch_up_policy,
            catch_up_limit: request.catch_up_limit,
            retry_delay_secs: request.retry_delay_secs,
            max_failures: request.max_failures,
            confirmed: request.confirmed,
            privilege_assertion: request.privilege_assertion,
        }
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct BackupPolicyPruneRequest {
    pub(crate) schedule_id: Option<Uuid>,
    #[serde(default)]
    pub(crate) dry_run: bool,
    pub(crate) metadata_only: Option<bool>,
    pub(crate) preview_hash: Option<String>,
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct BackupPolicyPruneResponse {
    pub(crate) dry_run: bool,
    pub(crate) metadata_only_requested: Option<bool>,
    pub(crate) preview_hash: String,
    pub(crate) policies: Vec<BackupPolicyPrunePolicyView>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct BackupPolicyPrunePolicyView {
    pub(crate) schedule_id: Uuid,
    pub(crate) name: String,
    pub(crate) enabled: bool,
    pub(crate) retention_days: i32,
    pub(crate) keep_last: i32,
    pub(crate) cutoff_unix: u64,
    pub(crate) matched_rows: i64,
    pub(crate) pruned_rows: i64,
    pub(crate) object_keys: Vec<String>,
    pub(crate) object_delete_attempted: bool,
    pub(crate) object_delete_errors: Vec<String>,
    pub(crate) metadata_only: bool,
    pub(crate) status: String,
}

#[derive(Debug, Deserialize)]
pub(crate) struct RecordBackupArtifactMetadataRequest {
    pub(crate) object_key: String,
    pub(crate) sha256_hex: String,
    pub(crate) size_bytes: i64,
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Debug, Deserialize)]
pub(crate) struct UploadBackupArtifactRequest {
    pub(crate) object_key: String,
    pub(crate) artifact_base64: String,
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Debug, Deserialize)]
pub(crate) struct BackupArtifactUploadSessionCreateRequest {
    pub(crate) object_key: String,
    pub(crate) expected_sha256_hex: String,
    pub(crate) expected_size_bytes: i64,
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Debug, Deserialize)]
pub(crate) struct BackupArtifactUploadChunkRequest {
    pub(crate) offset_bytes: i64,
    pub(crate) data_base64: String,
}

#[derive(Debug, Deserialize)]
pub(crate) struct BackupArtifactUploadCommitRequest {
    #[serde(default)]
    pub(crate) confirmed: bool,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct BackupArtifactUploadSessionView {
    pub(crate) upload_id: Uuid,
    pub(crate) backup_request_id: Uuid,
    pub(crate) client_id: String,
    pub(crate) object_key: String,
    pub(crate) expected_sha256_hex: String,
    pub(crate) expected_size_bytes: i64,
    pub(crate) received_bytes: i64,
    pub(crate) next_offset_bytes: i64,
    pub(crate) chunk_count: u64,
    pub(crate) max_chunk_bytes: usize,
    pub(crate) status: String,
    pub(crate) created_unix: u64,
    pub(crate) updated_unix: u64,
    pub(crate) expires_unix: u64,
}

#[derive(Debug, Deserialize)]
pub(crate) struct BackupArtifactHandoffRequest {
    #[serde(default)]
    pub(crate) confirmed: bool,
    pub(crate) job_id: Option<Uuid>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct BackupArtifactHandoffView {
    pub(crate) artifact: BackupArtifactView,
    pub(crate) source_job_id: Uuid,
    pub(crate) source_chunk_count: usize,
    pub(crate) source: String,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct RestorePlanView {
    pub(crate) id: Uuid,
    pub(crate) actor_id: Option<Uuid>,
    pub(crate) source_backup_request_id: Uuid,
    pub(crate) source_client_id: String,
    pub(crate) target_client_id: String,
    pub(crate) paths: Vec<String>,
    pub(crate) include_config: bool,
    pub(crate) destination_root: Option<String>,
    pub(crate) status: String,
    pub(crate) payload_hash: String,
    pub(crate) command_scope: String,
    pub(crate) note: Option<String>,
    pub(crate) created_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CreateRestorePlanRequest {
    pub(crate) source_backup_request_id: Uuid,
    pub(crate) target_client_id: String,
    #[serde(default)]
    pub(crate) paths: Vec<String>,
    #[serde(default)]
    pub(crate) include_config: bool,
    pub(crate) destination_root: Option<String>,
    #[serde(default)]
    pub(crate) confirmed: bool,
    pub(crate) note: Option<String>,
    #[serde(default)]
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct MigrationLinkView {
    pub(crate) id: Uuid,
    pub(crate) actor_id: Option<Uuid>,
    pub(crate) restore_plan_id: Uuid,
    pub(crate) source_backup_request_id: Uuid,
    pub(crate) source_client_id: String,
    pub(crate) target_client_id: String,
    pub(crate) paths: Vec<String>,
    pub(crate) include_config: bool,
    pub(crate) destination_root: Option<String>,
    pub(crate) status: String,
    pub(crate) note: Option<String>,
    pub(crate) created_at: String,
}

#[derive(Debug, Deserialize)]
pub(crate) struct CreateMigrationLinkRequest {
    pub(crate) restore_plan_id: Uuid,
    #[serde(default)]
    pub(crate) confirmed: bool,
    pub(crate) note: Option<String>,
    #[serde(default)]
    pub(crate) privilege_assertion: Option<PrivilegeAssertion>,
}

fn backup_policy_default_enabled() -> bool {
    true
}

fn backup_policy_default_timezone() -> String {
    "UTC".to_string()
}

fn backup_policy_default_catch_up_policy() -> String {
    "skip_missed".to_string()
}

fn backup_policy_default_catch_up_limit() -> i32 {
    1
}

fn backup_policy_default_retry_delay_secs() -> i64 {
    300
}

fn backup_policy_default_max_failures() -> i32 {
    -1
}
