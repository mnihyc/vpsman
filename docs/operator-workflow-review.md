# Operator workflow review

29 December 2026 · frontend-redesign · compared with v0.5.44

**Redesign OS package installation next.** Checking a fleet is easy. Installing reviewed packages still requires opening and confirming each server separately. On ten eligible servers, even with the console unlocked and plans already loaded, that means ten Install actions, ten confirmations and nine Next server actions after opening the first server. Checking and installing are separate jobs for a good reason. Repeated navigation adds no information.

## How to read the scores

I scored complete tasks from an operator's point of view after the fixes. Each row describes the useful affordance and the main constraint. The numbers are engineering judgments based on the visible controls, request bodies and resulting state. They are not measurements of operator frequency, satisfaction or elapsed time. The ten-server count is derived from the current controls.

| Score | Daily convenience | Advanced control |
| --- | --- | --- |
| 5 | The common action and its result are directly available in context | The operator can express the important choices, inspect their effect and reuse or change them |
| 4 | One extra choice, review or lookup | The important choices are present with a limited exception |
| 3 | Another view, hidden setup or context reconstruction | A fixed behavior or a second tool limits a useful variation |
| 2 | Repeated manual steps for an ordinary fleet task | A useful variation needs manual work on each item |
| 1 | No workable path in the console | The task cannot be expressed |

I counted optional settings only when the task needs them. Choosing stages is optional. Keeping fixed IDs, checking a package plan and signing a change protect the requested outcome. A screen that merely repeats a prior choice costs convenience.

The inventory follows the [46 registered pages](../frontend/src/console/routes.ts). Some are reached through a selected record. The next tables separate actions that would otherwise disappear inside a page score, plus shared controls and entry points outside the route list.

Across the 46 pages the unweighted means are **4.1 for daily convenience** and **4.3 for advanced control**. Each page counts once. The task scores below make visible the problems those averages hide, especially work repeated across a fleet.

## All pages

### Home, servers and monitoring

| Page | Daily | Control | Basis |
| --- | ---: | ---: | --- |
| Home `home` | 5 | 4 | Attention links go straight to the problem. Blocks, board grouping, color and refresh are adjustable. Layout belongs to the browser. |
| All servers `servers` | 5 | 5 | List and cards share search, selections and actions. Share uses all matches across pages. Explicit rows retain their IDs. |
| Tags `servers/tags` | 4 | 4 | Bulk edits and ordering are together. Reviewing effects on saved server lists takes another step. |
| Server `server` | 5 | 4 | Metrics, network, terminal, files, services, settings, backups and activity stay on the same host. Fleet comparisons live elsewhere. |
| Current alerts `alerts` | 5 | 4 | Issues needing attention come first. Acknowledge and undo work in place. Rule changes use a separate editor. |
| Alert history `alerts/history` | 4 | 4 | Recovered episodes keep their evidence. Investigating the related change may take a trip to Activity. |
| Alert rules `alerts/rules` | 4 | 5 | Conditions read as sentences. Scope, thresholds, timing and bulk enablement are editable. Disabling closes open episodes and keeps history. |
| Notifications `alerts/notifications` | 3 | 5 | Destinations, webhook expressions, testing, manual sends and delivery history are available. Tracing a missed notification crosses several views. |
| Server charts `monitoring` | 4 | 5 | Rank now or over time, pin servers, split resource and network limits, edit exceptions and save views. Snapshot scope has separate limits below. |
| Tunnel charts `monitoring/tunnels` | 4 | 4 | Compare tunnels, then inspect the two ends of one. Changing the actual route moves to Network. |
| Ping targets `monitoring/ping` | 5 | 4 | Put a target on cards from the list. Assignment refresh is explicit when the matching fleet changes. |
| Shared pages `monitoring/shared` | 4 | 5 | Create, retrieve the link, change visible groups, review added or removed servers and revoke. Price and system details are independent choices. |

### Run, Jobs, Automation and Remote

| Page | Daily | Control | Basis |
| --- | ---: | ---: | --- |
| Command `run` | 4 | 5 | Enter a command or script and choose servers. Time limit, PTY, offline handling and stages stay under the relevant options. Mutations have a final review. |
| Files on many servers `run/files` | 4 | 4 | Send and collect are direct. Single-job writes support stages. Speed-limited and large transfers use separate jobs for each part. |
| Job history `jobs` | 5 | 4 | Search, failed runs, scheduled jobs and live changes share the list. Detailed output is fetched when requested. |
| Schedules `automation/schedules` | 4 | 5 | Saved commands, ordinary times, cron, event triggers, retries, missed runs, pauses and exact target refresh are available. |
| OS updates `automation/os-updates` | 3 | 3 | The check runs across servers. Installation is tied to one reviewed package plan at a time. See the separate task scores. |
| Agent updates `automation/agent-updates` | 4 | 5 | Selected agents go directly to the final update review. Manifest, activation, restart, exact build, rollback and stages are optional choices. |
| Terminal `remote/terminal` | 4 | 4 | Reuse an open shell, change tabs or disconnect while it runs. Reading stored output and controlling a live shell have different permissions. |
| File browser `remote/files` | 5 | 4 | Navigate, edit, upload and download in the folder. Many-server work and cross-tab recovery have distinct entry points. |
| Processes `remote/processes` | 4 | 4 | Inspect usage, logs and managed process controls. Stopping an unmanaged PID opens a prepared command. |
| Services `remote/services` | 4 | 3 | Failed services and logs lead to actions on the observed service. Other service-manager operations require a command. |
| Storage `remote/storage` | 5 | 3 | Full filesystems, devices and mounts are easy to inspect. Remediation moves to Files or Terminal. |
| Transfers `remote/transfers` | 4 | 4 | Background progress, Continue, saved files and verified downloads are in one place. Recovery in another tab needs retained information. |

### Network, backups and configuration

| Page | Daily | Control | Basis |
| --- | ---: | ---: | --- |
| Map `network` | 4 | 4 | The map and list share filters. Inspect routing costs and reposition nodes. Configuration lives in the linked records. |
| Tunnels `network/tunnels` | 4 | 5 | Problems come first. Endpoint settings, tests, routing, advanced parameters and bulk changes retain the reviewed revisions. |
| Port forwarding `network/port-forwarding` | 4 | 4 | Switching target kinds keeps typed values. Name resolution can be refreshed. Each rule has its own edit flow. |
| Adapters `network/adapters` | 3 | 5 | See consumers and compare commands before a change. Understanding the effect still requires following the affected tunnels. |
| Backup coverage `backups` | 5 | 4 | Protection gaps lead to Back up now for one or many servers. Long-term rotation is configured separately. |
| Backup plans `backups/plans` | 4 | 5 | Files, cadence, retention, missed runs, retries and target refresh are explicit. Cleanup previews what it will remove. |
| Backup history `backups/history` | 4 | 4 | File availability appears with the run. Recovery from retained output or a local copy is conditional on the failure. |
| Restore `backups/restore` | 3 | 4 | Save a plan, rehearse, restore or record a replacement independently. Rehearsal and archive transfer are separate work. Undo covers up to 64 files. |
| Configuration overview `config` | 4 | 4 | Select servers and distinguish saved settings from evidence of application. Diagnosing a mismatch requires opening the details. |
| Presets `config/presets` | 4 | 5 | Duplicate, edit, compare and assign reusable values. The effect on current consumers is visible before saving. |
| Traffic and billing `config/traffic` | 3 | 5 | Bulk changes, billing periods, reset times and traffic rules are editable. Interpreting a period still requires checking its calculation. |
| Server settings `config/server` | 4 | 5 | Review overrides against defaults, reset one or all and inspect the server's reported revision. |
| Change settings `config/change` | 3 | 5 | Preset, traffic, template and text paths cover different changes. Choosing the right starting point and tracking partial application take work. |

### Activity and Settings

| Page | Daily | Control | Basis |
| --- | ---: | ---: | --- |
| Activity `activity` | 4 | 4 | Filter events, open linked jobs or sessions, export the filter and copy selected IDs or hashes. Older evidence may require a separate lookup. |
| Preferences `settings` | 5 | 4 | Changes save individually. Appearance and layouts are local while display preferences can follow the account. |
| My account `settings/account` | 4 | 4 | Personal access, second factor and sessions are together. Changes affecting another operator belong under Team. |
| Team `settings/team` | 4 | 5 | Compare role and scope changes for each account and inspect sessions. Custom scopes can replace role defaults. |
| Server keys `settings/server-keys` | 4 | 4 | Adding a server yields an install command. Connection defaults, public keys and retired keys are available. The initial command must be captured in time. |
| Health `settings/health` | 5 | 4 | Bottlenecks lead to the relevant limits. Deeper tuning opens the control-plane settings. |
| Control plane `settings/control-plane` | 3 | 5 | Targeted edits preserve other lines and show restart requirements. Completing a restart can involve another tool. |
| Maintenance `settings/maintenance` | 4 | 4 | Inspect and repair drifting saved lists together. Files use a separate cleanup view and resources can fail independently. |
| Retention `settings/retention` | 3 | 4 | Inspect policies by history type, export and clean up. Cleanup and unfinished work require domain-specific follow-up. |

## Tasks inside pages and outside navigation

| Task | Daily | Control | Basis |
| --- | ---: | ---: | --- |
| First setup, sign-in and renewal | 4 | 4 | Setup and recovery respond to the actual session state. A failed renewal can be retried across tabs. |
| Enroll a server | 4 | 4 | The generated command follows connection settings. Supplying an existing public key is possible. Installation still happens on the host. |
| Triage a renewal or traffic limit | 4 | 4 | Home names affected servers. Detailed dates and rules are under Traffic and billing. |
| Publish just the searched servers | 4 | 5 | The header carries the search matches to review. Zero matches cannot open a fleet-wide draft. |
| Read a public monitor | 5 | 3 | The shared link opens the published facts. The owner chooses which groups and servers are visible. |
| Fleet snapshot and export | 4 | 3 | A report keeps scope, range, counts and JSON together. Composite scopes cannot be represented by the overview API. |
| Run a saved command | 4 | 4 | Reuse the command, time limit and targets. Delivery order is chosen for the current run. |
| Repeat or retry failed targets | 5 | 4 | Retry failed servers directly, keep compatible stages or drop them. Operations bound to a transient session or old revision start at their owning page. |
| Approve and recover a dispatch | 4 | 4 | Approval status is distinct from job creation. An approved request can be retried. Changing its intent requires a fresh request. |
| Manage a staged job | 4 | 5 | See the first group, pause, failure allowance and progress. Continue uses the exact paused state, including older jobs. |
| Diagnose different results | 4 | 4 | Compare binary or normalized text, inspect distinct JSON, search inline output and export archives. Stored binary files remain separate. |
| Find an artifact | 4 | 3 | Search hash, ID or object key across three sources. The inventory reflects current permissions and recent records. |
| Check packages on many hosts | 5 | 4 | A single action checks eligible hosts. A cached-list check is available without refreshing package indexes. |
| Install packages on one host | 4 | 3 | The review includes the exact package list. Reboot is a separate choice. Package contents follow the host's plan. |
| Install packages on many hosts | **2** | **2** | Only checks are bulk actions. Install, confirm and advance for each host. There is no selection-wide execution or failed-only retry here. |
| Update selected agents | 4 | 5 | The selection opens one final review. No Run form or rollout setup is required. Unlock applies if the console is locked. |
| Switch or roll back an agent | 4 | 5 | Select a registered build, enter a hash or use the local previous binary when policy permits. Activation and restart are explicit. |
| Collect files from many hosts | 4 | 4 | The console checks what fits and can continue on the eligible subset. Oversized files need a separate download. |
| Resume in the same tab | 5 | 4 | Continue retains file and offset. A completed file that fails verification needs a fresh transfer. |
| Recover after closing the tab | **3** | 4 | The recorded row supplies the ID, server, path, chunk size and rate. You still need the token and matching source or saved prefix. |
| Verify a tunnel or change a routing cost | 4 | 5 | Check, ping or measure speed and inspect the evidence behind the proposed cost before applying it. |
| Rehearse a migration | 4 | 4 | A saved plan is independent of testing and registering a replacement. A migration link is a separate recorded decision. |
| Undo a restore | 3 | 3 | Undo follows the retained report, protects files changed in the meantime and is limited to 64 files. |
| Investigate a terminal session | 3 | 3 | The exact terminal link avoids another shell. Identity joins depend on retained jobs, audits, session data and permissions. Missing evidence stays unknown. |
| Resolve target drift | 4 | 5 | Maintenance compares old and new members across schedules, Ping and shared pages. Selected resources retain independent outcomes. |
| Export or clean up retained data | 3 | 4 | Review the affected history type and scope. Long-running cleanup has its own recovery state. |

## Shared components

These are the reusable controls an operator encounters while completing work. Low-level icons and styling variants are grouped with the behavior they support.

| Component family | Daily | Control | Basis |
| --- | ---: | ---: | --- |
| Sidebar, page tabs, pins and start page | 5 | 4 | Frequent destinations stay visible. Several specialized views appear only after opening the parent page. |
| Command palette, search suggestions and recent items | 5 | 4 | Jump straight to a server, page or action. Detailed action parameters belong to the destination. |
| Address links, Back, scroll and draft state | 4 | 4 | Return to a list or draft and open a linked record. Some settings are local and older links have scope limits. |
| Fleet scope and server picker | 4 | 5 | Select exact rows, tags, exclusions or a typed expression. The distinction between current matches and frozen targets matters. |
| Expressions, arguments, numbered text and tag inputs | 4 | 5 | Guided picks cover common inputs. Operators can use the underlying language or explicit arguments. |
| Lists, tables, cards and selection toolbar | 5 | 5 | Filter, sort, choose columns, select a subset and use contextual actions. Search matches and selected rows have distinct meanings. |
| Buttons, split actions, menus and popovers | 4 | 4 | The common action is usually visible. Less frequent commands may require opening an overflow menu. |
| Fields, switches, choices and durations | 4 | 4 | Defaults and validation reduce typing. Different control-plane and agent limits bound advanced inputs. |
| Disclosures, steps and save bars | 4 | 4 | Defaults fit compact forms. Options summarize their current values and open when a choice needs attention. |
| Dialogs, sheets, focus and keyboard navigation | 4 | 4 | Escape, focus return and Back preserve context. Dense sheets require scrolling on a phone. |
| Unlock, review and operation details | 4 | 4 | Reuse the current unlock and inspect frozen targets. Signed or independently approved changes keep their actual authorization boundary. |
| Progress, background steps, cancellation and job outcome | 4 | 4 | Work can continue across pages. Browser-driven transfers still depend on the tab. Cancellation may require an agent response. |
| Output viewer, code, copy and downloads | 4 | 4 | Copy exact identifiers and hashes, inspect streams or export a whole job. Large binary results need a separate download. |
| Charts, legends, date ranges and saved views | 4 | 5 | Set a window or custom bounds, pick lines, tune counts and export. Gaps remain distinct from zero. |
| Facts, badges, meters, timestamps and units | 5 | 4 | Quickly distinguish unknown, unavailable and measured values. Time zone and byte units are adjustable. |
| Loading, empty, stale and failure states | 4 | 3 | A failed source can be retried without discarding healthy sources. Historical depth and missing evidence vary by source. |
| Toasts, contextual help and disabled reasons | 4 | 3 | The reason is near the action. Recovering a past message may require opening Jobs or Activity. |
| Refresh, reconnect and live subscriptions | 4 | 4 | Hidden views catch up on return. Card refresh is configurable. Other views choose intervals by data source. |
| Phone layout, touch and compact density | 4 | 3 | Lists become readable cards and actions remain reachable. Dense cross-server comparison still benefits from a wide display. |
| Appearance, preferences and local state | 4 | 4 | Theme, density and layouts are adjustable. Browser-local choices must be recreated on another machine. |

## Operator-facing behavior of the supporting components

These scores concern operating the system through the console, [CLI and VTY](../tutorials/09-headless-cli-vty.md), [job lifecycle](job-status-model.md) and [deployment tools](production-deployment.md). Shared libraries are grouped with the behavior they provide. An automatic recovery scores well on convenience even when its policy has few knobs.

| Component or interface | Daily | Control | Basis |
| --- | ---: | ---: | --- |
| React console | 4 | 4 | The common actions are close to their targets. A few workflows still force repeated navigation or depend on local state. |
| One-shot CLI | 3 | 5 | Scripts can specify IDs, selectors, formats, deadlines and rollout policies. Interactive use involves explicit flags and review values. |
| Interactive VTY | 4 | 4 | Reuse a connected session for interactive work. Structured one-shot output is provided in CLI mode. |
| HTTP and WebSocket API | 4 | 5 | Jobs carry concrete IDs, explicit timeouts and optional delivery policy. Request identity supports recovery after an uncertain response. |
| PostgreSQL job and alert records | 5 | 4 | Job creation retries a deadlock internally. Rule deactivation closes the old episodes in the same change. Database-level repair is outside the panel. |
| Gateway and result delivery | 5 | 3 | Permanently rejected events no longer hold up later results. Automatic retry and spooling handle transient outages. Detailed delivery diagnosis still needs service evidence. |
| Agent execution and host tools | 4 | 5 | Capability-aware operations and terminal cancellation cover day-to-day control. Activation, privileges and local runtime behavior remain explicit. |
| Worker and background automation | 4 | 5 | Scheduled work, retries, alert delivery and retention run unattended. The operator sets timing and recovery policy. |
| Artifact storage and retrieval | 4 | 4 | Saved files and retained outputs can be verified and fetched again. The available recovery paths depend on retained evidence. |
| Shared targeting and configuration logic | 4 | 5 | Typed searches, exact picked IDs, named presets and inherited values cover both ad hoc and recurring work. |
| Release tooling and build information | 3 | 4 | Versioned bundles and installation settings support controlled upgrades. Coordinating the server, console, CLI and agent versions still takes planning. |

## Next design decisions

1. **Install reviewed OS updates for a selection.** Add one Install selected action beside Check for updates. Show each host's plan, package count, freshness and reboot indication together. Default to sending eligible plans together. Offer a concurrency limit and an optional first host. A changed plan must return to review for that host alone. Keep reboot independent. The [current bulk actions](../frontend/src/panels/automation/OsUpdatesPage.tsx), [per-server actions](../frontend/src/panels/automation/ServerUpdatesSheet.tsx) and [package plan binding](../frontend/src/osUpdates/packagePlans.ts) explain the split.
   - Acceptance check. Select ten different hosts. One review dispatches their individually bound operations. Change one plan between review and dispatch. Nine continue, the changed one reports its reason, and retry excludes completed hosts.
2. **Make cross-tab recovery easier to prepare.** Offer a copyable, non-secret description of the transfer at its start, including the session ID, file hash, mode and offset policy. Keep the token separate. The [advanced form](../frontend/src/panels/remote/transfers/AdvancedTransfer.tsx) already accepts the original settings.
   - Acceptance check. Start a limited upload, close the tab, restore the description, provide the token and select the file. The next transmitted byte follows the last accepted offset. A wrong file fails before data is sent.
3. **Support more investigation scopes.** Let an operator carry a selected set of servers and time range from Monitoring into a report and the matching evidence. The [overview API](../crates/api/src/routes/fleet/routes_dashboard.rs) currently supports a single scope. [Session evidence](../frontend/src/panels/activity/SessionEvidence.tsx) also depends on recent records.
   - Acceptance check. Select a provider with one excluded server. Keep that exclusion in the exported totals, alert counts and linked job search. Identify any missing or truncated source explicitly.

## Evidence and limits

The review follows the [page inventory and nested addresses](../frontend/tests/console-quality.spec.ts), [operator regression cases](../frontend/tests/operator-workflows.spec.ts), [rollout tests](../frontend/tests/job-stages.spec.ts), [transfer tests](../frontend/tests/remote-transfer-manager.spec.ts) and [OS update flow](../frontend/tests/console-os-updates.spec.ts). Browser fixtures exercise short and long lists, changed state, errors and permission differences. The layout sweep covers both desktop themes and mobile light mode.

Separate checks used a local control plane, PostgreSQL, gateway and agents. With case-differing IDs a fixed choice resolved one server. An ordinary file push finished on three servers with no rollout. An explicitly staged push paused after one server and completed on Continue. A transfer resumed after 4,096 of 10,003 bytes in both directions and the final bytes matched. An earlier single-agent check exercised the actual console update path. These checks do not cover every host distribution, device, permission combination or production workload.
