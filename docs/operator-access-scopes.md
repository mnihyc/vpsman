# Operator Access Scopes

The API container and gateway-control interface are private operator
control-plane services and must not be published directly. The operator-facing
origin may deliberately serve an expiring read-only monitoring share through
the bundled frontend/Nginx path. Only the allowlisted public-share routes are
unauthenticated by an operator bearer session; all operator API routes keep their
normal scope checks.

The unauthenticated visitor namespace is limited to
`/api/v1/public/monitoring-shares/{share_id}/bootstrap` and its `/data` history
endpoint. Creation, listing, extension, revocation, and all other management
remain authenticated under `/api/v1/monitoring-shares`.

Operator tokens carry explicit scopes. `admin` has `*`. The default `operator`
role receives the scopes needed for normal daily operation. The default
`viewer` role receives only `fleet:read`.

## Read Scopes

- `fleet:read`: fleet metadata, agent inventory, gateway sessions, monitoring
  cards and per-VPS resource/network/Ping history, job status, the submitted
  operation, target status including its downloadable status archive,
  fleet and policy alert state, traffic accounting summaries, topology
  summaries, the narrow canonical product-name display projection, and other
  non-payload operational status. It does not expose generic VPS rule records.
- `jobs:read`: durable job output payloads, output archives, file-download
  payloads, output chunks, output comparison previews, stage details,
  approval metadata and decisions for inspection, process-supervisor
  inventory, file-transfer session records, file-transfer source artifacts, and
  file-transfer handoff downloads.
- `backups:read`: backup requests, backup policies, restore plans, backup
  artifact metadata/downloads, migration-link listings, fleet alert
  evidence views/exports that include backup evidence, and backup-artifact
  history exports.
- `terminal:read`: terminal session records and retained PTY replay bytes.
- `integrations:read`: webhook rules, webhook dry runs, webhook deliveries,
  alert notification channels, and alert notification deliveries.
- `templates:read`: browse and search built-in and user-defined command templates and read their operation payloads. Run also accepts one-off commands without library access.
- `schedules:read`: saved schedule definitions, target snapshots, timing, and
  recurring operation payloads.
- `config:read`: configuration preset definitions, the typed per-VPS desired
  configuration workspace and provenance, saved sparse overrides, override and
  bulk previews, readiness and runtime-sync state, optional redacted live-agent
  runtime evidence, runtime config patch generators, rendered incremental config
  patches, per-VPS rule values, rule-aware VPS selector evaluation and
  suggestions, Configuration > Traffic & billing dry-runs, and private
  agent-update release metadata. Any live selector using `vps.rules` requires
  this scope in addition to the operation's normal scope; unavailable rule
  evidence is an explicit error rather than an empty match.
- `network:read`: full tunnel plans, exportable runtime `plan.json` details,
  OSPF update plans, port-forward desired/runtime state, general Ping-target
  definitions/assignments/history, hostname-resolution candidates, raw network
  observations, and topology history exports.
- `audit:read`: audit logs and audit history exports.
- `sharing:read`: monitoring-share management metadata, saved selector and
  exact frozen target IDs/count, visible groups, lifecycle state, creator,
  visitor count, and first/last access evidence. It does not expose the bearer
  URL; unauthenticated public projections use separate allowlisted records and
  never expose those IDs.

## Write Scopes

Existing write scopes remain separate from read scopes. Examples include
`jobs:write`, `inventory:write`, `schedules:write`, `backups:write`,
`network:write`, `config:write`, `integrations:write`, `templates:write`,
`history:write`, and `sharing:write`. `sharing:write` permits an operator to
create a monitoring share; review and edit an active share's name, selector,
frozen targets, and visible-data scope; run the saved-selector-only target
update; extend or revoke it; and recover an active bearer URL with **Copy link**.
The same scope already authorizes share creation and its returned bearer URL;
`sharing:read` remains the separate scope for listing management records and
target evidence.

Configuration > Traffic & billing writes require `config:write`. Alert Policy
mutations require `integrations:write`, `fleet:read`, and `backups:read`,
because one policy can own agent, job, backup, and capability evidence.
Notification-channel writes require `integrations:write`.

Cron schedule mutations use the existing schedule/job authority. Alert-event
schedule create, edit, enable, target refresh, and server-authoritative argv
preview additionally require `fleet:read` and `backups:read` alongside
`schedules:write` and `jobs:write`. The worker rechecks the captured actor's
same scopes before dispatch, so a saved definition cannot outlive revoked alert
visibility. Event expressions cannot read mutable VPS fields; their fixed
reviewed targets remain separate from the policy evidence subject.

Per-VPS override replacement/reset and reviewed bulk incremental runtime-config
apply require `config:write`. Reading live agent evidence additionally dispatches
an explicit ConfigRead job under the existing job-dispatch authority. The
page does not poll it or use it as the saved override base.

Retrying a failed application uses `POST /api/v1/runtime-config/retry`.
It requires an operator with `config:read` and `config:write`, confirmation
and a privilege assertion. Forced network work also requires `network:write`.
Take `retry_scope` from the exact failed entry of
`GET /api/v1/runtime-config/apply-state`. Send `targets` in review order
with fields `client_id`, `revision` (the string source revision),
`failed_job_id` and `scope`. The database privilege intent uses
`runtime_config.retry`, target `runtime_config`, the resolved IDs and
a SHA-256 payload hash of the compact JSON target array with that field
order. A changed attempt, application state, scope or effective configuration
rejects the whole operation. Success returns one queued receipt per server.
The per-server audit includes both revisions and the failed job ID.

Tunnel-plan mutations and the reviewed, plan-scoped **Clear speed tests** and
**Clear all results** actions require `network:write`. Clearing evidence does
not grant access to job or audit payloads and does not change tunnel runtime
state.

Port-forward create, update, enable, disable, reapply, bulk, and delete actions
require `network:write`. Forgetting an unconfirmed removal tombstone additionally
requires the `admin` role because it discards host-cleanup evidence.

General Ping-target create/edit, enable/disable, frozen-target update, primary
assignment, and delete actions also require `network:write`. Their definitions
and assignment evidence remain readable through `network:read`.

History retention writes require `history:write` plus authority for the selected
domain. Audit retention requires `audit:read`; job-output retention requires
`jobs:write`; network-observation and topology retention require
`network:write`; telemetry and system rollups, accepted high-resolution
telemetry, long-term resource, network, and Ping history, authoritative traffic
counters, client lifecycle, and gateway session retention require
`inventory:write`.

## Suspended VPS Boundary

An operator with `inventory:write` may suspend an inventory row whose current
state is `never`, `disconnected`, `offline`, or `stale`; this deliberately
includes a never-connected agent. The server list offers it beside
**Restart agent** and **Stop agent**. The API equivalents are
`POST /api/v1/agents/{client_id}/suspend` with
`{"confirmed":true,"reason":"optional operator reason"}` and
`POST /api/v1/agents/{client_id}/unsuspend` with `{"confirmed":true}`. The
optional reason is trimmed and limited to 240 characters. An online agent is
not eligible for manual suspension.

Suspension is an expected-offline operational state, not deletion. The VPS and
its retained telemetry, traffic, job, alert, lifecycle, and audit history stay
visible in Fleet inventory and history surfaces. It is omitted from private
and public monitoring cards, summaries, detail routes, dashboards, topology,
and Network Metrics endpoint evidence. It contributes no warning or offline
alert. New and still-unstarted job targets are not dispatched; a neutral
`target_suspended` outcome records each skipped target. Current policy alerts
are resolved/suppressed, and pending client-scoped fleet notifications and
generic `alert.triggered` webhook deliveries are canceled or fenced before
external send. Historical alert and audit evidence is retained.

**Lift suspension** clears suspension provenance and restores the saved
pre-suspension state. A later authenticated agent hello/online transition also
clears suspension and sets the VPS online. Either path allows only newly
eligible work and fresh alert episodes; it does not resurrect skipped jobs or
pre-suspension alert deliveries.

Server artifact cleanup requires explicit cleanup domains. `job_output` and
`file_transfer` cleanup require `jobs:write`; `backup_artifact` cleanup requires
`backups:write`. The preview hash binds the reviewed domains and matched
artifacts. The age filter uses midnight UTC on the cutoff day. For example,
`artifact.created_at < "2026-11-29T00:00:00Z"` includes files from November 28
and earlier. Preview and deletion use the same fixed cutoff.

## Retained evidence

**Settings > Control plane** is admin-only. `GET /api/v1/admin/suite-config`
includes a revision and API startup evidence. An update must send that revision
as `expected_revision`, and the `suite_config.update` intent binds the hash of
the compact JSON array `[expected_revision, replacement_toml_hash]`. Both the
array and the exact replacement bytes use SHA-256. A file that changed in the
meantime is not overwritten. The API serializes updates within the running
process and rechecks the file immediately before replacing it. Direct host
editors operate outside that lock.

**Settings > Health** displays gateway delivery counters to fleet readers.
The recent output list also requires `jobs:read`. It includes visible servers
only, and opens a job only when the corresponding target record still exists.
Home and historical samples receive counters without job references.

**Remote > Terminal** uses `terminal:read` for current sessions and retained
output. `POST /api/v1/terminal-sessions/history` searches session metadata
without exposing operator or sign-in records. **Remote > Transfers** uses
`jobs:read` for `POST /api/v1/file-transfers/search` and saved files.
Transfers retain the usual per-action permission checks.

**Activity > Sessions** searches retained terminals with `terminal:read` and
`audit:read`. Each result follows the opening job. A successful sign-in with
the same operator and session is visible here only to administrators. A later
control event never identifies the opener. Opening the job uses the usual
`fleet:read` permission. The exact events for a job use `audit:read`.

**Jobs > Artifacts** returns only the sources the operator can read. A user
with `backups:read` sees backup metadata, one with `jobs:read` sees saved files
and one with `config:read` sees registered builds and rollback files. Each
direct link checks the same permission again. Fleet filters constrain backups
and terminals. Saved files and builds are shared across the fleet.

Server names in these lists and in the backup history need `fleet:read`.
Without it, a record shows the server ID and a search for a name finds nothing.

## Public Monitoring Share Boundary

Creating a shared view resolves and freezes an exact VPS list, visible metric
groups, detail-history permission, and expiry. The default expiry is 24 hours;
the accepted range is one minute through 365 days. A reviewed **Edit** can
change an active share's name, selector, exact frozen targets, and visible-data
scope. It previews exact target and disclosure deltas, preserves the bearer
identity, visitor history, and unchanged per-VPS keys, and rejects a stale
revision. **Update servers** remains the narrower shortcut that re-resolves the
saved selector without changing other definition fields. **Extend** alone
changes expiry, capped at 365 days from extension time. Active links may be
revoked immediately and irreversibly; expired and revoked links cannot be
reactivated.

The returned URL carries a high-entropy secret in its browser fragment. The
control plane stores the recoverable high-entropy token so authenticated
operators can use **Copy link** later; treat that URL and database field as bearer
credentials. Each authenticated recovery is recorded in audit evidence and its
response is never cacheable. Public data requests require the share secret plus a
visitor bootstrap identity, but never an operator token or privilege assertion.
Each distinct visitor creates one `monitoring_share.visitor_opened` audit event
with its share ID, visitor ID, source IP, bounded User-Agent, frozen target count,
and visibility. Subsequent polling updates last-accessed evidence without
creating another audit event for that visitor.

Public projections always include display name and health. Depending on
the share's current reviewed visibility selection, they may also include allowlisted
provider/region/country tags whose values are not IP literals, the optional
configured product name, resources, network rate, authoritative traffic,
billing display, normalized system information, general Ping, and detail history.
Billing and system information
are independent opt-in groups and omit missing facts. The projection never
includes raw `os-release`, hostname, IP addresses, capability payloads, build or
process identities, or per-interface evidence. They use
a persisted random 256-bit VPS key generated independently for each target in
each share. The key is stable for that share's lifetime and is never derived
from the URL-secret digest or predictable internal VPS ID. Public projections
never expose real VPS IDs, network-address fields, internal configuration,
actions, jobs, terminals, files, backups, audit data, or operator identity.
Operator-controlled display names, share names, optional product names (when
identity context is enabled), and Ping target names are included verbatim;
operators must keep sensitive addresses out of labels intended for public
sharing.

## Practical Defaults

When creating an operator with an empty scope list, the API applies defaults for
the selected role. For custom scope lists, include every read and write scope
the workflow needs. For example, a read-only operations user who can inspect job
outputs but not dispatch jobs needs at least:

```text
fleet:read,jobs:read
```

A normal non-admin operator typically uses the default role scopes rather than
a custom list. That default includes `sharing:read` and `sharing:write`; the
default viewer remains limited to `fleet:read` and cannot inspect or mutate
share-management records.

## User And Session Management

Admins manage accounts, roles, permissions and sessions under **Settings >
Team**. **Sessions** lists all open sessions, including idle sessions that
can still renew. Select one or several to end them. The current browser is
excluded. Use **Show ended** to search retained history by name, address,
time or session ID. The operator sheet links to that account’s sessions.

The last sign-in comes from each operator’s most recent retained success.
An origin is shown for an exact match between the account and session. A
renewal or a removed audit row may leave no matching sign-in details.

Activity shows who did what, including sign-ins and terminals, and links to the
job or account an entry is about. Steps on the way to something else, such as
the parts of a file transfer, are hidden until **Show background steps** is on;
an export always contains them. Everybody turns on two-step sign-in (TOTP)
under Settings > My account by scanning the QR code (the manual setup key
remains available) and confirming the current six-digit code. Setup first stores
a disabled pending secret; TOTP becomes enabled only after the password and a
current code from that exact QR/setup key both validate. A wrong-secret or
invalid code leaves TOTP disabled and reports failure; an accepted time step
cannot be reused for a later TOTP mutation. Reopening the same pending
enrollment returns the same QR/setup key instead of silently replacing it.

Settings > Server keys assigns and revokes the keys of servers and lists retired
keys and connections. The key sheet checks active connections separately
from retained history. **Connections** supports filters such as `state = active`,
`build = 301` or `connected >= now-24h`. Versions and build numbers are recorded
at the start of each new connection. A prior connection with no such record
shows an unknown version.

**Connection settings** edits the current admin's
reusable agent-installer endpoints, server public key, and install mode. These
defaults do not change gateway runtime binds or its private key. Unlocking and
locking is offered in the sidebar and under Settings > My account; an action
that needs it also asks by itself.

Unlock verifies a non-mutating, request-bound assertion with the gateway before
the console reports success. The entered super password and privilege salt stay
in the browser. The console keeps only the derived signing capability in local
storage, bound to the signed-in operator, so refreshes and browser restarts
remain unlocked after gateway re-verification. Lock, sign-out, or an operator
change clears it. The optional encrypted copy ("Remember on this browser with a
passphrase") is separate and still requires its passphrase when used.

Identity registration, key rotation, key revocation, and VPS deletion separate
the durable identity change from follow-up work. The API returns explicit
gateway-disconnect and terminal-reconciliation outcomes after the committed
record. The console says so when an old gateway session may remain active; it is
listed under Settings > Server keys > Connections. VPS deletion also names every
surviving tunnel peer whose cleanup apply could not be queued. Operators must
not repeat the primary mutation merely because a follow-up outcome failed.

Operator usernames are immutable. Disabling or deleting an operator blocks
login, revokes that operator's sessions, preserves audit history, and prevents
the username from being reused.

Each operator has an explicit refresh/session TTL. The default is 365 days; the
access token lifetime is one day. Admin-targeted changes and changes that grant
the admin role require an explicit admin-risk acknowledgement in the dashboard,
CLI, VTY, and API payload.

Browser tabs coordinate credential renewal while keeping the same login
identity, so ordinary renewal preserves open editors, drafts and terminal state.
After a temporary renewal failure, starting the console, returning to a
hidden/restored page, reconnecting, or using **Try again** permits another
coordinated attempt. Healthy tab switches do not renew credentials, and
background polls share a failed attempt instead of repeatedly retrying it. An
initial Home snapshot that failed during renewal retries after credentials
recover; successful snapshots are not reinitialized by rotation.

Renewal lock waits and HTTP responses have a 60-second deadline. A temporary
failure keeps the workspace and shows a notice with **Try again**; an
authoritative refresh-token rejection returns all tabs to Sign in. Operator
actions are never automatically resubmitted. Saved privilege verification can
retry once with a fresh assertion after authentication rejected its first
request. If a refresh was committed but its replacement response was lost,
signing in again may be necessary.

Login throttling and auth history use the operator client IP. The bundled API
has no published host port and is reached through the frontend reverse proxy,
so its deployment config trusts the complete forwarded client chain. Nginx
preserves the `X-Forwarded-For` chain supplied by an external TLS provider and
appends its connection peer. Docker DNS routes the proxy to `api`; no container
address is pinned. A deployment that exposes the API directly must instead
restrict `[api].trusted_proxy_cidrs` or
`VPSMAN_TRUSTED_PROXY_CIDRS` to its actual proxy peers.

Authentication failures feed two lockout buckets: one for the username across
all client IPs and one for the client IP across usernames. Rotating source IPs
does not reset the username's failure count; rotating usernames does not reset
the IP's count. `operator_auth_username_failed_attempt_limit` and
`operator_auth_ip_failed_attempt_limit` control those limits respectively. Both
default to 8 failures within 15 minutes, followed by a 15-minute lockout; the
window and lockout settings apply to both buckets. Password and TOTP failures
share these counters, including TOTP management failures.

Either active lockout blocks login and TOTP management, even with valid
credentials. Successful authentication clears the username's failures without
clearing IP failures. Existing sessions remain valid. An account lockout affects
every source, including an operator's internal network; restricting the website
to internal access stops external attempts, but an existing lockout must still
expire. Requests rejected by an active lockout do not extend it.

Fleet WebSocket streams use the same bearer-session authority as HTTP routes.
The server periodically revalidates token expiry, session revocation, operator
status, and `fleet:read` scope, then closes streams that no longer have access.
