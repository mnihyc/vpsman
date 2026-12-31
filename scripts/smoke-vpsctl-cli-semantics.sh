#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/scripts/lib-smoke.sh"

smoke_enter_root
smoke_require_tools bash cargo mktemp

fail() {
  echo "$1" >&2
  exit 1
}

if [[ "${VPSMAN_SMOKE_SKIP_BUILD:-0}" != "1" ]]; then
  cargo build -p vpsctl >/dev/null
fi

bin="${VPSMAN_VPSCTL_BIN:-target/debug/vpsctl}"
if [[ ! -x "$bin" ]]; then
  fail "vpsctl binary is not executable: $bin"
fi

require_contains() {
  local text="$1"
  local expected="$2"
  local label="$3"
  if [[ "$text" != *"$expected"* ]]; then
    fail "$label missing expected text: $expected"
  fi
}

require_regex() {
  local text="$1"
  local regex="$2"
  local label="$3"
  if [[ ! "$text" =~ $regex ]]; then
    fail "$label did not match expected pattern"
  fi
}

for kind in gre ipip sit fou; do
  plan="$("$bin" tunnel-plan \
    --name "edge-$kind" \
    --interface-name "tun$kind" \
    --kind "$kind" \
    --left-client-id edge-a \
    --right-client-id edge-b \
    --left-remote-underlay 203.0.113.10 \
    --right-remote-underlay 203.0.113.20 \
    --address-pool-cidr 10.255.0.0/30 \
    --left-tunnel-ipv4-cidr 10.255.0.0/31 \
    --right-tunnel-ipv4-cidr 10.255.0.1/31 \
    --bandwidth-mbps 100)"
  require_contains "$plan" "\"kind\": \"$kind\"" "tunnel-plan $kind"
  require_contains "$plan" "\"bandwidth_mbps\": 100" "tunnel-plan $kind"
  require_contains "$plan" "\"conflicts\": []" "tunnel-plan $kind"
  if [[ "$plan" == *"recommended_ospf_cost"* || "$plan" == *"snippet"* || "$plan" == *"touched_files"* ]]; then
    fail "tunnel-plan $kind exposed routing or generated-file state without explicit OSPF"
  fi
  if [[ "$kind" == "fou" ]]; then
    require_contains "$plan" "\"kind\": \"fou\"" "tunnel-plan fou"
  fi
done

observed_plan="$("$bin" tunnel-plan \
  --name custom-openvpn \
  --interface-name ovpn42 \
  --kind openvpn \
  --runtime-manager external_observed \
  --left-client-id edge-a \
  --right-client-id edge-b \
  --left-remote-underlay 203.0.113.10 \
  --right-remote-underlay 203.0.113.20 \
  --left-tunnel-ipv4-cidr 10.255.10.0/31 \
  --right-tunnel-ipv4-cidr 10.255.10.1/31 \
  --bandwidth-mbps 1234)"
require_contains "$observed_plan" '"manager": "external_observed"' "external observed tunnel"

routed_plan="$("$bin" tunnel-plan \
  --name routed-gre \
  --interface-name gre42 \
  --kind gre \
  --left-client-id edge-a \
  --right-client-id edge-b \
  --left-remote-underlay 203.0.113.10 \
  --right-remote-underlay 203.0.113.20 \
  --left-tunnel-ipv4-cidr 10.255.20.0/31 \
  --right-tunnel-ipv4-cidr 10.255.20.1/31 \
  --bandwidth-mbps 1234 \
  --ospf \
  --ospf-latency-ms 20 \
  --left-routing-adapter-definition-id 33333333-3333-4333-8333-333333333333 \
  --right-routing-adapter-definition-id 44444444-4444-4444-8444-444444444444)"
require_contains "$routed_plan" '"mode": "automatic"' "OSPF tunnel plan"
require_contains "$routed_plan" '"left_adapter_template_id": "33333333-3333-4333-8333-333333333333"' "OSPF left adapter"
require_contains "$routed_plan" '"recommended_ospf_cost"' "OSPF tunnel plan"

if incomplete_update="$("$bin" tunnel-plan \
  --name update-contract \
  --interface-name greup \
  --kind gre \
  --left-client-id edge-a \
  --right-client-id edge-b \
  --left-remote-underlay 203.0.113.10 \
  --right-remote-underlay 203.0.113.20 \
  --left-tunnel-ipv4-cidr 10.255.30.0/31 \
  --right-tunnel-ipv4-cidr 10.255.30.1/31 \
  --bandwidth-mbps 100 \
  --save \
  --update-plan-id 00000000-0000-4000-8000-000000000001 \
  --confirmed 2>&1)"; then
  fail "tunnel-plan accepted an update without --expected-revision"
fi
require_contains "$incomplete_update" "requires both --update-plan-id and --expected-revision" "tunnel plan update snapshot"

if lifecycle_error="$("$bin" tunnel-plan-disable \
  --plan-id 00000000-0000-0000-0000-000000000001 2>&1)"; then
  fail "tunnel-plan-disable accepted a mutation without --confirmed"
fi
require_contains "$lifecycle_error" "requires --confirmed" "tunnel plan lifecycle confirmation"

if rotation_error="$("$bin" tunnel-plan-rotate-credentials \
  --plan-id 00000000-0000-0000-0000-000000000001 2>&1)"; then
  fail "tunnel-plan-rotate-credentials accepted a mutation without --confirmed"
fi
require_contains "$rotation_error" "requires --confirmed" "tunnel plan credential rotation confirmation"

if delete_error="$("$bin" tunnel-plan-delete \
  --plan-id 00000000-0000-0000-0000-000000000001 2>&1)"; then
  fail "tunnel-plan-delete accepted a mutation without --confirmed"
fi
require_contains "$delete_error" "requires --confirmed" "tunnel plan delete confirmation"

noise_out="$("$bin" noise-keygen)"
require_regex "$noise_out" '"private_key_hex":"[0-9a-f]{64}"' "noise-keygen"
require_regex "$noise_out" '"public_key_hex":"[0-9a-f]{64}"' "noise-keygen"

tmp_dir="$(mktemp -d "${TMPDIR:-/tmp}/vpsctl-cli-semantics.XXXXXX")"
trap 'rm -rf "$tmp_dir"' EXIT
compose_secret_dir="$tmp_dir/compose-secrets"
compose_secret_out="$(VPSMAN_SUPER_PASSWORD="correct horse battery staple" "$bin" compose-secrets \
  --secrets-dir "$compose_secret_dir" \
  --super-salt-hex 01020304)"
require_contains "$compose_secret_out" '"compose_secrets":"ok"' "compose-secrets"
for secret_name in vpsman_internal_token vpsman_gateway_private_key_hex vpsman_privilege_verifier_key_hex vpsman_gateway_public_key_hex operator-privilege.env; do
  [[ -f "$compose_secret_dir/$secret_name" ]] || fail "compose-secrets did not create $secret_name"
done
require_regex "$(cat "$compose_secret_dir/vpsman_internal_token")" '^[0-9a-f]{64}$' "compose internal token"
require_regex "$(cat "$compose_secret_dir/vpsman_gateway_private_key_hex")" '^[0-9a-f]{64}$' "compose gateway private key"
require_regex "$(cat "$compose_secret_dir/vpsman_gateway_public_key_hex")" '^[0-9a-f]{64}$' "compose gateway public key"
expected_verifier="$(smoke_privilege_verifier_key_hex "correct horse battery staple" "01020304")"
[[ "$(cat "$compose_secret_dir/vpsman_privilege_verifier_key_hex")" == "$expected_verifier" ]] \
  || fail "compose-secrets wrote unexpected privilege verifier key"
require_contains "$(cat "$compose_secret_dir/operator-privilege.env")" "VPSMAN_SUPER_SALT_HEX=01020304" "compose operator salt"
if VPSMAN_SUPER_PASSWORD="correct horse battery staple" "$bin" compose-secrets \
  --secrets-dir "$compose_secret_dir" \
  --super-salt-hex 01020304 \
  >"$tmp_dir/compose-overwrite.out" 2>"$tmp_dir/compose-overwrite.err"; then
  fail "compose-secrets overwrote existing files without --force"
fi
update_help="$("$bin" agent-update --help)"
require_contains "$update_help" "--artifact-url" "agent-update help"
require_contains "$update_help" "--sha256-hex" "agent-update help"
config_patch_help="$("$bin" config-patch --help)"
require_contains "$config_patch_help" "--config-file" "config-patch help"
require_contains "$config_patch_help" "--preview-hash" "config-patch reviewed preview help"

printf 'telemetry_interval_secs = 20\n' >"$tmp_dir/config-patch.toml"
if "$bin" config-patch \
  --config-file "$tmp_dir/config-patch.toml" \
  --clients edge-a \
  --confirmed \
  >"$tmp_dir/config-patch.out" 2>"$tmp_dir/config-patch.err"; then
  fail "config-patch accepted --confirmed without a separately reviewed preview hash"
fi
require_contains \
  "$(cat "$tmp_dir/config-patch.err")" \
  "--confirmed requires --preview-hash from a separately reviewed preview" \
  "config-patch reviewed preview"

if "$bin" config-source-set \
  --behavior host_metrics \
  --preset-id 11111111-1111-4111-8111-111111111111 \
  --clients edge-a \
  --confirmed \
  >"$tmp_dir/config-source-set-no-preview.out" \
  2>"$tmp_dir/config-source-set-no-preview.err"; then
  fail "config-source-set accepted --confirmed without a reviewed preview hash"
fi
require_contains \
  "$(cat "$tmp_dir/config-source-set-no-preview.err")" \
  "--confirmed requires --preview-hash" \
  "configuration source reviewed preview"

if "$bin" config-preset-update \
  --preset-id 11111111-1111-4111-8111-111111111111 \
  --definition-json '{"source":"interface_counters"}' \
  --confirmed \
  >"$tmp_dir/config-preset-update-no-preview.out" \
  2>"$tmp_dir/config-preset-update-no-preview.err"; then
  fail "config-preset-update accepted --confirmed without a reviewed preview hash"
fi
require_contains \
  "$(cat "$tmp_dir/config-preset-update-no-preview.err")" \
  "--confirmed requires --preview-hash" \
  "configuration preset reviewed preview"

if "$bin" tunnel-probe \
  --plan-id 00000000-0000-0000-0000-000000000001 \
  --side left \
  --count 0 \
  >"$tmp_dir/bad-probe.out" 2>"$tmp_dir/bad-probe.err"; then
  fail "tunnel-probe accepted count below bound"
fi
require_contains "$(cat "$tmp_dir/bad-probe.err")" "--count must be between" "bad probe"

if "$bin" tunnel-speed-test \
  --plan-id 00000000-0000-0000-0000-000000000001 \
  --server-side left \
  --duration-secs 0 \
  --confirmed \
  >"$tmp_dir/bad-speed.out" 2>"$tmp_dir/bad-speed.err"; then
  fail "tunnel-speed-test accepted duration below bound"
fi
require_contains "$(cat "$tmp_dir/bad-speed.err")" "--duration-secs must be between" "bad speed"

printf '{\n'
printf '  "vpsctl_cli_semantics_smoke": "ok",\n'
printf '  "checks": [\n'
printf '    "local_tunnel_plan_all_kinds",\n'
printf '    "noise_keygen_shape",\n'
printf '    "compose_secret_generation",\n'
printf '    "agent_update_external_url_shape",\n'
printf '    "config_patch_review_hash_required",\n'
printf '    "network_probe_bounds_rejected",\n'
printf '    "network_speed_bounds_rejected"\n'
printf '  ]\n'
printf '}\n'
