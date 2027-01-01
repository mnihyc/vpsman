# Tutorial 05: Configuration Presets

Configuration presets let an operator reuse supported agent settings without
editing every VPS separately. Open **Configuration > Presets** in the console.

## The Model

Each VPS has one effective preset for each supported behavior:

| In the console | In the CLI and API |
| --- | --- |
| Running commands | `command_execution` |
| Host metrics | `host_metrics` |
| Ping | `latency_probe` |
| OSPF cost | `ospf_update_command` |
| Process list | `process_inventory` |
| Logged-in users | `user_sessions` |

A **built-in** (`system`) preset ships with vpsman and is immutable. One of them
is the **default** of its behavior, which every VPS uses while nothing else is
set for it. Nothing has to be assigned to receive it.

A preset of your **own** (`custom`) is operator-created. Assigning it stores an
explicit per-VPS override. Going back to the default deletes that override, so
future changes of the default are inherited normally.

A built-in preset that is not the default is a shipped alternative and may also
be set for a VPS. Duplicate it only when its definition must change.

The default for `ospf_update_command` is intentionally unconfigured.
This prevents vpsman from guessing a routing stack or executable. Assign a
configured preset to a VPS before using that preset for OSPF cost control.

Names such as “Linux host metrics” describe the complete preset, while its
definition shows the exact paths or bounded command involved. A bare
implementation detail such as “procfs” is not an assignment state.

Runtime-tunnel definitions and optional per-plan OSPF command overrides are not
Configuration presets. They belong to **Network > Adapters** and to the tunnel.
The reusable VPS-level OSPF updater is an
`ospf_update_command` Configuration preset. See
[Tutorial 06](06-tunnels-routing-adapters.md).

## Assign In The Console

For one VPS, open **Configuration > Servers**, choose the VPS and press
**Change** beside a preset. For many, open **Configuration > Change settings >
Preset**. Then:

1. Choose what the preset is for and the preset itself. The default is a choice
   like the others; it removes the override instead of storing one.
2. Choose servers by tag, by name or with an expression. The number of matching
   servers is shown at once.
3. Choose **Review change**. The control plane resolves the request again and
   freezes the exact servers shown in the review.
4. Check which servers will change, then confirm. The full selection stays
   fixed for that review. In a mixed selection the control plane skips servers
   that already use the requested assignment.

Use **Agent settings** to change individual values. Every setting has a button
that adds its field to the change or takes it off again. **Text** shows the same
change as TOML, and what you write there is in the fields when you go back, as
long as every line has one. **Preset** keeps a link to
the saved definition. **Template** and **Text** apply a one-time patch. A
server added to the filter later receives none of these assignments.
**Traffic & billing** changes the control plane's accounting only.

## Check application and retry failures

The result records each server's revision. **Check application** updates
the results. **Open job** shows the associated attempt once the control
plane has assigned one. Back returns to the same results in the open
tab. After reloading, use **Configuration > Servers** to see current state.

Use **Retry failed** from the result, the server list or a single server.
Confirm the named servers, revisions and network work. The retry leaves
saved overrides, notes and preset selections alone. If a reviewed attempt
has since succeeded or the desired settings changed, refresh the list and
choose again. The whole retry request is rejected in that case.

An agent can remember settings even if a tunnel or forwarding action failed.
The review identifies which groups of network resources need to be reapplied.
A retry can interrupt those connections. It uses the current definitions.
Check the original job for a failed removal that needs separate inspection
on the host.

## See What A VPS Uses

**Configuration > Servers** shows for every VPS whether it runs what is saved,
problems first, and which presets are not the default. Open one VPS there, or
**Configuration** on its own page, for the preset of each behavior and for
**Compare with the server**, which asks the VPS what it really runs. A preset
under **Configuration > Presets** lists the servers that use it.

```sh
cargo run -p vpsctl -- config-sources --client-id edge-01
cargo run -p vpsctl -- config-render --client-id edge-01 --format toml
```

Keep these states distinct:

- **Desired selection** is the stored override, or the absence of one.
- **Effective configuration** is the composed configuration after inheritance.
- **Applied state** is reported by `runtime_sync`; a saved selection must not be
  presented as applied until the agent acknowledges the matching configuration.

Readiness may remain `unverified` when the agent has not supplied evidence for
a selected path or executable. That is explicit uncertainty, not a silent
fallback.

## Assign A Preset To One VPS

List the available process-inventory presets:

```sh
cargo run -p vpsctl -- config-presets --behavior process_inventory
```

Choose the ID of an existing non-default System or Custom preset. Preview the
change for one VPS before applying it:

```sh
assignment_preview="$(
  cargo run -p vpsctl -- config-source-set \
    --behavior process_inventory \
    --preset-id <preset_uuid> \
    --clients edge-01
)"
printf '%s\n' "$assignment_preview" | jq .
assignment_preview_hash="$(jq -er '.preview_hash' <<<"$assignment_preview")"
```

After checking every target and before/after value, repeat the same target and
preset arguments with local privilege material, the reviewed hash, and
confirmation:

```sh
export VPSMAN_SUPER_PASSWORD='<local-super-password>'
source ./path/to/secrets/operator-privilege.env

cargo run -p vpsctl -- config-source-set \
  --behavior process_inventory \
  --preset-id <preset_uuid> \
  --clients edge-01 \
  --preview-hash "$assignment_preview_hash" \
  --confirmed
```

The confirmed command rechecks the reviewed hash and stops before privilege
signing if the preset, current assignments, or resolved target set changed.

For a multi-VPS change, `--clients`, `--tags`, and `--selector` can
contribute to one target set. Selectors are resolved for that operation; they
are not stored as live assignment rules. Later tag changes do not silently
change which VPSs have an override.

## Return To Normal Inheritance

Preview and then confirm the reset:

```sh
reset_preview="$(
  cargo run -p vpsctl -- config-source-reset \
    --behavior process_inventory \
    --clients edge-01
)"
printf '%s\n' "$reset_preview" | jq .
reset_preview_hash="$(jq -er '.preview_hash' <<<"$reset_preview")"

cargo run -p vpsctl -- config-source-reset \
  --behavior process_inventory \
  --clients edge-01 \
  --preview-hash "$reset_preview_hash" \
  --confirmed
```

The effective source should then report `system_default`, not a fabricated
assignment to a system preset row.

For OSPF, resetting to the default intentionally returns that VPS to
`unconfigured`. A tunnel plan can still provide an explicit endpoint override;
otherwise OSPF status or apply dispatch is rejected rather than silently
choosing a command.

## Advanced Preset Customization

Most daily work only selects an existing preset. When no shipped choice fits,
**Configuration > Presets > New preset** has a form for every behavior. The
headless equivalent accepts the complete definition as JSON:

```sh
cargo run -p vpsctl -- config-preset-create \
  --behavior process_inventory \
  --name host-mounted-processes \
  --description "Read processes from a custom host procfs mount" \
  --definition-json '{"source":"linux_procfs","proc_root":"/srv/host/proc"}'
```

An OSPF updater preset uses the same bounded status/update contract as a
per-plan routing-cost override:

```sh
cargo run -p vpsctl -- config-preset-create \
  --behavior ospf_update_command \
  --name frr-ospf-updater \
  --description "Use the operator-owned FRR helper" \
  --definition-json '{"contract_version":2,"status_command":{"argv":["/opt/operator/frr-ospf-cost","status","--plan-id","{plan_id}","--interface","{interface}","--side","{endpoint_side}"],"max_timeout_secs":10,"max_output_bytes":16384},"update_command":{"argv":["/opt/operator/frr-ospf-cost","apply","--plan-id","{plan_id}","--interface","{interface}","--side","{endpoint_side}","--cost","{desired_cost}"],"max_timeout_secs":10,"max_output_bytes":16384}}'
```

The agent invokes each array as exact argv with closed stdin. Status must print
one decimal cost from 1 through 65535. Update succeeds only with exit code zero;
its bounded stdout becomes the job message, and the agent runs status again to
verify the requested cost.

Assign that preset with the same preview-and-confirm flow shown above. One
reviewed assignment may target many VPSs; no live selector rule is created.

Built-in presets cannot be edited or deleted. Clone one when customization is
needed (**Duplicate** in the console):

```sh
cargo run -p vpsctl -- config-preset-clone \
  --preset-id <system_or_custom_preset_uuid> \
  --name host-mounted-processes-lab
```

Preview a complete candidate definition:

```sh
preset_preview="$(
  cargo run -p vpsctl -- config-preset-preview \
    --preset-id <custom_preset_uuid> \
    --definition-json '{"source":"linux_procfs","proc_root":"/srv/proc"}'
)"
printf '%s\n' "$preset_preview" | jq .
preset_preview_hash="$(jq -er '.preview_hash' <<<"$preset_preview")"

cargo run -p vpsctl -- config-preset-update \
  --preset-id <custom_preset_uuid> \
  --definition-json '{"source":"linux_procfs","proc_root":"/srv/proc"}' \
  --preview-hash "$preset_preview_hash" \
  --confirmed
```

The preview lists changed keys and every VPS whose effective configuration
would change. Update rechecks that exact preview and rejects stale hashes rather
than silently including newly affected VPSs.

Delete is intentionally limited to unused custom presets:

```sh
cargo run -p vpsctl -- config-preset-delete \
  --preset-id <unused_custom_preset_uuid> \
  --confirmed
```

## Operator Rules

- Prefer the default until a real host difference requires an override.
- Use a shared preset for genuinely identical settings; do not create a
  one-name wrapper around a default.
- Review affected VPSs before updating a reused preset.
- Reset overrides that are no longer necessary.
- Treat runtime sync and readiness evidence as the truth about apply state; do
  not infer success merely because the desired selection was saved.
