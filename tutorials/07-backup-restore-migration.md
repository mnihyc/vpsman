# Tutorial 07: Backup, Restore, And Migration

Backups and restores are privilege-gated workflows. Agents emit plain tar
backup artifacts, and operators stage a verified archive on the target agent
before dispatching restore or migration restore jobs. The API stores backup
artifact metadata and local-disk object-store bytes by default. S3/MinIO-
compatible object storage is implemented as an optional adapter for deployments
that need remote backup or update artifact storage, and is covered by
adapter-specific smokes.

Object storage is deployment configuration, not a per-VPS configuration
preset. Backup readiness comes from the backup workflow and retained artifact
evidence; it is not represented by a synthetic “source” preset.

## Schedule Backup Policies

To reuse an existing backup, open it in **Run** and choose **Create backup
plan**. The same action is in a saved backup command’s menu. Files, link and
missing-file choices and suggested servers carry over. Set the schedule and
retention there. Choosing **Schedule** from a saved command instead creates
a timer without a retention policy. Edit that timer in **Automation**.
Plans open in **Backups**, including when reached from **Automation**.

Create a policy for a client, pool, or tag selector. Privilege is verified when
the policy schedule is created or changed. After that, the worker creates due
runs and dispatches saved backup intent at schedule time, producing the same
per-target backup request and plain backup artifact history as a manual
`backup-run`.

```sh
cargo run -p vpsctl -- backup-policy-upsert \
  --name nightly-edge \
  --paths /etc/hostname \
  --include-config \
  --tags backup-critical \
  --cron-expr "0 3 * * *" \
  --retention-days 30 \
  --keep-last 7 \
  --rotation-generation keyring/v2 \
  --confirmed
```

Inspect policies:

```sh
cargo run -p vpsctl -- backup-policies
```

The CLI and VTY load 200 policies by default. If a page reaches its requested
cap, they explicitly warn that more may exist; continue with
`backup-policies --limit 200 --offset 200`.

Policies with malformed stored cron or no future occurrence remain visible with
an empty `next_runs` list and an explicit `cadence_error`. If an enabled invalid
policy becomes due, the worker creates no job, disables it, records
`schedule.due_failed`, and emits `schedule.failed`.

Use **Edit** on the plan in the console to repair the complete policy, or pass
its schedule UUID to the same CLI command:

```sh
cargo run -p vpsctl -- backup-policy-upsert \
  --schedule-id <policy_schedule_uuid> \
  --name nightly-edge \
  --paths /etc/hostname \
  --include-config \
  --tags backup-critical \
  --cron-expr "0 3 * * *" \
  --retention-days 30 \
  --keep-last 7 \
  --rotation-generation keyring/v2 \
  --disabled \
  --confirmed
```

The update replaces the full reviewed definition rather than patching selected
fields, so include every intended path, target, retention, and rotation option.
Updates require `--retention-days`, `--keep-last`, and an explicit rotation
choice; pass `--rotation-generation <id>` to retain/set one or
`--clear-rotation-generation` to clear it. Omission is rejected instead of
silently applying create defaults or clearing metadata. A valid update clears
the cadence and prior failure state. Direct API `PUT` callers must send every
material field; use an explicit `rotation_generation: null` to clear rotation
rather than omitting it. `--disabled` keeps
the repaired policy paused; omit it only when automatic runs should resume.

Preview or apply policy-linked retention pruning. Dry run is safe and returns
the per-policy rows that would be pruned. A confirmed non-metadata-only prune
also deletes linked object-store keys; `--metadata-only true` clears server
metadata while leaving stored objects untouched.

```sh
cargo run -p vpsctl -- backup-policy-prune --dry-run

cargo run -p vpsctl -- backup-policy-prune \
  --schedule-id <policy_schedule_uuid> \
  --metadata-only false \
  --confirmed
```

In VTY:

```text
backup-policies
backup-policy-upsert nightly-edge --path /etc/hostname --include-config tag:backup-critical --confirmed
backup-policy-upsert nightly-edge --schedule-id <policy_schedule_uuid> --path /etc/hostname --include-config --retention-days 30 --keep-last 7 --rotation-generation keyring/v2 --disabled tag:backup-critical --confirmed
backup-policy-prune --dry-run
```

For routine cleanup, run the worker with opt-in metadata-only retention pruning:

```sh
VPSMAN_POSTGRES_URL=postgres://... \
  target/debug/vpsman-worker --once \
  --backup-policy-prune-enabled \
  --backup-policy-prune-limit 50
```

The worker checks up to the configured number of plans per round. Each
plan’s `retention_days` and `keep_last` decide which backups qualify. The
worker keeps stored bytes unless object deletion is explicitly enabled.
With deletion enabled, the scan queues eligible files. Activity shows
the queue receipt and a separate removal event for each completed deletion.

```sh
VPSMAN_POSTGRES_URL=postgres://... \
VPSMAN_BACKUP_OBJECT_STORE_DIR=.tmp/objects/backups \
  target/debug/vpsman-worker --once \
  --backup-policy-prune-enabled \
  --backup-policy-prune-delete-objects
```

Backups are deleted from the storage they were written to, a folder or S3.
Give the worker the same storage settings as the API. For a preview or
one-off cleanup, use **Clean up** under **Backups > Plans** in the console or the
explicit API, CLI or VTY prune action.

**Settings > Stored files** lists protected archives alongside
other matches. **To free** counts bytes eligible for deletion. **Download
full list** saves the complete review, including exclusions. In the CLI or
VTY, use `artifact-cleanup-preview --include-all` with the same expression
and domains. If eligibility,
size or identity changes before submission, check the selection again.
An archive linked to a backup request stays available to Restore, even when
the same job removes unrelated files. The worker checks for new references
as well. The history shows skipped files and actual bytes freed.

## Request And Run A Backup

Create a metadata request:

```sh
cargo run -p vpsctl -- backup-request \
  --client-id edge-a \
  --paths /etc/hostname \
  --include-config \
  --confirmed
```

Run a privilege-gated backup job:

```sh
cargo run -p vpsctl -- backup-run \
  --paths /etc/hostname \
  --include-config \
  --clients edge-a \
  --confirmed
```

`backup-run` records one request per job and target. Repeating the same
paths in a new job creates a distinct recovery point. A separate metadata-only
`backup-request` stays available for an explicit upload or handoff. If the agent emits a valid
plain backup artifact and the backup object store is configured, the API
links the artifact automatically after the output row, target state, and parent
job terminal state are durable. Auto-linking is best-effort; if object storage
or artifact validation fails, the backup job still reaches a terminal state and
the retained output can be handed off manually.

Selected backup paths do not follow symlinks by default. Use
`--follow-symlinks` only when the reviewed backup scope intentionally includes
the symlink target bytes; the choice is recorded with the backup request,
policy, job, and artifact metadata.

A selected directory captures regular files recursively. Direct backups are
bounded configuration snapshots, not unbounded application-data backups: a
scanned-path ceiling bounds traversal, while file count, uncompressed bytes,
and archive bytes bound captured content.
The usual choices in the console therefore cover host, service, reverse-proxy,
and Docker daemon configuration; they do not claim to protect Docker volumes or
arbitrary `/srv` and `/opt` data. A VPS whose chosen paths hold more than the
limit (1 MiB by default) makes no backup at all, so keep the scope small.

Missing selected roots fail by default. For a reviewed cross-distribution or
heterogeneous-fleet scope, add `--skip-missing-paths`. Only roots that do not
exist are omitted; unreadable paths, traversal errors, size limits, and an empty
captured scope still fail. The artifact status records omitted paths and
reasons. In the console **Skip paths a server does not have** is on for new
backups and plans, and choosing **System settings**, **Web server** or
**Docker** turns it on.

```sh
cargo run -p vpsctl -- backup-run \
  --paths /etc/nginx,/etc/caddy \
  --skip-missing-paths \
  --tags web \
  --confirmed
```

Inspect artifacts:

```sh
cargo run -p vpsctl -- backup-artifacts
```

If the backup job completed but the artifact did not auto-link, promote the
retained plain stdout into the object store (**Recover the file** in the
console). By default, recovery uses the exact job recorded on the request.
If its output has expired, recovery stops. To deliberately use another job,
supply `--job-id`. The control plane checks for the same server and backup
scope. A manually created request with no job association uses the newest
matching job with retained output unless you supply an ID.

Recovery keeps the original request, records the job that supplied the file,
and uses its capture time for freshness and restore. A plan counts the age of
a file from when it was stored, so a recovered file starts anew. **Cleaned
up** requires a recorded cleanup. Older records with no proof of removal say
**No file**. An intentional replacement uses a new storage path after cleanup.

An explicit recovery can be run with

```sh
cargo run -p vpsctl -- backup-artifact-handoff \
  --backup-request-id <backup_request_uuid> \
  --job-id <backup_job_uuid> \
  --confirmed
```

If you already have a plain backup artifact file, upload it into the local
object-store-backed artifact registry:

```sh
cargo run -p vpsctl -- backup-artifact-upload \
  --backup-request-id <backup_request_uuid> \
  --object-key backups/edge-a/example.tar \
  --artifact-file ./artifact.tar \
  --confirmed
```

For larger plain backup artifact files, use the server-mediated chunked session.
The API validates the final size, SHA-256, tar manifest, and object-key
uniqueness before linking metadata:

```sh
cargo run -p vpsctl -- backup-artifact-upload-chunked \
  --backup-request-id <backup_request_uuid> \
  --object-key backups/edge-a/example-large.tar \
  --artifact-file ./artifact.tar \
  --chunk-size-bytes 4194304 \
  --confirmed
```

Stored artifact upload and download paths share the same configured API
artifact limit. The default maximum is 128 MiB; set
`api.artifact_max_bytes` in the suite config or `VPSMAN_ARTIFACT_MAX_BYTES` in
the API environment to change it. Values are clamped between 1 MiB and 4 GiB.
`api.job_output_artifact_min_bytes` remains only the threshold for externalizing
large job output chunks to object storage.

In the official Compose deployment, Nginx allows `25m` per `/api/` request so
the current Base64-expanded JSON request envelopes fit. This does not reduce the
artifact limit: large backup artifacts use the chunked command above (4 MiB
chunks by default), and downloads use binary streaming rather than one large
JSON request.

For an explicit S3/MinIO-backed deployment, configure the full
`VPSMAN_OBJECT_*` set for the API and the worker, or fill in the object storage
under **Settings > Control plane** and restart both. A folder for backups
always wins, and the shipped `config/vpsman.toml` names one, so clear
`storage.backup_object_store_dir` first. Files that are already in the folder
are not moved. Copy them to the bucket under the same names.

The adapter uses path-style SigV4 over the configured endpoint, rejects
duplicate objects with `HEAD` before `PUT`, and streams verified downloads
through a temporary spool file with configured size and hash validation before
responding to the client:
Remote object-store endpoints must use `https://`; plaintext `http://` is
accepted only for loopback/local MinIO endpoints such as `localhost` or
`127.0.0.1` used by development smoke tests.

```sh
bash scripts/smoke-s3-backup-artifact.sh
```

## Plan And Run Restore

```sh
cargo run -p vpsctl -- restore-plan \
  --source-backup-request-id <backup_request_uuid> \
  --target-client-id edge-b \
  --confirmed
```

Restore from an archive staged through a completed file-transfer upload on the
target agent. The restore request selects that transfer record; restore scope is
derived from the backup request, while path, size, and SHA-256 are derived from
the recorded transfer and matching backup artifact. Operators do not type
restore archive paths or hashes into restore-run; those values come from the
selected upload record.

The CLI and VTY generate restore destinations under
`/var/lib/vpsman/restores` by default. For sandbox agents, set
`VPSMAN_RESTORE_DESTINATION_ROOT_BASE` to another absolute base directory before
creating restore plans or restore runs.

```sh
cargo run -p vpsctl -- file-transfer-upload \
  --source ./backup.tar \
  --path /tmp/vpsman-restore-backup.tar \
  --clients edge-b \
  --confirmed

cargo run -p vpsctl -- restore-run \
  --source-backup-request-id <backup_request_uuid> \
  --target-client-id edge-b \
  --archive-transfer-session-id <completed_upload_session_uuid> \
  --confirmed
```

## Roll Back A Restore

One directory can contain far more files than the number of selected paths.
**Undo restore** and `restore-rollback` support the backup limit of 16,384
files, 16 MiB of restored data and an 8 MiB list of file names and metadata
per request. A failed post-restore command still allows undo of the files
it wrote. Older agents may have marked their large restores unavailable for
undo. Keep the agent, API and console up to date for new restores.

**Undo restore** starts with all outstanding files selected. Expand **Choose
files** to search and select a subset. Search keeps the selection until you
choose **Only matches**. A new review leaves out files from completed undo
jobs and those still in progress. For unusually long paths, select a smaller
set and return for the rest.

Keep all status rows for the restore job. A large report has numbered
`restore_report_part` rows followed by a summary with `report_parts` and
`report_bytes`. The console and CLI check the complete list before undoing
anything. To undo a restore, run

```sh
cargo run -p vpsctl -- restore-rollback \
  --restore-job-id <restore_job_uuid> \
  --target-client-id edge-b \
  --confirmed
```

Undo first validates the whole selected set. If a file changed, the agent
stops before writing anything. You can exclude that file and retry. The agent
rechecks each destination immediately before replacing or removing it. A change
during this second phase preserves the edited file, allows independent work to
continue and reports `partial_failure` with per-file results.
Inspect that evidence before retrying or applying a manual compensating change.
An undo that stopped part way can be repeated. Files that are already back are
left alone.

Unprivileged targets degrade by default for privileged restore paths. Use
`--force-unprivileged` only when a best-effort attempt is intentional.

## Run Rebuilt-VPS Migration

After a rebuild and direct identity rotation, prefer `migration-run` when you want one
audited operation that creates the migration link and dispatches the selected
restore plan:

```sh
cargo run -p vpsctl -- migration-run \
  --restore-plan-id <restore_plan_uuid> \
  --archive-transfer-session-id <completed_upload_session_uuid> \
  --confirmed
```

The command loads the restore plan, creates the migration link, and dispatches
the restore command with a request-bound privilege assertion. The API does not
receive inline restore archive bytes or plaintext super password material.

Use `migration-link` only when you need metadata linkage without running a
restore:

```sh
cargo run -p vpsctl -- migration-link \
  --restore-plan-id <restore_plan_uuid> \
  --confirmed
```

Use this with `agent-identity-upsert --replace-existing-key` from `02-install-agents.md` to keep
server-side state intact while replacing the VPS.

## In The Console

**Backups** in the sidebar has a page for each of these steps:

1. **Servers** says for every VPS whether it is protected: a backup exists that
   can be restored, and it is recent enough for the plan. **Back up now** backs
   up any number of VPSs once with one job. A temporary pause changes
   the next attempt. It never makes an old copy fresh. The freshness check
   allows one missed run plus one hour after the following due time. For a
   server without an active plan the window is seven days.
2. **Plans** are the backup policies. **New plan** asks what, where, when, and
   how long to keep. **Clean up** counts first and then deletes
   exactly what it has counted.
3. **History** searches retained requests and files before paging. Paste a
   server name, file path, hash or ID, or use an expression such as
   `state = ready && made >= now-7d`. Stopped jobs are separate from failures.
   **Restore** and **Download** have a button in the row of every backup that
   is ready. If a file is missing or has been cleaned up, its details can offer
   **Recover the file** from retained output or **Upload the file** from a copy.
   The coverage view looks up each server’s newest attempt and its newest
   usable copy separately. The two can be many backups apart.
4. Under **Restore**, choose a backup and click **Restore**. Confirm the
   destination, paths, optional command and time limit. The console copies
   the archive if needed after confirmation. **Copy and test** is an optional
   rehearsal. You can select individual paths,
   include agent settings and change the default separate folder
   `/var/lib/vpsman/restores/<backup>/<vps>`. A custom destination can
   replace existing files. **Open files there** opens the destination directly.

**Backups > Recent restores** searches all retained tests, restores and undos
by server, job or backup ID. Try `kind = test && state = failed` to find
rehearsals that failed before reporting any files. Open a row or choose
**Restore report** on the job to inspect the result for that server. A job
reader can see its report while the output is retained. **Undo restore**
uses the recorded file list, excluding prior successful and pending undos.

To plan without copying data, choose the original or another VPS and add an
optional note under **Restore later**. **Save restore draft** records
only the plan. Reopen that exact plan from **Backups > Prepared restores**. A
server filter includes drafts that name a matching source or destination. In the CLI
and VTY, specifying a backup, draft or transfer ID looks up that record
independently of its age. Recording a replacement is a separate decision. Console drafts use a separate folder.
A plan created by another client may target a custom folder or original paths.
Inspect the destination and file list before restoring. Files already at those
paths may be replaced.

For a rebuilt VPS choose **Another server** there and tick that it replaces the
old one; the restore then runs as `migration-run`. **Record this without
restoring** is `migration-link`.
