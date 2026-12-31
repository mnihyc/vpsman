#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/scripts/lib-smoke.sh"

smoke_enter_root
smoke_require_tools base64 cmp curl docker grep jq sha256sum shuf timeout
if ! curl --help all 2>/dev/null | grep -q -- '--aws-sigv4'; then
  echo "curl lacks --aws-sigv4 support, cannot verify the stored objects" >&2
  exit 1
fi
smoke_build_binaries
if [[ "${VPSMAN_SMOKE_SKIP_BUILD:-0}" != "1" ]]; then
  cargo build -p vpsman-worker
fi
smoke_init_tmpdir "vpsman-s3-backup"

s3_container=""
smoke_s3_cleanup() {
  if [[ -n "${s3_container:-}" ]]; then
    docker rm -fv "$s3_container" >/dev/null 2>&1 || true
  fi
  smoke_cleanup
}
trap smoke_s3_cleanup EXIT

api_port="$(smoke_free_port)"
pg_port="$(smoke_free_port)"
gateway_port="$(smoke_free_port)"
gateway_control_port="$(smoke_free_port)"
s3_port="$(smoke_free_port)"
api_url="http://127.0.0.1:$api_port"
smoke_start_postgres "vpsman-s3-backup-postgres" "$pg_port" >/dev/null
postgres_url="$SMOKE_POSTGRES_URL"
postgres_container="${SMOKE_CONTAINERS[0]}"
gateway_control_url="http://127.0.0.1:$gateway_control_port"
s3_url="http://127.0.0.1:$s3_port"
bucket="vpsman-artifacts"
internal_token="s3-backup-internal-token-00000000"
access_key="vpsman"
secret_key="vpsman-password"
region="us-east-1"
super_password="smoke-super-password"
super_salt_hex="00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff"
privilege_verifier_key_hex="$(smoke_privilege_verifier_key_hex "$super_password" "$super_salt_hex")"
gateway_keys="$(target/debug/vpsctl noise-keygen)"
gateway_private_hex="$(jq -r '.private_key_hex' <<<"$gateway_keys")"
# Any server that checks signatures will do. This one is small and published.
s3_image="${VPSMAN_S3_IMAGE:-versity/versitygw:v1.12.0}"
s3_container="vpsman-s3-smoke-$(date +%s%N)"

docker run --rm -d --name "$s3_container" \
  -e "ROOT_ACCESS_KEY=$access_key" \
  -e "ROOT_SECRET_KEY=$secret_key" \
  -p "127.0.0.1:$s3_port:7070" \
  "$s3_image" posix /tmp >/dev/null

deadline=$((SECONDS + 60))
until curl -sS -o /dev/null "$s3_url/" 2>/dev/null; do
  if (( SECONDS >= deadline )); then
    docker logs "$s3_container" >&2 || true
    echo "the S3 server did not become ready" >&2
    exit 1
  fi
  sleep 0.5
done

# Prints the HTTP status of a stored object and saves its content.
s3_object() {
  curl -sS -o "${2:-/dev/null}" -w '%{http_code}' \
    --aws-sigv4 "aws:amz:$region:s3" \
    --user "$access_key:$secret_key" \
    "$s3_url/$bucket/$1"
}

api_log="$SMOKE_TMPDIR/api.log"
gateway_log="$SMOKE_TMPDIR/gateway.log"
# The API and the worker use the same storage.
export VPSMAN_OBJECT_ENDPOINT="$s3_url" VPSMAN_OBJECT_BUCKET="$bucket" \
  VPSMAN_OBJECT_ACCESS_KEY="$access_key" VPSMAN_OBJECT_SECRET_KEY="$secret_key" \
  VPSMAN_OBJECT_REGION="$region" VPSMAN_OBJECT_CREATE_BUCKET=true
VPSMAN_API_BIND="127.0.0.1:$api_port" \
VPSMAN_POSTGRES_URL="$postgres_url" \
VPSMAN_INTERNAL_TOKEN="$internal_token" \
VPSMAN_GATEWAY_CONTROL_URL="$gateway_control_url" \
RUST_LOG="vpsman_api=warn" \
  target/debug/vpsman-api >"$api_log" 2>&1 &
smoke_track_pid "$!"
if ! smoke_wait_http "$api_url/health"; then
  smoke_dump_logs "API did not become healthy for S3 backup smoke" "$api_log"
  exit 1
fi

auth_json="$(curl -fsS \
  -H "Content-Type: application/json" \
  -d '{"username":"s3-backup-smoke","password":"s3-backup-smoke-password"}' \
  "$api_url/api/v1/auth/bootstrap")"
access_token="$(jq -r '.access_token' <<<"$auth_json")"
export VPSMAN_API_TOKEN="$access_token"

api_auth_get() {
  curl -fsS -H "Authorization: Bearer $access_token" "$api_url$1"
}

VPSMAN_GATEWAY_BIND="127.0.0.1:$gateway_port" \
VPSMAN_GATEWAY_CONTROL_BIND="127.0.0.1:$gateway_control_port" \
VPSMAN_GATEWAY_PRIVATE_KEY_HEX="$gateway_private_hex" \
VPSMAN_API_URL="$api_url" \
VPSMAN_INTERNAL_TOKEN="$internal_token" \
VPSMAN_PRIVILEGE_VERIFIER_KEY_HEX="$privilege_verifier_key_hex" \
VPSMAN_GATEWAY_SPOOL_DIR="$SMOKE_TMPDIR/gateway-spool" \
RUST_LOG="vpsman_gateway=warn" \
  target/debug/vpsman-gateway >"$gateway_log" 2>&1 &
smoke_track_pid "$!"
if ! smoke_wait_tcp 127.0.0.1 "$gateway_control_port"; then
  smoke_dump_logs "gateway control port did not listen for S3 backup smoke" "$api_log" "$gateway_log"
  exit 1
fi

client_id="s3-smoke-$(date +%s)"
client_keys="$(target/debug/vpsctl noise-keygen)"
client_public_hex="$(jq -r '.public_key_hex' <<<"$client_keys")"
VPSMAN_API_TOKEN="$access_token" \
VPSMAN_SUPER_PASSWORD="$super_password" \
VPSMAN_SUPER_SALT_HEX="$super_salt_hex" \
  target/debug/vpsctl --api-url "$api_url" agent-identity-upsert \
    --client-id "$client_id" \
    --client-public-key-hex "$client_public_hex" \
    --display-name "$client_id" \
    --tags s3-smoke \
    --confirmed >/dev/null

backup_request_json="$(VPSMAN_SUPER_PASSWORD="$super_password" \
  target/debug/vpsctl --api-url "$api_url" backup-request \
    --client-id "$client_id" \
    --paths /etc/hostname \
    --include-config \
    --super-salt-hex "$super_salt_hex" \
    --confirmed)"
backup_request_id="$(jq -r '.id' <<<"$backup_request_json")"

payload_file="$SMOKE_TMPDIR/payload.bin"
printf 'synthetic plain backup bytes for S3 smoke %s\n' "$(date +%s%N)" >"$payload_file"
artifact_file="$SMOKE_TMPDIR/artifact.tar"
python3 - "$client_id" "$payload_file" "$artifact_file" <<'PY'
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
artifact_sha="$(sha256sum "$artifact_file" | awk '{print $1}')"
object_key="backups/$client_id/$backup_request_id.tar"

upload_json="$(target/debug/vpsctl --api-url "$api_url" backup-artifact-upload \
  --backup-request-id "$backup_request_id" \
  --object-key "$object_key" \
  --artifact-file "$artifact_file" \
  --confirmed)"
jq -e \
  --arg client "$client_id" \
  --arg object_key "$object_key" \
  --arg sha "$artifact_sha" \
  '.client_id == $client and .object_key == $object_key and .sha256_hex == $sha and .size_bytes > 0' \
  <<<"$upload_json" >/dev/null

downloaded="$SMOKE_TMPDIR/downloaded-artifact.tar"
[[ "$(s3_object "$object_key" "$downloaded")" == 200 ]]
cmp -s "$artifact_file" "$downloaded"
api_downloaded="$SMOKE_TMPDIR/api-downloaded-artifact.tar"
api_auth_get "/api/v1/backups/$backup_request_id/artifact" >"$api_downloaded"
cmp -s "$artifact_file" "$api_downloaded"

second_backup_json="$(VPSMAN_SUPER_PASSWORD="$super_password" \
  target/debug/vpsctl --api-url "$api_url" backup-request \
    --client-id "$client_id" \
    --paths /etc/hostname \
    --include-config \
    --super-salt-hex "$super_salt_hex" \
    --confirmed)"
second_backup_id="$(jq -r '.id' <<<"$second_backup_json")"
duplicate_log="$SMOKE_TMPDIR/duplicate.log"
if target/debug/vpsctl --api-url "$api_url" backup-artifact-upload \
  --backup-request-id "$second_backup_id" \
  --object-key "$object_key" \
  --artifact-file "$artifact_file" \
  --confirmed >"$duplicate_log" 2>&1; then
  echo "expected duplicate object upload to fail" >&2
  exit 1
fi
grep -q "Backup artifact object exists" "$duplicate_log"

backups_json="$(api_auth_get "/api/v1/backups?limit=20")"
artifacts_json="$(api_auth_get "/api/v1/backup-artifacts?limit=20")"
audits_json="$(api_auth_get "/api/v1/audit?limit=50")"
artifact_id="$(jq -r '.id' <<<"$upload_json")"
jq -e --arg id "$backup_request_id" --arg artifact_id "$artifact_id" '
  .[] | select(.id == $id and .status == "artifact_metadata_recorded" and .artifact_id == $artifact_id)
' <<<"$backups_json" >/dev/null
jq -e --arg artifact_id "$artifact_id" --arg object_key "$object_key" '
  .[] | select(.id == $artifact_id and .object_key == $object_key)
' <<<"$artifacts_json" >/dev/null
jq -e '[.[].action] | index("backup.artifact_metadata_recorded")' <<<"$audits_json" >/dev/null

# The worker deletes an expired backup from the bucket and keeps the newest.
second_object_key="backups/$client_id/$second_backup_id.tar"
target/debug/vpsctl --api-url "$api_url" backup-artifact-upload \
  --backup-request-id "$second_backup_id" \
  --object-key "$second_object_key" \
  --artifact-file "$artifact_file" \
  --confirmed >/dev/null
policy_json="$(VPSMAN_SUPER_PASSWORD="$super_password" \
VPSMAN_SUPER_SALT_HEX="$super_salt_hex" \
  target/debug/vpsctl --api-url "$api_url" backup-policy-upsert \
    --name s3-retention \
    --paths /etc/hostname \
    --include-config \
    --clients "$client_id" \
    --cron-expr '0 * * * *' \
    --retention-days 1 \
    --keep-last 1 \
    --confirmed)"
docker exec -i "$postgres_container" psql -U vpsman -d vpsman -v ON_ERROR_STOP=1 >/dev/null <<SQL
UPDATE backup_requests SET source_schedule_id = '$(jq -r '.schedule_id' <<<"$policy_json")'
WHERE id IN ('$backup_request_id', '$second_backup_id');
UPDATE backup_artifacts SET created_at = now() - interval '3 days' WHERE id = '$artifact_id';
SQL
worker_log="$SMOKE_TMPDIR/worker.log"
if ! VPSMAN_POSTGRES_URL="$postgres_url" \
  VPSMAN_MIGRATIONS_DIR="$ROOT_DIR/migrations" \
  target/debug/vpsman-worker --once \
    --backup-policy-prune-enabled \
    --backup-policy-prune-delete-objects >"$worker_log" 2>&1 ||
  [[ "$(s3_object "$object_key")" != 404 ]] ||
  [[ "$(s3_object "$second_object_key")" != 200 ]]; then
  smoke_dump_logs "the worker did not delete exactly the expired backup" "$worker_log"
  exit 1
fi

jq -n \
  --arg client_id "$client_id" \
  --arg backup_request_id "$backup_request_id" \
  --arg object_key "$object_key" \
  '{
    s3_backup_artifact_smoke: "ok",
    client_id: $client_id,
    backup_request_id: $backup_request_id,
    object_key: $object_key,
    duplicate_rejected: true,
    expired_deleted: true
  }'
