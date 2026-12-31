#!/usr/bin/env bash

# The tests read the logs of the services, so these must be plain text.
export NO_COLOR=1

SMOKE_ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SMOKE_TMPDIR=""
SMOKE_PIDS=()
SMOKE_RESERVED_PORTS=()
SMOKE_CONTAINERS=()
SMOKE_POSTGRES_URL=""

smoke_fail() {
  echo "$*" >&2
  exit 1
}

smoke_enter_root() {
  cd "$SMOKE_ROOT_DIR"
}

smoke_require_tools() {
  local tool
  for tool in "$@"; do
    if ! command -v "$tool" >/dev/null 2>&1; then
      echo "missing required tool: $tool" >&2
      exit 1
    fi
  done
}

smoke_privilege_verifier_key_hex() {
  local password="$1"
  local salt_hex="$2"
  python3 - "$password" "$salt_hex" <<'PY'
import hashlib
import sys

password = sys.argv[1]
salt = bytes.fromhex(sys.argv[2])
hasher = hashlib.sha256()
hasher.update(b"vpsman-super-key-v1")
hasher.update(len(salt).to_bytes(8, "big"))
hasher.update(salt)
hasher.update(password.encode())
print(hasher.hexdigest())
PY
}

smoke_job_privilege_assertion() {
  local password="$1"
  local salt_hex="$2"
  local selector_expression="$3"
  local command_type="$4"
  local operation_json="$5"
  local max_timeout_secs="$6"
  local force_unprivileged="$7"
  local privileged="$8"
  local ttl_secs="${9:-300}"
  shift 9
  python3 - \
    "$password" \
    "$salt_hex" \
    "$selector_expression" \
    "$command_type" \
    "$operation_json" \
    "$max_timeout_secs" \
    "$force_unprivileged" \
    "$privileged" \
    "$ttl_secs" \
    "$@" <<'PY'
import hashlib
import hmac
import json
import os
import sys
import time

password, salt_hex, selector, command_type, operation_json = sys.argv[1:6]
max_timeout_secs = max(1, int(sys.argv[6]))
force_unprivileged = sys.argv[7].lower() == "true"
privileged = sys.argv[8].lower() == "true"
ttl_secs = int(sys.argv[9])
targets = sorted(sys.argv[10:])

operation_hash = hashlib.sha256(operation_json.encode()).hexdigest()
intent = {
    "version": 1,
    "action": "job.dispatch",
    "selector_expression": selector.strip(),
    "command_type": command_type,
    "operation_payload_hash": operation_hash,
    "rollout_policy_hash": None,
    "resolved_targets": targets,
    "max_timeout_secs": max_timeout_secs,
    "force_unprivileged": force_unprivileged,
    "privileged": privileged,
}
intent_json = json.dumps(intent, separators=(",", ":"))
intent_hash = hashlib.sha256(intent_json.encode()).hexdigest()

salt = bytes.fromhex(salt_hex)
hasher = hashlib.sha256()
hasher.update(b"vpsman-super-key-v1")
hasher.update(len(salt).to_bytes(8, "big"))
hasher.update(salt)
hasher.update(password.encode())
key = hasher.digest()

nonce = os.urandom(16)
issued = int(time.time())
expires = issued + ttl_secs
mac = hmac.new(key, digestmod=hashlib.sha256)
mac.update(b"vpsman-gateway-privilege-assertion-v1")
mac.update(intent_hash.encode())
mac.update(nonce)
mac.update(issued.to_bytes(8, "big"))
mac.update(expires.to_bytes(8, "big"))
print(json.dumps({
    "nonce_hex": nonce.hex(),
    "issued_unix": issued,
    "expires_unix": expires,
    "assertion_hex": mac.hexdigest(),
}, separators=(",", ":")))
PY
}

smoke_agent_config_client_id() {
  local config_path="$1"
  sed -n 's/^client_id = "\(.*\)"$/\1/p' "$config_path" | head -n 1
}

smoke_toml_quote() {
  local value="$1"
  value="${value//\\/\\\\}"
  value="${value//\"/\\\"}"
  value="${value//$'\n'/\\n}"
  printf '"%s"' "$value"
}

smoke_csv_to_toml_string_array() {
  local csv="${1:-}"
  local first=1
  local item
  local -a items=()
  IFS=',' read -r -a items <<<"$csv"
  for item in "${items[@]}"; do
    item="${item#"${item%%[![:space:]]*}"}"
    item="${item%"${item##*[![:space:]]}"}"
    [[ -n "$item" ]] || continue
    if [[ "$first" -eq 0 ]]; then
      printf ', '
    fi
    smoke_toml_quote "$item"
    first=0
  done
}

smoke_write_enrolled_agent_config() {
  local config_path="$1"
  local client_id="$2"
  local _display_name="$3"
  local _tags_csv="$4"
  local client_private_hex="$5"
  local gateway_public_hex="$6"
  local endpoints_csv="$7"
  local network_root="${8:-}"

  mkdir -p "$(dirname "$config_path")"
  {
    printf 'client_id = %s\n' "$(smoke_toml_quote "$client_id")"
    printf '\n[noise]\n'
    printf 'mode = "enrolled_ik"\n'
    printf 'client_private_key_hex = %s\n' "$(smoke_toml_quote "$client_private_hex")"
    printf 'server_public_key_hex = %s\n' "$(smoke_toml_quote "$gateway_public_hex")"
    printf '\n[auth]\n'
    printf 'gateway_retry_secs = 1\n'
    printf 'gateway_connect_timeout_secs = 1\n'
    if [[ -n "$network_root" ]]; then
      # Test-only sandbox root for smokes that inspect local files before
      # server runtime config is pushed.
      printf '\n[network]\n'
      printf 'root_dir = %s\n' "$(smoke_toml_quote "$network_root")"
    fi
  } >"$config_path"

  local endpoint
  local -a endpoints=()
  IFS=',' read -r -a endpoints <<<"$endpoints_csv"
  for endpoint in "${endpoints[@]}"; do
    endpoint="${endpoint//[$'\r\n']/}"
    [[ -n "${endpoint// /}" ]] || continue
    local label tcp_addr priority extra
    IFS='=' read -r label tcp_addr priority extra <<<"$endpoint"
    [[ -z "${extra:-}" && -n "${label:-}" && -n "${tcp_addr:-}" && -n "${priority:-}" ]] \
      || smoke_fail "invalid direct agent endpoint spec: $endpoint"
    {
      printf '\n[[tcp_endpoints]]\n'
      printf 'label = %s\n' "$(smoke_toml_quote "$label")"
      printf 'tcp_addr = %s\n' "$(smoke_toml_quote "$tcp_addr")"
      printf 'priority = %s\n' "$priority"
    } >>"$config_path"
  done
}

smoke_create_direct_agent_config() {
  local api_url="$1"
  local access_token="$2"
  local config_path="$3"
  local client_id="$4"
  local display_name="$5"
  local tags_csv="$6"
  local gateway_public_hex="$7"
  local endpoints_csv="$8"
  local keypair private_hex public_hex

  keypair="$(target/debug/vpsctl noise-keygen)"
  private_hex="$(jq -r '.private_key_hex' <<<"$keypair")"
  public_hex="$(jq -r '.public_key_hex' <<<"$keypair")"

  local -a upsert_args=(
    --api-url "$api_url"
    agent-identity-upsert
    --client-id "$client_id"
    --client-public-key-hex "$public_hex"
    --confirmed
  )
  if [[ -n "$display_name" ]]; then
    upsert_args+=(--display-name "$display_name")
  fi
  if [[ -n "$tags_csv" ]]; then
    upsert_args+=(--tags "$tags_csv")
  fi
  : "${super_password:?smoke_create_direct_agent_config requires super_password}"
  : "${super_salt_hex:?smoke_create_direct_agent_config requires super_salt_hex}"
  VPSMAN_API_TOKEN="$access_token" \
  VPSMAN_SUPER_PASSWORD="$super_password" \
  VPSMAN_SUPER_SALT_HEX="$super_salt_hex" \
    target/debug/vpsctl "${upsert_args[@]}" >/dev/null

  smoke_write_enrolled_agent_config \
    "$config_path" \
    "$client_id" \
    "$display_name" \
    "$tags_csv" \
    "$private_hex" \
    "$gateway_public_hex" \
    "$endpoints_csv"
}

smoke_build_binaries() {
  if [[ "${VPSMAN_SMOKE_SKIP_BUILD:-0}" != "1" ]]; then
    cargo build -p vpsman-api -p vpsman-gateway -p vpsman-agent -p vpsctl
  fi
}

smoke_init_tmpdir() {
  local name="$1"
  mkdir -p .tmp
  SMOKE_TMPDIR="$(mktemp -d "$SMOKE_ROOT_DIR/.tmp/${name}.XXXXXX")"
  SMOKE_TMPDIR="$(cd "$SMOKE_TMPDIR" && pwd -P)"
  export VPSMAN_SUITE_CONFIG="$SMOKE_TMPDIR/no-suite.toml"
  SMOKE_PIDS=()
  SMOKE_RESERVED_PORTS=()
  SMOKE_CONTAINERS=()
  SMOKE_POSTGRES_URL=""
  trap smoke_cleanup EXIT
}

smoke_cleanup() {
  local pid
  for pid in "${SMOKE_PIDS[@]:-}"; do
    kill "$pid" >/dev/null 2>&1 || true
  done
  for pid in "${SMOKE_PIDS[@]:-}"; do
    wait "$pid" >/dev/null 2>&1 || true
  done
  local container
  for container in "${SMOKE_CONTAINERS[@]:-}"; do
    docker rm -fv "$container" >/dev/null 2>&1 || true
  done
  if [[ -n "${SMOKE_TMPDIR:-}" ]]; then
    if [[ "${VPSMAN_SMOKE_KEEP_TMP:-0}" == "1" ]]; then
      echo "keeping smoke tmpdir: $SMOKE_TMPDIR" >&2
      return
    fi
    rm -rf -- "$SMOKE_TMPDIR"
    rmdir -- "$SMOKE_ROOT_DIR/.tmp" 2>/dev/null || true
  fi
}

smoke_track_pid() {
  SMOKE_PIDS+=("$1")
}

smoke_start_local_agent() {
  local config_path="$1"
  local log_path="$2"
  local work_dir="$3"
  local rust_log="${4:-vpsman_agent=warn}"
  local agent_bin="${5:-$SMOKE_ROOT_DIR/target/debug/vpsman-agent}"

  mkdir -p "$work_dir"
  VPSMAN_AGENT_CONFIG="$config_path" \
  RUST_LOG="$rust_log" \
    bash -c 'cd "$1" && exec "$2" run' _ "$work_dir" "$agent_bin" >"$log_path" 2>&1 &
  smoke_track_pid "$!"
}

smoke_track_container() {
  SMOKE_CONTAINERS+=("$1")
}

smoke_free_port() {
  local port_min="${SMOKE_PORT_MIN:-20000}"
  local port_max="${SMOKE_PORT_MAX:-29999}"
  local port
  for port in $(shuf -i "$port_min-$port_max" -n 200); do
    if smoke_port_is_reserved "$port"; then
      continue
    fi
    if smoke_port_can_bind "$port"; then
      SMOKE_RESERVED_PORTS+=("$port")
      printf '%s\n' "$port"
      return 0
    fi
  done
  echo "failed to find free local TCP port" >&2
  return 1
}

smoke_port_can_bind() {
  local port="$1"
  if command -v python3 >/dev/null 2>&1; then
    python3 - "$port" <<'PY'
import socket
import sys

with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
    listener.bind(("127.0.0.1", int(sys.argv[1])))
PY
    return
  fi
  ! timeout 0.2 bash -c "</dev/tcp/127.0.0.1/$port" >/dev/null 2>&1
}

smoke_port_is_reserved() {
  local candidate="$1"
  local reserved
  for reserved in "${SMOKE_RESERVED_PORTS[@]:-}"; do
    if [[ "$reserved" == "$candidate" ]]; then
      return 0
    fi
  done
  return 1
}

smoke_wait_http() {
  local url="$1"
  local max_timeout_secs="${SMOKE_WAIT_HTTP_SECS:-45}"
  local deadline=$((SECONDS + max_timeout_secs))
  until curl -fsS "$url" >/dev/null 2>&1; do
    if (( SECONDS >= deadline )); then
      echo "timed out waiting for $url" >&2
      return 1
    fi
    sleep 0.1
  done
}

smoke_start_postgres() {
  local label="$1"
  local port="$2"
  local container_name
  container_name="${label}-$(date +%s%N)"
  docker run --rm -d \
    --name "$container_name" \
    -e POSTGRES_DB=vpsman \
    -e POSTGRES_PASSWORD=vpsman \
    -e POSTGRES_USER=vpsman \
    -p "127.0.0.1:$port:5432" \
    postgres:16-alpine >/dev/null
  smoke_track_container "$container_name"

  # Over TCP: while the image prepares the database, only its socket answers.
  local deadline=$((SECONDS + 45))
  until docker exec "$container_name" pg_isready -h 127.0.0.1 -U vpsman -d vpsman >/dev/null 2>&1; do
    if (( SECONDS >= deadline )); then
      docker logs "$container_name" >&2 || true
      smoke_fail "timed out waiting for Postgres container"
    fi
    sleep 0.25
  done
  smoke_wait_tcp 127.0.0.1 "$port"
  sleep "${SMOKE_POSTGRES_HOST_SETTLE_SECS:-1}"
  SMOKE_POSTGRES_URL="postgres://vpsman:vpsman@127.0.0.1:${port}/vpsman"
  printf '%s\n' "$SMOKE_POSTGRES_URL"
}

smoke_wait_tcp() {
  local host="$1"
  local port="$2"
  local max_timeout_secs="${SMOKE_WAIT_TCP_SECS:-45}"
  local deadline=$((SECONDS + max_timeout_secs))
  until timeout 0.2 bash -c "</dev/tcp/$host/$port" >/dev/null 2>&1; do
    if (( SECONDS >= deadline )); then
      echo "timed out waiting for $host:$port" >&2
      return 1
    fi
    sleep 0.1
  done
}

smoke_dump_logs() {
  local title="$1"
  shift
  local log
  echo "$title" >&2
  for log in "$@"; do
    echo "--- $log ---" >&2
    cat "$log" >&2 || true
  done
}

smoke_wait_api_job_status() {
  local api_url="$1"
  local job_id="$2"
  local expected_status="$3"
  local max_timeout_secs="${4:-45}"
  local token="${5:-${VPSMAN_API_TOKEN:-}}"
  local deadline=$((SECONDS + max_timeout_secs))
  local job_json status
  local -a curl_args=(-fsS)
  if [[ -n "$token" ]]; then
    curl_args+=(-H "Authorization: Bearer $token")
  fi
  until job_json="$(curl "${curl_args[@]}" "$api_url/api/v1/jobs/$job_id" 2>/dev/null)"; do
    if (( SECONDS >= deadline )); then
      echo "timed out waiting for job $job_id to become $expected_status" >&2
      return 1
    fi
    sleep 0.1
  done
  while true; do
    status="$(jq -r '.status // empty' <<<"$job_json")"
    if [[ "$expected_status" == "terminal" ]]; then
      case "$status" in
        queued|running) ;;
        *) printf '%s\n' "$job_json"; return 0 ;;
      esac
    elif [[ "$status" == "$expected_status" ]]; then
      printf '%s\n' "$job_json"
      return 0
    fi
    if (( SECONDS >= deadline )); then
      echo "timed out waiting for job $job_id to become $expected_status; last status=$status" >&2
      printf '%s\n' "$job_json" >&2
      return 1
    fi
    sleep 0.1
    job_json="$(curl "${curl_args[@]}" "$api_url/api/v1/jobs/$job_id")"
  done
}

smoke_assert_job_create_queued() {
  local create_json="$1"
  local expected_targets="$2"
  jq -e --argjson expected_targets "$expected_targets" '
    (.job_id | length == 36)
    and .target_count == $expected_targets
    and (has("accepted" + "_targets") | not)
    and .target_counts.total == $expected_targets
    and (
      .target_counts
      | (.queued + .dispatching + .running + .completed + .skipped + .rejected + .failed + .agent_lost + .agent_timeout + .control_timeout + .canceled) == .total
    )
    and (
      .status == "queued"
      or .status == "running"
      or .status == "completed"
      or .status == "partial_success"
      or .status == "failed"
      or .status == "agent_lost"
      or .status == "agent_timeout"
      or .status == "control_timeout"
      or .status == "skipped"
      or .status == "rejected"
      or .status == "canceled"
    )
  ' <<<"$create_json" >/dev/null
}
