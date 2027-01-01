# Telemetry Metric Definitions

This document defines the numbers shown on Home, under Servers and Monitoring,
and on shared pages. It separates live operational activity, authoritative
traffic accounting, general Ping, and bounded tunnel tests so a chart never
implies a measurement it does not contain.

## Time, Ranges, And Retention

Monitoring has one exact short-range source and one canonical, age-tiered
long-term source:

- Accepted high-resolution telemetry samples preserve the agent payload at its
  configured collection cadence. Acceptance and liveness are immediate; an
  ordered asynchronous projection publishes one complete current generation
  and its interface-admission and policy effects. Open-minute resource,
  network-rate, and Ping views use that projected raw suffix; exact-cursor
  consumers materialize complete closed UTC minutes before raw pruning.
  General Ping stores one
  deterministic winner per logical probe instead of repeating an unchanged
  cached result in every telemetry frame. Its internal logical key uses the
  original agent check timestamp, while charts and range filters keep using the
  API-rebased timestamp so a misconfigured VPS clock cannot move evidence
  across the retained timeline. Raw samples and their facts support realtime
  and short-range queries with one day of historical rows; one canonical
  current envelope remains per VPS.
- Resource, network-rate, general-Ping, and system history retains 1-minute
  buckets through 2 days, 5-minute through 8 days, 30-minute through 31 days,
  1-hour through 91 days, 3-hour through 181 days, 6-hour through 366 days, and
  1-day buckets through 3,650 days.
- Traffic counters retain exact minute endpoints for one day plus the
  current partial hour and one sequencing predecessor. Lossless hourly
  authority continues through day 91, exceeding the 32-day minimum needed for
  any monthly reset cycle, followed by 3-hour, 6-hour, and 1-day tiers. Counter
  resets and imported versus live provenance remain separate.
- vnStat imports replace only their imported traffic-ledger contribution.
  They retain live traffic contributions and never rewrite the independent
  live network-rate curve or its counter epochs.
- Resource, network-rate, Ping, and traffic promotion sums sufficient
  statistics, counts, extrema, reset evidence, and
  the actual latest observation. It never spreads a coarse bucket into
  fabricated fine points. Sparse intervals therefore remain sparse.
- System samples write only the 1-minute source tier. Ordinary closed-bucket
  promotion derives each coarser tier before its source expires, and terminal
  daily history is retained through the configured horizon.
- Long-term rows are materialized before eligible exact evidence is pruned.
  Promotion and pruning run in exact-owner transactional batches.

The ranges of a chart are **15m**, **1h**, **8h**, **1d**, **7d**, **30d**,
**90d**, **180d**, **1y**, **All**, and any custom one. **15m** is the realtime
view and uses the existing sample store. A range uses high-resolution
samples only when the entire requested interval is still retained; older
intervals use tiered retained history. All means all retained history, normally
up to ten years. Server-side chart downsampling is aligned to the coarsest
retained tier in the selected range. The API reports requested step, effective
source resolution, actual chart step, and effective point count. A narrow old
custom range may therefore contain only one or a few coarse points; the UI
labels that resolution and never interpolates missing detail.

- The API accepts telemetry in authenticated process-incarnation and transport
  sequence order. Duplicate or older frames do not create another sample.
- Durable resource and interface-counter history uses API receive time, not the
  agent wall clock. A misconfigured VPS clock therefore cannot move a sample
  into another retained minute.
- “Current” means the latest complete projected evidence that satisfies the
  page's freshness and scope rules. It does not mean a new read performed when
  the page renders.
- Missing intervals remain gaps. Missing, stale, invalid, unsupported, and
  unconfigured values never become healthy zeroes.

Exact telemetry keeps one day of historical rows plus one canonical current
envelope per VPS. Operators manage retained rollup horizons under Settings >
Retention; those high-volume serving domains remain enabled while collection
continues. Traffic's retained-history policy is `traffic_counter_rollups`, not
its exact counter samples.

The accepted sample is the raw audit row; derived counter and history records
follow their own documented retention tiers rather than duplicating a second
raw-fact table. Logical Ping evidence uses the same one-day cutoff but is
keyed by target series and original checked time so cached repeats do not
consume another row, even when transport timing rebases repeated frames to
adjacent server seconds.
The original time is identity-only and is not exposed as chart time. The
retained JSON payload is committed only after its authenticated ingest sequence
is accepted. Its projected generation and admission/policy effects publish
atomically; exact-cursor minute consumers then materialize closed history
before raw pruning. Duplicate or stale frames therefore cannot create history,
a partially projected generation is never visible, and the JSON payload
remains the raw audit/export representation.

### Fleet scheduling and gateway forwarding

An agent does not publish an immediate sample when a gateway session opens. Its
first tick is deterministically phased from the client ID, process incarnation,
and effective interval within a window capped at 15 seconds. The phase remains
stable across reconnects for that process and interval. An effective runtime
interval change deliberately computes a new phase; a config read and an
unrelated config update do not rearm collection. Missed Tokio interval ticks are
skipped instead of replayed as a catch-up burst.

Each client owns one telemetry drain and at most one latest pending telemetry
slot. A newer sample replaces only that client's pending sample while an API
post is late; lifecycle, command-output, and terminal-output forwarding can
continue. Gateway-wide telemetry HTTP ownership defaults to eight and is
restart-configurable with `capacity.gateway_telemetry_in_flight`; the first post
waits before taking the pending slot, while retry backoff holds no HTTP slot.
The gateway preserves the original session,
process incarnation, and sequence, so the API session fence rejects a delayed
sample from an ended or replaced session. Queue depth and coalescing counters
expose pending pressure.

## Resource Metrics

| Display metric                              | Retained meaning                                                                                                                                                                                                                                                                                                                                                      | Important unavailable state                                                                                                                                                                         |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CPU utilization                             | Busy CPU time divided by total CPU time between two valid aggregate `/proc/stat` reads. Minute history retains average, maximum, valid-sample count, and maximum reported core count.                                                                                                                                                                                 | The first read, a counter reset, a zero delta, or an invalid `/proc/stat` read has no utilization value. Load is never substituted.                                                                 |
| Load 1/5/15                                 | Sample-count-weighted arithmetic mean of the corresponding Linux load-average readings. Load pressure is normalized by the reported core count only for its visual track.                                                                                                                                                                                             | Missing load evidence remains unavailable; it is not CPU utilization.                                                                                                                               |
| Memory used                                 | `(MemTotal - MemAvailable) / MemTotal` per accepted snapshot; interval history retains the sample-weighted average and maximum of those ratios. Capacity maximum and availability average/minimum remain separate evidence.                                                                                                                                           | A missing or invalid memory snapshot rejects the core Linux collection instead of synthesizing zero.                                                                                                |
| Swap used                                   | `(SwapTotal - SwapAvailable) / SwapTotal` per complete, positive-capacity snapshot; interval history retains the swap-sample-weighted average and maximum. `swap_sample_count` counts only those positive-capacity utilization samples. A complete `(0, 0)` report is retained as explicit “no swap” current evidence but contributes no utilization point or weight. | Missing, one-sided, invalid, and zero-capacity swap evidence remain chart gaps. Swap has its own sample count instead of borrowing memory coverage or fabricating 0%.                               |
| Aggregate block-device filesystem disk used | `(summed total - summed available) / summed total` per accepted, positive-capacity `persistent_block_filesystems_v1` snapshot, then disk-sample-weighted average and maximum across the interval. `disk_sample_count` is independent of the overall telemetry sample count. Capacity maximum and availability average/minimum remain separate evidence. | A missing/failed collection, unknown/unversioned disk semantics, or explicit available zero-capacity inventory contributes no utilization value or weight. This is not a root-volume, raw-device-size, or quota claim. |
| TCP/UDP sockets                             | Agent-observed entries in the Linux network namespace's available IPv4 and IPv6 kernel socket tables. TCP includes every state and listening socket; UDP counts every reported UDP entry.                                                                                                                                                                             | If neither address family supplies a protocol table, or a present table is malformed, both socket counts remain unavailable for that sample. Missing evidence is a chart gap, never a healthy zero. |

The Linux disk collector positively identifies mounted filesystems through
`/proc/self/mountinfo` and `/sys/dev/block`; it does not treat an arbitrary
mount as disk capacity. Major-zero pseudo and network filesystems are rejected
before filesystem inspection, including `tmpfs` and `/dev/shm`, `devtmpfs`,
container overlays, FUSE mounts, and ordinary NFS/CIFS mounts. Loop, RAM, and
zram block devices are also excluded. Repeated bind mounts, aliases, and
subvolume mounts with the same Linux major:minor device identity contribute
once; distinct mounted partitions remain additive because they are distinct
filesystems. Btrfs is the narrow anonymous-device exception: its mount source
must itself be a block-special file whose `rdev` has accepted sysfs evidence.
A malformed, vanished, or inaccessible eligible filesystem is reported by the
agent without discarding CPU, memory, network, and uptime evidence. Disk
capacity is published only when the inventory completed; no placeholder disk
capacity is fabricated. The wire payload carries both
`disk_collection_available` and the versioned `disk_semantics` marker. Only an
available `persistent_block_filesystems_v1` payload is authoritative. Missing
or unknown markers are deliberately unavailable, even when the payload contains
mount entries. An available empty inventory is retained as an
explicit zero-capacity fact but, like zero swap, has no utilization ratio.

The contract follows the filesystem's immediate kernel block-device identity.
Device-mapper and MD filesystems are counted at that mounted logical-device
level; the collector does not traverse their transitive physical members.
Mount replacement between the mountinfo read and filesystem inspection can
make that one collection unavailable; the next telemetry cycle retries it.

A custom metrics provider can replace or augment the Linux snapshot under the
configured agent contract. A replacement must provide the required load, core,
memory, disk, and network fields; CPU utilization remains optional. Its
operator-authored disk entries must preserve the same persistent-filesystem and
one-entry-per-device semantics because an external provider has no agent-side
mount/device evidence to verify. To make that assertion authoritative, the
same JSON patch must provide `disk_collection_available` and
`disk_semantics: "persistent_block_filesystems_v1"` with `disks`; false
availability requires an empty list. A custom patch that supplies
`disks` without both markers remains accepted for its other metrics, but its
disk values stay deliberately unavailable. Other core procfs or custom-source
failures still reject their atomic source collection so previous evidence ages
naturally. A failure limited to optional `/proc/stat` utilization resets its
delta baseline and leaves that field unavailable without discarding otherwise
valid telemetry.

Cards, lists and shared pages pair exact CPU, RAM, disk, load, and traffic
values with proportional tracks and small histories. A track turns amber from
80 % and red from 90 %. Load is counted per core, and load and traffic turn red
above 100 %. These colors only help to find a value. Whether a server needs
attention follows from its connection, missing data, open alerts, exceeded
quotas, pings, and its last backup.

## Session-Reported System Information

The agent reports relatively static host facts once in its authenticated session
hello rather than duplicating them in every telemetry sample: parsed OS name,
architecture, CPU model, kernel release, and evidenced virtualization kind. The
control plane stores their observation time with the VPS identity. Uptime remains
sampled telemetry and is joined from the latest accepted resource evidence.

These facts are descriptive evidence, not inventory discovery. Missing or
unreadable sources omit only the affected optional fact. The public projection
contains the normalized display fields only; it never forwards raw `os-release`,
hostname, IP addresses, capability payloads, build identity, process identity,
or interface data.

## Interface Rate

Agents report cumulative RX and TX byte counters per interface. vpsman derives
an interval-average bit rate for each VPS/interface stream:

```text
rate_bps = (current_counter - previous_counter) * 8
           / elapsed_seconds
```

Storage, API fields, and raw CSV values keep this `bps` bit-rate contract.
Operator-facing live RX/TX values and chart labels convert it by eight. Personal
preferences select one byte-unit system across authenticated byte counts and
byte-per-second rates: decimal is the default (`B`, `KB`, `MB`, `GB`, `TB` and
their `/s` forms, powers of 1000), while binary is an explicit opt-in (`B`,
`KiB`, `MiB`, `GiB`, `TiB` and their `/s` forms, powers of 1024). Public shares
use the decimal default because they have no operator preference context. The
preference changes presentation only; stored bytes, API values, CSV exports,
and explicitly unit-bearing configuration inputs are unchanged. Declared port
speed, tunnel bandwidth, shaping/rate limits, and duration-bounded speed-test
throughput remain capacity measurements in `bps`, `Kbps`, `Mbps`, or `Gbps`;
they must not use the live-transfer formatter.

The query includes one pre-window counter as a baseline when available. A
counter reset or wrap invalidates that interval instead of inventing zero
activity; the reset point is retained as the next interval's baseline. The
first point without a baseline is likewise omitted, so both cases appear as an
explicit chart gap.

Configuration > Traffic & billing applies one eligibility boundary before rate
or traffic selection. An unset `network.interfaces` admits host names beginning
with `e` or `w`, except an interface owned by an enabled managed-tunnel plan
endpoint. `*` admits all interfaces; comma-separated exact or trailing-prefix
patterns such as `eth0,ens*,w*` admit only their matches.

An unset `network.rate.interfaces` follows `traffic.selectors`; `[]` explicitly
selects none. Use `*` for all eligible host interfaces,
`[traffic.selectors]` to store the reference explicitly, or an exact host
selector list. Direction suffixes affect traffic accounting but live rate
views continue to show RX and TX separately.

The eligibility boundary governs cards, dashboards, snapshots, retained
history, exports, and rollups. A recently reported excluded interface remains
visible only on the server's page, for up to 15 minutes.

Charts of all servers together sum the rates of the selected interfaces in each
logical interval, then average those fleet totals when several intervals share
one displayed chart step. Monitoring-card current values accept only selected
rows within 180 seconds of the card snapshot; historical curves retain older
rows and their gaps. When all interfaces are selected, virtual, bridge, and
tunnel interfaces can represent overlapping traffic, so the sum is operational
activity rather than guaranteed unique wire volume.

## Authoritative Traffic Accounting

Traffic is separate from live interface rate. Configuration > Traffic & billing
defines the authoritative interface/direction selectors, quota, reset day, and
cycle. Server lists, cards and pages use only those saved accounting rules and
retained cycle state; they never silently sum arbitrary interfaces as billing
traffic.

- If selectors or reset-cycle configuration are missing, vpsman displays
  **Not set up**. Quotas are optional; traffic remains accounted and
  visible without quota progress. A quota value of `-1` means explicitly
  unlimited and remains distinct from an unset quota.
- When current accounting is unconfigured, retained counter history may still
  exist from a prior rule. Charts label it **Earlier traffic** and never reuse
  those retained totals, cycle dates, or quotas as current evidence.
- RX, TX, and total bytes remain exact even when usage exceeds a quota. A visual
  progress track may fill completely, but the numeric percentage and totals may
  exceed 100%.
- A bare interface (or `+total`) counts RX plus TX. The aliases `+rx+tx` and
  `+tx+rx` normalize to that bare form. `+rx` and `+tx` count one direction;
  `+tx/rx` (also accepted as `+rx/tx`) retains both directional values but uses
  the greater value for that selector's accounted cycle and latest totals.
- `traffic.reset_day=-1` keeps accounting configured without a calendar reset.
  Its total is the sum of valid deltas from all retained counter evidence;
  cycle start and end are absent, and counter-reset intervals remain gaps. Days
  `1` through `31` may include a UTC hour, such as `29 05:00`; a day without a
  time uses `00:00`.
- Each selected source/interface counter stream is differenced independently.
  Diagnostic RX and TX are visible on cards and by default in charts, as
  Received and Sent; their Total can be switched on in the legend of the chart.
  These diagnostic cycle totals deduplicate a stream selected through separate
  `+rx` and `+tx` entries. A selector's billing
  direction affects the counted RX/TX/total used by quota progress and alerts;
  it does not hide either diagnostic direction.
- Every configured date-based cycle boundary starts a new RX and TX accounting
  cycle together, regardless of which direction contributes to the quota.
  Billing direction changes the limited total, not the lifetime or reset point
  of either diagnostic counter.
- A counter-epoch change or counter decrease is reset evidence, not zero
  traffic. A bucket containing only reset intervals has `sample_count = 0`, a
  positive `reset_count`, and nullable RX, TX, and total values, so its chart
  remains a gap. A mixed bucket retains its valid deltas and its reset count as
  explicit reset-gap evidence without degrading current accounting state.
- Exact traffic counters retain one day plus the current partial UTC hour
  and one sequencing predecessor. Completed older hours remain lossless in
  hourly authority through day 91, exceeding the 32-day minimum needed for any
  monthly reset cycle, then use the coarser retained tiers through the terminal
  horizon.
- Current monthly reads sum an exact hourly transition ledger for completed UTC
  hours and inspect only the bounded current-hour raw tail. Every raw insert,
  conflict update, out-of-order import, epoch rewrite, or retention delete
  updates the affected sample and immediate-successor hours in the same
  transaction. A per-stream source/materialization revision proves coverage.
  Fleet snapshots and cards keep healthy streams on this bounded path and mark
  only an unready selector incomplete. Readers never reconstruct writer-owned
  state or scan retained history as a fallback; an unsafe stream remains
  unavailable rather than becoming a partial total. Selector, direction,
  quota, and reset-time edits are applied at read time over the same per-stream
  authority.

### Reading a bill

Open a row under **Configuration > Traffic & billing**. **Period** shows
the measured interval in UTC, including a label if that period has ended.
**How traffic is counted** shows both the total and the directional
limits, followed by the contribution from each selected interface. For
example, a 1 TB send quota can drive the meter even if the total quota
is unlimited. The largest percentage of a finite quota governs the
meter. An interface with no sample is identified separately from one
that reported zero traffic.

Changes to the rules take effect on save. The panel waits for the new
report before putting the usage and limit together again. The form
previews a renewal as a UTC date and a reset as a time in the selected
time zone. Billing renewals and traffic resets are independent. If the
31st is selected, shorter months use the last day and the following
month returns to the selected day when possible.

### One-time vnStat history import

vnStat is not a selectable runtime accounting backend. Agent-managed tunnel
interfaces may not exist long enough for `vnstatd` to retain them, so tunnel
traffic telemetry always uses the managed interface's live kernel counters.

An operator can dispatch `network_traffic_import_vnstat` to backfill or refresh
host traffic history. The command accepts exact interface names or trailing-`*`
prefix selectors and a UTC-minute-aligned start. The frontend defaults to `e*`
(names starting with `e`); a blank list selects every available vnStat interface.
The agent reads one all-interface JSON snapshot and resolves overlapping selectors
without duplicates. Missing interfaces, sources with unusable history and
interfaces excluded by `network.interfaces` leave stored history unchanged.
These preservation cases, including an entirely empty selection, complete
successfully with a summary. New imports require command protocol 10 so an older
collector cannot misinterpret the selectors or fail on an absent interface.

Each interface's effective range starts at the later of the requested minute
and its retained source coverage, and ends at the earliest of collection time,
the source's last complete minute and its available retained bucket coverage.
No end-date control is added. Reruns
update only supported imported contributions in that range, preserve other
interfaces and earlier/later history, and avoid rewriting unchanged rows.

The agent supports vnStat 2.0 and newer and reads the retained five-minute,
hourly, daily, monthly, and yearly JSON from that snapshot. For
vnStat 2.0–2.9, whose JSON calendar fields do not include Unix timestamps, the
agent reconstructs each timestamp from the reported date and time. Those
versions report an interface's creation date without a time of day, so it is
conservatively treated as midnight in vnStat's configured calendar mode;
imported byte totals remain exact, but the first partial day can begin up to 24
hours earlier than the interface was actually created. The agent also reads
vnStat's effective calendar configuration once per import, so `MonthRotate`,
`MonthRotateAffectsYears`, local-versus-UTC storage, and sparse trafficless
periods are interpreted consistently with the source database. Monthly and
yearly rows use their natural calendar boundaries rather than the next retained
row. The agent merges the emitted bucket intervals and reports the start of the
latest continuous retained component for each interface. The API validates that
component and starts at the later of its start and the operator's requested
minute. This skips expired leading history and any
older component separated by a retention gap without inventing traffic. The
requested start remains present in the job operation and agent result for audit.
Old history therefore remains
usable after daily rows expire without stretching a sparse row across a missing
period. If rotated month periods do not also rotate year periods, the single
monthly row that crosses a year boundary is omitted when aligned year rows
supply the requested span; if yearly collection is disabled, the month remains
authoritative. This keeps the aggregate hierarchy reconcilable. The API
reconciles overlapping resolutions from finest to coarsest,
preserves each aggregate byte total, and distributes only the unresolved coarse
residual across uncovered minutes. Recent imported minutes carry authoritative
usage deltas; old history is written directly to the existing retained rollup
tiers. Historical ranges remain compact in memory, and raw writes stay within
the current retention window rather than expanding years into minute rows.
Synthetic counters use a separate epoch from live observations, preventing a
fabricated rate spike at their boundary without changing live counters.

Live counter observations remain intact. An interior gap is repaired only when
retained evidence can reconcile its accounting boundary. For a comparable
single-observation resume counter, the imported gap bytes are subtracted from
its existing bridge contribution, retaining the remainder. Counter resets and
known-zero boundaries are handled independently. If the evidence disagrees,
the resume minute contains inseparable live observations, or an old rollup
cannot prove a partial boundary's byte split, that fragment is preserved. The
import does not manufacture missing detail from rollup bounds. Existing dense
imported contributions can still be refreshed where their ownership is known.

Collection and server-side backfill are asynchronous and durable. After the
agent's output is persisted, the target remains running while the API imports
it; an API restart discovers that output and resumes finalization. Preparation
runs outside mutation locks, then an indexed snapshot is revalidated under the
existing client/traffic locks before an atomic, range-scoped bulk update.
Malformed job output, collection command failures and database failures retain
their existing error/retry handling; a successful preservation is terminal,
not a pending import. Normal agent collection continues unchanged afterward;
vnStat is not polled periodically. There is no fixed import lookback limit.

The optional display rules next to traffic do not alter accounting:

- `product.name` is an optional product or plan label, such as `LN.V2.HKGv3`
  or `Storage-Box 4`. It is displayed alongside the `provider:` tag of the
  server. Shared pages include it only with **Provider and location**.
- `billing.price` accepts an amount, currency symbol or three-letter code, and
  `/m`, `/q`, `/h` or `/hy`, or `/y`. `-1` and an unset rule display the price
  as **–**. A shared page shows that placeholder only when it includes
  **Price**.
- `billing.cycle` is an optional renewal anchor, independent of traffic reset:
  a day for monthly billing, or standard `MM-DD` for quarterly, half-yearly,
  and yearly billing. `M-D` shorthand is accepted and normalized to `MM-DD` in
  storage, search, API responses, and presentation labels.
- `network.port_speed` accepts an explicit bit-rate unit such as `400 Mbps` or
  `1.5 Gbps`. For servers it is display-only. A new tunnel-plan draft
  may use one endpoint's value, or the lower of two values, as a convenience;
  it never configures shaping or discovers interface capacity.

## General Ping Targets

Monitoring > Ping targets owns reusable, named ICMP or TCP probes. A TCP target
requires an explicit port. Each active target is distributed through
server-managed runtime config to its fixed list of servers; an agent accepts at
most 16 enabled targets and runs three bounded attempts every 60 seconds with
bounded concurrency.

Each result carries the target ID, target generation, checked time, average
successful-attempt latency, loss ratio, status, and a bounded failure reason.
Probe-affecting edits advance the generation. Current values and history accept
only the active assignment generation, so old and new target definitions cannot
be mixed.

The current value on a server's card smooths packet loss over the 15 minutes
ending at the latest accepted result, independently of the range of any chart.
It weights retained rows by `sample_count`; a target is degraded when that
rolling loss is at least 10%. The window uses whatever evidence is available
without a warm-up state or minimum sample count. A latest complete `down` or
`error` result takes effect immediately, while the displayed loss remains the
15-minute weighted value.

The values beside the ping charts average the chosen range, weighting loss by
check count and latency by successful-check count. The loss curve uses a trailing
five-minute average rounded up to whole chart buckets, using available samples
at range starts and restarting after gaps. Gaps stay empty; status, probes and
alerts are unchanged. CSV exports follow the displayed curve.

All assigned targets appear on a server's page under Metrics > Ping. Only the one
chosen with **Show on cards** appears on its card. Pausing or removing that one
leaves an explicit **Paused** or **Not set up**; vpsman does not silently choose
a replacement. Missing probe intervals remain gaps, including complete loss where
latency is unavailable.

General Ping is independent from declared-tunnel tests. A Ping target does not
enable a tunnel, assess an OSPF plan, or become tunnel health evidence.

## Declared-Tunnel Monitoring and Tests

Each enabled declared tunnel can run the existing bounded ICMP reachability
check from both endpoints at its configured latency-monitoring cadence. Every
completed run, including a failed run without latency, is retained in the same
`network_observations` timeline used by a manual Network probe. This is not a
second Ping-target system or a new telemetry store.

Automatic observations carry their endpoint side, address family, source,
topology identity, measured time, packet counts, latency distribution, loss,
result, and freshness window. Monitoring > Tunnels and the pages under Network
never take an old result for a current one, and the test results of a tunnel tell
automatic checks from tests somebody started. A failed run remains an explicit
chart gap; it is never omitted or drawn as zero latency.

The topology identity includes the saved plan UUID, kind, endpoints, interface,
local and remote underlay bindings, tunnel addresses, and primary address
family. Changing one of those fields starts a new evidence generation. MTU,
bandwidth, OSPF policy, and runtime command changes do not detach otherwise
valid reachability history. Renaming a plan preserves its evidence identity.

On **Network > Tunnels**, a reviewed **Clear all results** action can remove all
retained automatic and manual observations for the selected tunnels when an
operator wants to discard evidence from earlier topology identities. The
action is audited and leaves declarations, runtime state, jobs, assessments,
and OSPF state unchanged. Monitoring remains enabled and records new evidence
normally.

**Clear speed tests** removes only retained speed-test observations for the
selected tunnels, preserving reachability, runtime-status evidence, and job
history. The state of a tunnel follows the remaining evidence; unrelated problems
stay visible.

Automatic OSPF control requires the newest paired endpoint reachability window
to be fresh and the configured number of preceding paired windows to be
contiguously healthy. Endpoint probes may be independently phased within their
declared cadence. Exact automatic reachability observations remain available
for one day. Older automatic reachability history follows the same 1-minute,
5-minute, 30-minute, 1-hour, 3-hour, 6-hour, and 1-day schedule as other retained
monitoring evidence. Latest endpoint evidence is retained separately, so
promotion never changes current topology or OSPF decisions. Manual probes,
speed tests, and status records remain exact rows under their existing policy.
Older windows in an automatic contiguous streak remain evidence even
after their individual current-state window expires; stale newest evidence
never authorizes an update. Reviewed OSPF and manual probes continue to use the
same retained evidence model.

OSPF uses configured tunnel bandwidth by default. Selecting **Follow recent
speed tests** under **Speed and limits** uses matching results from the last
ten minutes, capped at the configured bandwidth. Without valid results it
uses configured bandwidth again. This does not schedule speed tests or
change latency or loss probes. The sender paces payload from the first
write. A deliberate rate limit on a diagnostic test can reduce the bandwidth
used for routing during that window. **How it is worked out** shows the
observed average separately from the value used to calculate the cost.

Only observations bound to a saved tunnel plan appear under Monitoring > Tunnels.
Status records that do not contain the selected measurement remain evidence but
do not become empty chart points.

| Measurement | Point definition                                                                                                     | Retained trend definition                                                                                        |
| ----------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Latency     | Mean RTT reported by one bounded ICMP probe run.                                                                     | Arithmetic mean of retained run averages that contain latency.                                                   |
| Packet loss | Lost/transmitted packet ratio from one bounded ICMP probe run.                                                       | Arithmetic mean of retained run ratios that contain loss.                                                        |
| Throughput  | `bytes transferred * 8 / actual elapsed seconds / 1,000,000`; average TCP throughput over one duration-bounded test. | Arithmetic mean of retained test averages that contain throughput; maximum is the highest retained test average. |

Throughput is not an interface line-speed sample. The configured duration
always bounds its transfer phase, and the overall job timeout bounds the full
test workflow. Optional byte and rate limits add stricter bounds when
configured; the TCP path, peer verification, and current host/network
conditions also shape the result. Compare it with a plan's operator-entered
bandwidth as evidence, not as automatic discovery of link capacity.

## Reading Charts

- A line breaks where nothing was measured, and a sample without neighbors is
  drawn as a point. Zero is only shown for a measured zero.
- The length of the averages stands above the charts, such as **5 min
  averages**. Bars of traffic name theirs in the title.
- Charts begin with the range chosen last, or with the shortest one up to a day
  that holds everything measured so far.
- When a refresh fails, the last values stay and the page says from when they
  are.
- **Export CSV** contains only the visible series of the chosen range, in the
  units the API stores.

**Monitoring > Servers** has independent line counts for resource and network
rankings, up to 16; the number stands above the list. From the ninth line on, the
colors return as dashed lines. A server is left out with its menu in the list,
several together with **Leave servers out of charts** by a tag, a part of the
name or the start of the ID. The preference
stores `exact:ID` for one server, `keep:ID` for an exception to a broader rule,
and `tag:`, `name:` or `id:` with the text. `exact:` and `keep:` respect case.
Stored `provider:` and `country:` rules still apply. Exclusions affect
automatic ranking. They leave totals and accounting intact.

**Snapshot** shows grouped health, active alerts, running jobs and backups
for the selected range. **Export JSON** saves that response. It covers the
pinned servers or, with no pins, those the fleet filter leaves. **Customize
Home** sets a separate card refresh interval in the current browser.

Shared pages reuse these definitions but expose only what the page currently
includes. Price and system information are separate, opt-in groups. A group that
was not shared is absent. A shared current fact remains in its established place
and renders `–` when no evidence was reported; explicit states such as
**no limit**, **Not set up**, **Paused**, or **None** are never collapsed into
that placeholder. Shared pages never expose real server IDs, network-address
fields, raw host files, internal configuration, actions, jobs, terminals,
files, backups, audit data, or operator identity. Names of servers and Ping
targets appear as entered.

## Fleet Alert Read-Model Bounds

The fleet snapshot prioritizes current incidents and recent history. Larger
lists can be read in pages.

- `GET /api/v1/fleet-alerts` returns current, unresolved condition and event
  episodes. Triggered and Persisting are active. Unknown conditions remain
  visible as current but are inactive. Resolved episodes are not current.
- `GET /api/v1/fleet-alert-history` applies the same filters and returns all
  lifecycle states, including Resolved episodes. Resolved history remains for
  90 days; endpoint result limits bound each response without shortening that
  stored history. Current and unresolved episodes are not retention candidates.
- `POST /api/v1/fleet-alerts/search` uses `view` to choose `history`, `current`,
  `conditions` or `events`. It applies the exact `client_ids` selection, time
  bounds, category, severity and triage filters before paging. Omit the
  selection for the whole fleet. An empty list selects no servers. Use
  `include_muted: true` to include muted incidents. Continue with the returned
  `next_cursor` while `has_more` is true, keeping the filters fixed. Each
  response contains up to 1,000 alerts in descending trigger and episode ID
  order. The cursor distinguishes incidents that started at the same instant.
- `GET /api/v1/fleet-alert-events` is a dedicated occurrence review feed for
  unresolved occurrence episodes. It orders by
  `triggered_at DESC, episode UUID DESC` and returns
  `{items,next_cursor,has_more}` with an opaque exclusive cursor. Filters and
  triage are applied before pagination.

Every row is owned by an Alert Policy, regardless of whether its typed evidence
came from agent state, tunnel health, a terminal job, a backup, a capability
result, or telemetry. The ranked snapshot puts active episodes first. Filtering and the final cap are
part of the query contract; the UI must not reconstruct current state from
history or infer a cap merely because the returned array happens to equal a
familiar page size.

Full fleet snapshots expose the sources separately as `fleet_alerts` and
`fleet_alert_history`, with independent availability envelopes and explicit
`fleet_alerts_truncated` and `fleet_alert_history_truncated` sentinels. The Home
snapshot carries `fleet_alerts_truncated` for its current source as well. A
truncated source is rendered as a lower bound (`200+` or `≥200`); an unavailable
source is rendered as unavailable, never as an exact zero. Current rows are
discarded when their source is unavailable so stale evidence is not promoted to
current state. Retained history may remain visible with an explicit stale or
unavailable warning.

The console synchronizes unresolved occurrences when the alert panel opens and
during the normal fleet reconciliation cadence. The sync revalidates loaded
occurrences, removes rows resolved elsewhere, and discovers new incidents; it
does not add a faster alert poll. **Load older** appears only while a verified
older-page cursor exists.

A valid alert search continues through indexed occurrence pages until it fills
the visible page or reaches the authoritative end. If another capped alert
source can still contain matches, the console directs the operator to narrow
the fleet, severity, or category instead of presenting an unactionable
“more may exist” message.

An episode has a required `record_kind` (`condition` or `event`) and required
lifecycle with Triggered, Persisting, Unknown, or Resolved state, generation,
and causal timestamps. Structurally impossible combinations fail closed in the
console: they are malformed, inactive, non-actionable, and non-resolvable.
Occurrence episodes can be resolved explicitly only while Triggered or
Persisting and require a separately confirmed reason. Their configured elapsed
Resolve meta condition also resolves them automatically. Conditions recover,
match a separate Resolve condition, or leave scope from policy evidence and
cannot be manually resolved.

Lifecycle and operator triage are independent. Active means Triggered or
Persisting; actionable means active with Open or Escalated triage. Unknown
conditions can still be acknowledged, muted, escalated, or reset because they
remain current, but they are not active. The API triage action `clear` is shown
as **Reopen** and does not resolve lifecycle state. The
`fleet_alert_states` ledger is the durable triage state keyed by the
policy-owned alert public ID; it is not a visible lifecycle count. Audit
records retain triage transitions and explicit incident resolutions.

Triage and explicit resolution controls require Operator or Admin role plus
`fleet:read`, `backups:read`, and `integrations:write` (or `*`). Other readers
get a labeled read-only lifecycle view rather than enabled controls that fail
only after submission.

Hidden or deleted subjects are not removed client-side from current event
incidents or history. Conditions leave scope server-side, while unresolved
event incidents and resolved history retain their target identity so they stay
visible and, when authorized, resolvable. Backend authorization remains the
scope boundary.
When a Fleet scope is active, `client_id=null` global job episodes are excluded
from scoped shell and Home counts/lists, matching backend `include_global=false`;
they are not silently attributed to every tag or provider scope.

Triggered and Resolved lifecycle edges can fire expression webhooks and Alert
event schedules. Webhook delivery is at least once and paired HTTP requests may
arrive out of order; consumers merge by episode UUID, generation, lifecycle
state, and causal timestamps rather than HTTP arrival order. Schedule receipts
are exactly deduplicated per saved definition and lifecycle edge, and recovery
jobs wait only for their matching mitigation job. Persisting and Unknown do not
emit lifecycle edges. See the authoritative Alert Policy and automation
playbook in `docs/target-selectors.md` for policy evidence, complete
Trigger/Resolve syntax, lifecycle predicates, direct argv, common workflows,
and the webhook message body.
