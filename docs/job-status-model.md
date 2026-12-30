# Job Status Model

VPSMan uses one canonical job lifecycle across API, database, CLI, frontend, gateway dispatch, worker schedules, and generated frontend contracts.

## Jobs

Job statuses are:

- `queued`: the job has been accepted and no unfinished target has been
  claimed by the dispatcher yet.
- `running`: at least one target has been claimed for dispatch, is waiting for
  gateway/agent ACK, or is actively running, and terminal aggregation has not
  completed.
- `completed`: every target completed successfully.
- `partial_success`: at least one target completed successfully and at least one target did not.
- `skipped`: the job had zero durable targets, or every durable target was skipped by backend capability policy.
- `rejected`: job creation was rejected before dispatch.
- `failed`: target results were terminal and failed without any completed target.
- `agent_timeout`: at least one target timed out inside the agent command runtime and no target completed.
- `control_timeout`: at least one target exceeded the API/gateway control deadline and no target completed.
- `canceled`: target cancellation completed and no target completed.

## Targets

Target statuses are:

- `queued`: durable target exists and is eligible for dispatcher claim.
- `dispatching`: dispatcher has claimed the target and is waiting for gateway/agent ACK or final output.
- `running`: agent ACK was received and final output is still outstanding.
- `completed`: final output completed with exit code `0`. A self-restarting
  agent update also requires a matching post-restart heartbeat.
- `skipped` means the control plane deliberately withheld execution, for
  example because the host is suspended or lacks a required capability.
- `rejected`: gateway or agent rejected the target before command execution.
- `failed`: final output completed with non-zero exit code or dispatch preparation failed.
- `agent_lost`: backend has positive evidence that the executing agent process
  restarted or was otherwise lost before final output.
- `agent_timeout`: final output reported agent-side timeout.
- `control_timeout`: backend control deadline expired before final output.
- `canceled`: operator cancellation completed before target completion.

### Agent updates that restart themselves

A manifest check can choose a different binary on each architecture. The
control plane keeps the approved SHA-256 on that job target. An explicit
switch already names the expected SHA-256 in the request. An agent's final
command record closes its own stream. On a successful installation with
automatic restart, the target stays running until the new process reports
the matching activation job ID and binary hash. This also handles a
restart that interrupts the last output delivery. Only then may a staged
update advance. A different hash fails the target. A missing heartbeat
at the original deadline yields `agent_lost`.

An up-to-date check, a download without activation, or a switch with manual
restart ends with the command result. A successful manual switch or rollback
describes the file on disk. The operator still has to restart the process.

Fleet readers can review target states, exit codes, the original operation
and the status archive. Reading output, comparing payloads or seeing stage
details requires `jobs:read`. Without it, an operator with job write access
can still start a fresh job. Repeating a multi-server request with unknown
previous delivery order explicitly shows **All at once** in the review.

### Approval decisions and dispatch

**Jobs > Approvals** lists requests that still need action first. The badge
includes both pending decisions and saved approvals awaiting dispatch.
Use the status filter to separate them, or combine a server, requester,
reviewer, time and reason in the search box. A fleet selection narrows the
list by exact server ID. A decision still covers the **entire** original
request, including targets outside the filter.

If the response to a decision is interrupted, the console reads that
approval by ID. An approved request without a job offers **Retry dispatch**
with the same job ID. A recorded job can be opened directly. If the read
also fails, **Check status** reads again without resubmitting a decision.

## Searching Job history

The job list shows a short ID, the authorization class for privileged jobs
and the creation time. **Created** is when the control plane recorded the
job. A server may start it later. **Took** includes that wait. Open the
submitted request for the full ID, authorization and exact timestamp.

Search rows can include `preview_target_client_ids` in server ID order. The
preview covers a single host or both ends of a pair and stops at two for
larger jobs. Names follow current inventory. A removed host keeps its ID.
Use `target_count` for the total. Open the job to inspect every target.
Search, repeat, approvals and dispatch always use the full applicable set.

Select rows on several pages to copy the exact job IDs together. The
toolbar counts selected jobs outside the current page. Narrowing a search
to zero results preserves the selection until you clear it.

Use **Jobs > In stages** to find every retained rollout. The expression
`rollout = paused` finds jobs waiting for a decision, even outside the most
recent page. Other values are `running`, `completed`, `aborted` and `none`.
`rollout != none` includes every staged job. Access to this field and its
per-page stage counts requires `jobs:read` in addition to `fleet:read`.
Job details, the recent list and search results include `has_rollout` for
readers with those grants. Ordinary jobs report `false`. A missing field
leaves delivery order unknown. A client reading an older API can still
look up the job's rollout directly.
Opening the job fetches the complete plan and its current review hash.

The search box on **Jobs** covers all retained executions on the server. The
Home/CLI recent job list and retention policy are unchanged. The tabs above it
(**Running**, **Failed**, **Mine**, **Scheduled**, **In stages**) narrow the same
search. Opened folders, parts of file transfers, checks and settings that were
applied are hidden unless **Show background steps** is on or the search names them. Hover the
search input for syntax help, or a dropdown suggestion for its field description.
Invalid expressions turn the input red; the tooltip explains the error. The
previous valid results remain explicitly labeled until the expression is corrected.

Examples:

```text
type = runtime_config_sync && status in [failed, partial_success]
type != network_routing_status && created_at >= now-24h
target = v-11 && duration > 30s
(status = failed || status = agent_timeout) && privileged = true
target_result = "id = v-11 && status = failed && exit_code != 0"
```

Combine conditions with `&&`, `||`, `!` and parentheses; adjacent terms imply
AND. Comparisons use `=`, `!=`, `<`, `<=`, `>` and `>=`, with ordered comparisons
available for numbers, durations and timestamps. `field:value` is equality.
Use `in [...]` or `not in [...]` for lists. Text equality is case insensitive;
`*` and `?` are wildcards, while `%` and `_` are literal. Bare text searches job
metadata and recorded target IDs/current VPS names. Quote text containing spaces.
Regex list entries, such as `type in [/^network_routing_/]`, must be accepted by
both the shared expression parser and PostgreSQL; regex matching is case sensitive.

| Fields | Meaning |
| --- | --- |
| `type`, `status`, `id`, `target_count`, `privileged` | Stored job identity, result and authorization metadata |
| `target` | Any recorded target ID or its current VPS name |
| `actor_id`, `actor`, `source` | Operator ID/current username; source is `operator`, `automation` or `schedule` |
| `schedule_id`, `schedule`, `schedule_lineage`, `causation_id` | Stored schedule/causation IDs and current schedule name |
| `created_at`, `completed_at`, `duration`, `age`, `timeout` | Creation/completion, elapsed job time, age and configured timeout |
| `payload_hash`, `resource_kind`, `resource_id` | Stored payload/resource metadata |
| `target_result` | Quoted conditions that must hold for the **same** target |

Within `target_result`, fields are `id`, `name`, `status`, `exit_code`, `message`,
`started_at`, `completed_at`, `deadline_at`, `duration`, `dispatch_attempts`,
`last_dispatch_error` and `capability_reason`. Job status and target status are
distinct. `target_result != "..."` means no target matches that expression;
likewise `target != v-11` requires that none of the targets match. Historical IDs
remain searchable after a VPS is removed. Names reflect current metadata, not a
historical name snapshot. Current operator names require administrator access;
current schedule names require `schedules:read`. ID searches retain the normal
`fleet:read` history permission.

Durations accept `ms`, `s`, `m`, `h`, `d` and `w`; bare numbers mean seconds. Job
duration retains its displayed meaning: completion minus creation, including
queue time. Target duration measures completion minus target start. Incomplete
durations are unknown: use `duration = null`, not a numeric comparison. Missing
scalar values support `= null` and `!= null`; negating a comparison does not turn
an unknown value into known evidence. Timestamps accept ISO timestamps with an
offset, UTC dates, `now` and relative values such as `now-24h`.

The existing column sorts and page-size control operate on the full result set.
Continuation uses sort values plus job ID, without a deep-offset history cap.
Each page reports an authoritative matching count. Creation/reference time is
anchored while continuing a query, so jobs created after that boundary are
excluded and relative ranges agree. Status remains live: an execution can leave a
filter or move when a mutable sort value changes. Refreshing page one includes
new arrivals. Live refresh preserves the query and selected job details.

The API exposes `POST /api/v1/jobs/search` (`q`, `limit`, `sort`, `cursor`, optional
`target_client_ids`),
`GET /api/v1/jobs/search/fields`, and `GET /api/v1/jobs/search/values`. Search
limits bound expression complexity (16 KiB, 256 AST/list nodes, 1,024 tokens and
64 nested groups), not retained history. Value hints return up to 20 candidates;
searching a value never requires it to appear in that dropdown.

The optional ID array matches a job once if any recorded target is in
the set. Matching is case-sensitive and includes historical targets. An
empty array matches no jobs. A missing array leaves the target filter open.
The cursor is tied to the set of IDs as well as the query, sort and page size.

### Other retained records

`POST /api/v1/terminal-sessions/search` and `POST /api/v1/job-artifacts/search`
use the same expression grammar with fields specific to each inventory.
Pass `q`, `sort`, `limit`, `offset` and an optional `client_ids` array. The
response includes the allowed field descriptions, the matching count and the
requested page. Search conditions apply before paging. Try
`opened >= now-7d && dropped > 0` for terminal output gaps and
`type = Backup && size >= 1048576` for backups of at least one MiB.

`GET /api/v1/jobs/{job_id}/audit` lists the events for one job. Earlier
terminal events without a job reference are matched by the pair of server ID
and terminal session ID. The list supports `limit` and `offset`.

## Rules

- The database `jobs.status` and `job_targets.status` CHECK constraints are the durable truth boundary.
- Job creation checks availability under each target's lifecycle lock.
  Concurrent liveness updates can proceed. If PostgreSQL aborts creation
  because of a deadlock, the API retries the transaction once with the same
  job ID and rechecks the targets. An uncertain commit is never retried.
- The final check before sending verifies the claimed attempt, current
  client and agent process, and any transfer owner. Ordinary heartbeat
  writes can proceed during that check. A confirmed PostgreSQL deadlock
  rollback permits one fresh database check under the same claim. This
  retry does not issue another gateway command or extend the deadline.
- UIs use `target_count`, `target_counts.total`, and canonical target records for progress; there is no separate dispatch-admission count.
- Claiming any queued target promotes the parent job from `queued` to `running`
  before agent ACK, so a dispatching target is never represented by a still
  queued parent job.
- `skipped` is neither success nor failure at target level. Jobs with completed plus skipped targets aggregate to `partial_success`; all-skipped jobs aggregate to `skipped`.
- Availability is contextual display only. Offline fixed targets remain target records until backend deadline, then become `control_timeout`.
- `agent_lost` is a target-level terminal unsuccessful status. Parent jobs
  aggregate it through the existing unsuccessful job statuses; there is no
  separate job-level `agent_lost` status.
- `max_timeout_secs` is the agent execution budget. The API control deadline adds
  dispatch/ACK, internal HTTP/event-post, and `control_deadline_grace_secs`
  grace time so healthy long-running commands near their own timeout are not
  mislabeled as `control_timeout` because of gateway/API latency. The accepted
  execution-budget maximum is `timeout.max_job_timeout_secs`. Privilege
  verification, fleet snapshots and bulk target resolution return it as
  `max_job_timeout_secs`.
  The default is the smaller of 3,600 seconds and this maximum. The job
  signature must cover the effective value. The API rejects explicit limits
  above the maximum.
- Approval and dispatch are separate commits. An approved request with
  `job_recorded: false` has no matching job yet. After resolving the reported
  dispatch error, retry the same approval. Its decision, reviewed parameters
  and job ID are preserved. Check the existing job when `job_recorded` is true.
- `agent_lost` and `control_timeout` are deliberately separate. `agent_lost`
  requires positive restart/loss evidence such as a changed agent process
  incarnation or a missing expected update activation heartbeat. `control_timeout`
  means the immutable control deadline elapsed without proof that the process
  restarted.
- `control_timeout` is a terminal control-plane decision. Late command output
  after a target is terminal is accepted only when it is an exact duplicate of
  already durable output. New or conflicting late output is rejected and must not
  rewrite output history, target state, or parent job state.
- Agent-side timeouts are reported as structured `command_timeout` status
  output and map to `agent_timeout`. Operator cancellation is operational for
  active shell/script/PTY children, backup, restore, runtime config sync,
  network status/probe/speed-test, resumable file-transfer steps, and terminal
  operations:
  cancel requests are acknowledged as accepted while the worker is still
  finalizing, the agent interrupts the operation through its cancel token, and
  the terminal target state becomes `canceled` only after the agent emits
  structured `command_canceled` output. Cancellation can occur after a command
  has already changed host state; operators should use status output and normal
  rollback/remediation workflows to inspect partial effects. For resumable
  uploads, cancellation before a chunk temp-file write or before commit's final
  move reports canceled; once a chunk write or final move has succeeded, the
  completed transfer status wins. Resumable download chunks do not mutate host
  state and can cancel before stdout/status is emitted.
- Runtime config sync uses per-client pending/apply state. Operator mutations,
  configuration-preset changes, and per-VPS override changes stage pending
  config and queue normal
  `runtime_config_sync` jobs. A target that completes promotes only that
  client's matching pending config to applied; skipped, failed, canceled, or
  timed-out targets mark pending state failed and leave the previous applied
  config unchanged. Agent reconnect reload checks compare the agent's reported
  content hash with freshly composed database desired state. A failed pending
  record remains failure evidence; it does not become desired state or suppress
  a later repair.
- A `terminal_open` job is the authorization and lifecycle record for exactly
  one terminal session. It remains `running` while the agent PTY is live.
  Terminal input, resize, replay, and close do not create child jobs. A close or
  normal exit completes the opener. Canceling the job asks the agent to stop
  the PTY process group. Its final `command_canceled` result closes the
  session and marks the opener `canceled` in the same transaction. A request
  acknowledgment alone leaves the job running. Rejection, delivery failure, a missing
  session, or a changed agent process incarnation fails it. Terminal session
  list, replay, control, and job-history reads reconcile this relationship
  lazily so a stale opener is not shown as running after the operator uses it.
- Final output must be durably recorded before a target is marked terminal.
  Job-finished side effects are published only after both output and terminal
  target state are durable. Backup artifact auto-recording from async gateway
  ingest is best-effort after target/job finalization; failure to stage or store
  the artifact must not prevent the parent job from reaching a terminal state.
- Gateway forwarder delivery is RAM-first. Forwarder events remain in memory up
  to the configured RAM cap, spill to gateway disk spool when required, replay
  pending spool files after restart, and defer pending events to the spool
  during bounded graceful shutdown. Spool files are promoted with a temp-file
  write, best-effort fsync, atomic rename, schema version, and body checksum;
  corrupt startup entries are quarantined and do not block gateway start.
  Startup replay reposts spooled command outputs through normal ingest so the
  API can classify inserts, exact duplicates, conflicts, late-terminal output,
  and payload-hash mismatches with one consistency path. Command-output retry
  retention defaults to 24 hours and can be adjusted with
  `[gateway].command_output_event_ttl_secs` or the
  `VPSMAN_GATEWAY_COMMAND_OUTPUT_EVENT_TTL_SECS` override. Transport failures,
  rate limits and server errors retry in order. When the API permanently
  rejects command or terminal output because of invalid data, a missing
  target or a conflicting result, the gateway counts a protocol conflict
  and continues with the next event. Inactive sessions still go through
  the normal replay check. **Settings > Health > Gateway** reports the number
  refused separately from the number of repeat attempts. The refusal counter
  is absent on older gateways.
  **Output delivery** lists the 50 most recently affected command or terminal
  output events in gateway memory. Each repeat failure updates its event.
  A recovered event reached the API, which by itself cannot establish that
  a job succeeded. This list resets on gateway restart, independently of
  the historical chart range. Only the diagnostic category, HTTP status,
  timestamps, attempt count, host and job references and output sequence are
  needed to investigate. The gateway retains no payloads in this list. Queue pressure must
  not delete already spooled forwarder files; they remain on disk for later
  replay. This is controlled-restart safety, not hard-crash durability for every
  RAM-resident event. Accepted residual loss boundaries are spool disabled, disk
  cap or disk write failure, hard gateway process crash before a RAM-resident
  event is spooled, and sustained overload beyond configured retention.
- Job finalization is idempotent and repairable. The first process that
  transitions a job from non-terminal to terminal emits terminal side effects.
  Later refresh/replay paths may repair deterministic domain state, such as
  tunnel-plan execution records, without double-incrementing schedule failure
  counters or moving a schedule backward after a newer job has already
  completed.
- Job output rows are first-writer-wins by `(job_id, client_id, seq)`. Same
  duplicate rows are no-ops; conflicting replay rows are audit evidence and do
  not overwrite previously durable output. Agent duplicate replay uses exact
  in-memory output when still retained. Once only the compact disk ledger
  remains, the agent does not pretend exact artifacts or terminal status bytes
  are available; it emits a distinct `duplicate_job_replay_unavailable` failed
  status that includes original-output metadata for operator review.
- A structured command status must fit in 32 KiB. If the result exceeds
  this limit, the agent reports `job_status_output_too_large` and the target
  fails. For directory listings, request fewer entries per page. Use file
  download for large text files. Check the server before repeating a change
  because the operation may already have taken effect.
- Schedule failure controls distinguish neutral aggregate states from target
  operational failures. `completed` clears failure controls. `skipped` and
  `canceled` are neutral. `partial_success` preserves existing failure state
  unless one or more targets ended as `failed`, `rejected`, `agent_lost`,
  `agent_timeout`, or `control_timeout`, in which case the schedule records the
  operational failure instead of treating the run as healthy.
- Frontend TypeScript status unions come from `vpsman_common` via `frontend/src/generated/protocolContracts.ts`; frontend code must not maintain separate status alias lists.

## Desired-State Reconciliation

Runtime config, managed tunnels, port forwarding, and configuration-preset
changes use one operator model:

1. **Desired saved** means the control plane durably accepted the requested
   state. It does not mean the VPS changed.
2. **Dispatch outcome** records, per VPS, whether an apply job was queued. A
   partial queue failure returns the saved desired state and the affected VPS,
   reason, and recovery guidance instead of converting the whole response into
   an ambiguous error.
3. **Job outcome** records whether the agent accepted and completed the exact
   generation. Queued and running are progress states, never success.
4. **Applied evidence** is promoted only for the matching generation and
   content hash. Delayed jobs cannot overwrite or falsely confirm newer state.
5. **Runtime observation** reports host evidence separately from apply status.
   A matching apply is not a tunnel reachability test, and observed drift is
   not silently repaired during an otherwise stable session.

A configuration save returns the per-server `desired_revision` for the
handoff. Compare it with both `source_revision` and `reconciled_revision`
from `/api/v1/runtime-config/apply-state`. A successful earlier job alone
cannot confirm the save. When both revisions match, check for a pending
attempt or a failure before relying on applied evidence. A newer source
revision supersedes the earlier save. A capability skip settles that
attempt as failed and keeps the reason for the operator.

**Send again** on a tunnel requests another reconciliation of both
endpoints, even if the plan has not changed. The lifecycle request includes
`reapply: true`, the current enabled state and the reviewed plan revision.
Changing that plan in the meantime requires another review.

The agent keeps its hash-verified last accepted config across API/gateway
disconnects and reconciles it on process or system restart. On reconnect it
requests only declared resources that have explicit drift or incomplete-startup
evidence; it does not discover or adopt unmanaged host resources. The API then
supplies current database desired state. Runtime convergence after deletion
remains pending until the agent reports matching absence, even when its
desired-state declaration has already been retired. Tunnel-plan deletion commits
immediately and queues the complete plan-free desired state for both endpoints;
an offline endpoint removes the old declaration on reconnect. Domains that
intentionally retain a removal-pending record, such as port forwarding, expose
their own explicit administrative forget action for a permanently unreachable or
decommissioned VPS.

Operator surfaces must state all four relevant facts when they differ: what was
saved, which targets queued, what has applied, and what the agent currently
observes. Failures include the affected target and a reason or, when internal
details cannot be exposed safely, an explicit statement that no success is
assumed plus where to inspect and how to retry. A status code or a bare
`error`/`failed` label is not sufficient action feedback.

Durable identity mutations use the same boundary. VPS deletion, key rotation,
and key revocation return the committed primary record plus typed `post_commit`
outcomes for gateway-session disconnect and terminal-event reconciliation.
Deleting a tunnel endpoint additionally returns per-peer runtime cleanup
dispatch outcomes. A failed post-commit operation must not turn a committed
mutation into an HTTP error that invites duplicate submission; the response
states the remaining exposure and the exact recovery surface. Normal job
acceptance and agent hello ingest likewise remain accepted after their durable
write if terminal-event publication must be retried by the durable dispatcher.

### Operator-visible error contract

Every application-generated non-success API response carries three distinct
fields: a stable `error` code for automation, an operator-safe `message`
describing the cause or impact, and `recovery` guidance for the next safe
action. Framework-level request parsing errors retain their explicit parser
reason and receive the same status-aware recovery guidance in frontend and CLI
clients. Internal server details remain in API logs; a 5xx response explicitly
says that no success is assumed instead of leaking database, filesystem, or
credential material. The frontend and `vpsctl` preserve this information rather
than reducing failures to a status code.

Successful HTTP responses with unreadable JSON are also failures at the client
boundary. The frontend says that current state cannot be inferred and directs
the operator to refresh before repeating a mutation, which avoids accidental
duplicate submissions after a malformed proxy or server response.

## Download Archives

Job details offer a combined download and individual exports:

- `Download all` archives all target execution metadata at the root
  (`targets.json` and `<target>_status.json`), all retained output streams under
  `outputs/<target>/<stream>.bin`, and completed file-download payloads and their
  metadata under `files/`. Output streams include structured `status` chunks and
  `pty` output, concatenated in sequence order without changing their bytes.
  Separate directories prevent file payloads from colliding with output or
  execution-status filenames. It exports the whole job, independently of the
  loaded output page, filters, or comparison selection.

- `Download outputs` archives retained output payload streams by target, such
  as `stdout.bin` and `stderr.bin`.
- `Download files` archives completed file-download payloads at
  `<target>/<filename>` and adds root-level `<target>_status.json`
  file-download metadata. A real downloaded file named `status.json` remains a
  normal target file at `<target>/status.json`.
- `Download status` archives target execution status only. It contains root
  `targets.json` for all target records plus root-level
  `<target>_status.json` entries for each target.

Target execution metadata includes the stable `client_id` and current
`display_name`, matching the fleet name used by the console. A retained target
whose client record is absent keeps its ID and has a null display name. Names
are not historical snapshots and are not used as archive paths.
Client-ID path components preserve letters, digits, hyphens, underscores and
ordinary dots. Other bytes and the standalone `.` / `..` components are
percent-escaped, so IDs such as `edge:a` and `edge_a` remain distinct on
extraction. Ordinary IDs such as `v-123` keep their existing paths.

The combined download requires both existing `fleet:read` and `jobs:read`
permissions. It uses the existing output row, stream-size and aggregate payload
limits; named file copies count toward the aggregate limit as well as raw output.
Targets without output remain in the archive. Missing or deleted payloads,
integrity failures and limit violations are reported rather than silently
returning a partial export. Individual export contents are unchanged apart from
the additional display-name metadata in target statuses; they use the same
unambiguous client-ID path encoding as the combined archive. Payload filenames
retain their existing normalization.

## Shared Workflow Contracts

The same ownership rule applies to command and adjacent workflow models:

- Command safety, confirmation requirements, canonical command type labels, and command-template display groups are defined in `vpsman_common` and generated into frontend contracts.
- Command templates store backend-derived `command_type`; user-facing grouping is `display_group`. API-owned built-in command templates provide immutable default job parameters, while user-defined command templates remain operator editable.
- Terminal session state/status/event, file-transfer direction/status/event/command type, backup/restore/migration/tunnel/update-release statuses, and topology evidence statuses are closed generated vocabularies.
- Generated frontend contracts also include status-class maps for closed workflow domains. Frontend code may use generic `statusClass` only for free-form display values outside these canonical models.
- API, CLI, agent, worker, database constraints, frontend types, mocks, and tests must update through `vpsman_common` first. Adding a new workflow state without regenerating contracts and updating constraints is a contract drift bug.
