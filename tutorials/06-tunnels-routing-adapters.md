# Tutorial 06: Tunnels, Topology, And Routing Adapters

vpsman manages only saved tunnel declarations. It does not discover or import
unmanaged tunnels, silently choose a runtime owner, or install host networking
software. An operator selects one runtime ownership mode for each plan:

| Ownership mode, and **Who runs it** in the console | What vpsman manages | What remains externally owned | Disable or delete |
| --- | --- | --- | --- |
| **Agent builtin**: vpsman | The vpsman agent's kind-specific built-in driver creates, configures, observes, and removes the exact declared endpoint. | The operator installs the required host tools or kernel support. OSPF and other routing daemons remain separate. | The agent removes only the interface, process, credentials, routes, and shaping state owned by that plan and driver. |
| **External observed**: Someone else, watch only | The agent reads the exact declared interface for status, counters, probes, and tests. | Another system owns all configuration, credentials, processes, routes, and cleanup. | vpsman stops observing; it never mutates the tunnel. |
| **Custom adapter**: My own script | The agent invokes the selected operator-supplied lifecycle commands as bounded argv and records their results. | The adapter owns its implementation, credentials, process, routes, and daemon state. | vpsman invokes only the bound stop or cleanup command and never deletes the adapter executable. |

**Agent builtin** is an ownership boundary, not another name for iproute2. GRE,
GRE6, IPIP, SIT, and FOU use the built-in iproute2 driver. WireGuard and OpenVPN fit
the same ownership mode when their kind-specific driver and endpoint
prerequisites are available. Missing prerequisites remain an explicit failed or
degraded state; vpsman never falls back to either non-builtin mode.

OSPF cost control is separate and off by default. Each endpoint normally uses
that VPS's effective `ospf_update_command` Configuration preset. A tunnel
plan may optionally select a routing-cost adapter definition as an endpoint
override. The plan override takes precedence; an invalid override is reported
and never bypassed with a preset fallback. vpsman never installs, edits, or
removes the command or routing stack it controls.

## Console Workflow

**Network > Tunnels** lists every saved tunnel, those with a problem first. Each
row says how the tunnel is, which servers it connects, its latency, loss and
speed with their averages, and its routing cost; a wide screen adds the speed
right now, the addresses and the MTU. The buttons in the row test, edit and turn
the tunnel on or off. Select several to turn them on or off, or to clear their
results. **Clear all results** discards retained observations, also from earlier
addresses or interfaces, without changing a tunnel; automatic monitoring
resumes, and later tests add new results normally. The filters above the list
count what needs you: **Problems**, **Not confirmed**, and **New cost** for
suggested costs that wait for your approval. **Network > Test results** lists the
stored tests of all tunnels: those run by hand, failed ones, or all.

**New tunnel** asks for the two VPSs first and suggests a name, an interface, the
outer addresses, free tunnel addresses and, for WireGuard, OpenVPN and FOU, a
free port; whatever you type stays as it is, also while you look at another type.
The settings stand on the page. Only **More addresses** and **Commands and
routes**, which few tunnels need, start folded. Fold a part you never need, and
this browser keeps it folded. **Who runs it** selects the ownership mode, and **Routing cost**
turns OSPF on, with the resulting cost shown beside its settings. Before anything
is sent, a review names both servers and every setting.

A tunnel's own page shows for each end whether the settings arrived, the
interface is up and pings get through, what is wrong and what to do about it. It
holds latency, loss and speed over time, a ping, a check and a speed test with
their options, the newest tests and failures, the routing cost and how it is
worked out, and all settings. **Edit** and **Turn off** are buttons; replacing
keys, exporting and deleting are in the menu beside them. Editing keeps the
identity of the tunnel, also when it gets another name. If someone else changed
it in the meantime, saving is refused and your draft stays.

Your own commands live under **Network > Adapters**, or are written with **New
adapter** in the form that needs them. Reusable VPS-level OSPF commands live
under **Configuration > Presets** as `ospf_update_command` presets. No OSPF
implementation is built in.

**Network > Map** draws the tunnels that are on, with their reported cost, and
opens the same details beside it. Search and filter are the same as on the list,
so the problems you looked at there are the ones you see here. Drag the servers
where you want them; this browser keeps the arrangement until you choose **Put
them back**. VPSs without such a tunnel remain in **Servers** rather than
appearing as inferred or disconnected nodes.

## Desired-State Convergence

The control plane sends the complete explicit enabled-plan set after create,
update, enable, disable, retirement, and agent reconnect. The agent reconciles
only those declarations and their previous exact snapshots. It never scans the
host to decide what belongs to vpsman.

Deleting a tunnel retires its plan. It removes its declaration from
control-plane desired state immediately, whether the plan is currently enabled
or disabled. Both endpoints receive the complete desired state without that
plan. Agent builtin removes only the old state owned by its kind-specific
driver; the Custom adapter mode runs only its bound stop/cleanup command;
External observed stops observation without mutating the external tunnel. If an
endpoint is offline or managed cleanup fails, the retirement remains committed
and runtime convergence remains visible in Jobs and **Configuration > Servers**.
The agent reconciles the current plan-free desired state on reconnect; an
omitted plan is not reported as converged until its declared cleanup succeeds.

## Outer Address Semantics (NAT-Safe)

Each endpoint has its own remote destination and optional local source. These
are command arguments for the VPS on that side, not two names for one address:

| Command runs on | Required remote destination | Optional local source |
| --- | --- | --- |
| Left VPS | `left_remote_underlay`: peer address reachable from the left VPS | `left_local_underlay`: address bindable on the left VPS |
| Right VPS | `right_remote_underlay`: peer address reachable from the right VPS | `right_local_underlay`: address bindable on the right VPS |

For example, suppose the left VPS has private address `10.0.0.10` behind public
address `198.51.100.10`, and the right VPS has private address `10.0.1.20`
behind public address `203.0.113.20`. The exact declaration is:

```text
left:  source 10.0.0.10 -> destination 203.0.113.20
right: source 10.0.1.20 -> destination 198.51.100.10
```

The public/NAT destination does not need to exist on the peer's interface, and
neither public address is copied into a local-source field. vpsman never derives
one side from the other. A built-in driver either binds the declared local
source when that tunnel kind supports it or rejects the unsupported
combination; it never invents policy routing. A custom adapter receives an
empty `{local_underlay}` placeholder when no source was declared. Each
non-empty local source must use the same address family as that endpoint's
remote destination.

## Address Allocation

Allocation pools are optional. Configure persistent pools in **Settings >
Control plane**, pass a pool to `tunnel-allocate`, or enter endpoint addresses
manually. Pools must not overlap real networks.

```sh
cargo run -p vpsctl -- tunnel-allocate \
  --ipv4-pool-cidr 10.255.0.0/16 \
  --ipv6-pool-cidr fd80::/80 \
  --reserved-addresses 10.255.0.0,fd80:: \
  --include-ipv4 \
  --include-ipv6
```

The allocation call has no planning or runtime side effects. A saved plan must
contain an explicit IPv4 pair, IPv6 pair, or both. Each pair must contain two
different addresses in the declared prefix. Saved plans cannot reuse an overlay
address, reuse the same interface name on a VPS, or claim the same Agent builtin
listener transport and port on one VPS. The API rejects these conflicts on both
create and edit before runtime config is queued. Disabled saved plans retain
their claims; TCP and UDP may use the same numeric port.

## Agent builtin inputs and prerequisites

The selected tunnel kind determines the driver and its small additional input
set. GRE, GRE6, IPIP, SIT, FOU, WireGuard, and OpenVPN have built-in
implementations. Selecting one never reclassifies an existing External observed
or Custom adapter plan. Driver availability is endpoint evidence, not permission
to install packages or change firewall policy:

| Kind | Additional plan inputs | Endpoint prerequisites and ownership |
| --- | --- | --- |
| GRE, GRE6, IPIP, SIT, FOU | Existing underlay addresses; FOU additionally selects GRE, GRE6, IPIP, or SIT encapsulation and local/peer UDP ports. | Configured `ip` and `tc` commands, Linux support for the selected kind, and root execution under the default mutation gate. The agent owns the declared link, addresses, MTU, routes, and shaping. |
| WireGuard | Fixed VPS (`left`, `right`, or `both`, default `both`); left and right UDP listen ports (default `51820`); left and right persistent-keepalive seconds (`25` recommended, `0` disables it). | Configured `ip` and `wg` commands, kernel WireGuard support, and root execution. In a one-sided mode the roaming VPS receives the fixed VPS destination and should initiate traffic; the fixed VPS omits the roaming destination and learns it from authenticated WireGuard traffic. The enabled IPv4/IPv6 families use a full-family peer ACL so static and OSPF-learned routes can traverse the point-to-point link; this does not install a default route. WireGuard has no TCP mode or direct local-source bind setting. |
| OpenVPN | Transport (`UDP` or `TCP`), listener side (`left` or `right`), and listener port (default `1194`). | Configured `openvpn` 2.4 or newer (verified with 2.4–2.6), `/dev/net/tun`, and root execution under the default mutation gate. The agent selects the installed version's supported cipher directive. The listener is the TLS server; the other endpoint is the TLS client, including complementary `tcp-server`/`tcp-client` roles for TCP. |

The common plan fields continue to supply interface name, endpoint VPSs,
independent NAT-safe remote destinations, inner IPv4/IPv6 pairs, endpoint MTUs,
routes, bandwidth, shaping, and optional OSPF control. A WireGuard or OpenVPN
driver must report a missing command, kernel feature, TUN device, privilege, or
credential as explicit endpoint evidence. It must not reinterpret the plan or
run a custom adapter. Local runtime convergence and peer reachability remain
separate: use the existing probe and observation evidence for connectivity.

### Managed link-local addresses

**Stable IPv6 link-local address** applies to each Agent
builtin endpoint independently of its primary or additional IPv4/IPv6 addresses.
With the option on, the agent suppresses native automatic link-local generation
and maintains one stable plan/endpoint link-local address plus explicitly
configured link-local addresses. Removing the last configured IPv6 address does
not deactivate management.

Turning the option off retains the existing behavior: remove only obsolete
agent-owned addresses, preserve explicit addresses, and restore the recorded
native generation mode. External observed and Custom adapter ownership are
unchanged. The option does not change transport-family support or enable IPv6
that has been disabled in the host kernel.

Upgrade endpoint agents to v0.5.20 for this behavior. Runtime configurations
whose behavior changed require protocol 8; unchanged configurations keep their
existing protocol requirements. No database migration or plan rewrite is needed.

### GRE6 underlay

Choose **GRE6** (`--kind gre6`) for GRE over IPv6. Both IPv4 and IPv6 inner
addresses, managed link-local addresses and OSPF use the existing workflow.
Each endpoint needs an explicit local IPv6 address assigned to that VPS and
a reachable remote IPv6 address. Blank, unspecified, multicast and link-local
underlays are rejected: Linux cannot transmit with an unspecified GRE6 source,
and these plans do not declare a physical device for scoped underlays.

The agent creates Linux `ip6gre` interfaces with hop limit 255 and the default
encapsulation limit 4. The editable MTU suggestion is 1448 for a 1500-byte
underlay, accounting for 40 bytes of IPv6, 4 bytes of GRE and the 8-byte
encapsulation-limit option. Existing GRE continues to use IPv4 and MTU 1476.
Both endpoint agents must support command protocol 11. Linux `ip6_gre` support
is required; GRE6 over FOU additionally requires `fou6` support loaded on both
VPSs. Kernel modules remain an operator prerequisite, as with other drivers.

### FOU encapsulated tunnel type

FOU transports a selected tunnel protocol over UDP. Choose **GRE** (the default),
**GRE6**, **IPIP**, or **SIT** under **Packs**. The agent uses the same selection
for its native link type and the receive port's IP protocol; protocol numbers are
not a separate editable input.

| Packs | Derived IP protocol | Inner address families | Suggested MTU |
| --- | ---: | --- | ---: |
| GRE | 47 | IPv4 and IPv6 | 1468 |
| GRE6 | 47 | IPv4 and IPv6 | 1440 |
| IPIP | 4 | IPv4 only | 1472 |
| SIT | 41 | IPv6 only | 1472 |

These MTU suggestions assume a 1500-byte underlay and account for UDP and the
tunnel headers. GRE6 uses IPv6 and its default encapsulation-limit option; the
other types use IPv4. Both endpoint MTUs remain editable. Changing the type
updates only still-derived suggestions; explicit MTUs and addresses are not
silently rewritten. Unsupported primary or additional address families are
rejected. GRE6 follows the explicit IPv6 underlay requirements above. Its UDP
listener is IPv6-only and outgoing UDPv6 checksums are enabled. Existing IPv4
FOU listener and checksum behavior is unchanged. FOU listener reuse requires
iproute2 with JSON support for `ip -j fou show`; older versions that return
plain text cannot provide the required ownership evidence.

The declaration stores `runtime_control.fou.tunnel_kind` as `gre`, `gre6`,
`ipip`, or `sit`. CLI and VTY use `--fou-tunnel-kind gre|gre6|ipip|sit`, with
optional `--fou-port` and `--fou-peer-port`. The old `--fou-ipproto` flag and
JSON `ipproto` input are rejected rather than interpreted as a different tunnel
type. The hook placeholder `{fou_ipproto}` remains available as the derived
value. Changing the type or UDP path invalidates old reachability evidence and
uses the existing runtime identity/reconciliation lifecycle. It does not reuse a
native link or listener whose type or receive protocol does not match.

FOU commands and runtime configurations require agents advertising command
protocol **7** or newer, even when GRE defaults are omitted from the
declaration. FOU GRE6 requires protocol 11. Update both endpoint agents before
enabling a FOU plan. Unrelated tunnel kinds retain their existing protocol
requirements.

### Built-in credentials

The control plane generates both endpoint identities for Agent builtin
WireGuard and OpenVPN plans and stores them separately from the reviewed plan
declaration. Each endpoint runtime config receives its own private identity and
only the peer's public key or endpoint-specific issuer certificate. OpenVPN
2.4–2.6 therefore use the same exact peer trust even though their supported
cipher directive names differ. The console shows only public keys or
certificate fingerprints and credential generation. Audit and command output
omit private material.

**Export as JSON** returns the reviewed tunnel declaration without credentials.
Control plane backups retain the persistent database state needed for service
recovery. **Replace keys** replaces both endpoint identities at one reviewed
plan revision. An enabled plan then queues both endpoint runtime syncs; a
disabled plan receives the new identities when next enabled. Ordinary bandwidth,
MTU, route, or shaping edits keep the current credential generation.

```sh
cargo run -p vpsctl -- tunnel-plan-rotate-credentials \
  --plan-id <plan_uuid> \
  --expected-revision <reviewed_revision> \
  --confirmed
```

## Workflow 1: Agent builtin

Use this when the selected kind has a built-in driver and both endpoints meet
that driver's prerequisites. This iproute2 example uses GRE. OSPF remains off
unless `--ospf` is supplied.

```sh
cargo run -p vpsctl -- tunnel-plan \
  --name edge-a-edge-b \
  --interface-name gre42 \
  --kind gre \
  --runtime-manager builtin \
  --left-client-id edge-a \
  --right-client-id edge-b \
  --left-remote-underlay 203.0.113.20 \
  --left-local-underlay 10.0.0.10 \
  --right-remote-underlay 198.51.100.10 \
  --right-local-underlay 10.0.1.20 \
  --left-tunnel-ipv4-cidr 10.255.0.0/31 \
  --right-tunnel-ipv4-cidr 10.255.0.1/31 \
  --bandwidth-mbps 1000 \
  --save \
  --enabled \
  --confirmed
```

Enabling pushes the exact declaration to both agents. Disabling removes only
the tunnel state owned by this plan and stops its telemetry and future OSPF
control. It does not revert the current cost in an operator-owned routing
daemon; use that daemon's own workflow when a cost rollback is required:

```sh
cargo run -p vpsctl -- tunnel-plan-disable \
  --plan-id <plan_uuid> \
  --expected-revision <revision> \
  --confirmed

cargo run -p vpsctl -- tunnel-plan-enable \
  --plan-id <plan_uuid> \
  --expected-revision <current_revision> \
  --confirmed
```

Deletion is a separate retirement step, not another spelling of disable. It is
accepted for an enabled or disabled plan at the exact reviewed revision.
Retirement commits immediately, records whether the plan was active in audit
metadata, queues the complete plan-free desired state for both endpoints, and
releases the plan name, per-VPS interface reservation, and endpoint addresses
and local listener reservations for reuse:

```sh
cargo run -p vpsctl -- tunnel-plan-delete \
  --plan-id <plan_uuid> \
  --expected-revision <reviewed_plan_revision> \
  --confirmed
```

**Delete tunnel** in the console does the same in either state and says first
what happens on both servers and to the routing cost. Deletion does not wait for
an endpoint response. If a local mutation gate or insufficient privilege blocks
managed cleanup, the agent retains the old plan snapshot and reports the failed
removal job; the plan remains retired, and the endpoint retries against current
desired state on its next reconnect or authoritative sync. Do not treat runtime
removal as converged until both endpoint sync jobs succeed.

Changing an immutable runtime identity, such as interface, kind, endpoint VPS,
or endpoint address, removes the old declared state before reconciling the new
state. GRE, GRE6, IPIP, SIT, and FOU underlay changes are also identity changes.
WireGuard applies underlay, listener, roaming, keepalive, and MTU edits to its
existing interface; OpenVPN restarts only its owned process when an underlay or
runtime setting changes. Routes and stale interfaces remain explicit: the
agent never guesses what else is safe to delete. Agent-owned route and
stale-interface fields are accepted only in Agent builtin mode.

## Workflow 2: External observed

Use this when another system owns the tunnel process and configuration, but
vpsman should show the exact interface in topology, telemetry, probes, and
speed tests.

```sh
cargo run -p vpsctl -- tunnel-plan \
  --name edge-a-edge-b-openvpn \
  --interface-name ovpn42 \
  --kind openvpn \
  --runtime-manager external_observed \
  --left-client-id edge-a \
  --right-client-id edge-b \
  --left-remote-underlay 203.0.113.20 \
  --left-local-underlay 10.0.0.10 \
  --right-remote-underlay 198.51.100.10 \
  --right-local-underlay 10.0.1.20 \
  --left-tunnel-ipv4-cidr 10.255.10.0/31 \
  --right-tunnel-ipv4-cidr 10.255.10.1/31 \
  --bandwidth-mbps 750 \
  --save \
  --enabled \
  --confirmed
```

The agent checks only `ovpn42`. It does not scan for other tunnel-like
interfaces and cannot promote an interface into management. Disabling or
retiring the declaration stops observation; it does not stop or delete the
externally owned tunnel.
Mutation controls, traffic shaping, FOU options, and agent-owned route cleanup
are rejected in this mode. Observation works without enabling network mutation.

## Workflow 3: Custom adapter

Use a custom adapter when vpsman should start, stop, clean up, or check an
operator-owned tunnel implementation. The executable must already exist on the
endpoint. vpsman invokes direct argv without a shell.

Under **Network > Adapters**, choose **New adapter > Runs a tunnel** and enter
each command as one argument per line. The form produces the following contract,
which is also visible under **Technical details**:

```json
{
  "manager": "custom_adapter",
  "contract_version": 1,
  "startup_command": {
    "argv": ["/opt/operator/tunnel-adapter", "start", "--interface", "{interface}", "--kind", "{kind}", "--local-underlay", "{local_underlay}", "--remote-underlay", "{remote_underlay}", "--local-address", "{local_address}", "--remote-address", "{remote_address}", "--prefix-len", "{prefix_len}"],
    "max_timeout_secs": 20,
    "max_output_bytes": 16384
  },
  "cleanup_command": {
    "argv": ["/opt/operator/tunnel-adapter", "cleanup", "--interface", "{interface}"],
    "max_timeout_secs": 20,
    "max_output_bytes": 16384
  },
  "status_command": {
    "argv": ["/opt/operator/tunnel-adapter", "status", "--interface", "{interface}"],
    "max_timeout_secs": 10,
    "max_output_bytes": 16384
  }
}
```

Runtime definitions require `status_command`, one of `startup_command` or
`restart_command`, and one of `stop_command` or `cleanup_command`. Optional
commands are `traffic_limit_command`, `stop_command`, `cleanup_command`, and
`restart_command`.

Supported argv placeholders include:

```text
{interface} {plan} {kind}
{local_client_id} {peer_client_id}
{local_underlay} {remote_underlay}
{local_address} {remote_address} {prefix_len}
{local_ipv4} {remote_ipv4} {prefix_len_ipv4}
{local_ipv6} {remote_ipv6} {prefix_len_ipv6}
{fou_port} {fou_peer_port} {fou_ipproto}
{ingress_kbps} {egress_kbps} {burst_kb}
```

`{remote_underlay}` is always the exact destination declared for the endpoint
where the command runs. `{local_underlay}` is that endpoint's optional local
source and expands to an empty argument when no source was declared. Adapter
scripts must not infer either value from the peer or host inventory.

The status command succeeds with exit code `0`. Output is retained only as
bounded command evidence; it is not parsed to discover or infer another
tunnel. A random script can implement the contract if it accepts the declared
argv, is idempotent, stays within the configured timeout/output bounds, and
returns truthful exit status.

Bind the definition explicitly to both endpoints:

```sh
cargo run -p vpsctl -- tunnel-plan \
  --name edge-a-edge-b-wireguard \
  --interface-name wg42 \
  --kind wireguard \
  --runtime-manager custom_adapter \
  --left-runtime-adapter-definition-id <runtime_definition_uuid> \
  --right-runtime-adapter-definition-id <runtime_definition_uuid> \
  --left-client-id edge-a \
  --right-client-id edge-b \
  --left-remote-underlay 203.0.113.20 \
  --left-local-underlay 10.0.0.10 \
  --right-remote-underlay 198.51.100.10 \
  --right-local-underlay 10.0.1.20 \
  --left-tunnel-ipv4-cidr 10.255.20.0/31 \
  --right-tunnel-ipv4-cidr 10.255.20.1/31 \
  --bandwidth-mbps 1500 \
  --save \
  --enabled \
  --confirmed
```

Open **Network > Adapters** and choose a name to check what depends on it.
Each line identifies a bound end and its peer. The peer only changes when
it has its own binding to the same adapter. A referenced definition cannot
be deleted. **Edit commands** shows the current impact and lets you compare
the arguments and limits before you save.

* An active tunnel may be interrupted while its server cleans up with
  the previous commands and starts again with the new ones. A disabled
  tunnel stays off. Disabling runs its declared stop or cleanup command
  and ends telemetry.
* Changed forwarding commands can also affect a former binding which
  still needs cleanup. The review identifies that work separately.
* Changing the routing adapter clears cost and verification evidence
  for the active ends that use it. It does not send a new cost. Run a
  check to get current evidence.

Saving records the desired settings. Use **Check application** for the
revision, the linked job when available, and the server's confirmation.
If a later save overtakes this one, check the current settings for that
server. The executable itself must be installed on each server. vpsman
never deletes it. A custom adapter owns its routes and daemon state.
Agent builtin route and cleanup fields are rejected for this mode.

## Optional OSPF Cost Control

Routing cost uses a second command contract, independent of tunnel ownership.
For the normal reusable path, open **Configuration > Presets**, create an **OSPF
cost** preset, and use it on the applicable VPSs. When one tunnel needs
different commands, create an adapter that **Sets a routing cost** and choose it
for that end under **Routing cost** in the tunnel. Both use the same contract:

```json
{
  "contract_version": 2,
  "status_command": {
    "argv": ["/opt/operator/routing-cost", "status", "--plan-id", "{plan_id}", "--interface", "{interface}", "--side", "{endpoint_side}"],
    "max_timeout_secs": 10,
    "max_output_bytes": 16384
  },
  "update_command": {
    "argv": ["/opt/operator/routing-cost", "apply", "--plan-id", "{plan_id}", "--interface", "{interface}", "--side", "{endpoint_side}", "--cost", "{desired_cost}"],
    "max_timeout_secs": 10,
    "max_output_bytes": 16384
  }
}
```

vpsman invokes each command as exact argv, without a shell, and closes stdin.
The routing commands can use the runtime endpoint placeholders plus:

```text
{plan_id} {endpoint_side} {expected_current_cost} {desired_cost}
```

Use `{plan_id}`, `{interface}`, and `{endpoint_side}` so one reusable helper can
locate the exact tunnel endpoint. The update command receives the requested
cost through `{desired_cost}`. `{expected_current_cost}` is also available when
the helper wants the reviewed previous value, although the agent independently
checks it before invoking update.

Status must exit zero and print exactly one decimal cost from 1 through 65535.
Update success or failure is its exit code; bounded stdout is retained as the
operator-facing result message. The agent reads status before update, rejects a
stale reviewed cost, then reads status again and accepts the job only when it
equals `{desired_cost}`. When no cost has been recorded yet, that first status
read establishes the baseline instead of inventing one. A changed current cost,
adapter-definition hash, recommendation, or endpoint snapshot rejects stale
confirmation.

In **Speed and limits**, **Follow recent speed tests** lets recent measurements
lower the bandwidth used to calculate costs. The configured bandwidth remains
the upper bound. This setting does not shape traffic. In both CLI and VTY use
`tunnel-plan --dynamic-bandwidth` with the other plan fields. Each plan save
is a full declaration. Omit the flag to use the configured speed even when
recent measurements are available.

New OSPF plans default to Automatic control. Existing saved plans retain their
explicit mode during migration; Reviewed (**Ask me first** in the console)
remains available when cost changes should require manual approval. The
following example explicitly chooses Reviewed after each endpoint resolves a
configured updater from its effective `ospf_update_command` preset or explicit
per-plan override:

First read the plan UUID and current declaration revision with `tunnel-plans`.
The console carries these fields automatically. CLI/VTY updates name
the exact plan and revision explicitly:

```sh
cargo run -p vpsctl -- tunnel-plan \
  --name edge-a-edge-b \
  --interface-name gre42 \
  --kind gre \
  --left-client-id edge-a \
  --right-client-id edge-b \
  --left-remote-underlay 203.0.113.20 \
  --left-local-underlay 10.0.0.10 \
  --right-remote-underlay 198.51.100.10 \
  --right-local-underlay 10.0.1.20 \
  --left-tunnel-ipv4-cidr 10.255.0.0/31 \
  --right-tunnel-ipv4-cidr 10.255.0.1/31 \
  --bandwidth-mbps 1000 \
  --ospf \
  --ospf-mode reviewed \
  --ospf-latency-ms 20 \
  --save \
  --update-plan-id <plan_uuid> \
  --expected-revision <revision> \
  --enabled \
  --confirmed
```

To override only one endpoint for this plan, add its optional flag:

```text
--left-routing-adapter-definition-id <left_definition_uuid>
```

The other endpoint still uses its effective VPS Configuration preset. An
explicit override always wins; if it is missing or invalid, vpsman rejects the
operation instead of falling back.

Check both resolved endpoint updaters, then fetch the current frozen
recommendation:

```sh
cargo run -p vpsctl -- tunnel-ospf-status-refresh --plan-id <plan_uuid>
cargo run -p vpsctl -- network-ospf-update-plans --limit 50
```

Apply only fields from that current update-plan record:

```sh
source ./path/to/secrets/operator-privilege.env
export VPSMAN_SUPER_PASSWORD='<local-super-password>'

cargo run -p vpsctl -- tunnel-ospf-cost-update \
  --plan-id <plan_uuid> \
  --plan-revision <plan_revision> \
  --recommendation-id <recommendation_id> \
  --left-current-ospf-cost <left_cost> \
  --right-current-ospf-cost <right_cost> \
  --left-desired-ospf-cost <left_recommended_ospf_cost> \
  --right-desired-ospf-cost <right_recommended_ospf_cost> \
  --left-adapter-definition-hash <left_sha256> \
  --right-adapter-definition-hash <right_sha256> \
  --confirmed
```

Automatic is the default when OSPF is enabled; `--ospf-mode automatic` makes
that choice explicit. The server controller, not an agent-local loop, refreshes
unverified or stale adapters, retries failed checks after five minutes,
refreshes verified costs every ten minutes, and applies only after the
configured minimum delta and consecutive healthy-probe count pass in the recent
ten-minute evidence window. The delta is the larger of the two endpoint changes,
each compared with its own target. An off-grid reported cost may be normalized
even below the minimum delta; for example, 49 to 45 with step 5 and minimum
delta 5. A cost at a configured minimum or maximum is a valid boundary, even
when it is off-grid. All approval, adapter, health, and freshness gates still
apply. A degraded sample resets the healthy streak; it does not block the plan
forever. The agent still executes only explicit server-issued status/apply jobs
with bound adapter-definition snapshots. Those internal routing jobs cannot be
submitted as ordinary public operator mutations; operator-reviewed jobs retain
the approving operator's authority.

## Cost Model

Bandwidth is an operator-entered integer from 10 through 10000 Mbps. It is not
limited to presets. The default policy computes:

```text
raw = latency_ms * latency_weight
    + packet_loss_ratio * loss_weight
    + bandwidth_weight * sqrt(100 / bandwidth_mbps)

base = clamp(round(raw * preference_bias / preference), min_cost, max_cost)

left_adjusted = (base + left_cost_offset) * left_cost_multiplier
right_adjusted = (base + right_cost_offset) * right_cost_multiplier
left_cost = clamp(floor(left_adjusted / cost_floor) * cost_floor, min_cost, max_cost)
right_cost = clamp(floor(right_adjusted / cost_floor) * cost_floor, min_cost, max_cost)
```

Measured throughput can lower effective bandwidth to the observed value but
never raises it above configured bandwidth. Higher preference lowers cost;
lower preference raises it. That dynamic calculation is unchanged; directional
adjustments operate on its rounded, bounded base.

Each offset defaults to 0 and accepts finite signed numbers. Each multiplier
defaults to 1 and must be finite and positive. Addition precedes multiplication,
then the result is rounded down to a multiple of the shared step (`cost_floor`,
**Steps of** in the console, default 5, integer 1 through 65535). Thus 49
becomes 45, while 50 and 54 both become 50. Minimum and maximum bounds are
applied last, so a boundary may be off-grid. Neutral offsets/multipliers and
step 1 reproduce the previous costs. For base 49, left +28 then ×1.49 and step 5
produces 110; a neutral right endpoint produces 45.

In the console, **Routing cost** has **Add** and **Multiply by** once for each
direction, named by its two servers, and **Starts at** shows both resulting costs. The
settings of a tunnel remain separate from the costs its ends report: the list,
the map and **Routing cost** on the tunnel's page show reported values, with the
calculation under **How it is worked out**.

The CLI and VTY expose the same settings:

```text
--ospf-cost-floor 5
--ospf-left-cost-offset -18 --ospf-left-cost-multiplier 0.5
--ospf-right-cost-offset 28 --ospf-right-cost-multiplier 1.49
```

Left settings affect the cost of leaving the left VPS across this tunnel; right
settings affect the reverse direction. To make a VPS expensive as an outgoing
backup, raise its multiplier on each applicable tunnel, using its left or right
position in that plan. Leave the opposite endpoint neutral to preserve the
reverse direction's adjustment. This is a per-tunnel policy, not a VPS-wide
switch, and it does not guarantee that traffic never uses that VPS.

Flooring makes nearby link costs equal but does not itself enable ECMP. Equal
complete route costs and appropriate routing-daemon/kernel export settings are
also required. vpsman does not change those daemon settings for this feature.

Reviewed apply commands require both `--left-desired-ospf-cost` and
`--right-desired-ospf-cost`, even when the values match. The old scalar
`--desired-ospf-cost` is rejected rather than guessing one side's intent.
Recommendations and approvals bind both targets; each endpoint is verified
against its own value. Apply still operates on both endpoints, so an unchanged
side may run its adapter with its existing target.

On upgrade, the normal server migration backfills neutral modifiers and step 5
into existing OSPF-configured plans, including disabled plans. Other policies,
saved control modes, preferences, health settings, and reported costs remain
unchanged; nonmultiple recommendations intentionally adopt the new floor.
Reviewed plans still need approval, and Automatic plans still need their usual
health gates. Accepted pre-upgrade jobs retain their original shared target on
both sides; old edit/approval snapshots must be refreshed after the plan
revision changes. Update server, frontend, CLI, and agents together: plan
identity includes the new configuration even though the endpoint adapter command
protocol is unchanged.

## Status, Probe, And Speed Evidence

Target an exact registry plan for direct CLI tests. Read-only status works for
enabled and disabled plans so cleanup can be verified after disable. Probe and
speed tests require an enabled plan. The CLI fetches the current declaration,
and the API rejects stale snapshots:

```sh
cargo run -p vpsctl -- tunnel-status \
  --plan-id <plan_uuid> \
  --side left

cargo run -p vpsctl -- tunnel-probe \
  --plan-id <plan_uuid> \
  --side left \
  --count 3 \
  --interval-ms 500

cargo run -p vpsctl -- tunnel-speed-test \
  --plan-id <plan_uuid> \
  --server-side left \
  --duration-secs 3 \
  --max-bytes 16777216 \
  --rate-limit-kbps 100000 \
  --confirmed
```

The API resolves a bound runtime adapter snapshot for Custom adapter status
jobs before dispatch. Status, probe, and speed evidence is bound from the
authorized job's plan UUID and frozen declaration, never inferred from result
labels. Reusing a name or interface cannot carry evidence into another plan.

Runtime reconciliation and reachability are deliberately separate. Runtime
state reports whether the exact declared interface and lifecycle command
converged. Reachability reports only the result of the configured probe; a
failed or blocked ICMP probe is `probe_failed` and is not proof that the tunnel
is disconnected. A saved enabled plan can therefore remain visible while an
endpoint sync is failed, or be runtime-healthy while reachability is unverified.
Inspect the endpoint sync job output for creation/cleanup errors.

Read **Ping** for each end separately. A reachable end shows the average
latency from the same probe when available. The console keeps the status
visible while history loads. When the current check has failed or expired,
an older successful latency belongs in the history. The start of a failure
is shown only when the recent measurements match the current observation.

When application evidence is more authoritative than a probe, choose **Mark by
hand** on the tunnel's page and say with a note that it works or does not.
This audited, revision-bound annotation changes display state only. It never
changes runtime reconciliation or automatic OSPF decisions, and plan edits,
enable/disable changes, or retirement clear it back to automatic measurement.

## Operator Rules

- Save a plan before expecting runtime observation or management.
- Create rejects duplicate names. Updates identify one UUID and current
  declaration revision; a stale revision never replaces a newer plan.
- Endpoints must be two different registered VPSs. Each remote destination is
  required. Its optional local source is validated only against that endpoint's
  address family; no address equality or cross-endpoint derivation is allowed.
  GRE6 and FOU GRE6 require explicit local and remote IPv6 addresses; GRE,
  IPIP, SIT, and the other FOU types use IPv4 outer addresses. Other
  built-in drivers validate their own transport family without assuming every
  VPS is dual-stack.
- Keep each overlay address unique across saved plans and each interface name
  unique per endpoint VPS. Agent builtin FOU, WireGuard, and OpenVPN listeners
  must also have a unique transport and local port on each VPS. This prevents
  two declarations from claiming the same runtime resource.
- Use Agent builtin only when vpsman should own the declared endpoint and the
  required kind-specific prerequisites are available on both VPSs.
- Use External observed when vpsman must never mutate the tunnel.
- Use Custom adapter only for an executable the operator installed and owns.
- Keep OSPF off for tunnel-only use. When it is enabled, each endpoint needs an
  effective OSPF updater command from its configuration preset unless the plan
  explicitly binds an override; the per-plan override wins.
- Inspect endpoint status, probe, and throughput evidence before reviewed cost
  changes.
- Reviewed mode may explicitly apply the operator-declared baseline when no
  recent probe exists, or a recommendation containing degraded recent samples;
  both cases use a warning confirmation. Automatic mode never does either.
- Treat adapter changes as code changes. Read which tunnels and servers the
  review names, and recheck endpoint and routing status after the change.
- Do not expect vpsman to discover, import, install, or clean up anything that
  was not named by the saved declaration and its bound adapter commands.
