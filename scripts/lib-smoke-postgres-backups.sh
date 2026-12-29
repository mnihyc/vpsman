#!/usr/bin/env bash

_smoke_seed_policy_prune_artifact() {
  local label="$1"
  local request_json request_id artifact_json artifact_id payload_file artifact_file
  request_json="$(vpsctl_json backup-request \
    --client-id pg-agent-a \
    --paths /etc/hostname \
    --include-config \
    --note "postgres policy prune $label" \
    --confirmed)"
  request_id="$(jq -r '.id' <<<"$request_json")"
  payload_file="$SMOKE_TMPDIR/policy-prune-$label-payload.bin"
  artifact_file="$SMOKE_TMPDIR/policy-prune-$label-artifact.tar"
  printf 'synthetic policy prune backup bytes %s %s\n' "$label" "$(date +%s%N)" >"$payload_file"
  python3 - "pg-agent-a" "$payload_file" "$artifact_file" <<'PY'
import hashlib
import io
import json
import sys
import tarfile
import time

client_id, payload_path, artifact_path = sys.argv[1:]
with open(payload_path, "rb") as handle:
    payload = handle.read()
created_unix = int(time.time())
manifest = {
    "format": "vpsman.backup_tar.v1",
    "client_id": client_id,
    "created_unix": created_unix,
    "files": [{
        "path": "/etc/hostname",
        "source": "selected_path",
        "tar_path": "vpsman-backup/files/0000.bin",
        "mode": 0o644,
        "size_bytes": len(payload),
        "sha256_hex": hashlib.sha256(payload).hexdigest(),
        "mtime_unix": created_unix,
    }],
}
with tarfile.open(artifact_path, "w") as archive:
    manifest_bytes = json.dumps(manifest, separators=(",", ":")).encode()
    manifest_info = tarfile.TarInfo("vpsman-backup/manifest.json")
    manifest_info.size = len(manifest_bytes)
    manifest_info.mode = 0o600
    manifest_info.mtime = created_unix
    archive.addfile(manifest_info, fileobj=io.BytesIO(manifest_bytes))
    payload_info = tarfile.TarInfo("vpsman-backup/files/0000.bin")
    payload_info.size = len(payload)
    payload_info.mode = 0o644
    payload_info.mtime = created_unix
    archive.addfile(payload_info, fileobj=io.BytesIO(payload))
PY
  artifact_json="$(vpsctl_json backup-artifact-upload \
    --backup-request-id "$request_id" \
    --object-key "backups/pg-agent-a/policy-prune-$label.tar" \
    --artifact-file "$artifact_file" \
    --confirmed)"
  artifact_id="$(jq -r '.id' <<<"$artifact_json")"
  printf '%s %s\n' "$request_id" "$artifact_id"
}

smoke_postgres_backup_policy_prune_evidence() {
  local backup_prune_policy_json
  local policy_source_count policy_prune_dry_run_json
  local pruned_artifact_count retained_artifact_count cleared_link_count

  backup_prune_policy_json="$(vpsctl_json backup-policy-upsert \
    --name pg-prune-policy \
    --paths /etc/hostname \
    --include-config \
    --clients pg-agent-a \
    --cron-expr '0 * * * *' \
    --retention-days 1 \
    --keep-last 1 \
    --rotation-generation prune/v1 \
    --confirmed)"
  backup_prune_policy_schedule_id="$(jq -r '.schedule_id' <<<"$backup_prune_policy_json")"
  jq -e '
    .name == "pg-prune-policy" and
    .selector_expression == "vps.id in [/^pg-agent-a$/]" and
    .target_client_ids == ["pg-agent-a"] and
    .retention_days == 1 and
    .keep_last == 1 and
    .rotation_generation == "prune/v1"
  ' <<<"$backup_prune_policy_json" >/dev/null

  read -r prune_old_a_request_id prune_old_a_artifact_id < <(_smoke_seed_policy_prune_artifact old-a b)
  read -r prune_old_b_request_id prune_old_b_artifact_id < <(_smoke_seed_policy_prune_artifact old-b c)
  read -r prune_retained_request_id prune_retained_artifact_id < <(_smoke_seed_policy_prune_artifact retained d)
  backup_prune_object_root="$SMOKE_TMPDIR/object-store"
  docker exec -i "$container_name" psql -U vpsman -d vpsman -v ON_ERROR_STOP=1 >/dev/null <<SQL
UPDATE backup_requests
SET source_schedule_id = '$backup_prune_policy_schedule_id'
WHERE id IN (
  '$prune_old_a_request_id',
  '$prune_old_b_request_id',
  '$prune_retained_request_id'
);

UPDATE backup_artifacts
SET created_at = now() - interval '3 days'
WHERE id = '$prune_old_a_artifact_id';

UPDATE backup_artifacts
SET created_at = now() - interval '2 days'
WHERE id = '$prune_old_b_artifact_id';

UPDATE backup_artifacts
SET created_at = now()
WHERE id = '$prune_retained_artifact_id';
SQL
  policy_source_count="$(docker exec "$container_name" psql -U vpsman -d vpsman -tAc "SELECT count(*) FROM backup_requests WHERE source_schedule_id = '$backup_prune_policy_schedule_id'")"
  if [[ "$policy_source_count" != "3" ]]; then
    echo "expected three policy-linked backup requests before prune" >&2
    exit 1
  fi
  policy_prune_dry_run_json="$(vpsctl_json backup-policy-prune \
    --schedule-id "$backup_prune_policy_schedule_id" \
    --dry-run \
    --metadata-only true)"
  jq -e --arg schedule_id "$backup_prune_policy_schedule_id" '
    .dry_run == true and
    .metadata_only_requested == true and
    (.policies | length == 1) and
    .policies[0].schedule_id == $schedule_id and
    .policies[0].matched_rows == 2 and
    .policies[0].pruned_rows == 0 and
    .policies[0].metadata_only == true and
    .policies[0].object_delete_attempted == false
  ' <<<"$policy_prune_dry_run_json" >/dev/null
  # An unrelated object can have the same relative key in the primary
  # store. With a separate retention store only the reviewed copy goes.
  local primary="$SMOKE_TMPDIR/primary-store"
  mkdir -p "$primary/backups/pg-agent-a"
  printf '%s' "unrelated" >"$primary/backups/pg-agent-a/policy-prune-old-a.tar"
  VPSMAN_POSTGRES_URL="$postgres_url" \
  VPSMAN_BACKUP_OBJECT_STORE_DIR="$primary" \
  VPSMAN_MIGRATIONS_DIR="$ROOT_DIR/migrations" \
    target/debug/vpsman-worker --once \
      --backup-policy-prune-enabled \
      --backup-policy-prune-limit 10 \
      --backup-policy-prune-delete-objects \
      --backup-policy-prune-object-store-dir "$SMOKE_TMPDIR/object-store" \
      >"$SMOKE_TMPDIR/backup-policy-prune-worker.log" 2>&1
  # This run queues object removals. The deletion consumer owns finalization.
  rg -q 'backup_policy_prune_queued=2 ' "$SMOKE_TMPDIR/backup-policy-prune-worker.log" &&
    rg -q 'backup_artifact_deletions=2 ' "$SMOKE_TMPDIR/backup-policy-prune-worker.log" || {
    echo "expected backup policy retention worker to prune two artifacts" >&2
    cat "$SMOKE_TMPDIR/backup-policy-prune-worker.log" >&2 || true
    exit 1
  }
  policy_prune_api_json="$(api_post "/api/v1/backup-policies/prune" "$(jq -n --arg schedule_id "$backup_prune_policy_schedule_id" '{
    schedule_id: $schedule_id,
    dry_run: true,
    metadata_only: true
  }')")"
jq -e --arg schedule_id "$backup_prune_policy_schedule_id" '
  .dry_run == true and
  .metadata_only_requested == true and
  (.policies | length == 1) and
  .policies[0].schedule_id == $schedule_id and
  .policies[0].matched_rows == 0 and
  .policies[0].pruned_rows == 0 and
  .policies[0].metadata_only == true and
  .policies[0].object_delete_attempted == false and
  .policies[0].object_delete_errors == []
' <<<"$policy_prune_api_json" >/dev/null
  pruned_artifact_count="$(docker exec "$container_name" psql -U vpsman -d vpsman -tAc "SELECT count(*) FROM backup_artifacts WHERE id IN ('$prune_old_a_artifact_id', '$prune_old_b_artifact_id')")"
  if [[ "$pruned_artifact_count" != "0" ]]; then
    echo "expected policy prune to remove old artifact metadata rows" >&2
    exit 1
  fi
  retained_artifact_count="$(docker exec "$container_name" psql -U vpsman -d vpsman -tAc "SELECT count(*) FROM backup_artifacts WHERE id = '$prune_retained_artifact_id'")"
  if [[ "$retained_artifact_count" != "1" ]]; then
    echo "expected policy prune to keep newest artifact metadata row" >&2
    exit 1
  fi
  if [[ -e "$backup_prune_object_root/backups/pg-agent-a/policy-prune-old-a.tar" || -e "$backup_prune_object_root/backups/pg-agent-a/policy-prune-old-b.tar" ]]; then
    echo "expected worker object deletion to remove old local object files" >&2
    find "$backup_prune_object_root" -type f -print >&2 || true
    exit 1
  fi
  if [[ ! -f "$primary/backups/pg-agent-a/policy-prune-old-a.tar" ]] ||
      [[ "$(cat "$primary/backups/pg-agent-a/policy-prune-old-a.tar")" != "unrelated" ]]; then
    echo "backup policy touched the same key in the general object store" >&2
    exit 1
  fi
  if [[ ! -e "$backup_prune_object_root/backups/pg-agent-a/policy-prune-retained.tar" ]]; then
    echo "expected worker object deletion to keep retained local object file" >&2
    exit 1
  fi
  cleared_link_count="$(docker exec "$container_name" psql -U vpsman -d vpsman -tAc "SELECT count(*) FROM backup_requests WHERE id IN ('$prune_old_a_request_id', '$prune_old_b_request_id') AND artifact_id IS NULL AND status = 'requested_metadata_only' AND artifact_pruned_at IS NOT NULL AND artifact_output_job_id IS NULL AND artifact_output_at IS NULL")"
  if [[ "$cleared_link_count" != "2" ]]; then
    echo "expected policy prune to record both removals and clear the old artifact links" >&2
    exit 1
  fi
  api_get "/api/v1/audit?limit=120" | jq -e --arg a "$prune_old_a_request_id" --arg b "$prune_old_b_request_id" '
    any(.[]; .action == "backup_policy.retention_pruned" and .metadata.worker == "backup_policy_retention_worker" and .metadata.result == "queued" and .metadata.queued_rows == 2 and .metadata.pruned_rows == 0 and .metadata.object_delete_requested == true and .metadata.object_delete_configured == true and .metadata.policies[0].object_delete_errors == 0)
    and ([.[] | select(.action == "backup_policy.artifact_removed") | .metadata.backup_request_id] | sort) == ([$a,$b] | sort)
  ' >/dev/null
}
