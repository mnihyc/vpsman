# Tutorial 09: Headless CLI And VTY

Everything important in the panel should have a headless CLI or VTY path. Use
CLI for scripts and VTY for interactive router-style work.

## CLI Basics

Set API access:

```sh
export VPSMAN_API_URL=https://panel.example.com
export VPSMAN_API_TOKEN=<operator_token>
```

Set local privilege unlock material only when dispatching privileged work:

```sh
export VPSMAN_SUPER_PASSWORD=<local_super_password>
source ./path/to/secrets/operator-privilege.env
```

## Run, update and follow

Use `-y` to send immediately with the usual operator and privilege checks.
Omit it for a preview. The server IDs before `--` are exact, and an unknown ID
is an error. The program and its arguments after `--` preserve spaces and
commas.

```sh
vpsctl run -yw edge-01 -- uptime
vpsctl run -y edge-01 edge-02 -- printf '%s\n' 'one argument, with spaces'
vpsctl run -y --tag edge --script-file ./check.sh
vpsctl run -y --selector 'tag:edge && status:online' --timeout 120 -- uname -a
vpsctl update-agents -y edge-01 edge-02
vpsctl install-updates -y edge-01 edge-02
```

All three commands send to eligible servers together. Add `--first edge-01`
to try one first and pause. An optional `--batch-size`, `--max-failures`
and `--delay` control later groups. `--continue-after-first` allows them to
continue automatically.

`-w` shows the output of every server until the job ends or pauses. The exit
code is zero if every server completed, or at the planned pause after the
first group. It is nonzero if the job failed, completed only in part, was
skipped or canceled, or paused for another reason such as too many failures.
The job receipt and the output are kept in each case. Without `-w`, success
only confirms submission. Structured output includes the current rollout on a
pause. Use [the resume commands](../docs/host-management.md) to continue.

An optional `--review-hash` protects a previous preview. The CLI resolves
the same arguments again before signing. It refuses to dispatch when the
resolved IDs, operation, limits, delivery options or excluded package targets
change. The review hash binds the request. The contents of a remote URL can still
change before an agent downloads it.

```sh
vpsctl --output pretty-json install-updates --tag edge
vpsctl install-updates --tag edge -y --review-hash "$review_hash"
```

Use the `review_hash` value from the first command for `$review_hash`.
The preview lists selected servers that are offline or suspended under
`not_online`. They stay part of the job.

An OS installation uses each eligible host's last checked package list and
leaves reboot to the operator. It leaves out servers that cannot install one,
such as offline servers. The preview gives the reasons under `skipped`, the
receipt under `skipped_before_dispatch`. They do not count as failures. If no
server is left, `install-updates -y` fails, unless all of them are up to date.

### Save the recovery token for a file transfer

Raw CLI and VTY transfers print each event as it arrives. For a new session,
save the first event privately. It contains the session ID and generated
resume token. If you supply your own token, keep your original copy.
Structured CLI output collects the events in `items`. A handled transfer
failure after the first event returns `status: "interrupted"` and a nonzero
exit code. For a process that could be killed mid-transfer use raw output
or supply a token you have already saved. To resume, use the same path,
file, settings, session ID and token.

### Full command inventory

Check available commands:

```sh
cargo run -p vpsctl -- --help
cargo run -p vpsctl -- terminal-replay --help
cargo run -p vpsctl -- tunnel-plan --help
cargo run -p vpsctl -- tunnel-plan-export --help
```

Use global structured output for scripts. `raw` is the default and preserves
historical stdout; `json` and `pretty-json` normalize any one-shot command
stdout into structured JSON. The interactive `vty` shell intentionally rejects
this mode.

```sh
cargo run -p vpsctl -- --output json agents
cargo run -p vpsctl -- --output json jobs --limit 20
cargo run -p vpsctl -- --output json terminal-sessions --limit 20
cargo run -p vpsctl -- --output json file-transfers --limit 20
cargo run -p vpsctl -- --output json operators
cargo run -p vpsctl -- --output json operator-auth-events --limit 20
cargo run -p vpsctl -- --output pretty-json tunnel-plan \
  --name edge-a-b \
  --interface-name gre-ab \
  --kind gre \
  --left-client-id edge-a \
  --right-client-id edge-b \
  --left-remote-underlay 203.0.113.20 \
  --left-local-underlay 10.0.0.10 \
  --right-remote-underlay 198.51.100.10 \
  --right-local-underlay 10.0.1.20 \
  --address-pool-cidr 10.255.0.0/30 \
  --left-tunnel-ipv4-cidr 10.255.0.0/31 \
  --right-tunnel-ipv4-cidr 10.255.0.1/31 \
  --bandwidth-mbps 100
```

This is a local point-to-point preview. From `edge-a`, the remote value is the
public/NAT destination for `edge-b`, while the optional local value is an
address bindable on `edge-a`. The right-side values are independent and follow
the same rule. Neither local source has to equal either public destination.

The preview neither saves the declaration nor enables OSPF. Add
`--save --confirmed` only after configuring API access, and add `--enabled`
only when the endpoints should begin managing or observing the declared
tunnel. OSPF is a separate opt-in contract described in
[Tutorial 06](./06-tunnels-routing-adapters.md).

Export an already saved plan when a frozen declaration is useful for audit or
offline inspection:

```sh
cargo run -p vpsctl -- tunnel-plan-export \
  --plan-id <saved_plan_uuid> \
  --output-file ./plan.json
```

Alert-policy shorthand is intentionally not supported. Preview an inline
policy by supplying the selector and one or more complete, current
`PolicyRuleRequest` objects with repeatable `--rule-json`:

```sh
cargo run -p vpsctl -- alert-policy preview \
  --name edge-traffic \
  --selector tag:edge \
  --rule-json '{
    "name":"quota-80",
    "enabled":true,
    "rule_kind":"metric",
    "evidence_source":"telemetry.combined",
    "correlation_mode":"natural_key",
    "trigger_condition_expression":"traffic.cycle.total >= traffic.quota.total * 0.8",
    "resolve_condition_expression":"traffic.cycle.total < traffic.quota.total * 0.7",
    "resolve_meta_condition":{"kind":"sustained","seconds":60},
    "severity":"warning",
    "category":"traffic",
    "title_template":"Traffic quota is nearly exhausted",
    "detail_template":"{subject.display_name} used {evidence.traffic.cycle_percent}% of its traffic quota"
  }'
```

For an upsert, the same inline form is available with `--confirmed`. A complete
policy request can instead be supplied from a reviewed JSON file:

```sh
cargo run -p vpsctl -- alert-policy upsert \
  --name edge-traffic \
  --file ./edge-traffic-policy.json \
  --confirmed
```

## VTY Privileged Mode

Start VTY:

```sh
cargo run -p vpsctl -- vty
```

Inside VTY:

```text
enable
show privilege
show capabilities
show degraded-policy
summary
agents
fleet-alerts --severity critical
fleet-alert-states --state muted
fleet-alert-state-update --alert-id agent_status:agent:<hash> --action acknowledge --confirmed
fleet-alert-export --include-muted --limit 200
vps-rules --selector tag:edge
alert-policies --selector tag:edge
fleet-alert-notification-channels --delivery-kind webhook
fleet-alert-notification-dispatch --dry-run --include-muted
terminal-sessions --limit 20
job-create uptime tag:edge --confirmed
job-create uptime --client=edge-01 --confirmed
job-follow <job_uuid> --interval-ms 1000 --max-polls 120
disable
quit
```

`--client=edge-01` names one exact server and can be repeated. A word without
a prefix is a tag. An unknown option is refused.

`enable` loads local privilege material. It does not send the plaintext super
password to the API. `show privilege` confirms whether local unlock material is
loaded without printing the password or salt. `show capabilities` lists
read-only, privilege-gated, root-sensitive, and `--force-unprivileged` command
families. `show degraded-policy` explains how normal-user agents report
`degraded_unprivileged` by default and when best-effort forced execution is
explicitly available. `disable` clears local privilege material for the current
VTY session and returns the prompt to `vpsman>`.

## Useful VTY Commands

```text
agent-identity-upsert --client-id edge-01 --client-public-key-hex <hex> --confirmed
client-key-revoke --client-id edge-01 --confirmed
key-lifecycle-report
client-key-revocations
client-key-revoke --client-id edge-01 --reason rebuilt --confirmed
operators
operator-create edge-operator operator VPSMAN_NEW_OPERATOR_PASSWORD --confirmed
operator-update --operator-id <uuid> --role operator --scopes fleet:read,jobs:read --confirmed
operator-disable <uuid> --confirmed
operator-enable <uuid> --confirmed
operator-password-reset <uuid> VPSMAN_NEW_OPERATOR_PASSWORD --confirmed
operator-totp-clear <uuid> --confirmed
operator-auth-events --limit 50
operator-sessions --limit 50
operator-session-revoke <session_uuid> --confirmed
fleet-alert-state-update --alert-id agent_status:agent:<hash> --action mute --muted-for-secs 14400 --reason maintenance --confirmed
vps-rules-preview --selector tag:edge --set traffic.reset_day=14 --set traffic.quota.total=3TB --set traffic.selectors=eth0+tx,ens3
vps-rules-upsert --selector tag:edge --set traffic.reset_day=14 --set traffic.quota.total=3TB --set traffic.selectors=eth0+tx,ens3 --confirmed
alert-policy-upsert --name edge-traffic --selector tag:edge --rule-json='{"name":"quota-80","enabled":true,"rule_kind":"metric","evidence_source":"telemetry.combined","correlation_mode":"natural_key","trigger_condition_expression":"traffic.cycle.total >= traffic.quota.total * 0.8","resolve_condition_expression":"traffic.cycle.total < traffic.quota.total * 0.7","resolve_meta_condition":{"kind":"sustained","seconds":60},"severity":"warning","category":"traffic","title_template":"Traffic quota nearly exhausted","detail_template":"Traffic cycle percent={evidence.traffic.cycle_percent}"}' --confirmed
fleet-alert-notification-channel-upsert --name edge-webhook --scope-kind tag --scope-value edge --min-severity warning --categories agent_status,network,traffic --operator-states open,escalated --delivery-kind webhook --target https://hooks.example/vpsman --cooldown-secs 3600 --confirmed
fleet-alert-notification-dispatch --confirmed --include-muted
fleet-alert-notifications --status queued
fleet-alert-notification-process --status queued --delivery-kind webhook --dry-run
fleet-alert-notification-process --status queued --delivery-kind webhook --confirmed
file-pull --path /etc/hostname tag:edge
file-push --source ./payload.txt --path /tmp/payload.txt tag:edge --confirmed
terminal-poll --session-id <uuid> --replay-from-seq 1 --client-id edge-01
terminal-replay --client-id edge-01 --session-id <uuid> --output-file ./terminal.log
host-process-refresh tag:edge --limit 50
host-processes --client-id edge-01 --limit 50
process-start edge-worker --argv /usr/bin/sleep --argv 60 tag:edge --confirmed
config-presets --behavior host_metrics
config-sources --client-id edge-01
config-render --client-id edge-01 --format toml
config-source-set --behavior host_metrics --preset-id <preset_uuid> --client edge-01
config-source-set --behavior host_metrics --preset-id <preset_uuid> --client edge-01 --preview-hash <hash_from_previous_output> --confirmed
config-source-reset --behavior host_metrics --client edge-01
config-source-reset --behavior host_metrics --client edge-01 --preview-hash <hash_from_previous_output> --confirmed
# Optional advanced preset customization:
config-preset-clone --preset-id <system_preset_uuid> --name edge-custom
config-preset-preview --preset-id <custom_preset_uuid> --definition-json={"source":"linux_procfs","proc_root":"/proc","sys_class_net_dir":"/sys/class/net","hostname_file":"/etc/hostname","os_release_file":"/etc/os-release"}
config-preset-update --preset-id <custom_preset_uuid> --definition-json={"source":"linux_procfs","proc_root":"/proc","sys_class_net_dir":"/sys/class/net","hostname_file":"/etc/hostname","os_release_file":"/etc/os-release"} --preview-hash <hash_from_previous_output> --confirmed
tunnel-plans
tunnel-plan-export --plan-id <saved_plan_uuid> --output-file ./plan.json
tunnel-plan-disable --plan-id <saved_plan_uuid> --expected-revision <revision> --confirmed
tunnel-plan-rotate-credentials --plan-id <saved_plan_uuid> --expected-revision <revision> --confirmed
tunnel-plan-delete --plan-id <saved_plan_uuid> --expected-revision <reviewed_plan_revision> --confirmed
topology-graph --limit 50
backups
backup-policies
backup-policy-upsert nightly-edge --path /etc/hostname --include-config tag:backup-critical --confirmed
backup-run --path /etc/nginx --path /etc/caddy --skip-missing-paths tag:web --confirmed
backup-policy-prune --dry-run
restore-plans
migration-run <restore_plan_uuid> --archive-transfer-session-id <completed_upload_session_uuid> --confirmed
agent-update-releases --limit 10
agent-update-release-latest --name vpsman-agent --channel stable
agent-update-release-record --name vpsman-agent --version X.Y.Z --artifact-url https://github.com/<owner>/vpsman/releases/download/vX.Y.Z/vpsman-agent-linux-x86_64-musl --sha256-hex <sha256> --rollback-artifact-url https://github.com/<owner>/vpsman/releases/download/vA.B.C/vpsman-agent-linux-x86_64-musl --rollback-sha256-hex <rollback_sha256> --confirmed
agent-update-check --version-url https://github.com/<owner>/vpsman/releases/latest/download/version.json tag:edge --confirmed
agent-update --artifact-url https://github.com/<owner>/vpsman/releases/download/vX.Y.Z/vpsman-agent-linux-x86_64-musl --sha256-hex <sha256> tag:edge --confirmed
agent-update-activate --staged-sha256-hex <sha256> tag:edge --restart-agent --confirmed
agent-update-rollback --rollback-sha256-hex <sha256> tag:edge --confirmed
```

For configuration source changes and custom-preset updates, the first command
returns the human-reviewable preview and hash. A confirmed command must repeat
the same candidate arguments with that hash. VTY re-previews only to verify the
reviewed hash and recover its bound VPS IDs; a changed preview is rejected
before privilege signing or apply. Direct `--client` targeting is the normal
daily path; direct clients, tags, and `--selector` contribute to the same
preview/apply workflow for multi-VPS changes.

Host process inventory is read-only and does not require `enable`. Native
service and OS-package commands are available from the one-shot CLI; see
[Host management and Linux support](../docs/host-management.md) for the exact
provider matrix, reviewed-state arguments, and unsupported behavior.

`tunnel-plan-delete` accepts the exact reviewed revision of an enabled or
disabled plan. `tunnel-plan-disable` is separate and not a deletion prerequisite.
`tunnel-plan-rotate-credentials` uses that same reviewed revision contract and
is supported only for Agent builtin WireGuard and OpenVPN plans.

`agent-update-check` stages a newer verified artifact without activation. Add
`--activate --restart-agent` only for an explicitly reviewed immediate update.

## Headless Operating Pattern

1. Inspect: `summary`, `agents`, `fleet-alerts`, `gateway-sessions`.
2. Resolve targets with `bulk-resolve`. `--clients` in the CLI and
   `--client=<client_id>` in VTY name exact servers. An `id:<client_id>` search,
   `name:<display_name>`, `tag:<name>` and bare tag names work as well.
   Jobs, schedules and backup plans refuse an unknown exact ID. They send the
   resolved VPS IDs as the fixed target set; the selector remains audit context.
3. Dispatch: privilege-gated command with confirmation for destructive work.
4. Observe: `jobs`, `job-targets`, `job-target-status-download`,
   `job-outputs`, `job-follow`.
5. Recover: inspect job outputs, then run an explicit compensating operation such as
   `restore-rollback`, `agent-update-rollback`, or `tunnel-rollback` as appropriate.

Custom headless operator tokens need the read scopes for the data they inspect.
`fleet:read` covers metadata/status only. Add `jobs:read`, `terminal:read`,
`integrations:read`, `templates:read`, `schedules:read`, `config:read`,
`network:read`, and `backups:read` when scripts read those sensitive surfaces.

Operator access-management mutations require `enable` and `--confirmed`.
When an action creates, grants, targets, disables, deletes, resets, clears TOTP
for, or revokes a session for an admin operator, add
`--admin-risk-acknowledged`.

Agent update staging, activation, and rollback use the same direct job model as
other privileged commands. Activation and rollback need privilege unlock through
`enable` or explicit CLI unlock environment, and operators observe progress
through `jobs`, `job-targets`, `job-target-status-download`, `job-outputs`,
and `job-follow`. Use
`--force-unprivileged` only for a known normal-user agent where the operator
deliberately wants a best-effort activation or rollback attempt.

Headless notification delivery has two paths. Use
`fleet-alert-notification-process` for an immediate reviewed run from CLI/VTY,
and keep `vpsman-worker` running for automatic queued delivery and retention
pruning. Worker notification flags mirror environment variables, so scripts can
set delivery limit, retention days, prune limit, and webhook timeout without
editing code. Webhook-rule retention uses the configured day count directly
within the 1-3650 day range; the shipped default is 90 days. Resolved alert
history remains for 90 days; endpoint result limits do not shorten stored
history, and current or unresolved episodes are not retention candidates.

This mirrors the panel workflow and keeps browser and headless operations
consistent.
