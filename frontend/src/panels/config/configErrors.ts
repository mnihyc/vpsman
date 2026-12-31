import { ApiResponseError } from "../../api";
import { errorText } from "../../errorText";

/** What happened and what to do, for the codes these pages can receive. */
const TEXTS: Record<string, string> = {
  configuration_client_not_found:
    "This server is no longer in the inventory.",
  configuration_preset_definition_invalid:
    "The control plane did not accept these values. Check the fields again.",
  configuration_preset_description_invalid:
    "The description can have at most 4096 characters.",
  configuration_preset_duplicate:
    "Another preset of this kind already has this name. Choose another one.",
  configuration_preset_in_use:
    "Servers still use this preset. Give them another one first, then delete it.",
  configuration_preset_invalid:
    "The control plane did not accept these values. Check the fields again.",
  configuration_preset_name_invalid:
    "Enter a name of at most 256 characters.",
  configuration_preset_no_changes: "Nothing has changed yet.",
  configuration_preset_not_found: "This preset no longer exists.",
  configuration_preset_system_immutable:
    "Built-in presets cannot be changed. Duplicate it and change the copy.",
  configuration_preview_hash_mismatch:
    "Something changed since you reviewed this. Review it again.",
  configuration_preview_stale:
    "Something changed since you reviewed this. Review it again.",
  configuration_source_override_behavior_mismatch:
    "This preset is for something else. Choose another one.",
  configuration_source_override_default_requires_reset:
    "This is the default preset, so there is nothing to set. Use the default instead.",
  configuration_source_override_targets_not_found:
    "No server matches this choice any more.",
  configuration_source_override_targets_too_many:
    "These are too many servers for one change. Choose at most 1000.",
  invalid_selector_expression: "The server expression has a mistake.",
  operator_scope_insufficient: "Your account may not change this.",
  runtime_config_retry_stale:
    "The failed job or its settings changed, or it is being retried already. Close this review and check the latest application report.",
  runtime_config_bulk_patch_duplicate:
    "The text changes the same setting twice. Keep one of the lines.",
  runtime_config_bulk_patch_field_forbidden:
    "One of these settings cannot be changed here. It belongs to a preset or to Network, or a server needs it for its tunnels.",
  runtime_config_bulk_patch_invalid:
    "The control plane did not accept this combination of values. Check them again.",
  runtime_config_bulk_patch_multiline_string_forbidden:
    'Write text values on one line. Triple quotes (""") are not supported.',
  runtime_config_bulk_patch_overlap:
    "The text changes a section and a setting inside it. Keep only one of them.",
  runtime_config_bulk_patch_path_invalid:
    "A setting name is written wrongly. Use names such as network.latency_down_windows.",
  runtime_config_bulk_patch_path_unknown:
    "The text names a setting that does not exist.",
  runtime_config_bulk_patch_toml_invalid: "The text is not valid TOML.",
  runtime_config_bulk_preview_too_large:
    "This is too much for one review. Choose fewer servers or fewer settings.",
  runtime_config_bulk_review_stale:
    "One of these servers changed since you reviewed this. Review it again.",
  runtime_config_bulk_stored_override_invalid:
    "One of these servers has saved settings that cannot be read, so nothing was changed.",
  runtime_config_bulk_target_no_longer_available:
    "One of these servers is no longer in the inventory. Review the change again.",
  runtime_config_client_not_found: "This server is no longer in the inventory.",
  runtime_config_desired_state_busy:
    "Another change is being saved at this moment. Try again in a few seconds.",
  runtime_config_override_field_forbidden:
    "One of these lines is about the identity or the connection of the server. Remove it.",
  runtime_config_override_field_locked:
    "One of these settings belongs to a preset or to Network. Change it there.",
  runtime_config_override_field_unknown:
    "The control plane does not know one of these settings.",
  runtime_config_override_invalid:
    "The control plane did not accept this combination of values. Check them again.",
  runtime_config_override_review_stale:
    "These settings changed since you opened them. Load the current ones and check your change again.",
  runtime_config_override_toml_invalid: "The text is not valid TOML.",
  runtime_config_override_too_large:
    "This is more than can be saved for one server. Remove some settings.",
  runtime_config_patch_generator_body_invalid:
    "The text of the template is empty or too long.",
  runtime_config_patch_generator_builtin_immutable:
    "Built-in templates cannot be changed. Duplicate it and change the copy.",
  runtime_config_patch_generator_delete_review_stale:
    "The template was renamed meanwhile. Check it again before you delete it.",
  // The control plane does not say more, also when it is only a typing mistake.
  runtime_config_patch_generator_mutation_failed:
    "The control plane cannot use the text of this template. Every line needs the name of a setting and a value that fits it.",
  runtime_config_patch_generator_not_found: "This template no longer exists.",
  runtime_config_reason_invalid: "The note can have at most 512 characters.",
  runtime_config_target_no_longer_available:
    "This server is no longer in the inventory.",
  runtime_config_targets_required: "Choose at least one server.",
  runtime_tunnel_adapter_definition_required:
    "A tunnel of this server runs its own commands, but none are chosen. Correct the tunnel under Network first.",
  runtime_tunnel_builtin_credentials_required:
    "The keys of one of this server's tunnels are missing. Correct the tunnel under Network first.",
  suite_config_review_stale:
    "Somebody else changed the file. Close this review to compare your draft with the current settings.",
  suite_config_invalid:
    "The control plane did not accept the file. A value is outside its range, two values do not fit together, or a name is not known.",
  suite_config_invalid_toml: "The text is not valid TOML.",
  suite_config_read_failed:
    "The control plane may not read its settings file. Check the file on its host.",
  suite_config_too_large: "The file is too large.",
  suite_config_write_failed:
    "The control plane could not write its settings file, so nothing was changed. Check the file and its folder on the host.",
  vps_rules_preview_hash_mismatch:
    "A value or one of the servers changed since you reviewed this. Review it again.",
  vps_rules_selector_invalid: "The server expression has a mistake.",
  vps_rules_target_no_longer_available:
    "One of these servers is no longer in the inventory. Review the change again.",
};

export function configErrorText(error: unknown): string {
  return error instanceof ApiResponseError && TEXTS[error.code]
    ? TEXTS[error.code]
    : errorText(error);
}

/** The saved state moved on, so the page has to load it again. */
export function isStaleReview(error: unknown): boolean {
  return (
    error instanceof ApiResponseError &&
    (error.code.endsWith("_review_stale") ||
      error.code.endsWith("_preview_stale") ||
      error.code.endsWith("_hash_mismatch"))
  );
}
