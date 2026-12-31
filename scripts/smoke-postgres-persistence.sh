#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/scripts/lib-smoke.sh"
source "$ROOT_DIR/scripts/lib-smoke-postgres-backups.sh"

smoke_enter_root
smoke_require_tools curl docker jq python3 shuf timeout

if [[ "${VPSMAN_SMOKE_SKIP_BUILD:-0}" != "1" ]]; then
  cargo build -p vpsman-api -p vpsman-gateway -p vpsctl -p vpsman-worker
fi

smoke_init_tmpdir "vpsman-postgres-persistence"

pg_port="$(smoke_free_port)"
api_port="$(smoke_free_port)"
gateway_port="$(smoke_free_port)"
gateway_control_port="$(smoke_free_port)"
api_url="http://127.0.0.1:$api_port"
gateway_addr="127.0.0.1:$gateway_port"
gateway_control_url="http://127.0.0.1:$gateway_control_port"
container_name="vpsman-postgres-smoke-$(date +%s%N)"
internal_token="postgres-smoke-internal-$(date +%s%N)"
postgres_url="postgres://vpsman:vpsman@127.0.0.1:$pg_port/vpsman"
super_password="postgres-smoke-super-password"
super_salt_hex="01020304"
gateway_keys="$(target/debug/vpsctl noise-keygen)"
gateway_private_hex="$(jq -r '.private_key_hex' <<<"$gateway_keys")"
privilege_verifier_key_hex="$(smoke_privilege_verifier_key_hex "$super_password" "$super_salt_hex")"
api_pid=""
api_log=""
gateway_pid=""
gateway_log=""

cleanup_postgres_smoke() {
  smoke_cleanup
  docker rm -fv "$container_name" >/dev/null 2>&1 || true
}
trap cleanup_postgres_smoke EXIT

docker run --rm -d \
  --name "$container_name" \
  -e POSTGRES_DB=vpsman \
  -e POSTGRES_PASSWORD=vpsman \
  -e POSTGRES_USER=vpsman \
  -p "127.0.0.1:$pg_port:5432" \
  postgres:16-alpine >/dev/null

deadline=$((SECONDS + 45))
until docker exec "$container_name" pg_isready -h 127.0.0.1 -U vpsman -d vpsman >/dev/null 2>&1; do
  if (( SECONDS >= deadline )); then
    echo "timed out waiting for postgres container" >&2
    docker logs "$container_name" >&2 || true
    exit 1
  fi
  sleep 0.25
done
smoke_wait_tcp 127.0.0.1 "$pg_port"

start_api() {
  local label="$1"
  local attempt
  local deadline=$((SECONDS + 45))
  attempt=0
  while (( SECONDS < deadline )); do
    attempt=$((attempt + 1))
    api_log="$SMOKE_TMPDIR/api-$label-$attempt.log"
    VPSMAN_API_BIND="127.0.0.1:$api_port" \
    VPSMAN_POSTGRES_URL="$postgres_url" \
    VPSMAN_MIGRATIONS_DIR="$ROOT_DIR/migrations" \
    VPSMAN_INTERNAL_TOKEN="$internal_token" \
    VPSMAN_GATEWAY_CONTROL_URL="$gateway_control_url" \
    VPSMAN_BACKUP_OBJECT_STORE_DIR="$SMOKE_TMPDIR/object-store" \
    VPSMAN_DEV_ALLOW_LOOPBACK_WEBHOOKS=1 \
    RUST_LOG="vpsman_api=warn" \
      target/debug/vpsman-api >"$api_log" 2>&1 &
    api_pid="$!"
    smoke_track_pid "$api_pid"
    local http_deadline=$((SECONDS + 8))
    until curl -fsS "$api_url/health" >/dev/null 2>&1; do
      if ! kill -0 "$api_pid" >/dev/null 2>&1; then
        wait "$api_pid" >/dev/null 2>&1 || true
        api_pid=""
        break
      fi
      if (( SECONDS >= http_deadline )); then
        stop_api
        break
      fi
      sleep 0.1
    done
    if curl -fsS "$api_url/health" >/dev/null 2>&1; then
      return
    fi
    sleep 0.5
  done
  smoke_dump_logs "postgres persistence API failed to start" "$SMOKE_TMPDIR"/api-"$label"-*.log
  exit 1
}

stop_api() {
  if [[ -n "$api_pid" ]]; then
    kill "$api_pid" >/dev/null 2>&1 || true
    wait "$api_pid" >/dev/null 2>&1 || true
    api_pid=""
  fi
}

start_gateway() {
  gateway_log="$SMOKE_TMPDIR/gateway.log"
  VPSMAN_GATEWAY_BIND="$gateway_addr" \
  VPSMAN_GATEWAY_CONTROL_BIND="127.0.0.1:$gateway_control_port" \
  VPSMAN_GATEWAY_PRIVATE_KEY_HEX="$gateway_private_hex" \
  VPSMAN_API_URL="$api_url" \
  VPSMAN_INTERNAL_TOKEN="$internal_token" \
  VPSMAN_PRIVILEGE_VERIFIER_KEY_HEX="$privilege_verifier_key_hex" \
  VPSMAN_GATEWAY_ID=postgres-persistence-gateway \
  VPSMAN_GATEWAY_SPOOL_DIR="$SMOKE_TMPDIR/gateway-spool" \
  RUST_LOG="vpsman_gateway=warn" \
    target/debug/vpsman-gateway >"$gateway_log" 2>&1 &
  gateway_pid="$!"
  smoke_track_pid "$gateway_pid"
  if ! smoke_wait_tcp 127.0.0.1 "$gateway_control_port"; then
    smoke_dump_logs "postgres persistence gateway failed to start" "$gateway_log"
    exit 1
  fi
}

api_get() {
  local path="$1"
  curl -fsS -H "Authorization: Bearer $access_token" "$api_url$path"
}

wait_api_jq() {
  local path="$1"
  local jq_filter="$2"
  local label="$3"
  local body_file="$SMOKE_TMPDIR/wait-$label.json"
  local deadline=$((SECONDS + 10))
  while (( SECONDS < deadline )); do
    if api_get "$path" >"$body_file" && jq -e "$jq_filter" "$body_file" >/dev/null; then
      cat "$body_file"
      return
    fi
    sleep 0.2
  done
  echo "timed out waiting for $label" >&2
  cat "$body_file" >&2 || true
  exit 1
}

api_post() {
  local path="$1"
  local json="$2"
  curl -fsS \
    -H "Authorization: Bearer $access_token" \
    -H "Content-Type: application/json" \
    -d "$json" \
    "$api_url$path"
}

api_put() {
  local path="$1"
  local json="$2"
  curl -fsS \
    -X PUT \
    -H "Authorization: Bearer $access_token" \
    -H "Content-Type: application/json" \
    -d "$json" \
    "$api_url$path"
}

api_delete() {
  local path="$1"
  local reviewed_name="$2"
  local body
  body="$(jq -n --arg reviewed_name "$reviewed_name" '{confirmed: true, reviewed_name: $reviewed_name}')"
  curl -fsS \
    -X DELETE \
    -H "Authorization: Bearer $access_token" \
    -H "Content-Type: application/json" \
    -d "$body" \
    "$api_url$path"
}

api_post_expect_status() {
  local path="$1"
  local json="$2"
  local expected_status="$3"
  local body_file
  local status
  body_file="$SMOKE_TMPDIR/api-post-$(date +%s%N).json"
  status="$(curl -sS \
    -o "$body_file" \
    -w "%{http_code}" \
    -H "Authorization: Bearer $access_token" \
    -H "Content-Type: application/json" \
    -d "$json" \
    "$api_url$path")"
  if [[ "$status" != "$expected_status" ]]; then
    echo "expected HTTP $expected_status from $path, got $status" >&2
    cat "$body_file" >&2 || true
    exit 1
  fi
  cat "$body_file"
}

vpsctl_json() {
  VPSMAN_API_URL="$api_url" \
  VPSMAN_API_TOKEN="$access_token" \
  VPSMAN_SUPER_PASSWORD="$super_password" \
  VPSMAN_SUPER_SALT_HEX="$super_salt_hex" \
    target/debug/vpsctl "$@"
}

seed_agent() {
  local client_id="$1"
  local capabilities="$2"
  local noise_public_key_hex="$3"
  local process_incarnation_id="33333333-3333-4333-8333-333333333333"
  local gateway_session_id
  case "$client_id" in
    pg-agent-a) gateway_session_id="33333333-3333-4333-8333-33333333333a" ;;
    pg-agent-b) gateway_session_id="33333333-3333-4333-8333-33333333333b" ;;
    *) gateway_session_id="33333333-3333-4333-8333-33333333333f" ;;
  esac
  curl -fsS \
    -H "Authorization: Bearer $internal_token" \
    -H "Content-Type: application/json" \
    -d "{
      \"gateway_id\": \"postgres-persistence-gateway\",
      \"gateway_session_id\": \"$gateway_session_id\",
      \"noise_public_key_hex\": \"$noise_public_key_hex\",
      \"hello\": {
        \"client_id\": \"$client_id\",
        \"process_incarnation_id\": \"$process_incarnation_id\",
        \"internal_build_number\": 1,
        \"agent_version\": \"postgres-persistence-smoke\",
        \"os_release\": \"Debian smoke\",
        \"arch\": \"x86_64\", \"capabilities\": $capabilities
      }
    }" \
    "$api_url/internal/v1/gateway/agent-hello" >/dev/null
}

seed_telemetry() {
  local client_id="$1"
  local observed_unix="$2"
  local cpu_load="$3"
  local memory_available="$4"
  local disk_available="$5"
  local network_rx="$6"
  local network_tx="$7"
  local telemetry_seq="$8"
  local process_incarnation_id="33333333-3333-4333-8333-333333333333"
  local gateway_session_id
  case "$client_id" in
    pg-agent-a) gateway_session_id="33333333-3333-4333-8333-33333333333a" ;;
    pg-agent-b) gateway_session_id="33333333-3333-4333-8333-33333333333b" ;;
    *) gateway_session_id="33333333-3333-4333-8333-33333333333f" ;;
  esac
  curl -fsS \
    -H "Authorization: Bearer $internal_token" \
    -H "Content-Type: application/json" \
    -d "{
      \"gateway_id\": \"postgres-persistence-gateway\",
      \"gateway_session_id\": \"$gateway_session_id\",
      \"process_incarnation_id\": \"$process_incarnation_id\",
      \"telemetry_seq\": $telemetry_seq,
      \"telemetry\": {
        \"client_id\": \"$client_id\",
        \"metrics\": {
          \"observed_unix\": $observed_unix,
          \"hostname\": \"$client_id\",
          \"uptime_secs\": 3600,
          \"cpu\": {
            \"load\": {\"one\": $cpu_load, \"five\": $cpu_load, \"fifteen\": $cpu_load},
            \"cores\": 1
          },
          \"memory\": {
            \"total_bytes\": 268435456,
            \"available_bytes\": $memory_available
          },
          \"disks\": [{\"mountpoint\": \"/\", \"total_bytes\": 10737418240, \"available_bytes\": $disk_available}],
          \"disk_collection_available\": true,
          \"disk_semantics\": \"persistent_block_filesystems_v1\",
          \"networks\": [{\"interface\": \"eth0\", \"rx_bytes\": $network_rx, \"tx_bytes\": $network_tx}]
        }
      }
    }" \
    "$api_url/internal/v1/gateway/telemetry" >/dev/null
}

assert_persisted_network_rate_counters() {
  # Projection follows acceptance asynchronously. Both live and restarted
  # readers must see the exact open minute, even before the worker closes
  # and materializes it. Keep checking both counter epochs and weighted sums.
  # A single minute is a baseline without a rate. Resource samples have
  # the same projection owner and can signal readiness even in that case.
  wait_api_jq "/api/v1/telemetry/rollups?client_id=pg-agent-a&bucket_secs=60&limit=10" '
    [.[] | select(.client_id=="pg-agent-a" and .bucket_secs==60) | .sample_count] | add == 2
  ' projected-network-counters >/dev/null
  local storage_ok
  storage_ok="$(docker exec "$container_name" psql -U vpsman -d vpsman -tAc "
    SELECT
      COALESCE(sum(sample_count), 0) = 2
      AND round(sum(rx_bytes_avg::numeric * sample_count) / sum(sample_count)) = 2500
      AND round(sum(tx_bytes_avg::numeric * sample_count) / sum(sample_count)) = 5000
      AND max(rx_bytes_last) = 4000
      AND max(tx_bytes_last) = 8000
      AND min(rx_counter_epoch) = 0
      AND max(rx_counter_epoch) = 0
      AND min(tx_counter_epoch) = 0
      AND max(tx_counter_epoch) = 0
    FROM telemetry_network_rate_points_source(ARRAY['pg-agent-a'],NULL,NULL,60)
    WHERE client_id = 'pg-agent-a' AND interface = 'eth0' AND bucket_secs = 60
  ")"
  if [[ "$storage_ok" != "t" ]]; then
    echo "persisted network counter aggregation did not match accepted telemetry" >&2
    docker exec "$container_name" psql -U vpsman -d vpsman -c "
      SELECT client_id, interface, bucket_start, bucket_secs, sample_count,
             rx_bytes_avg, tx_bytes_avg, rx_bytes_last, tx_bytes_last,
             rx_counter_epoch, tx_counter_epoch
      FROM telemetry_network_rate_points_source(ARRAY['pg-agent-a'],NULL,NULL,60)
      WHERE client_id = 'pg-agent-a' AND interface = 'eth0' AND bucket_secs = 60
      ORDER BY bucket_start
    " >&2 || true
    exit 1
  fi
}

validate_agent_identity() {
  local client_id="$1"
  local public_key_hex="$2"
  curl -fsS \
    -H "Authorization: Bearer $internal_token" \
    -H "Content-Type: application/json" \
    -d "{
      \"client_id\": \"$client_id\",
      \"noise_public_key_hex\": \"$public_key_hex\"
    }" \
    "$api_url/internal/v1/gateway/agent-identity"
}

start_gateway
start_api "first"

auth_json="$(curl -fsS \
  -H "Content-Type: application/json" \
  -d '{"username":"postgres-smoke","password":"postgres-smoke-password"}' \
  "$api_url/api/v1/auth/bootstrap")"
access_token="$(jq -r '.access_token' <<<"$auth_json")"
operator_id="$(jq -r '.operator.id' <<<"$auth_json")"
jq -e '.operator.username == "postgres-smoke" and .token_type == "Bearer"' <<<"$auth_json" >/dev/null

first_public_key_hex="$(printf '11%.0s' {1..32})"
second_public_key_hex="$(printf '22%.0s' {1..32})"
third_public_key_hex="$(printf '33%.0s' {1..32})"
revoked_replacement_key_hex="$(printf '44%.0s' {1..32})"
pg_agent_b_public_key_hex="$(printf '55%.0s' {1..32})"
vpsctl_json agent-identity-upsert \
  --client-id pg-agent-a \
  --client-public-key-hex "$first_public_key_hex" \
  --display-name pg-edge-a-direct \
  --tags direct:first,direct:initial,edge,bgp,country:US \
  --confirmed | jq -e '
    .identity.client_id == "pg-agent-a" and
    .identity.display_name == "pg-edge-a-direct" and
    (.identity.tags | sort == ["bgp", "country:US", "direct:first", "direct:initial", "edge"]) and
    any(.post_commit[]; .operation == "job_terminal_reconciliation" and (.status == "completed" or .status == "failed"))
  ' >/dev/null
first_stored_key_hex="$(docker exec "$container_name" psql -U vpsman -d vpsman -tAc "SELECT encode(public_key, 'hex') FROM clients WHERE id = 'pg-agent-a'")"
if [[ "$first_stored_key_hex" != "$first_public_key_hex" ]]; then
  echo "expected initial direct identity public key to be stored" >&2
  exit 1
fi
api_get "/api/v1/agents" | jq -e '
  any(.[]; .id == "pg-agent-a" and
    .display_name == "pg-edge-a-direct" and
    (.tags | sort == ["bgp", "country:US", "direct:first", "direct:initial", "edge"]))
' >/dev/null

port_forwarding_capabilities='{"privilege_mode":"root","effective_uid":0,"can_attempt_privileged_ops":true,"can_manage_runtime_tunnels":true,"can_apply_process_limits":true,"port_forwarding":{"status":"supported","nft_version":"nftables postgres smoke"}}'
unprivileged_capabilities='{"privilege_mode":"unprivileged","effective_uid":1000,"can_attempt_privileged_ops":true,"can_manage_runtime_tunnels":false,"can_apply_process_limits":false,"unprivileged_hint":"postgres smoke agent is running without root"}'
vpsctl_json agent-identity-upsert \
  --client-id pg-agent-b \
  --client-public-key-hex "$pg_agent_b_public_key_hex" \
  --display-name pg-agent-b \
  --confirmed >/dev/null
seed_agent "pg-agent-a" "$port_forwarding_capabilities" "$first_public_key_hex"
seed_agent "pg-agent-b" "$unprivileged_capabilities" "$pg_agent_b_public_key_hex"
api_post "/api/v1/agents/pg-agent-b/alias" '{"display_name":"pg-edge-b","confirmed":true}' >/dev/null
vpsctl_json agent-tag --client-id pg-agent-b --tag edge --confirmed >/dev/null
vpsctl_json agent-tag --client-id pg-agent-b --tag routing --confirmed >/dev/null
api_get "/api/v1/agents" | jq -e '
  any(.[]; .id == "pg-agent-b" and
    .capabilities.privilege_mode == "unprivileged" and
    .capabilities.effective_uid == 1000 and
    .capabilities.can_manage_runtime_tunnels == false and
    .capabilities.can_apply_process_limits == false)
' >/dev/null
telemetry_bucket=$(( (($(date +%s) - 600) / 60) * 60 ))
seed_telemetry "pg-agent-a" "$((telemetry_bucket + 10))" 0.5 134217728 5368709120 1000 2000 1
seed_telemetry "pg-agent-a" "$((telemetry_bucket + 20))" 1.0 100663296 4294967296 4000 8000 2
seed_telemetry "pg-agent-a" "$((telemetry_bucket - 7200))" 9.9 67108864 2147483648 9000 18000 1
assert_persisted_network_rate_counters
vpsctl_json telemetry-rollups --client-id pg-agent-a --bucket-secs 60 --limit 10 | jq -e '
  map(select(.client_id == "pg-agent-a" and .bucket_secs == 60)) as $rows |
  ($rows | map(.sample_count) | add) == 2 and
  (($rows | map(.cpu_load_1_avg * .sample_count) | add) / 2 > 0.74) and
  (($rows | map(.cpu_load_1_avg * .sample_count) | add) / 2 < 0.76) and
  ($rows | map(.cpu_load_1_max) | max) == 1 and
  ($rows | map(.memory_total_bytes_max) | max) == 268435456 and
  (($rows | map(.memory_available_bytes_avg * .sample_count) | add) / 2) == 117440512 and
  ($rows | map(.memory_available_bytes_min) | min) == 100663296 and
  (((($rows | map(.memory_used_ratio_avg * .sample_count) | add) / 2) - 0.5625) | abs) < 0.000000001 and
  ($rows | map(.memory_used_ratio_max) | max) == 0.625 and
  ($rows | map(.disk_sample_count) | add) == 2 and
  ($rows | map(.disk_total_bytes_max) | max) == 10737418240 and
  (($rows | map(.disk_available_bytes_avg * .disk_sample_count) | add) / 2) == 4831838208 and
  ($rows | map(.disk_available_bytes_min) | min) == 4294967296 and
  (((($rows | map(.disk_used_ratio_avg * .disk_sample_count) | add) / 2) - 0.55) | abs) < 0.000000001 and
  (((($rows | map(.disk_used_ratio_max) | max) - 0.6) | abs) < 0.000000001) and
  all($rows[]; (has("network_rx_bytes_max") | not)) and
  all($rows[]; (has("network_tx_bytes_max") | not))
' >/dev/null
vpsctl_json agent-tag --client-id pg-agent-a --tag group:pg-persistent --confirmed >/dev/null
vpsctl_json agent-tag --client-id pg-agent-a --tag persistent --confirmed >/dev/null

vpsctl_json agent-identity-upsert \
  --client-id pg-agent-a \
  --client-public-key-hex "$second_public_key_hex" \
  --replace-existing-key \
  --confirmed | jq -e '
    .identity.client_id == "pg-agent-a" and
    any(.post_commit[]; .operation == "job_terminal_reconciliation" and (.status == "completed" or .status == "failed"))
  ' >/dev/null
api_post "/api/v1/agents/pg-agent-a/alias" '{"display_name":"pg-edge-a-rotated","confirmed":true}' >/dev/null
vpsctl_json agent-tag --client-id pg-agent-a --tag rotated --confirmed >/dev/null
vpsctl_json agent-tag --client-id pg-agent-a --tag os:debian --confirmed >/dev/null
api_get "/api/v1/agents" | jq -e '
  any(.[]; .id == "pg-agent-a" and
    .display_name == "pg-edge-a-rotated" and
    (.tags | index("edge")) and
    (.tags | index("bgp")) and
    (.tags | index("country:US")) and
    (.tags | index("direct:first")) and
    (.tags | index("direct:initial")) and
    (.tags | index("group:pg-persistent")) and
    (.tags | index("persistent")) and
    (.tags | index("rotated")) and
    (.tags | index("os:debian")))
' >/dev/null
second_stored_key_hex="$(docker exec "$container_name" psql -U vpsman -d vpsman -tAc "SELECT encode(public_key, 'hex') FROM clients WHERE id = 'pg-agent-a'")"
if [[ "$second_stored_key_hex" != "$second_public_key_hex" || "$second_stored_key_hex" == "$first_public_key_hex" ]]; then
  echo "expected direct identity key rotation to update stored public key" >&2
  exit 1
fi
validate_agent_identity pg-agent-a "$first_public_key_hex" | jq -e '.accepted == false' >/dev/null
validate_agent_identity pg-agent-a "$second_public_key_hex" | jq -e '.accepted == true' >/dev/null

vpsctl_json agent-identity-upsert \
  --client-id pg-revoked-agent \
  --client-public-key-hex "$third_public_key_hex" \
  --display-name pg-revoked-agent \
  --tags revoked-test \
  --confirmed | jq -e '
    .identity.client_id == "pg-revoked-agent" and
    any(.post_commit[]; .operation == "job_terminal_reconciliation" and (.status == "completed" or .status == "failed"))
  ' >/dev/null
validate_agent_identity pg-revoked-agent "$third_public_key_hex" | jq -e '.accepted == true' >/dev/null
vpsctl_json client-key-revoke \
  --client-id pg-revoked-agent \
  --reason postgres-smoke-revoke \
  --confirmed | jq -e '
    .revocation.client_id == "pg-revoked-agent" and
    .revocation.reason == "postgres-smoke-revoke" and
    (.revocation.public_key_sha256_hex | length == 64) and
    any(.post_commit[]; .operation == "gateway_session_disconnect" and (.status == "completed" or .status == "failed")) and
    any(.post_commit[]; .operation == "job_terminal_reconciliation" and (.status == "completed" or .status == "failed"))
  ' >/dev/null
validate_agent_identity pg-revoked-agent "$third_public_key_hex" | jq -e '.accepted == false' >/dev/null
api_get "/api/v1/agents" | jq -e '
  any(.[]; .id == "pg-revoked-agent" and .status == "revoked" and (.tags | index("revoked-test")))
' >/dev/null
vpsctl_json agent-identity-upsert \
  --client-id pg-revoked-agent \
  --client-public-key-hex "$revoked_replacement_key_hex" \
  --replace-existing-key \
  --confirmed | jq -e '
    .identity.client_id == "pg-revoked-agent" and
    .identity.status == "offline" and
    (.identity.tags | index("revoked-test")) and
    any(.post_commit[]; .operation == "job_terminal_reconciliation" and (.status == "completed" or .status == "failed"))
  ' >/dev/null
validate_agent_identity pg-revoked-agent "$third_public_key_hex" | jq -e '.accepted == false' >/dev/null
validate_agent_identity pg-revoked-agent "$revoked_replacement_key_hex" | jq -e '.accepted == true' >/dev/null
vpsctl_json key-lifecycle-report | jq -e '
  .current_key_revoked_count == 0 and
  .revocation_count >= 2 and
  any(.clients[]; .client_id == "pg-agent-a" and .current_key_revoked == false) and
  any(.clients[]; .client_id == "pg-revoked-agent" and .current_key_revoked == false)
' >/dev/null
api_get "/api/v1/agents" | jq -e '
  any(.[]; .id == "pg-revoked-agent" and .status == "offline" and (.tags | index("revoked-test")))
' >/dev/null
seed_agent "pg-agent-a" "$port_forwarding_capabilities" "$second_public_key_hex"

plan_json="$(api_post "/api/v1/tunnel-plans" '{
  "name": "pg-gre-a-b",
  "interface_name": "gre77",
  "kind": "gre",
  "left_client_id": "pg-agent-a",
  "right_client_id": "pg-agent-b",
  "left_remote_underlay": "203.0.113.78",
  "left_local_underlay": null,
  "right_remote_underlay": "203.0.113.77",
  "right_local_underlay": null,
  "address_pool_cidr": "10.251.0.0/30",
  "reserved_addresses": [],
  "ipv4_tunnel": {
    "left": "10.251.0.0",
    "right": "10.251.0.1",
    "prefix_len": 31
  },
  "left_mtu": 1476,
  "right_mtu": 1476,
  "bandwidth_mbps": 1000,
  "confirmed": true
}')"
jq -e '
  .plan.name == "pg-gre-a-b" and
  .plan.revision == 1 and
  .plan.enabled == false and
  .plan.plan.kind == "gre" and
  (.plan.plan | has("mutates_host") | not) and
  .plan.plan.recommended_ospf_cost == null and
  .sync == []
' <<<"$plan_json" >/dev/null
plan_id="$(jq -r '.plan.id' <<<"$plan_json")"
plan_json="$(api_put "/api/v1/tunnel-plans/$plan_id" '{
  "name": "pg-gre-a-b",
  "interface_name": "gre77",
  "kind": "gre",
  "left_client_id": "pg-agent-a",
  "right_client_id": "pg-agent-b",
  "left_remote_underlay": "203.0.113.78",
  "left_local_underlay": null,
  "right_remote_underlay": "203.0.113.77",
  "right_local_underlay": null,
  "address_pool_cidr": "10.251.0.0/30",
  "reserved_addresses": [],
  "ipv4_tunnel": {
    "left": "10.251.0.0",
    "right": "10.251.0.1",
    "prefix_len": 31
  },
  "left_mtu": 1476,
  "right_mtu": 1476,
  "bandwidth_mbps": 1500,
  "expected_revision": 1,
  "confirmed": true
}')"
jq -e '
  .plan.revision == 2 and
  .plan.enabled == false and
  .plan.plan.bandwidth_mbps == 1500 and
  .sync == []
' <<<"$plan_json" >/dev/null

port_forward_json="$(api_post "/api/v1/port-forward-rules" '{
  "client_id": "pg-agent-a",
  "name": "pg-public-web",
  "protocol": "both",
  "target_ip": "192.0.2.44",
  "mappings": [
    {
      "incoming": {"start": 8080, "end": 8081},
      "target": {"start": 80, "end": 81}
    }
  ],
  "masquerade": true,
  "enabled": true,
  "confirmed": true
}')"
jq -e '
  .rule.client_id == "pg-agent-a" and
  .rule.name == "pg-public-web" and
  .rule.protocol == "both" and
  .rule.target_ip == "192.0.2.44" and
  .rule.revision == 1 and
  .rule.enabled == true and
  .rule.masquerade == true and
  .rule.runtime_status == "pending" and
  .rule.mappings == [{"incoming":{"start":8080,"end":8081},"target":{"start":80,"end":81}}] and
  .sync.status == "queued" and .sync.error == null
' <<<"$port_forward_json" >/dev/null
# Queue acceptance precedes dispatch. The reconciler supplies the job ID
# for the saved revision in apply-state after the request returns.
wait_api_jq "/api/v1/runtime-config/apply-state" '
  any(.[]; .client_id == "pg-agent-a" and .source_revision != null and
    .source_revision == .reconciled_revision and (.pending_job_id | type == "string"))
' port-forward-apply >/dev/null
port_forward_rule_id="$(jq -r '.rule.id' <<<"$port_forward_json")"
port_forward_json="$(api_put "/api/v1/port-forward-rules/$port_forward_rule_id" '{
  "expected_revision": 1,
  "name": "pg-public-web",
  "protocol": "both",
  "target_ip": "192.0.2.45",
  "mappings": [
    {
      "incoming": {"start": 8080, "end": 8081},
      "target": {"start": 9080, "end": 9081}
    }
  ],
  "masquerade": false,
  "enabled": true,
  "confirmed": true
}')"
jq -e --arg id "$port_forward_rule_id" '
  .rule.id == $id and
  .rule.revision == 2 and
  .rule.target_ip == "192.0.2.45" and
  .rule.masquerade == false and
  .rule.runtime_status == "pending" and
  .sync.status == "queued"
' <<<"$port_forward_json" >/dev/null
api_get "/api/v1/port-forward-rules" | jq -e --arg id "$port_forward_rule_id" '
  any(.[];
    .id == $id and
    .client_id == "pg-agent-a" and
    .revision == 2 and
    .enabled == true and
    .target_ip == "192.0.2.45" and
    .masquerade == false)
' >/dev/null
forget_active_response="$(api_post_expect_status "/api/v1/port-forward-rules/$port_forward_rule_id/forget" '{
  "expected_revision": 2,
  "confirmed": true,
  "reason": "must already be removal pending"
}' "409")"
jq -e '.error == "port_forward_rule_not_removal_pending" and .status == 409' \
  <<<"$forget_active_response" >/dev/null
port_forward_delete_proof="$(api_post "/api/v1/port-forward-rules" '{
  "client_id": "pg-agent-a",
  "name": "pg-delete-proof",
  "protocol": "tcp",
  "target_ip": "192.0.2.46",
  "mappings": [
    {
      "incoming": {"start": 18080, "end": 18080},
      "target": {"start": 8080, "end": 8080}
    }
  ],
  "masquerade": true,
  "enabled": false,
  "confirmed": false
}')"
port_forward_delete_proof_id="$(jq -r '.rule.id' <<<"$port_forward_delete_proof")"
jq -e '.rule.revision == 1 and .rule.enabled == false and .sync.status == "saved_disabled"' \
  <<<"$port_forward_delete_proof" >/dev/null
port_forward_delete_proof="$(api_post "/api/v1/port-forward-rules/$port_forward_delete_proof_id/delete" '{
  "expected_revision": 1,
  "confirmed": true,
  "reason": "postgres delete lifecycle proof"
}')"
jq -e '
  .rule.revision == 2 and
  .rule.desired_status == "removal_pending" and
  .rule.runtime_status == "removal_pending" and
  .sync.status == "retired_disabled_draft" and
  .sync.job_id == null
' \
  <<<"$port_forward_delete_proof" >/dev/null
api_get "/api/v1/port-forward-rules" | jq -e --arg id "$port_forward_delete_proof_id" \
  'all(.[]; .id != $id)' >/dev/null
retired_disabled_draft_state="$(docker exec "$container_name" psql -U vpsman -d vpsman -tAc \
  "SELECT revision = 2 AND deleted_at IS NOT NULL AND removal_confirmed_at IS NOT NULL AND forgotten_at IS NULL FROM port_forward_rules WHERE id = '$port_forward_delete_proof_id'")"
if [[ "$retired_disabled_draft_state" != "t" ]]; then
  echo "expected never-applied disabled port-forward draft to retire without host cleanup" >&2
  exit 1
fi

schedule_json="$(vpsctl_json schedule-create \
  --name pg-hourly-uptime \
  --command /usr/bin/uptime \
  --tags edge \
  --cron-expr '* * * * *' \
  --catch-up-policy run_all_limited \
  --catch-up-limit 2 \
  --retry-delay-secs 120 \
  --max-failures 5 \
  --confirmed)"
schedule_id="$(jq -r '.id' <<<"$schedule_json")"
jq -e '.name == "pg-hourly-uptime" and .enabled == true and .command_type == "shell_argv" and .selector_expression == "tag:edge" and (.target_client_ids | sort == ["pg-agent-a","pg-agent-b"]) and .cron_expr == "* * * * *" and .catch_up_policy == "run_all_limited" and .catch_up_limit == 2 and .retry_delay_secs == 120 and .max_failures == 5 and .failure_count == 0' \
  <<<"$schedule_json" >/dev/null
docker exec "$container_name" psql -U vpsman -d vpsman -v ON_ERROR_STOP=1 -c "UPDATE schedules SET next_run_at = now() - interval '2 minutes' WHERE id = '$schedule_id'" >/dev/null
notification_channel_id="11111111-1111-4111-8111-111111111177"
queued_notification_id="11111111-1111-4111-8111-111111111178"
old_notification_id="11111111-1111-4111-8111-111111111179"
resolved_notification_id="11111111-1111-4111-8111-111111111180"
docker exec -i "$container_name" psql -U vpsman -d vpsman -v ON_ERROR_STOP=1 >/dev/null <<SQL
-- A channel alone does not make a delivery eligible. Require one open
-- episode and one that resolved while its delivery was still queued.
INSERT INTO alert_episodes (
  id, public_id, producer_kind, natural_key, record_kind, trigger_generation,
  trigger_severity, trigger_category, severity, category, target_kind, target_id,
  client_id, title, detail, source_status, evidence, lifecycle_state, triggered_at,
  last_confirmed_at, resolved_at, resolution_reason, policy_group_id,
  policy_rule_id, policy_rule_version, policy_rule_kind, policy_group_name, policy_rule_name
)
SELECT gen_random_uuid(), 'agent_status:agent:' || fixture.key, 'agent.status',
  fixture.key, 'condition', 1, 'warning', 'agent_status', 'warning', 'agent_status',
  'agent', 'pg-agent-b', 'pg-agent-b', 'Worker delivery', 'Loopback delivery test',
  'offline', '{}'::jsonb, fixture.state, now()-interval '2 minutes', now()-interval '1 minute',
  CASE WHEN fixture.state='resolved' THEN now() END,
  CASE WHEN fixture.state='resolved' THEN 'condition_recovered' END,
  gen_random_uuid(),gen_random_uuid(),1,'state','Persistence check','Worker delivery'
FROM (VALUES ('pg-worker','triggered'), ('pg-resolved','resolved')) fixture(key,state);

INSERT INTO fleet_alert_notification_channels (
  id,
  name,
  scope_kind,
  scope_value,
  min_severity,
  categories,
  operator_states,
  delivery_kind,
  target,
  cooldown_secs,
  enabled,
  notes
)
VALUES (
  '$notification_channel_id',
  'pg-worker-webhook',
  'global',
  NULL,
  'warning',
  '["agent_status"]'::jsonb,
  '["open"]'::jsonb,
  'webhook',
  'http://127.0.0.1:9/vpsman/postgres-persistence-worker',
  0,
  TRUE,
  'postgres persistence smoke'
)
ON CONFLICT (name) DO NOTHING;

INSERT INTO fleet_alert_notification_deliveries (
  id,
  channel_id,
  channel_name,
  alert_id,
  alert_severity,
  alert_category,
  status,
  delivery_kind,
  target,
  dedupe_key,
  payload,
  error,
  cooldown_until_unix,
  attempt_count,
  last_attempt_at,
  created_at,
  delivered_at,
  actor_id
)
VALUES (
  '$queued_notification_id',
  '$notification_channel_id',
  'pg-worker-webhook',
  'agent_status:agent:pg-worker',
  'warning',
  'agent_status',
  'queued',
  'webhook',
  'http://127.0.0.1:9/vpsman/postgres-persistence-worker',
  'pg-worker-webhook-dedupe',
  '{"schema":"vpsman.fleet_alert.notification.v1","alert":{"id":"agent_status:agent:pg-worker"}}'::jsonb,
  NULL,
  0,
  0,
  NULL,
  now(),
  NULL,
  '$operator_id'
);

INSERT INTO fleet_alert_notification_deliveries (
  id,
  channel_id,
  channel_name,
  alert_id,
  alert_severity,
  alert_category,
  status,
  delivery_kind,
  target,
  dedupe_key,
  payload,
  error,
  cooldown_until_unix,
  attempt_count,
  last_attempt_at,
  created_at,
  delivered_at,
  actor_id
)
VALUES (
  '$old_notification_id',
  '$notification_channel_id',
  'pg-worker-webhook',
  'agent_status:agent:old',
  'warning',
  'agent_status',
  'delivered',
  'webhook',
  'http://127.0.0.1:9/vpsman/postgres-persistence-worker-old',
  'pg-worker-old-dedupe',
  '{"schema":"vpsman.fleet_alert.notification.v1","alert":{"id":"agent_status:agent:old"}}'::jsonb,
  NULL,
  0,
  1,
  now() - interval '120 days',
  now() - interval '120 days',
  now() - interval '120 days',
  '$operator_id'
);
INSERT INTO fleet_alert_notification_deliveries (
  id, channel_id, channel_name, alert_id, alert_severity, alert_category, status,
  delivery_kind, target, dedupe_key, payload, cooldown_until_unix, attempt_count, created_at, actor_id
)
SELECT '$resolved_notification_id',channel_id,channel_name,'agent_status:agent:pg-resolved',
  alert_severity,alert_category,'queued',delivery_kind,target,'pg-worker-resolved',
  jsonb_set(payload,'{alert,id}','"agent_status:agent:pg-resolved"'),0,0,now(),actor_id
FROM fleet_alert_notification_deliveries WHERE id='$queued_notification_id';
SQL
VPSMAN_POSTGRES_URL="$postgres_url" \
VPSMAN_MIGRATIONS_DIR="$ROOT_DIR/migrations" \
VPSMAN_BACKUP_OBJECT_STORE_DIR="$SMOKE_TMPDIR/object-store" \
VPSMAN_DEV_ALLOW_LOOPBACK_WEBHOOKS=1 \
  target/debug/vpsman-worker --once --notification-retention-days 30 >"$SMOKE_TMPDIR/worker-once.log" 2>&1
scheduled_run_count="0"
scheduled_run_job_id=""
deadline=$((SECONDS + 10))
while (( SECONDS < deadline )); do
  scheduled_run_count="$(docker exec "$container_name" psql -U vpsman -d vpsman -tAc "SELECT count(*) FROM jobs WHERE source_schedule_id::text = '$schedule_id' AND command_type LIKE 'scheduled%' AND status IN ('queued','running')")"
  scheduled_run_job_id="$(docker exec "$container_name" psql -U vpsman -d vpsman -tAc "SELECT id FROM jobs WHERE source_schedule_id::text = '$schedule_id' AND command_type LIKE 'scheduled%' AND status IN ('queued','running') ORDER BY created_at DESC, id DESC LIMIT 1")"
  if [[ "$scheduled_run_count" == "2" && -n "$scheduled_run_job_id" ]]; then
    break
  fi
  sleep 0.2
done
if [[ -z "$scheduled_run_job_id" ]]; then
  echo "scheduled run job was not materialized" >&2
  cat "$SMOKE_TMPDIR/worker-once.log" >&2 || true
  docker exec "$container_name" psql -U vpsman -d vpsman -c "SELECT now() AS db_now, count(*) AS due_count FROM schedules WHERE enabled = TRUE AND next_run_at <= now()" >&2 || true
  docker exec "$container_name" psql -U vpsman -d vpsman -c "SELECT id, name, enabled, next_run_at, catch_up_policy, catch_up_limit, failure_count, last_error FROM schedules" >&2 || true
  docker exec "$container_name" psql -U vpsman -d vpsman -c "SELECT id, command_type, status, target_count, source_schedule_id FROM jobs ORDER BY created_at DESC LIMIT 10" >&2 || true
  docker exec "$container_name" psql -U vpsman -d vpsman -c "SELECT action, metadata FROM audit_logs ORDER BY created_at DESC LIMIT 10" >&2 || true
  exit 1
fi
if [[ "$scheduled_run_count" != "2" ]]; then
  echo "expected run_all_limited schedule catch-up to materialize two active run jobs" >&2
  docker exec "$container_name" psql -U vpsman -d vpsman -c "SELECT id, command_type, status, target_count, source_schedule_id, completed_at FROM jobs ORDER BY created_at DESC LIMIT 10" >&2 || true
  exit 1
fi
api_get "/api/v1/schedules" | jq -e --arg schedule_id "$schedule_id" '
  any(.[]; .id == $schedule_id and .catch_up_policy == "run_all_limited" and .catch_up_limit == 2 and .failure_count == 0 and .last_error == null)
' >/dev/null
api_get "/api/v1/jobs/$scheduled_run_job_id" | jq -e --arg job_id "$scheduled_run_job_id" '
  .id == $job_id and (.command_type | startswith("scheduled_")) and (.status == "queued" or .status == "running")
' >/dev/null
api_get "/api/v1/jobs/$scheduled_run_job_id/targets" | jq -e '
  length == 2 and
  (map(.client_id) | sort == ["pg-agent-a","pg-agent-b"]) and
  all(.[]; (.status == "queued" or .status == "dispatching") and .completed_at == null)
' >/dev/null
notification_failed_count="$(docker exec "$container_name" psql -U vpsman -d vpsman -tAc "SELECT count(*) FROM fleet_alert_notification_deliveries WHERE id = '$queued_notification_id' AND status = 'failed' AND attempt_count = 1 AND error LIKE '%webhook request failed%'")"
if [[ "$notification_failed_count" != "1" ]]; then
  echo "expected worker to fail unreachable webhook notification exactly once" >&2
  exit 1
fi
resolved_notification_count="$(docker exec "$container_name" psql -U vpsman -d vpsman -tAc "SELECT count(*) FROM fleet_alert_notification_deliveries WHERE id = '$resolved_notification_id' AND status = 'canceled_disabled' AND attempt_count = 0")"
if [[ "$resolved_notification_count" != "1" ]]; then
  echo "expected the resolved alert to be canceled before any send" >&2
  exit 1
fi
old_notification_count="$(docker exec "$container_name" psql -U vpsman -d vpsman -tAc "SELECT count(*) FROM fleet_alert_notification_deliveries WHERE id = '$old_notification_id'")"
if [[ "$old_notification_count" != "0" ]]; then
  echo "expected worker notification retention pruning to delete old delivered notification" >&2
  exit 1
fi
notification_audit_count="$(docker exec "$container_name" psql -U vpsman -d vpsman -tAc "SELECT count(*) FROM audit_logs WHERE action IN ('fleet.alert_notification_deliveries_worker_processed', 'fleet.alert_notification_deliveries_pruned')")"
if [[ "$notification_audit_count" -lt "2" ]]; then
  echo "expected worker notification process and prune audits" >&2
  exit 1
fi
backup_json="$(vpsctl_json backup-request \
  --client-id pg-agent-a \
  --paths /etc/hostname \
  --include-config \
  --note "postgres persistence backup" \
  --confirmed)"
backup_id="$(jq -r '.id' <<<"$backup_json")"
jq -e '.client_id == "pg-agent-a" and .status == "requested_metadata_only" and .include_config == true and .command_scope == "client:pg-agent-a" and .artifact_id == null' \
  <<<"$backup_json" >/dev/null

backup_policy_json="$(vpsctl_json backup-policy-upsert \
  --name pg-nightly-backup \
  --paths /etc/hostname \
  --include-config \
  --clients pg-agent-a \
  --tags persistent \
  --cron-expr '0 * * * *' \
  --retention-days 45 \
  --keep-last 12 \
  --rotation-generation keyring/v2 \
  --confirmed)"
backup_policy_schedule_id="$(jq -r '.schedule_id' <<<"$backup_policy_json")"
jq -e '
  .name == "pg-nightly-backup" and
  .enabled == true and
  .selector_expression == "vps.id in [/^pg-agent-a$/]\n|| tag:persistent" and
  .target_client_ids == ["pg-agent-a"] and
  .cron_expr == "0 * * * *" and
  .paths == ["/etc/hostname"] and
  .include_config == true and
  .retention_days == 45 and
  .keep_last == 12 and
  .rotation_generation == "keyring/v2"
' <<<"$backup_policy_json" >/dev/null

artifact_payload_file="$SMOKE_TMPDIR/postgres-persistence-payload.bin"
artifact_file="$SMOKE_TMPDIR/postgres-persistence-artifact.tar"
printf 'synthetic plain backup bytes for Postgres persistence smoke %s\n' "$(date +%s%N)" >"$artifact_payload_file"
python3 - "pg-agent-a" "$artifact_payload_file" "$artifact_file" <<'PY'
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
artifact_size="$(wc -c <"$artifact_file" | tr -d ' ')"
artifact_json="$(vpsctl_json backup-artifact-upload \
  --backup-request-id "$backup_id" \
  --object-key backups/pg-agent-a/postgres-persistence.tar \
  --artifact-file "$artifact_file" \
  --confirmed)"
artifact_id="$(jq -r '.id' <<<"$artifact_json")"
jq -e --argjson artifact_size "$artifact_size" '.client_id == "pg-agent-a" and .object_key == "backups/pg-agent-a/postgres-persistence.tar" and .size_bytes == $artifact_size' \
  <<<"$artifact_json" >/dev/null
api_get "/api/v1/backup-artifacts?limit=10" | jq -e --arg artifact_id "$artifact_id" --arg artifact_sha "$artifact_sha" '
  any(.[]; .id == $artifact_id and .client_id == "pg-agent-a" and .sha256_hex == $artifact_sha)
' >/dev/null

smoke_postgres_backup_policy_prune_evidence

restore_json="$(vpsctl_json restore-plan \
  --source-backup-request-id "$backup_id" \
  --target-client-id pg-agent-b \
  --note "postgres persistence restore" \
  --confirmed)"
restore_id="$(jq -r '.id' <<<"$restore_json")"
restore_root="/var/lib/vpsman/restores/$backup_id/pg-agent-b"
jq -e --arg backup_id "$backup_id" --arg restore_root "$restore_root" '.source_backup_request_id == $backup_id and .source_client_id == "pg-agent-a" and .target_client_id == "pg-agent-b" and .status == "planned_metadata_only" and .destination_root == $restore_root and .command_scope == "client:pg-agent-b"' \
  <<<"$restore_json" >/dev/null

degraded_update_json="$(vpsctl_json agent-update \
  --artifact-url https://updates.example/vpsman-agent \
  --sha256-hex bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb \
  --clients pg-agent-b \
  --confirmed)"
degraded_update_job_id="$(jq -r '.job_id' <<<"$degraded_update_json")"
jq -e '(has("accepted" + "_targets") | not) and .target_count == 1 and .target_counts.total == 1 and .target_counts.skipped == 1 and .status == "skipped"' \
  <<<"$degraded_update_json" >/dev/null
wait_api_jq "/api/v1/jobs/$degraded_update_job_id/targets" '
  length == 1 and .[0].client_id == "pg-agent-b" and .[0].status == "skipped" and .[0].completed_at != null
' "degraded-update-targets" >/dev/null
wait_api_jq "/api/v1/jobs/$degraded_update_job_id/outputs" '
  (.items | length == 1) and
  (.items[0].data_base64 | @base64d | fromjson | .reason == "target_agent_lacks_agent_update_capability")
' "degraded-update-outputs" >/dev/null

degraded_process_json="$(vpsctl_json process-start \
  --name pg-limited-worker \
  --argv /usr/bin/sleep \
  --argv 60 \
  --memory-max-bytes 1048576 \
  --clients pg-agent-b \
  --confirmed)"
degraded_process_job_id="$(jq -r '.job_id' <<<"$degraded_process_json")"
jq -e '(has("accepted" + "_targets") | not) and .target_count == 1 and .target_counts.total == 1 and .target_counts.skipped == 1 and .status == "skipped"' \
  <<<"$degraded_process_json" >/dev/null
wait_api_jq "/api/v1/jobs/$degraded_process_job_id/targets" '
  length == 1 and .[0].client_id == "pg-agent-b" and .[0].status == "skipped" and .[0].completed_at != null
' "degraded-process-targets" >/dev/null
wait_api_jq "/api/v1/jobs/$degraded_process_job_id/outputs" '
  (.items | length == 1) and
  (.items[0].data_base64 | @base64d | fromjson | .reason == "target_agent_lacks_process_limit_capability")
' "degraded-process-outputs" >/dev/null

rejected_job_id="$(python3 - <<'PY'
import uuid
print(uuid.uuid4())
PY
)"
rejected_job_json="$(api_post_expect_status "/api/v1/jobs" "$(jq -n --arg job_id "$rejected_job_id" '{
  job_id: $job_id,
  "selector_expression": "id:pg-agent-a || tag:edge",
  "target_client_ids": ["pg-agent-a"],
  "command": "uptime",
  "argv": ["/usr/bin/uptime"],
  "operation": null,
  "max_timeout_secs": 5,
  "privileged": true,
  "confirmed": true
}')" "403")"
jq -e '.error == "privilege_assertion_required" and .status == 403' \
  <<<"$rejected_job_json" >/dev/null

command_template_request="$(jq -n '{
  name: "pg-smoke-tag-uptime",
  scope_kind: "tag",
  scope_value: "edge",
  operation: {
    type: "shell",
    argv: ["/usr/bin/uptime"],
    pty: false
  },
  defaults: {
    max_timeout_secs: 15,
    confirmed: true
  },
  confirmed: true
}')"
command_template_json="$(api_post "/api/v1/command-templates" "$command_template_request")"
command_template_id="$(jq -r '.id' <<<"$command_template_json")"
jq -e '.name == "pg-smoke-tag-uptime" and .built_in == false and .scope_kind == "tag" and .scope_value == "edge" and .command_type == "shell_argv" and .operation.type == "shell"' \
  <<<"$command_template_json" >/dev/null
api_get "/api/v1/command-templates?limit=20&scope_kind=tag&scope_value=edge" | jq -e --arg template_id "$command_template_id" '
  any(.[]; .id == $template_id and .name == "pg-smoke-tag-uptime" and .built_in == false and .command_type == "shell_argv")
' >/dev/null
api_get "/api/v1/command-templates?limit=20" | jq -e '
  any(.[]; .name == "Default shell command" and .built_in == true and .scope_kind == "global") and
  any(.[]; .name == "Default manual update check" and .built_in == true and .operation.type == "agent_update_check")
' >/dev/null
immutable_template_json="$(api_post_expect_status "/api/v1/command-templates" "$(jq -n '{
  name: "Default shell command",
  scope_kind: "global",
  operation: {
    type: "shell",
    argv: ["/bin/true"],
    pty: false
  },
  defaults: {},
  confirmed: true
}')" "409")"
jq -e '.error == "command_template_builtin_immutable" and .status == 409' \
  <<<"$immutable_template_json" >/dev/null
api_delete "/api/v1/command-templates/$command_template_id" "pg-smoke-tag-uptime" | jq -e --arg template_id "$command_template_id" '
  .id == $template_id and .built_in == false and .name == "pg-smoke-tag-uptime"
' >/dev/null
api_get "/api/v1/command-templates?limit=20&scope_kind=tag&scope_value=edge" | jq -e --arg template_id "$command_template_id" '
  all(.[]; .id != $template_id)
' >/dev/null

rejected_retry_job_id="$(python3 - <<'PY'
import uuid
print(uuid.uuid4())
PY
)"
rejected_job_payload="$(jq -n --arg job_id "$rejected_retry_job_id" '{
  job_id: $job_id,
  selector_expression: "id:pg-agent-a",
  target_client_ids: ["pg-agent-a"],
  command: "idempotent-uptime",
  argv: ["/usr/bin/uptime"],
  operation: null,
  max_timeout_secs: 5,
  privileged: true,
  confirmed: true
}')"
rejected_job_first="$(api_post_expect_status "/api/v1/jobs" "$rejected_job_payload" "403")"
jq -e '.error == "privilege_assertion_required" and .status == 403' \
  <<<"$rejected_job_first" >/dev/null
rejected_job_second="$(api_post_expect_status "/api/v1/jobs" "$rejected_job_payload" "403")"
jq -e '.error == "privilege_assertion_required" and .status == 403' \
  <<<"$rejected_job_second" >/dev/null

audit_json="$(api_get "/api/v1/audit?limit=200")"
jq -e '
  any(.[]; .action == "agent_identity.upserted" and .target == "client:pg-agent-a") and
  any(.[]; .action == "client_key.revoked" and .target == "client:pg-revoked-agent") and
  any(.[]; .action == "network.tunnel_plan_created") and
  any(.[]; .action == "network.tunnel_plan_updated") and
  any(.[]; .action == "network.port_forward_rule_created") and
  any(.[]; .action == "network.port_forward_rule_updated") and
  any(.[]; .action == "network.port_forward_rule_deleted") and
  any(.[]; .action == "schedule.created") and
  any(.[]; .action == "fleet.alert_notification_deliveries_worker_processed") and
  any(.[]; .action == "fleet.alert_notification_deliveries_pruned") and
  any(.[]; .action == "backup.requested_metadata_only") and
  any(.[]; .action == "backup.artifact_metadata_recorded") and
  any(.[]; .action == "backup_policy.retention_pruned") and
  any(.[]; .action == "restore.planned_metadata_only") and
  any(.[]; .action == "command_template.upserted") and
  any(.[]; .action == "command_template.deleted")
' <<<"$audit_json" >/dev/null || {
  jq -r '.[].action' <<<"$audit_json" | sort | uniq -c >&2
  exit 1
}

stop_api
start_api "restart"

api_get "/api/v1/auth/me" | jq -e '.username == "postgres-smoke"' >/dev/null
api_get "/api/v1/fleet/summary" | jq -e '
  .total == 3 and .online == 2 and .offline == 1 and .revoked == 0
' >/dev/null
api_get "/api/v1/agents" | jq -e '
  any(.[]; .id == "pg-agent-a" and .display_name == "pg-edge-a-rotated" and (.tags | index("persistent")) and (.tags | index("rotated")) and (.tags | index("os:debian"))) and
  any(.[]; .id == "pg-agent-b" and (.tags | index("routing")) and .capabilities.privilege_mode == "unprivileged" and .capabilities.can_apply_process_limits == false) and
  any(.[]; .id == "pg-revoked-agent" and .status == "offline" and (.tags | index("revoked-test")))
' >/dev/null
persisted_rotated_key_hex="$(docker exec "$container_name" psql -U vpsman -d vpsman -tAc "SELECT encode(public_key, 'hex') FROM clients WHERE id = 'pg-agent-a'")"
if [[ "$persisted_rotated_key_hex" != "$second_public_key_hex" ]]; then
  echo "expected rotated public key to persist across API restart" >&2
  exit 1
fi
api_get "/api/v1/key-lifecycle/report" | jq -e '
  .current_key_revoked_count == 0 and
  .revocation_count >= 2 and
  any(.clients[]; .client_id == "pg-agent-a" and .current_key_revoked == false) and
  any(.clients[]; .client_id == "pg-revoked-agent" and .current_key_revoked == false)
' >/dev/null
api_get "/api/v1/telemetry/rollups?client_id=pg-agent-a&bucket_secs=60&limit=10" | jq -e '
  map(select(.client_id == "pg-agent-a" and .bucket_secs == 60)) as $rows |
  ($rows | map(.sample_count) | add) == 2 and
  (($rows | map(.memory_available_bytes_avg * .sample_count) | add) / 2) == 117440512 and
  (((($rows | map(.memory_used_ratio_avg * .sample_count) | add) / 2) - 0.5625) | abs) < 0.000000001 and
  ($rows | map(.disk_sample_count) | add) == 2 and
  (($rows | map(.disk_available_bytes_avg * .disk_sample_count) | add) / 2) == 4831838208 and
  (((($rows | map(.disk_used_ratio_avg * .disk_sample_count) | add) / 2) - 0.55) | abs) < 0.000000001 and
  all($rows[]; (has("network_rx_bytes_max") | not)) and
  all($rows[]; (has("network_tx_bytes_max") | not))
' >/dev/null
assert_persisted_network_rate_counters
api_post "/api/v1/bulk/resolve" '{"selector_expression":"tag:edge"}' \
  | jq -e '.target_count == 2 and (.targets | map(.id) | sort == ["pg-agent-a","pg-agent-b"])' >/dev/null
api_get "/api/v1/tunnel-plans" | jq -e '
  any(.[]; .name == "pg-gre-a-b" and .revision == 2 and .enabled == false and .plan.kind == "gre" and .plan.bandwidth_mbps == 1500 and (.plan | has("mutates_host") | not) and .plan.recommended_ospf_cost == null)
' >/dev/null
api_get "/api/v1/port-forward-rules" | jq -e --arg id "$port_forward_rule_id" '
  any(.[];
    .id == $id and
    .client_id == "pg-agent-a" and
    .name == "pg-public-web" and
    .protocol == "both" and
    .revision == 2 and
    .enabled == true and
    .target_ip == "192.0.2.45" and
    .masquerade == false and
    .runtime_status == "pending")
' >/dev/null
api_get "/api/v1/schedules" | jq -e --arg schedule_id "$schedule_id" '
  any(.[]; .id == $schedule_id and .name == "pg-hourly-uptime" and .enabled == true and .command_type == "shell_argv" and .selector_expression == "tag:edge" and (.target_client_ids | sort == ["pg-agent-a","pg-agent-b"]))
' >/dev/null
api_get "/api/v1/backups?limit=10" | jq -e --arg backup_id "$backup_id" --arg artifact_id "$artifact_id" '
  any(.[]; .id == $backup_id and .client_id == "pg-agent-a" and .status == "artifact_metadata_recorded" and .include_config == true and .command_scope == "client:pg-agent-a" and .artifact_id == $artifact_id)
' >/dev/null
api_get "/api/v1/backup-artifacts?limit=10" | jq -e --arg artifact_id "$artifact_id" --argjson artifact_size "$artifact_size" '
  any(.[]; .id == $artifact_id and .client_id == "pg-agent-a" and .object_key == "backups/pg-agent-a/postgres-persistence.tar" and .size_bytes == $artifact_size)
' >/dev/null
api_get "/api/v1/backup-policies" | jq -e --arg schedule_id "$backup_policy_schedule_id" '
  any(.[]; .schedule_id == $schedule_id and .name == "pg-nightly-backup" and .retention_days == 45 and .keep_last == 12 and .rotation_generation == "keyring/v2")
' >/dev/null
api_get "/api/v1/backup-policies" | jq -e --arg schedule_id "$backup_prune_policy_schedule_id" '
  any(.[]; .schedule_id == $schedule_id and .name == "pg-prune-policy" and .retention_days == 1 and .keep_last == 1 and .rotation_generation == "prune/v1")
' >/dev/null
api_get "/api/v1/backups?limit=20" | jq -e \
  --arg old_a "$prune_old_a_request_id" \
  --arg old_b "$prune_old_b_request_id" \
  --arg retained "$prune_retained_request_id" \
  --arg retained_artifact "$prune_retained_artifact_id" \
  --arg schedule_id "$backup_prune_policy_schedule_id" '
    any(.[]; .id == $old_a and .source_schedule_id == $schedule_id and .artifact_id == null and .status == "requested_metadata_only") and
    any(.[]; .id == $old_b and .source_schedule_id == $schedule_id and .artifact_id == null and .status == "requested_metadata_only") and
    any(.[]; .id == $retained and .source_schedule_id == $schedule_id and .artifact_id == $retained_artifact and .status == "artifact_metadata_recorded")
  ' >/dev/null
api_get "/api/v1/backup-artifacts?limit=20" | jq -e \
  --arg old_a "$prune_old_a_artifact_id" \
  --arg old_b "$prune_old_b_artifact_id" \
  --arg retained "$prune_retained_artifact_id" '
    (all(.[]; .id != $old_a and .id != $old_b)) and
    any(.[]; .id == $retained and .object_key == "backups/pg-agent-a/policy-prune-retained.tar")
  ' >/dev/null
api_get "/api/v1/restore-plans?limit=10" | jq -e --arg restore_id "$restore_id" --arg backup_id "$backup_id" --arg restore_root "$restore_root" '
  any(.[]; .id == $restore_id and .source_backup_request_id == $backup_id and .source_client_id == "pg-agent-a" and .target_client_id == "pg-agent-b" and .status == "planned_metadata_only" and .destination_root == $restore_root and .command_scope == "client:pg-agent-b")
' >/dev/null
api_get "/api/v1/jobs/$scheduled_run_job_id" | jq -e --arg job_id "$scheduled_run_job_id" '
  .id == $job_id and (.command_type | startswith("scheduled_")) and (.status == "queued" or .status == "running")
' >/dev/null
api_get "/api/v1/jobs/$scheduled_run_job_id/targets" | jq -e '
  length == 2 and
  (map(.client_id) | sort == ["pg-agent-a","pg-agent-b"]) and
  all(.[]; (.status == "queued" or .status == "dispatching") and .completed_at == null)
' >/dev/null
wait_api_jq "/api/v1/jobs/$degraded_update_job_id/targets" '
  length == 1 and .[0].client_id == "pg-agent-b" and .[0].status == "skipped" and .[0].completed_at != null
' "degraded-update-targets-restart" >/dev/null
wait_api_jq "/api/v1/jobs/$degraded_update_job_id/outputs" '
  (.items | length == 1) and
  (.items[0].data_base64 | @base64d | fromjson | .reason == "target_agent_lacks_agent_update_capability")
' "degraded-update-outputs-restart" >/dev/null
wait_api_jq "/api/v1/jobs/$degraded_process_job_id/targets" '
  length == 1 and .[0].client_id == "pg-agent-b" and .[0].status == "skipped" and .[0].completed_at != null
' "degraded-process-targets-restart" >/dev/null
wait_api_jq "/api/v1/jobs/$degraded_process_job_id/outputs" '
  (.items | length == 1) and
  (.items[0].data_base64 | @base64d | fromjson | .reason == "target_agent_lacks_process_limit_capability")
' "degraded-process-outputs-restart" >/dev/null
audit_json="$(api_get "/api/v1/audit?limit=200")"
jq -e '
  any(.[]; .action == "agent_identity.upserted" and .target == "client:pg-agent-a") and
  any(.[]; .action == "network.tunnel_plan_created") and
  any(.[]; .action == "network.tunnel_plan_updated") and
  any(.[]; .action == "network.port_forward_rule_created") and
  any(.[]; .action == "network.port_forward_rule_updated") and
  any(.[]; .action == "schedule.created") and
  any(.[]; .action == "backup_policy.upserted") and
  any(.[]; .action == "backup_policy.retention_pruned") and
  any(.[]; .action == "backup.requested_metadata_only") and
  any(.[]; .action == "backup.artifact_metadata_recorded") and
  any(.[]; .action == "restore.planned_metadata_only") and
  any(.[]; .action == "command_template.upserted") and
  any(.[]; .action == "command_template.deleted")
' <<<"$audit_json" >/dev/null || {
  jq -r '.[].action' <<<"$audit_json" | sort | uniq -c >&2
  exit 1
}

jq -n \
  --arg api_url "$api_url" \
  '{
    postgres_persistence_smoke: "ok",
    api_url: $api_url,
    checks: ["auth_session", "agents", "direct_identity_key_rotation", "client_key_revocation", "telemetry_minute_rollups", "telemetry_minute_network_rates", "tag_bulk", "tunnel_plan", "port_forwarding", "schedule", "backup_policy", "backup_policy_retention_prune", "alert_notification_worker", "missing_privilege_rejection", "capability_degraded_update", "capability_degraded_process_limit", "backup_artifact_metadata", "backup_restore_metadata", "audit", "api_restart"]
  }'
