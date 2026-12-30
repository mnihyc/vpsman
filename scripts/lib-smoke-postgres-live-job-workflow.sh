# shellcheck shell=bash
# Sourced by smoke-postgres-live-job-output.sh after it sets up both agents.
start_api "first"

auth_json="$(curl -fsS \
  -H "Content-Type: application/json" \
  -d '{"username":"postgres-live-job","password":"postgres-live-job-password"}' \
    "$api_url/api/v1/auth/bootstrap")"
access_token="$(jq -r '.access_token' <<<"$auth_json")"
operator_id="$(jq -r '.operator.id' <<<"$auth_json")"
export VPSMAN_API_TOKEN="$access_token"
jq -e '.operator.username == "postgres-live-job" and .token_type == "Bearer"' \
  <<<"$auth_json" >/dev/null

start_gateway

client_id="postgres-live-job-a"
peer_client_id="postgres-live-job-b"
smoke_create_direct_agent_config \
  "$api_url" \
  "$access_token" \
  "$agent_config" \
  "$client_id" \
  "$client_id" \
  "postgres-live-job" \
  "$gateway_public_hex" \
  "primary=$gateway_addr=10"
smoke_create_direct_agent_config \
  "$api_url" \
  "$access_token" \
  "$peer_agent_config" \
  "$peer_client_id" \
  "$peer_client_id" \
  "postgres-live-job" \
  "$gateway_public_hex" \
  "primary=$gateway_addr=10"

VPSMAN_AGENT_CONFIG="$agent_config" \
VPSMAN_SUPERVISOR_DIR="$agent_supervisor_dir" \
VPSMAN_SMOKE_ROUTING_STATE_DIR="$routing_adapter_state_dir" \
RUST_LOG="vpsman_agent=warn" \
  bash -c 'cd "$1" && exec "$2" run' _ "$SMOKE_TMPDIR" "$ROOT_DIR/target/debug/vpsman-agent" >"$agent_log" 2>&1 &
agent_pid="$!"
smoke_track_pid "$agent_pid"
VPSMAN_AGENT_CONFIG="$peer_agent_config" \
VPSMAN_AGENT_STATE_DIR="$SMOKE_TMPDIR/peer-state" \
VPSMAN_SUPERVISOR_DIR="$SMOKE_TMPDIR/peer-supervisor" \
VPSMAN_SMOKE_ROUTING_STATE_DIR="$routing_adapter_state_dir" \
RUST_LOG="vpsman_agent=warn" \
  bash -c 'cd "$1" && exec "$2" run' _ "$SMOKE_TMPDIR" "$ROOT_DIR/target/debug/vpsman-agent" >"$peer_agent_log" 2>&1 &
peer_agent_pid="$!"
smoke_track_pid "$peer_agent_pid"
wait_agent_online "$client_id"
wait_agent_online "$peer_client_id"
assert_gateway_sessions_active

routing_adapter_python="$(command -v python3)"
routing_adapter_script="$ROOT_DIR/scripts/fixtures/routing-cost-adapter-smoke.py"
routing_adapter_definition="$(jq -nc \
  --arg python "$routing_adapter_python" \
  --arg script "$routing_adapter_script" '{
  contract_version: 2,
  status_command: {argv:[$python, $script, "status", "--plan-id", "{plan_id}", "--interface", "{interface}", "--side", "{endpoint_side}", "--client-id", "{local_client_id}"], max_timeout_secs:5, max_output_bytes:4096},
  update_command: {argv:[$python, $script, "apply", "--plan-id", "{plan_id}", "--interface", "{interface}", "--side", "{endpoint_side}", "--client-id", "{local_client_id}", "--cost", "{desired_cost}"], max_timeout_secs:5, max_output_bytes:4096}
}')"
routing_adapter_json="$(curl -fsS \
  -H "Authorization: Bearer $access_token" \
  -H "Content-Type: application/json" \
  -d "$(jq -nc \
    --argjson definition "$routing_adapter_definition" \
    '{
      adapter_kind:"routing_cost",
      name:"smoke:routing-cost-adapter",
      description:"postgres live routing adapter contract",
      definition:$definition
    }')" \
  "$api_url/api/v1/network-adapter-definitions")"
routing_adapter_definition_id="$(jq -r '.id' <<<"$routing_adapter_json")"

target/debug/vpsctl --api-url "$api_url" tunnel-plan \
  --name postgres-live-status \
  --interface-name pgstat0 \
  --kind gre \
  --left-client-id "$client_id" \
  --right-client-id "$peer_client_id" \
  --left-remote-underlay 127.0.0.1 \
  --right-remote-underlay 127.0.0.1 \
  --address-pool-cidr 127.0.0.0/29 \
  --reserved-addresses 127.0.0.0,127.0.0.1 \
  --left-tunnel-ipv4-cidr 127.0.0.2/31 \
  --right-tunnel-ipv4-cidr 127.0.0.3/31 \
  --bandwidth-mbps 100 --dynamic-bandwidth \
  --ospf --ospf-mode reviewed \
  --ospf-latency-ms 5 \
  --left-routing-adapter-definition-id "$routing_adapter_definition_id" \
  --right-routing-adapter-definition-id "$routing_adapter_definition_id" >/dev/null
network_plan_json="$(VPSMAN_API_TOKEN="$access_token" \
target/debug/vpsctl --api-url "$api_url" tunnel-plan \
  --name postgres-live-status \
  --interface-name pgstat0 \
  --kind gre \
  --left-client-id "$client_id" \
  --right-client-id "$peer_client_id" \
  --left-remote-underlay 127.0.0.1 \
  --right-remote-underlay 127.0.0.1 \
  --address-pool-cidr 127.0.0.0/29 \
  --reserved-addresses 127.0.0.0,127.0.0.1 \
  --left-tunnel-ipv4-cidr 127.0.0.2/31 \
  --right-tunnel-ipv4-cidr 127.0.0.3/31 \
  --bandwidth-mbps 100 --dynamic-bandwidth \
  --ospf --ospf-mode reviewed \
  --ospf-latency-ms 5 \
  --left-routing-adapter-definition-id "$routing_adapter_definition_id" \
  --right-routing-adapter-definition-id "$routing_adapter_definition_id" \
  --save \
  --enabled \
  --confirmed)"
network_plan_id="$(jq -er '.plan.id' <<<"$network_plan_json")"

shell_json="$(VPSMAN_SUPER_PASSWORD="$super_password" \
VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" job-create \
    --command /bin/sh \
    --argv "/bin/sh,-c,printf '%s' '$shell_payload' | tee '$shell_marker'" \
    --clients "$client_id" \
    --super-salt-hex "$super_salt_hex" \
    --max-timeout-secs 10 \
    --confirmed)"
shell_job_id="$(jq -r '.job_id' <<<"$shell_json")"
smoke_assert_job_create_queued "$shell_json" 1
smoke_wait_api_job_status "$api_url" "$shell_job_id" completed 45 >/dev/null
assert_shell_job_output

shell_pty_json="$(VPSMAN_SUPER_PASSWORD="$super_password" \
VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" job-create \
    --command /bin/sh \
    --argv "/bin/sh,-lc,test -t 1 && printf '%s' '$pty_payload'" \
    --pty \
    --clients "$client_id" \
    --super-salt-hex "$super_salt_hex" \
    --max-timeout-secs 10 \
    --confirmed)"
shell_pty_job_id="$(jq -r '.job_id' <<<"$shell_pty_json")"
smoke_assert_job_create_queued "$shell_pty_json" 1
smoke_wait_api_job_status "$api_url" "$shell_pty_job_id" completed 45 >/dev/null
assert_shell_pty_job_output

shell_script_json="$(VPSMAN_SUPER_PASSWORD="$super_password" \
VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" job-shell \
    --script "printf '%s' '$shell_script_payload' | tee '$shell_script_marker'" \
    --clients "$client_id" \
    --super-salt-hex "$super_salt_hex" \
    --max-timeout-secs 10 \
    --confirmed)"
shell_script_job_id="$(jq -r '.job_id' <<<"$shell_script_json")"
smoke_assert_job_create_queued "$shell_script_json" 1
smoke_wait_api_job_status "$api_url" "$shell_script_job_id" completed 45 >/dev/null
assert_shell_script_job_output
assert_job_follow_output

# Real route checks catch outdated command paths that a local parser test cannot.
target/debug/vpsctl --api-url "$api_url" os-update-plans |
  jq -e --arg id "$client_id" 'any(.[]; .client_id == $id)' >/dev/null
target/debug/vpsctl --api-url "$api_url" os-update-plan --client-id "$client_id" |
  jq -e --arg id "$client_id" '.client_id == $id' >/dev/null
target/debug/vpsctl --api-url "$api_url" update-agents "$client_id" "$peer_client_id" |
  jq -e '.status == "preview" and .job.rollout == null and .job.operation.activate and .job.operation.restart_agent' >/dev/null
quick_run="$(VPSMAN_SUPER_PASSWORD="$super_password" VPSMAN_SUPER_SALT_HEX="$super_salt_hex" \
  target/debug/vpsctl --api-url "$api_url" --output json run -yw "$client_id" "$peer_client_id" \
  --timeout 10 -- /bin/echo "commas, and spaces")"
jq -e '
  .items[0].target_count == 2 and .items[-1].status == "completed" and
  ([.items[] | select(.stream=="stdout") | .data_base64 | @base64d] | join("") == "commas, and spaces\ncommas, and spaces\n")
' <<<"$quick_run" >/dev/null

# Scripts using --wait need both the nonzero exit and the receipt on a failure.
if failed_run="$(VPSMAN_SUPER_PASSWORD="$super_password" VPSMAN_SUPER_SALT_HEX="$super_salt_hex" \
  target/debug/vpsctl --api-url "$api_url" --output json run -yw "$client_id" \
  --timeout 10 -- /bin/false 2>"$SMOKE_TMPDIR/failed-run.err")"; then
  echo "vpsctl run --wait reported success for a failed program" >&2
  exit 1
fi
jq -e '.items[0].target_count == 1 and .items[-1].status == "failed" and
  .items[-1].job_id == .items[0].job_id and .items[-1].event == "job_follow_complete"
' <<<"$failed_run" >/dev/null

live_stream_output="$SMOKE_TMPDIR/live-stream-job.json"
VPSMAN_SUPER_PASSWORD="$super_password" \
VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" job-shell \
    --script "printf '%s' '$live_stream_start'; sleep 5; printf '%s' '$live_stream_end'" \
    --clients "$client_id" \
    --super-salt-hex "$super_salt_hex" \
    --max-timeout-secs 10 \
    --confirmed >"$live_stream_output" &
live_stream_pid="$!"
live_stream_job_id=""
deadline=$((SECONDS + 15))
until [[ -n "$live_stream_job_id" ]]; do
  if (( SECONDS >= deadline )); then
    smoke_dump_logs "live streaming job creation response was not written" \
      "$SMOKE_TMPDIR"/api-*.log "$gateway_log" "$agent_log"
    exit 1
  fi
  if [[ -s "$live_stream_output" ]]; then
    live_stream_job_id="$(jq -r '.job_id // empty' "$live_stream_output" 2>/dev/null || true)"
  fi
  sleep 0.2
done
deadline=$((SECONDS + 4))
until outputs_json="$(api_get "/api/v1/jobs/$live_stream_job_id/outputs")" \
  && jq -e --arg start "$live_stream_start" '
    ([.items[] | select(.stream == "stdout") | .data_base64 | @base64d] | join(""))
    | contains($start)
  ' <<<"$outputs_json" >/dev/null; do
  if (( SECONDS >= deadline )); then
    smoke_dump_logs "live streaming stdout was not retained before job completion" \
      "$SMOKE_TMPDIR"/api-*.log "$gateway_log" "$agent_log"
    exit 1
  fi
  sleep 0.2
done
api_get "/api/v1/jobs/$live_stream_job_id" | jq -e '.status == "running"' >/dev/null
wait "$live_stream_pid"
jq -e --arg job_id "$live_stream_job_id" '
  .job_id == $job_id and .target_count == 1
' "$live_stream_output" >/dev/null
smoke_wait_api_job_status "$api_url" "$live_stream_job_id" completed 45 >/dev/null
assert_live_streaming_job_output

large_output_json="$(VPSMAN_SUPER_PASSWORD="$super_password" \
VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" job-shell \
    --script "$large_output_script" \
    --clients "$client_id" \
    --super-salt-hex "$super_salt_hex" \
    --max-timeout-secs 10 \
    --confirmed)"
large_output_job_id="$(jq -r '.job_id' <<<"$large_output_json")"
smoke_assert_job_create_queued "$large_output_json" 1
smoke_wait_api_job_status "$api_url" "$large_output_job_id" completed 45 >/dev/null
assert_large_output_artifact

timeout_json="$(VPSMAN_SUPER_PASSWORD="$super_password" \
VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" job-create \
    --command /bin/sh \
    --argv "/bin/sh,-c,sleep 2" \
    --clients "$client_id" \
    --super-salt-hex "$super_salt_hex" \
    --max-timeout-secs 1 \
    --confirmed)"
timeout_job_id="$(jq -r '.job_id' <<<"$timeout_json")"
smoke_assert_job_create_queued "$timeout_json" 1
smoke_wait_api_job_status "$api_url" "$timeout_job_id" agent_timeout 45 >/dev/null
assert_agent_timeout_shell_job

printf '%s' "$file_pull_payload" >"$shell_marker"
file_pull_json="$(VPSMAN_SUPER_PASSWORD="$super_password" \
VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" file-pull \
    --path "$shell_marker" \
    --clients "$client_id" \
    --super-salt-hex "$super_salt_hex" \
    --max-timeout-secs 10 \
    --confirmed)"
file_pull_job_id="$(jq -r '.job_id' <<<"$file_pull_json")"
smoke_assert_job_create_queued "$file_pull_json" 1
smoke_wait_api_job_status "$api_url" "$file_pull_job_id" completed 45 >/dev/null
assert_file_pull_output

terminal_open_json="$(VPSMAN_SUPER_PASSWORD="$super_password" \
VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" terminal-open \
    --argv "/bin/sh,-lc,while IFS= read -r line; do printf 'got:%s\\n' \"\$line\"; done" \
    --cols 96 \
    --rows 28 \
    --idle-timeout-secs 300 \
    --flow-window-bytes 32768 \
    --clients "$client_id" \
    --super-salt-hex "$super_salt_hex" \
    --max-timeout-secs 10 \
    --confirmed)"
terminal_session_id="$(jq -r '.terminal_session_id' <<<"$terminal_open_json")"
terminal_open_job_id="$(jq -r '.job.job_id' <<<"$terminal_open_json")"
jq -e '
  (.terminal_session_id | length == 36)
  and .job.target_count == 1
' <<<"$terminal_open_json" >/dev/null
smoke_wait_api_job_status "$api_url" "$terminal_open_job_id" running 45 >/dev/null
terminal_session_deadline=$((SECONDS + 45))
until terminal_sessions_json="$(VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" terminal-sessions \
    --client-id "$client_id" \
    --session-id "$terminal_session_id" \
    --limit 1)" \
  && jq -e --arg sid "$terminal_session_id" '
    length == 1
    and .[0].session_id == $sid
    and .[0].state == "open"
    and .[0].last_status == "opened"
  ' <<<"$terminal_sessions_json" >/dev/null; do
  if (( SECONDS >= terminal_session_deadline )); then
    echo "timed out waiting for terminal session materialization" >&2
    exit 1
  fi
  sleep 0.25
done

terminal_resize_json="$(VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" terminal-resize \
    --client-id "$client_id" \
    --session-id "$terminal_session_id" \
    --cols 100 \
    --rows 30)"
jq -e --arg sid "$terminal_session_id" '
  .session_id == $sid
  and .action == "resize"
  and .accepted == true
  and .status == "resized"
  and .cols == 100
  and .rows == 30
' <<<"$terminal_resize_json" >/dev/null

terminal_input_json="$(VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" terminal-input \
    --client-id "$client_id" \
    --session-id "$terminal_session_id" \
    --data-base64 "$terminal_input_base64")"
jq -e --arg sid "$terminal_session_id" '
  .session_id == $sid
  and .action == "input"
  and .accepted == true
  and .status == "accepted"
  and .input_seq >= 1
  and .written_bytes > 0
' <<<"$terminal_input_json" >/dev/null

terminal_poll_json=""
terminal_poll_text=""
terminal_poll_deadline=$((SECONDS + 45))
while (( SECONDS < terminal_poll_deadline )); do
  terminal_poll_json="$(VPSMAN_API_TOKEN="$access_token" \
    target/debug/vpsctl --api-url "$api_url" terminal-poll \
      --client-id "$client_id" \
      --session-id "$terminal_session_id" \
      --replay-from-seq 1)"
  terminal_poll_text="$(
    jq -r '.chunks[]?.data_base64 // empty' <<<"$terminal_poll_json" \
      | while IFS= read -r chunk; do
          printf '%s' "$chunk" | base64 -d
        done
  )"
  if [[ "$terminal_poll_text" == *"got:$terminal_payload"* ]]; then
    break
  fi
  sleep 0.25
done
if [[ "$terminal_poll_text" != *"got:$terminal_payload"* ]]; then
  echo "timed out waiting for direct terminal replay output" >&2
  exit 1
fi
jq -e --arg client "$client_id" --arg sid "$terminal_session_id" '
  .session_id == $sid
  and .client_id == $client
  and .from_seq == 1
  and .chunk_count > 0
  and .byte_count > 0
  and .next_seq > 1
  and .truncated == false
' <<<"$terminal_poll_json" >/dev/null

terminal_close_json="$(VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" terminal-close \
    --client-id "$client_id" \
    --session-id "$terminal_session_id" \
    --reason live-terminal-smoke)"
jq -e --arg sid "$terminal_session_id" '
  .session_id == $sid
  and .action == "close"
  and .accepted == true
  and .status == "closed"
' <<<"$terminal_close_json" >/dev/null
smoke_wait_api_job_status "$api_url" "$terminal_open_job_id" completed 45 >/dev/null
assert_terminal_session_workflow
run_scheduled_resume_gateway_restart_check

VPSMAN_SUPER_PASSWORD="$super_password" \
VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" file-transfer-upload \
    --source "$resumable_upload_file" \
    --path "$resumable_upload_destination" \
    --mode 0600 \
    --clients "$client_id" \
    --super-salt-hex "$super_salt_hex" \
    --chunk-size-bytes 16 \
    --poll-interval-ms 100 \
    --max-polls 120 \
    --max-timeout-secs 10 \
    --confirmed >"$resumable_upload_events"
resumable_upload_session_id="$(
  jq -r 'select(.event == "file_transfer_upload_ready") | .session_id' \
    "$resumable_upload_events" | head -n 1
)"
[[ "$resumable_upload_session_id" =~ ^[0-9a-fA-F-]{36}$ ]]

VPSMAN_SUPER_PASSWORD="$super_password" \
VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" file-transfer-download \
    --path "$resumable_download_source" \
    --destination "$resumable_download_file" \
    --clients "$client_id" \
    --super-salt-hex "$super_salt_hex" \
    --chunk-size-bytes 16 \
    --poll-interval-ms 100 \
    --max-polls 120 \
    --max-timeout-secs 10 \
    --confirmed >"$resumable_download_events"
resumable_download_session_id="$(
  jq -r 'select(.event == "file_transfer_download_ready") | .session_id' \
    "$resumable_download_events" | head -n 1
)"
[[ "$resumable_download_session_id" =~ ^[0-9a-fA-F-]{36}$ ]]
assert_resumable_transfer_workflow

assert_user_sessions_no_privilege_unlock_rejection
user_sessions_json="$(VPSMAN_SUPER_PASSWORD="$super_password" \
VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" user-sessions \
    --clients "$client_id" \
    --super-salt-hex "$super_salt_hex" \
    --max-timeout-secs 10 \
    --confirmed)"
user_sessions_job_id="$(jq -r '.job_id' <<<"$user_sessions_json")"
smoke_assert_job_create_queued "$user_sessions_json" 1
smoke_wait_api_job_status "$api_url" "$user_sessions_job_id" completed 45 >/dev/null
assert_user_sessions_output

process_start_json="$(VPSMAN_SUPER_PASSWORD="$super_password" \
VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" process-start \
    --name "$supervisor_name" \
    --argv /bin/sh \
    --argv=-c \
    --argv="$supervisor_script" \
    --clients "$client_id" \
    --super-salt-hex "$super_salt_hex" \
    --max-timeout-secs 10 \
    --confirmed)"
process_start_job_id="$(jq -r '.job_id' <<<"$process_start_json")"
smoke_assert_job_create_queued "$process_start_json" 1
smoke_wait_api_job_status "$api_url" "$process_start_job_id" completed 45 >/dev/null
assert_supervisor_status_job "$process_start_job_id" "process_start" "process_start" "running"
wait_for_supervisor_log

process_status_json="$(VPSMAN_SUPER_PASSWORD="$super_password" \
VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" process-status \
    --name "$supervisor_name" \
    --clients "$client_id" \
    --super-salt-hex "$super_salt_hex" \
    --max-timeout-secs 10 \
    --confirmed)"
process_status_job_id="$(jq -r '.job_id' <<<"$process_status_json")"
smoke_assert_job_create_queued "$process_status_json" 1
smoke_wait_api_job_status "$api_url" "$process_status_job_id" completed 45 >/dev/null
assert_supervisor_snapshot_job "$process_status_job_id"

process_logs_json="$(VPSMAN_SUPER_PASSWORD="$super_password" \
VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" process-logs \
    --name "$supervisor_name" \
    --max-bytes 4096 \
    --clients "$client_id" \
    --super-salt-hex "$super_salt_hex" \
    --max-timeout-secs 10 \
    --confirmed)"
process_logs_job_id="$(jq -r '.job_id' <<<"$process_logs_json")"
smoke_assert_job_create_queued "$process_logs_json" 1
smoke_wait_api_job_status "$api_url" "$process_logs_job_id" completed 45 >/dev/null
assert_supervisor_logs_job "$process_logs_job_id"

process_restart_json="$(VPSMAN_SUPER_PASSWORD="$super_password" \
VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" process-restart \
    --name "$supervisor_name" \
    --clients "$client_id" \
    --super-salt-hex "$super_salt_hex" \
    --max-timeout-secs 10 \
    --confirmed)"
process_restart_job_id="$(jq -r '.job_id' <<<"$process_restart_json")"
smoke_assert_job_create_queued "$process_restart_json" 1
smoke_wait_api_job_status "$api_url" "$process_restart_job_id" completed 45 >/dev/null
assert_supervisor_status_job "$process_restart_job_id" "process_restart" "process_restart" "running"
wait_for_supervisor_log

process_stop_json="$(VPSMAN_SUPER_PASSWORD="$super_password" \
VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" process-stop \
    --name "$supervisor_name" \
    --clients "$client_id" \
    --super-salt-hex "$super_salt_hex" \
    --max-timeout-secs 10 \
    --confirmed)"
process_stop_job_id="$(jq -r '.job_id' <<<"$process_stop_json")"
smoke_assert_job_create_queued "$process_stop_json" 1
smoke_wait_api_job_status "$api_url" "$process_stop_job_id" completed 45 >/dev/null
assert_supervisor_status_job "$process_stop_job_id" "process_stop" "process_stop" "stopped_or_requested"
assert_supervisor_inventory "$process_stop_job_id" "process_stop" "stopped_or_requested"
assert_no_supervisor_process_leaked

push_json="$(VPSMAN_SUPER_PASSWORD="$super_password" \
VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" file-push \
    --source "$source_file" \
    --path "$destination_file" \
    --mode 0600 \
    --clients "$client_id" \
    --super-salt-hex "$super_salt_hex" \
    --confirmed)"
job_id="$(jq -r '.job_id' <<<"$push_json")"
smoke_assert_job_create_queued "$push_json" 1
smoke_wait_api_job_status "$api_url" "$job_id" completed 45 >/dev/null

cmp -s "$source_file" "$destination_file"
[[ "$(sha256sum "$destination_file" | awk '{print $1}')" == "$payload_sha" ]]
[[ "$(stat -c '%a' "$destination_file")" == "600" ]]

assert_persisted_job_state

network_status_json="$(VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" tunnel-status \
    --plan-id "$network_plan_id" \
    --side left \
    --max-timeout-secs 10)"
network_status_job_id="$(jq -r '.job_id' <<<"$network_status_json")"
smoke_assert_job_create_queued "$network_status_json" 1
smoke_wait_api_job_status "$api_url" "$network_status_job_id" completed 45 >/dev/null
assert_status_observation

network_probe_json="$(VPSMAN_SUPER_PASSWORD="$super_password" \
VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" tunnel-probe \
    --plan-id "$network_plan_id" \
    --side left \
    --count 2 \
    --interval-ms 200 \
    --super-salt-hex "$super_salt_hex" \
    --max-timeout-secs 10)"
network_probe_job_id="$(jq -r '.job_id' <<<"$network_probe_json")"
smoke_assert_job_create_queued "$network_probe_json" 1
smoke_wait_api_job_status "$api_url" "$network_probe_job_id" completed 45 >/dev/null
assert_probe_observation

network_speed_json="$(VPSMAN_SUPER_PASSWORD="$super_password" \
VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" tunnel-speed-test \
    --plan-id "$network_plan_id" \
    --server-side left \
    --duration-secs 1 \
    --max-bytes 16384 \
    --rate-limit-kbps 512 \
    --port "$speed_port" \
    --connect-timeout-ms 3000 \
    --super-salt-hex "$super_salt_hex" \
    --max-timeout-secs 10 \
    --confirmed)"
network_speed_job_id="$(jq -r '.job_id' <<<"$network_speed_json")"
smoke_assert_job_create_queued "$network_speed_json" 2
smoke_wait_api_job_status "$api_url" "$network_speed_job_id" completed 45 >/dev/null
assert_speed_observations
assert_network_trends
assert_ospf_recommendations
assert_ospf_update_plans
ospf_status_refresh_json="$(VPSMAN_API_TOKEN="$access_token" \
  target/debug/vpsctl --api-url "$api_url" tunnel-ospf-status-refresh \
    --plan-id "$network_plan_id")"
mapfile -t ospf_status_job_ids < <(jq -r '.jobs[].job_id' <<<"$ospf_status_refresh_json")
[[ "${#ospf_status_job_ids[@]}" == "2" ]]
for ospf_status_job_id in "${ospf_status_job_ids[@]}"; do
  smoke_wait_api_job_status "$api_url" "$ospf_status_job_id" completed 45 >/dev/null
done
assert_ospf_adapter_status_verified
assert_ospf_update_plans
# The gateway was restarted during the scheduled run. An earlier session may
# already be ended, so follow the active connection through this disconnect.
peer_session_id="$(api_get "/api/v1/gateway-sessions?limit=20" | jq -er --arg client "$peer_client_id" '
  [.[] | select(.client_id == $client and .status == "active")] |
  if length == 1 then .[0].id else error("expected a single active peer") end')"
kill "$peer_agent_pid" >/dev/null 2>&1 || true
wait "$peer_agent_pid" >/dev/null 2>&1 || true
assert_gateway_session_ended "$peer_client_id" "$peer_session_id"

stop_api
start_api "restart"

api_get "/api/v1/auth/me" | jq -e '.username == "postgres-live-job"' >/dev/null
assert_gateway_session_active "$client_id"
assert_gateway_session_ended "$peer_client_id" "$peer_session_id"
assert_shell_job_output 0
assert_shell_pty_job_output
assert_shell_script_job_output 0
assert_job_follow_output
assert_live_streaming_job_output
assert_large_output_artifact
assert_agent_timeout_shell_job
assert_file_pull_output
assert_terminal_session_workflow
assert_resumable_transfer_workflow
assert_user_sessions_output
assert_supervisor_status_job "$process_start_job_id" "process_start" "process_start" "running"
assert_supervisor_snapshot_job "$process_status_job_id"
assert_supervisor_logs_job "$process_logs_job_id"
assert_supervisor_status_job "$process_restart_job_id" "process_restart" "process_restart" "running"
assert_supervisor_status_job "$process_stop_job_id" "process_stop" "process_stop" "stopped_or_requested"
assert_supervisor_inventory "$process_stop_job_id" "process_stop" "stopped_or_requested"
assert_persisted_job_state
assert_status_observation
assert_probe_observation
assert_speed_observations
assert_network_trends
assert_ospf_recommendations
assert_ospf_adapter_status_verified
assert_ospf_update_plans

jq -n \
  --arg api_url "$api_url" \
  --arg client_id "$client_id" \
  --arg peer_client_id "$peer_client_id" \
  --arg shell_job_id "$shell_job_id" \
  --arg shell_pty_job_id "$shell_pty_job_id" \
  --arg shell_script_job_id "$shell_script_job_id" \
  --arg scheduled_resume_job_id "$scheduled_resume_job_id" \
  --arg live_stream_job_id "$live_stream_job_id" \
  --arg large_output_job_id "$large_output_job_id" \
  --arg timeout_job_id "$timeout_job_id" \
  --arg file_pull_job_id "$file_pull_job_id" \
  --arg terminal_session_id "$terminal_session_id" \
  --arg terminal_open_job_id "$terminal_open_job_id" \
  --argjson terminal_resize_ack "$terminal_resize_json" \
  --argjson terminal_input_ack "$terminal_input_json" \
  --argjson terminal_poll_replay "$(jq '{chunk_count, byte_count, next_seq, truncated, source}' <<<"$terminal_poll_json")" \
  --argjson terminal_close_ack "$terminal_close_json" \
  --arg resumable_upload_session_id "$resumable_upload_session_id" \
  --arg resumable_download_session_id "$resumable_download_session_id" \
  --arg user_sessions_job_id "$user_sessions_job_id" \
  --arg process_start_job_id "$process_start_job_id" \
  --arg process_status_job_id "$process_status_job_id" \
  --arg process_logs_job_id "$process_logs_job_id" \
  --arg process_restart_job_id "$process_restart_job_id" \
  --arg process_stop_job_id "$process_stop_job_id" \
  --arg job_id "$job_id" \
  --arg network_status_job_id "$network_status_job_id" \
  --arg network_probe_job_id "$network_probe_job_id" \
  --arg network_speed_job_id "$network_speed_job_id" \
  --arg destination "$destination_file" \
  --arg sha256_hex "$payload_sha" \
  '{
    postgres_live_job_output_smoke: "ok",
    api_url: $api_url,
    client_id: $client_id,
    peer_client_id: $peer_client_id,
    shell_job_id: $shell_job_id,
    shell_pty_job_id: $shell_pty_job_id,
    shell_script_job_id: $shell_script_job_id,
    scheduled_resume_job_id: $scheduled_resume_job_id,
    live_stream_job_id: $live_stream_job_id,
    large_output_job_id: $large_output_job_id,
    timeout_job_id: $timeout_job_id,
    file_pull_job_id: $file_pull_job_id,
    terminal_session_id: $terminal_session_id,
    terminal_open_job_id: $terminal_open_job_id,
    terminal_resize_ack: $terminal_resize_ack,
    terminal_input_ack: $terminal_input_ack,
    terminal_poll_replay: $terminal_poll_replay,
    terminal_close_ack: $terminal_close_ack,
    resumable_upload_session_id: $resumable_upload_session_id,
    resumable_download_session_id: $resumable_download_session_id,
    user_sessions_job_id: $user_sessions_job_id,
    process_start_job_id: $process_start_job_id,
    process_status_job_id: $process_status_job_id,
    process_logs_job_id: $process_logs_job_id,
    process_restart_job_id: $process_restart_job_id,
    process_stop_job_id: $process_stop_job_id,
    job_id: $job_id,
    network_status_job_id: $network_status_job_id,
    network_probe_job_id: $network_probe_job_id,
    network_speed_job_id: $network_speed_job_id,
    destination: $destination,
    sha256_hex: $sha256_hex,
    checks: ["auth_session", "direct_job_wait_success_and_failure", "agent_update_preview", "package_plans", "enrollment", "agent_noise_connect", "gateway_session_lifecycle", "scheduled_job_resume_payload_hash", "privilege_unlocked_shell_job", "privilege_unlocked_shell_pty_job", "privilege_unlocked_shell_script_job", "job_output_follow_cli", "job_output_follow_vty", "live_shell_output_streaming", "large_job_output_artifact_retention", "agent_timeout_shell_job", "privilege_unlocked_file_pull", "job_target_status_archive_download", "terminal_session_lifecycle", "terminal_session_poll_output", "terminal_session_inventory", "resumable_file_transfer_upload", "resumable_file_transfer_download", "file_transfer_session_inventory", "no_privilege_unlock_user_sessions_rejected", "privilege_unlocked_user_sessions", "privilege_unlocked_process_start", "privilege_unlocked_process_status", "privilege_unlocked_process_logs", "privilege_unlocked_process_restart", "privilege_unlocked_process_stop", "process_supervisor_inventory", "privilege_unlocked_file_push", "job_target_output_audit", "network_status_observation", "network_probe_observation", "network_speed_observations", "network_observation_trends", "network_ospf_recommendations", "network_ospf_update_plans", "routing_adapter_status", "api_restart"]
  }'
