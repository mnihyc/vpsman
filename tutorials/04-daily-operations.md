# Tutorial 04: Daily Operations

This tutorial covers the workflows operators use most often: commands,
terminal sessions, file transfers, process supervision, schedules, and job
output.

## Shortcuts and recovery

Press **Ctrl K** or **Command K** and type a tool followed by a server name.
For example, `services edge`, `storage edge` and `processes edge` open the
corresponding tool on the chosen host. Press **/** to focus a list's search
box when you are outside a text field or terminal.

On a phone, open **Columns** in a list and choose **Table** to compare values
across servers. Swipe across the table to see the other columns. **Cards**
returns to one record per block. The browser remembers the choice per list.

To combine two groups in **Servers > List**, search for the first group, check a
row and choose **Select all**. Change the search to the next group. If 12 more
servers match, **Add 12 matches** adds just those servers, even if the groups overlap. The
toolbar counts earlier choices outside this search. Deselect those choices
there to keep only the checked matches. **Copy IDs** gives the exact set.

On **Jobs**, use the short ID, server names and creation time to distinguish
similar runs. The count covers the whole job. Open it for all server results.
**Show commands** stays optional. If you select jobs on multiple pages, you
can copy all their IDs even after narrowing the search.

**Recent messages** in the sidebar keeps the last 50 notices from this tab
until you clear them, sign out or reload. Filter or copy messages, or retry a
failed read while its page is open. An old message cannot repeat a command.
Jobs and Activity keep the durable records.

## Run Commands

Privileged command execution first resolves the selector into a fixed VPS
target list, builds a request-bound privilege assertion locally, and sends both
the audit selector and concrete `target_client_ids` to the API. Retries reuse the
client-generated job ID and cannot silently change targets:

```sh
export VPSMAN_SUPER_PASSWORD=<local_super_password>
source ./path/to/secrets/operator-privilege.env

cargo run -p vpsctl -- job-create --command uptime --tags edge --confirmed
cargo run -p vpsctl -- job-create --command /bin/sh --argv '/bin/sh,-lc,uname -a' --clients edge-01 --confirmed
```

For PTY-backed noninteractive output:

```sh
cargo run -p vpsctl -- job-create --command /bin/sh --argv '/bin/sh,-lc,tty && id' --pty --tags edge --confirmed
```

Command execution behavior is selected through the `command_execution`
configuration behavior. Use its effective preset to choose shell argv prefix, default working
directory, inherited/clean/minimal environment handling, explicit env values,
PTY enabled/disabled policy, and process-group or direct-child cleanup for a
VPS. Use one point-in-time target selection to set explicit overrides on
multiple VPSs. Explicit argv jobs remain the preferred frequent-use path.

### Reusing a command

Use **Save** on **Run > Command** to keep the operation, its time limit and a
suggested server or tag. **Run > Saved commands** lists them beside the form; a
narrow screen shows the list alone. What you have typed on **Run** waits there
while you look at other pages, until it has run. A command asked for on a
server, or from an earlier job, starts with a fresh form; the browser's Back
button finds the draft before it. The list finds entries by name, command or server
across the whole collection. A search for several words requires every word.
**Load more saved commands** also works without a search. Select a command to
edit or run it, or use its menu to schedule, rename or duplicate it. What you
ran last, with its result, is listed below the options.

**Save changes** edits the version you opened, and **Save as new** keeps both.
**Rename** moves that version
to a new name or scope in one transaction. When **Replace** appears, the exact
destination is included in the review. If the command or its destination has
changed, reopen it to compare, or save your work under another name. Existing
jobs and schedules keep the command they recorded.

### Target confirmation is the execution boundary

Selectors are resolved before submission. In the browser, open **Run**, enter a
command or a script and choose servers by tag, by name or with an expression. The
review names the servers that take part and those that are left out, and exactly
that list is sent as `target_client_ids`. In the CLI, preview/confirmation
performs the same freeze. The API stores the selector for audit but dispatches
only the fixed target list it receives.

Fresh jobs start **All at once**. For a canary, choose **In stages** under
**Order** on **Run > Command** and set the first server, pause, batch size,
delay and failure allowance. An order you chose stays when you look at another kind of
job. **Run > Files** offers the same choice for writes sent as a single job.
A speed limit or a file over 8 MiB uses multiple jobs and
cannot follow a rollout. If you already selected stages, change the file or
speed limit, or choose **Use all at once**.

A row selection keeps the exact server IDs. A typed selector such as
`id:edge-a` matches IDs regardless of case. In **Servers**, **Share** uses
the checked servers. If none is checked, it uses every match of the current
filter and search across pages. **Copy tag query** copies a filter that other
servers can match later.

Schedules also store a fixed target snapshot. Tag changes may show schedules
that involve the edited VPSs, but this is a maintenance notification, not a
warning that schedule targets changed automatically. Use **Update servers** in
the list of schedules when the saved snapshot should be replaced by the
selector's current resolution. **Copy fixed target IDs** gives you the
actual saved targets even when the filter now matches different servers.
The list includes paused and alert-triggered schedules beyond the first
1,000. Home keeps a bounded preview and labels it when the limit is reached.
Backup plans show their own timing even if the account cannot read other
schedules.

For a fleet-wide check, open **Settings > Saved server lists**. It lists every
schedule (including backup plans), Ping target and active shared page whose
saved servers are not the ones that match now, with the servers that join or
leave. Select rows and use **Update servers**, or **Update all**, and check the
review. A row with an invalid selector or command says so and must be corrected
in its owning workflow. Each resource keeps its own reviewed write and audit
boundary. For large selections, confirm once. The console sends up to 1,000
updates per API request in review order. If a batch loses its response, check
the unresolved items before retrying. Completed schedule changes are excluded
from further attempts. Approval records remain immutable evidence.

## Inspect Jobs And Output

```sh
cargo run -p vpsctl -- jobs --limit 20
cargo run -p vpsctl -- job-targets --job-id <job_uuid>
cargo run -p vpsctl -- job-target-status-download \
  --job-id <job_uuid> \
  --output-file ./job-status.tar
cargo run -p vpsctl -- job-outputs --job-id <job_uuid>
cargo run -p vpsctl -- job-follow --job-id <job_uuid> --interval-ms 1000 --max-polls 120
```

If a large output chunk was externalized to local object storage:

```sh
cargo run -p vpsctl -- job-output-download \
  --job-id <job_uuid> \
  --client-id edge-01 \
  --seq <output_seq> \
  --output-file ./stdout.bin
```

Explicit output and status downloads use the CLI binary streaming path and
write through a temporary file before rename. They are not subject to the JSON
API response cap; the server still enforces the configured
`api.artifact_max_bytes` / `VPSMAN_ARTIFACT_MAX_BYTES` envelope.

In the browser, **Jobs > All jobs** lists every job. A job's page groups its servers by how
they ended and by what they wrote, failures first with the error line they
reported, and shows the output of the selected server. **Run again on … failed**
repeats the job on those servers only, after the usual review. It does not have
to wait for servers that are still at work. A repeat keeps compatible
stages. Choose **Run all at once instead** in its review to remove them.

Switch to **Table** to see every server with its exit code, failure reason,
duration and completion time in one list. Search the previews or choose **Load
all output** to search the returned text. The search stays when you switch
between the two views, and the console remembers which one you use. Large stored
files stay on the individual results. **Jobs > Artifacts** brings together saved
files, backups and agent builds. **Activity > Terminal sessions** links each
terminal to its opening job, retained output and any matching recent login
evidence your account can read. Activity can be narrowed to a person, a server,
a period and to problems only; these filters stay while you look at another kind
of activity or at the terminal sessions. You can copy the selected event IDs or
command hashes.

**Download all** saves the whole job as one archive. **Download files** appears
beside it for completed file-download jobs. That archive keeps each downloaded
file at `<target>/<filename>` and adds per-target `<target>_status.json`
file-download metadata at the archive root. A real downloaded file named
`status.json` remains `<target>/status.json` and does not collide with
metadata. The menu has the parts:

- **Output only** contains what each server wrote, such as `stdout.bin` and
  `stderr.bin`, without status files.
- **Results only** contains the state, exit code and times: root `targets.json`
  for all targets plus root-level `<target>_status.json` entries.

Durable output history is first-writer-wins by `(job_id, client_id, seq)`.
Duplicate command replay does not insert marker rows into the normal output
stream, and replay conflicts are retained as audit evidence instead of
rewriting output already stored for operators.

Timeout, cancel, terminal close, and process-stop status output includes a
`cleanup` object when the agent had to terminate a process group. Inspect it
for the signal path, fallback use, and final running state during incident
review.

Operator cancellation is active, not just advisory, for shell/script/PTY jobs,
long-running backup, restore, network and terminal workflows, and resumable
file-transfer steps. The API marks running targets `canceled` only after the
agent emits structured `command_canceled` output. A cancellation requested after
host mutation starts can still require a normal rollback or compensating
operation; resumable uploads report completion once a chunk write or final move
has crossed its completion boundary, while download chunks can cancel before
stdout/status is emitted.

Gateway forwarder delivery is RAM-first with disk spool overflow. Final command
output drives target terminal state, so production gateways should keep
`[gateway].command_output_event_ttl_secs` high enough for expected API or
database maintenance windows. The default is 24 hours, and the
`VPSMAN_GATEWAY_COMMAND_OUTPUT_EVENT_TTL_SECS` environment variable overrides
the suite config for smoke tests and emergency tuning. Graceful gateway
shutdown defers pending forwarder events to the spool for controlled restart
replay; a hard process crash before a RAM-resident event is spooled remains a
residual loss boundary.

## Work With Lists

Servers, jobs, schedules, activity and most other records use the same kind of
list:

- Click a row to open it. When its details open at the side, **Previous** and
  **Next** go through the rows on the page.
- Click a column title to sort. Drag the title to move the column, or its edge
  to change the width.
- **Columns** shows, hides and orders the columns. **Reset to default** undoes
  this. The browser remembers columns, sorting and rows per page for each list.
- Check rows to get the actions for them below the list. Hold Shift to check a
  range. The box in the title row checks the current page. **Select all**, where
  it is offered, checks every match. Checked rows stay checked while you search
  or turn pages.
- The **…** menu of a row, or a right-click on it, acts on that row alone. It
  leaves the checked rows as they are.

## History Retention And Export

History retention policies are managed by retained-history domain. Exact
resource, network, Ping, traffic, and automatic-reachability evidence has a
fixed one-day lifecycle; it is not an operator retention policy.

`telemetry_rollups`, `telemetry_network_rates`, `telemetry_ping_rollups`,
`traffic_counter_rollups`, and `network_observations` default to a 3,650-day
final horizon. Topology graph and trend exports are derived from the unified
network-observation lifecycle. High-volume serving domains remain enabled while
collection continues.
The running worker processes durable natural owners in bounded transactions;
the bounds limit lock and write bursts, while ready work drains immediately.
Before pruning, the worker transactionally promotes settled monitoring history
through fixed UTC-aligned age tiers: 1 minute through 2 days, 5 minutes through
8 days, 30 minutes through 31 days, 1 hour through 91 days, 3 hours through 181
days, 6 hours through 366 days, and 1 day through 3,650 days. Traffic counters
retain exact minute endpoints for one day plus the current partial hour and
one sequencing predecessor. Completed older hours remain lossless through day
91 before the 3-hour-and-coarser tiers; the final traffic horizon cannot be
configured below 32 days because every monthly reset cycle must remain
reconstructable. The UI labels
the effective source resolution and does not invent fine points from coarse
history.

Automatic declared-tunnel reachability remains exact for 1 day, then follows
the retained monitoring tiers. Its separately retained latest endpoint state
continues to drive topology and OSPF decisions. Manual probes, speed tests, and
network-status evidence are not folded into automatic reachability rollups.

A stored policy override can set the batch limit or final horizon for supported
retained domains; canonical promotion boundaries and exact one-day lifecycles
remain fixed. For automatic reachability, the configured prune limit is
one total terminal-history row budget shared by exact and rollup deletion in a
worker pass. Fixed tier promotion and inactive-current lifecycle cleanup are
separate from that terminal budget. Activity, job output, server status and
gateway connection records use manual cleanup. Backup file rotation belongs
to backup plans.

Dashboard network rates are interval averages derived from cumulative interface
counters, not instantaneous samples. The console presents these RX/TX transfer
rates in decimal `KB/s`, `MB/s`, or `GB/s`; declared bandwidth and active tunnel
speed-test throughput remain bit rates in `Mbps` or `Gbps`. Active tunnel
throughput is a separate bounded-test average. See
[Telemetry metric definitions](../docs/telemetry-metrics.md) before comparing
chart rates, traffic totals, or test throughput.

```sh
cargo run -p vpsctl -- history-retention

cargo run -p vpsctl -- history-retention-upsert \
  --domain audit_logs \
  --retention-days 90 \
  --prune-limit 250 \
  --export-enabled true \
  --confirmed

cargo run -p vpsctl -- history-retention-prune \
  --domain audit_logs \
  --dry-run
```

Webhook-rule event and delivery retention honors
`webhook_rule_retention_days` from the worker config exactly; the shipped
default is 90 days. Telemetry webhooks are materialized directly from the
bounded canonical-sample cursor, so they do not create a second source-event
retention domain. Permanent webhook delivery failures remain visible until the
general retention age and then prune with their linked delivery alert evidence.
Resolved alert lifecycle history remains for 90 days. Endpoint result limits
bound each response without shortening stored history; current and unresolved
episodes are not retention candidates.

For object-backed domains, keep `--metadata-only false` only when the API has
object storage configured and the retained blobs should be deleted together
with metadata. Use metadata-only pruning when an external archival process owns
object cleanup.

Export bounded history for incident review or migration planning:

```sh
cargo run -p vpsctl -- history-export \
  --domains audit_logs,job_outputs,backup_artifacts,topology_history \
  --limit 50
```

In **Settings > Retention**, select one or several history types and choose
**Export selected** or **Clean up selected**. The cleanup review shows each
eligible manual batch. A changed set needs a fresh review. Completed batches
are left out of retries. Use **Earlier clean-ups** to find an earlier result and
check what remains. Open a history type to pause manual cleanup, preserve
stored files, change the batch size or leave a policy note.

An export can be limited to a server, a job or both. Job ID
applies to job output and activity. A server ID is supported for backup
records, server status, connections, job output and per-server metrics.
Use both filters together for one server's job output. Remove incompatible
kinds before exporting. A JSON export includes its scope and per-list limits.
Job outputs carry inline data and are limited to 200 rows. Other lists return
up to 1,000. A source in `at_limit` may have older records.

## Terminal Sessions

Open one bounded, audited terminal session:

```sh
cargo run -p vpsctl -- terminal-open \
  --session-id <session_uuid> \
  --argv /bin/sh \
  --clients edge-01 \
  --confirmed
```

After that open job is authorized, send input or resize/close the same live
session directly. These controls do not create additional jobs and do not
require another privilege assertion:

```sh
cargo run -p vpsctl -- terminal-input \
  --client-id edge-01 \
  --session-id <session_uuid> \
  --text $'uptime\n'

cargo run -p vpsctl -- terminal-poll \
  --client-id edge-01 \
  --session-id <session_uuid> \
  --replay-from-seq 1

cargo run -p vpsctl -- terminal-resize \
  --client-id edge-01 \
  --session-id <session_uuid> \
  --cols 120 \
  --rows 40

cargo run -p vpsctl -- terminal-close \
  --client-id edge-01 \
  --session-id <session_uuid> \
  --reason operator_finished
```

The agent assigns terminal input order for the selected client and session; do
not provide an input sequence. The `terminal_open` job remains `running` while
the PTY is live and becomes terminal when the session closes, exits, fails, or
is found missing. Session list, replay, control, and job-history reads reconcile
that lifecycle lazily.

List durable sessions and replay persisted output:

```sh
cargo run -p vpsctl -- terminal-sessions --limit 20
cargo run -p vpsctl -- terminal-replay \
  --client-id edge-01 \
  --session-id <session_uuid> \
  --from-seq 1 \
  --output-file ./terminal.log
```

In the browser, open **Remote > Terminal** and choose a server, or use the
**Terminal** tab of a server page. With **All servers** the servers stand
beside the list of terminals: a click on one opens a terminal there, and
**How it starts** below them sets shell, folder, user and time limits. The
console remembers these choices. On a server, **New terminal** opens another
shell the same way; the button beside it says how, and changes it. Each shell
is a tab and keeps running while you work on other pages. Everything you type
goes to the shell, including Tab, Escape and Ctrl+C.
**Past terminals** shows earlier output. If a shell is open for someone else,
**Open and past terminals** includes it for reading. Only the operator who
opened the shell can type into it. Open and past sessions remain searchable
even when hundreds of newer shells have closed. **Activity > Terminal sessions** adds
operator and audit information for accounts with those permissions.

**Disconnect** leaves the shell running. Closing it asks once. An open shell
counts as a running job, so applying settings and updating the agent wait
until the shell closes. The page shows which job is ahead of yours.

## File Transfers

Small privileged pulls and pushes:

```sh
cargo run -p vpsctl -- file-pull --path /etc/hostname --tags edge
cargo run -p vpsctl -- file-push --source ./payload.txt --path /tmp/payload.txt --tags edge --confirmed
```

Resumable transfers:

```sh
cargo run -p vpsctl -- file-transfer-upload \
  --source ./payload.bin \
  --path /tmp/payload.bin \
  --tags edge \
  --confirmed

cargo run -p vpsctl -- file-transfer-download \
  --path /var/log/routing.log \
  --destination ./routing.log \
  --clients edge-01 \
  --confirmed
```

CLI/VTY transfers wait for backend terminal state by default; `--max-polls 0`
means unlimited, and a nonzero `--max-polls` is an explicit operator cap.

Inspect sessions and materialize a completed download through server-side
handoff:

```sh
cargo run -p vpsctl -- file-transfers --limit 20
cargo run -p vpsctl -- file-transfer-handoff \
  --client-id edge-01 \
  --session-id <transfer_session_uuid> \
  --output-file ./downloaded.bin \
  --confirmed
```

In the browser, uploads and downloads start under **Remote > Files** or in the
form beside the list of **Remote > Transfers**, where a file can also be
downloaded by its path. They go on in the background, and the list shows their
progress. **Advanced transfer** starts with what that form says and adds several
servers, the size of the parts and a resume token. A transfer in parts can be
stopped and continued within its tab. **Save** fetches a
finished download again from the control plane. When you select several,
each file name includes the server and session. Files above 128 MiB
require a browser that can stream to disk.

When only recent transfers fit in the list, **Search history** finds retained
multipart transfers by server, file name, path, session, SHA-256 or job ID.
It goes on with the words and the direction you filtered the recent ones by.
The history lists each destination separately. Check an older download's
availability or open **Resume transfer** for an interrupted upload. **Recent
transfers** returns to work in this tab, including small single-job transfers.

For a multipart upload with a user or group, use an agent that supports
ownership on transfers. In the CLI and VTY, pass `--owner`, `--group` or
both. The agent checks the account at the start and again before publishing
the file. A missing account leaves the destination intact by default. Choose
**Upload without them** or `--ownership-policy ignore` if you want the file
even when the account is missing. The transfer reports that exception.

To continue in another tab, first open a running or stopped transfer in
parts. Under **Continue in another tab**, choose **Save recovery file** and
**Copy resume token**. Keep the token separately. The file contains the
server IDs, path, hash and settings. It contains no file data or token.
Stop the first transfer before switching tabs.

In the same console, choose **Advanced transfer > Load recovery file** and
paste the token. **Resume transfer** on a recorded row restricts recovery to
that server. You can also enter the original settings by hand. For an
upload, select the original file. The console checks the hash before sending
data. Multiple servers can resume at their own offsets or require one common
position. For a download, supply a saved beginning of the file if you have
one and choose a separate destination. Without a local prefix the download
starts at byte zero. The complete file is verified before it is saved.
The console forgets the token when you close or reload the tab. If you lose it, start
a new transfer.

Completed download sessions remain visible after history retention, but
handoff is actionable only when `handoff_evidence_status` is
`artifact_available` or `retained_outputs_available`. If retained chunk output
evidence was pruned, incomplete, or conflicting, the session stays in history
with `handoff_available: false` and a `handoff_unavailable_reason` explaining
why a new handoff cannot be created.

Retain a local file as a verified server-side source artifact for later
transfer reuse:

```sh
cargo run -p vpsctl -- file-transfer-source-upload \
  --source ./payload.bin \
  --confirmed
cargo run -p vpsctl -- file-transfer-sources --limit 20
cargo run -p vpsctl -- file-transfer-source-download \
  --artifact-id <source_artifact_uuid> \
  --output-file ./payload.bin
cargo run -p vpsctl -- file-transfer-upload \
  --source-artifact-id <source_artifact_uuid> \
  --path /tmp/payload.bin \
  --clients edge-01 \
  --confirmed
```

File-transfer handoffs and source-artifact downloads use the same binary
streaming path as job-output downloads, so routine downloads are bounded by the
configured artifact max rather than by the small JSON response limit. In the
browser these files are under **Remote > Transfers > Saved files**, and every
upload form can use them. If a list is long or names repeat, search by
name, file ID or SHA-256. The short digest distinguishes versions. Click
it to copy the full digest. The console verifies the contents before
adding a saved file to an upload.

### Files of one server

**Remote > Files** browses one server and edits its text files. Click beside the
folders in the path to type one. Another server in the header opens at the same
folder. Rename, move and copy never replace anything; deleting and changing whole folders ask first. The
editor shows what a save changes. It names the SHA-256 revision that was opened,
and the agent checks it again immediately before atomic placement. If a service,
package manager, or local administrator changed the file meanwhile, nothing is
written: the editor shows both versions and lets you keep editing, take the
server's version, or replace exactly the version you have just seen. Creating a
file is similarly bound to the destination remaining absent through commit.

### Files on many servers

**Run > Files** does the same thing on any number of servers. **Collect and
compare** reads a file, or a folder of up to about 150 files, from all of them,
up to 16 MiB each, and says who has which version; compare two versions line by
line, save them all, or use **Send to the others** to bring the rest in line.
**Send a file**, copy, move, permissions, owner, folders, text files and delete
are changes: the servers are resolved again, shown once, and exactly that list is
used. The path, the file and the servers stay when you choose another action;
what could destroy something is asked anew for each. The results keep their
address and offer to run the same thing again where it failed. Your last file
jobs on several servers are listed below the options and open the same results.

## User Sessions And Processes

```sh
cargo run -p vpsctl -- user-sessions --tags edge
cargo run -p vpsctl -- host-process-refresh --limit 50 --tags edge
```

Start and supervise a vpsman-managed process:

```sh
cargo run -p vpsctl -- process-start --name edge-worker --argv /usr/bin/sleep --argv 60 --tags edge --confirmed
cargo run -p vpsctl -- process-status --name edge-worker --tags edge
cargo run -p vpsctl -- process-logs --name edge-worker --tags edge
cargo run -p vpsctl -- process-restart --name edge-worker --tags edge --confirmed
cargo run -p vpsctl -- process-stop --name edge-worker --tags edge --confirmed
cargo run -p vpsctl -- process-supervisor-inventory --limit 20
cargo run -p vpsctl -- process-supervisor-inventory --client-id edge-a
```

Process inventory includes restart evidence, limit-effectiveness status, and
compact cgroup readback when the process is attached to a cgroup-v2 CPU-share
control group.

In the browser, **Remote > Processes** has everything that runs on a server under
**All** and the processes started this way under **Managed**, with restart, stop
and their log. **Remote > Services** does the same for the services of the
operating system. See [Host management](../docs/host-management.md).

Limit-bearing starts on unprivileged agents default to degraded status. Use
`--force-unprivileged` only when a best-effort attempt is intentional.

## Schedules And Job Observation

In **Run**, choose **Schedule** beside the run button for a program or script.
It opens the schedule editor with the text, server selection, terminal choice
and time limit. Saving it leaves the one-off draft in place. Timed runs send
to the saved servers together. One-off stage and offline-skip settings do
not carry over. Check the server list in the review.

**Automation > Schedules** also accepts a multiline **Script** directly.
The script runs with the configured shell and keeps line breaks and surrounding
whitespace. A command runs as a program and argument list. To use a pipe
or expansion choose **Run as a script**. Alert triggers use argument
templates. Switching the trigger keeps the draft script in the editor for
when you return to timed runs.

Create a schedule. The selector is resolved once during preview/confirmation,
and that fixed VPS target snapshot is saved with the schedule. Privilege is
verified when the schedule intent or fixed target list is created or changed;
due execution uses the saved snapshot through the durable dispatch queue:

```sh
cargo run -p vpsctl -- schedule-create \
  --name hourly-uptime \
  --command /usr/bin/uptime \
  --tags edge \
  --cron-expr "0 * * * *" \
  --catch-up-policy run_once \
  --retry-delay-secs 300 \
  --max-failures 5 \
  --confirmed
```

Use `--catch-up-policy skip_missed` to ignore missed runs, `run_once` to work
through missed intervals one worker pass at a time, or `run_all_limited` with
`--catch-up-limit <1-25>` for bounded backlog materialization.
`vpsman-worker --once` performs one bounded scheduler pass and requires no
persistent worker identity. Schedules, alert delivery, and telemetry
maintenance use independent durable owners or row claims.

Inspect schedules and their due-run history:

```sh
cargo run -p vpsctl -- schedules
cargo run -p vpsctl -- jobs --limit 20
```

In the browser, use **Automation > Schedules** for the same review flow; the
runs are listed on **Jobs > All jobs** under **Scheduled**. If tag changes make a schedule
selector resolve to a different set of VPSs, use **Update servers** to
deliberately replace the saved fixed snapshot. Select several changed schedules
to review and update their snapshots together; each schedule still uses its own
saved selector. A tag change names the schedules it affects; it never edits
them.

If a saved fixed target is later deleted, revoked, or otherwise unavailable,
due runs and **Run now** keep the reviewed schedule runnable by recording that
fixed ID as skipped and dispatching the remaining available targets. A revoked
VPS remains visible and selector-resolvable; it is unavailable for dispatch
until a new key is assigned.

Manual **Run now** runs use the same schedule job timeout source as the
worker: `worker.schedule_job_max_timeout_secs`, then the default of 3,600
seconds. The server-issued job timeout is authoritative for both.

Submitted and scheduled jobs enter the durable queue first. As soon as the
dispatcher claims any target and gives it a control deadline, the parent job is
promoted from `queued` to `running`; individual targets then move through
`dispatching` and `running` as gateway and agent ACKs arrive. A
`control_timeout` target is terminal. Late final output after that timeout is
kept as diagnostic output evidence, but it does not rewrite the target or job
terminal state. Observe jobs with polling commands and run an explicit
compensating operation when a completed result needs recovery:

```sh
cargo run -p vpsctl -- job-follow --job-id <job_uuid>
cargo run -p vpsctl -- job-targets --job-id <job_uuid>
cargo run -p vpsctl -- job-target-status-download \
  --job-id <job_uuid> \
  --output-file ./job-status.tar
cargo run -p vpsctl -- job-outputs --job-id <job_uuid>
```
