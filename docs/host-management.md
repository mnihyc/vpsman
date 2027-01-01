# Host Management

Host management is a direct VPS-operations surface. It does not model cloud
provider resources and it does not infer a replacement tool when the native
host capability is missing. Every inventory refresh is a normal durable job;
the latest successful snapshot remains visible when a later attempt fails.

## Product Model

| Surface | Purpose | Mutation boundary |
| --- | --- | --- |
| Remote > Processes, view **All** | Read the host process table from Linux procfs, the most memory first. | Read-only. It never sends signals or changes priorities; **Stop with a command** only fills in the `kill` command under Run. |
| Remote > Processes, view **Managed** | Operate only processes explicitly started through the vpsman process supervisor, on one server or, with **All servers**, wherever they run. | **Start process** is a form whose button starts it. Restart and stop ask once. Restart rules and limits are set when a process is started. |
| Remote > Services | Inventory, logs and actions of the one confirmed native init/service provider. | Every action asks once and carries the provider plus the active and boot states on screen; provider or state drift rejects the action. |
| Remote > Storage | Filesystems by how full they are, the disks below them, and all mounts, from a confirmed `lsblk` output contract. | Read-only. No format, partition, mount, unmount, resize, or repair operation exists. |
| Automation > OS updates | See which servers have pending updates, check any number of them at once, and review installations for one server or a selection together. | A check reads the existing package lists of a server; fetching new ones needs the unlock and is offered only where it is safe. Installing carries the exact provider and SHA-256 plan hash. Drift rejects the update. No reboot is automatic. |
| Jobs > In stages | Observe and control canary/batch delivery for jobs that were explicitly started in stages. | Pause is immediate; resume is reviewed; cancel is terminal. Stages are never inferred from the number of servers. |

The same tools are tabs of every server page. Each of them shows the latest
snapshot at once and says when it was updated. An old one is read again by
itself, except the states of managed processes, which need the unlock. An empty
table is never presented as success: a line above it says when a server is
unsupported, ambiguous, could not be probed, is offline, or did not answer the
last refresh. The service manager is named beside the title, and its version is
under **Technical details**. A search, a filter and the open view stay when you
choose another server or come back from another tool.

### Managed process coverage

The **Managed** view reads only the servers in scope. Opening a single server
uses its exact ID even if the fleet filter excludes it. A saved full report
replaces that server’s previous list, including when it reports no processes.
A check by name only changes that entry. A stop, restart or log read can
supply a newer observation. Full reports are read from their original bytes,
including external storage when necessary.

Missing or corrupt reports are identified by server. The remaining readable
results stay available. **Refresh** requests a new report from the agent.
The API reads up to 200 selected servers per request and stops scanning older
outputs of a server once a complete snapshot has been found. If more than
10,000 relevant observations would have to be scanned, narrow the server
selection or refresh it. The limit protects the database when a server has
a long history of individual process operations.

## Linux Provider Support

Capability probing is authoritative. The version examples below are parser and
selection fixtures, not a promise that every vendor-modified image exposes the
required native commands.

### Host Processes

The default source reads `/proc/<pid>/status` and `/proc/<pid>/cmdline`; it does
not depend on a particular `ps` version. Linux hosts that do not expose a usable
procfs return a failed refresh. An operator may explicitly configure the
existing custom JSON inventory command, but vpsman never selects one
automatically.

### Services

| Provider | Required evidence | Inventory/actions | Boot enablement | Logs |
| --- | --- | --- | --- | --- |
| systemd | PID 1 is `systemd`, `/run/systemd/system` exists, and `systemctl` is executable. | `systemctl` | `systemctl` | `journalctl`, when present |
| OpenRC | PID 1 is `init`, `openrc`, or `openrc-init`; `/run/openrc`, `rc-status`, and `rc-service` are present. | `rc-status` / `rc-service` | `rc-update`, when present | Explicitly unsupported |
| SysV | PID 1 is `init`, no systemd/OpenRC marker exists, `/etc/init.d` and `service` are present. | init scripts through `service` | Exactly one of `update-rc.d` or `chkconfig` | Explicitly unsupported |

Conflicting systemd/OpenRC markers are ambiguous. SysV enable/disable is also
ambiguous when both enablement tools are installed. In either case vpsman does
not guess. Inventory can remain available while a narrower action such as logs
or boot enablement is unavailable. Runtime actions require a root agent.

A service enabled only until reboot appears separately from persistent
startup. Stopping a service leaves its boot setting intact. Starting it and
enabling it are independent actions. See the [systemctl unit file states](https://www.freedesktop.org/software/systemd/man/latest/systemctl.html).
The log reader accepts 1 to 2,000 lines. A large journal keeps the newest
512 KiB, with a warning if it was shortened. To inspect an older failure,
open **Service commands**, choose a [journal query](https://www.freedesktop.org/software/systemd/man/latest/journalctl.html)
and select **Edit in Run**. This prepares a command for the same server.
A manual command uses the usual Run review and has no service-state guard.

**Storage** distinguishes device size from filesystem usage and available
bytes. **Related devices and mounts** connects the entries in the reported
snapshot. **Storage commands** prepares a directory usage scan, a filesystem
or inode check, or a mount inspection. The [directory scan](https://www.gnu.org/software/coreutils/manual/html_node/du-invocation.html)
stays on one filesystem and shows one level of subdirectories. The server
must provide the chosen command. Each inventory has a JSON download with the
observation time and truncation flags, independent of the list filter.

### OS Packages

| Distribution identity | Selected provider | Notes |
| --- | --- | --- |
| Debian, Ubuntu | APT | Requires the dpkg database and `apt-get`. Fixtures cover Debian 8/12 and Ubuntu 14.04/24.04 output shapes. |
| Arch Linux | Pacman | Requires the pacman database and `pacman`. Separate metadata refresh is unavailable because `-Sy` without the coupled full upgrade creates an unsafe partial-upgrade state. |
| CentOS/RHEL/Rocky/AlmaLinux/Oracle Linux major 7 or older | YUM | Requires the RPM database, `rpm`, and `yum`. Legacy `/etc/centos-release` is supported; fixtures include CentOS 6 and 7. |
| CentOS/RHEL/Rocky/AlmaLinux/Oracle Linux major 8 or newer, Fedora | DNF | Requires the RPM database, `rpm`, and `dnf`. Fixtures include CentOS 8. |

An unknown distribution, an RPM-family host without a parseable major version,
or a missing selected binary is unsupported. The agent never falls from DNF to
YUM, from APT to another package tool, or to a shell script.

Cached checks do not mutate package metadata. A metadata refresh is a separate
privileged action on APT, DNF, and YUM. Apply uses only the selected provider's
native full-upgrade operation against cached metadata, rechecks the exact plan
hash immediately before mutation, reports remaining candidates afterward, and
never reboots the VPS.

Select rows or use **Install on … servers** for the current filtered list.
Expand a server to see all candidate versions. A new review starts with
**All at once** and has **Time limit per server** beside it. **In stages** asks
for a first server, a pause, a failure allowance, a delay and a batch size. A
single `package_update_batch` job stores the reviewed list for each exact server ID
and runs independently of the browser. It belongs to that one review, so it
cannot be scheduled or saved as a command. The dispatcher sends each agent the
existing `package_update_apply` command for its provider and list hash. Its
replay record uses that same command. A changed candidate list prevents
installation only on the affected server. The job result offers **Recheck**
for failed servers, which reads their current candidates before a new review.
An installation that started uses up the package list until a fresh check, even
if it failed. A server that was skipped or never reached keeps its list.
Restart decisions stay separate.

### Storage

Storage inventory reads the formats and columns of the installed `lsblk` from
its `--help`, or the columns from `--list-columns` where util-linux 2.40 and
later print them, and chooses exactly one advertised machine format:

- JSON (`--json`) when advertised.
- Legacy key/value pairs (`--pairs`) only when JSON is not advertised.
- Unsupported when neither format, `--paths`, or the required
  `NAME`, `TYPE`, `SIZE`, and `RO` columns are available.

There is no retry with another parser after a selected format fails. Newer
optional columns add filesystem usage, transport, model, and serial data;
missing columns remain visibly unavailable. Mounts come from bounded
`/proc/self/mountinfo` parsing. Pseudo/system mounts are hidden by default and
are read when **System mounts** is switched on. No `df` fallback is used, so a
blocked remote mount cannot turn inventory into an unbounded filesystem walk.

## Headless Workflows

Read-only refreshes do not require local privilege material:

```sh
vpsctl host-process-refresh --clients edge-01 --limit 200
vpsctl host-processes --client-id edge-01 --limit 200

vpsctl host-service-refresh --clients edge-01 --limit 500
vpsctl host-services --client-id edge-01 --limit 500
vpsctl host-service-logs --provider systemd --service nginx.service --clients edge-01

vpsctl host-storage-refresh --clients edge-01
vpsctl host-storage --client-id edge-01

vpsctl os-update-check --clients edge-01
vpsctl os-update-plans
vpsctl os-update-plan --client-id edge-01
```

Mutations require local unlock material and the values from the snapshot that
was looked at:

```sh
vpsctl host-service-action \
  --provider systemd \
  --service nginx.service \
  --action restart \
  --expected-active-state active \
  --expected-enabled-state enabled \
  --clients edge-01 \
  --confirmed

vpsctl os-update-refresh \
  --expected-provider apt \
  --clients edge-01 \
  --confirmed

vpsctl os-update-apply \
  --client-id edge-01 \
  --provider apt \
  --plan-hash <reviewed_64_hex_plan_hash> \
  --confirmed
```

`os-update-apply` accepts one explicit VPS because its hash belongs to that
VPS's package state. For a selection, `vpsctl install-updates edge-01 edge-02`
previews the package lists for each server and names exclusions. Repeat it
with `-y` to submit the current eligible plans together. Supply the optional
`--review-hash` from the preview to require an exact match. A previous
installation consumes that server's check. Refresh it before trying again.
Standard job target evidence reports queued, running,
completed, failed, skipped, or timed-out outcomes without collapsing mixed
fleet results.

For staged delivery of a suitable direct job, pass explicit canaries and batch
policy to `job-create`. Use `job-rollouts` to find recent jobs and
`job-rollout --job-id <id>` to inspect one job, including older jobs.
`job-rollout-pause` holds later batches. Work already dispatched can still
finish or retry. To stop the job, use `job-cancel --confirmed`.

To continue, inspect the paused job's stage, target outcomes and
`review_hash`. Pass that value to
`job-rollout-resume --job-id <id> --review-hash <hash> --confirmed`.
The resume API also requires `review_hash`. A changed result or a later
pause invalidates the review and returns HTTP 409. Inspect the new state
before deciding whether to continue. Only failures covered by that
review count toward the new baseline.

## Chart Investigation

Fleet monitoring and Network metric charts preserve missing intervals, define
whether each point is a retained interval value or one bounded diagnostic, and
expose the exact sample timestamp. Operators can focus a chart and use
Left/Right, Home, and End to inspect samples, toggle noisy series from the
legend, restore all series, and export only the visible series as CSV. The
metrics of a server page apply the same selected
15m/1h/8h/1d/7d/30d/90d/180d/1y/All or Custom range to resource, network,
traffic, and Ping history. These controls do not alter telemetry or saved
preferences.
