# Operator workflow review

30 December 2026 · frontend-redesign · compared with v0.5.44 and the first repair pass

**Every assessed workflow reaches at least 4 out of 5 on each applicable measure.** The inventory includes all 46 [registered pages](../frontend/src/console/routes.ts), 26 cross-page tasks, 20 shared controls, 11 supporting interfaces and 71 more specific tasks. The detailed tasks separate preparing a restore from applying it, checking packages from installing them and other decisions that a page score can hide.

[What changed](#how-daily-work-changed) · [Earlier regressions](#comparison-with-the-previous-console) · [Rubric](#how-to-read-the-ratings) · [Pages](#all-46-pages) · [Workflows](#cross-page-workflows) · [Controls](#shared-controls) · [Interfaces](#supporting-interfaces) · [Detailed tasks](#detailed-tasks) · [Validation](#evidence-and-limits)

## How daily work changed

- **Update agents.** On All servers, check the rows and choose **Update agents** directly on the selection bar. On Agent updates, use **Update selected** or the count of filtered matches across pages. One action opens the final review. An authorized operator can dispatch there. A missing privilege grant still requires unlock. **Try anyway** on an unprivileged agent requests an attempt with its existing permissions. The job distinguishes already current, downloaded, awaiting restart and reconnected with the verified build. [Agent update flow](../tutorials/08-agent-updates.md)
- **Send work together.** Fresh jobs start **All at once**. For eligible operations the operator can choose a first server, pause, batch size, delay and failure rule. A repeat can keep compatible choices or drop them in the review. Large or speed-limited transfers use separate jobs. A form that already has stages explains that conflict before changing the order. [Daily operations](../tutorials/04-daily-operations.md)
- **Install packages.** With ten prepared host plans the previous flow took ten Install actions, ten confirmations and nine moves to the next server after opening the first. With the selection ready, **Install selected** and the grouped confirmation send one durable job. Every server gets its own reviewed provider and package hash. Recheck affected hosts if a plan changes. The operator decides separately whether to reboot. [Package behavior](host-management.md) · [Grouped review](../frontend/tests/console-os-updates.spec.ts)
- **Investigate an exception.** Follow the original server, command or delivery from a report into retained history. See what succeeded, failed, was skipped or is still waiting. Retry only the affected work. The overview keeps the chosen servers, group, dates and exclusions through export and linked results. [Scoped reports](../frontend/tests/fleet-snapshot.spec.ts) · [Delivery history](../frontend/tests/alerts-notifications-page.spec.ts)
- **Recover interrupted work.** Save transfer settings separately from the token. Resume from the receiver’s confirmed offset. For restores, choose direct restore, a saved plan or an optional copy and test. Check the original report before undoing all eligible paths or a selection. [Transfer recovery](../frontend/tests/console-transfers.spec.ts) · [Restore and migration](../tutorials/07-backup-restore-migration.md)
- **Work on a smaller screen.** A compact chart keeps the metric and period together. A long tab strip follows the keyboard. In a short window, scroll the page header away to use the terminal, edit a file or inspect a stage. Unchanged billing fields take one row. A new value opens below its label. [Short-window checks](../frontend/tests/console-short-windows.spec.ts)

### Where a 4 still costs something

A privileged change takes a review of its real targets. A phone may need a scroll for all columns or a separate date picker. A reconnect can take time. A host that needs a manual binary switch or service restart still needs an operator on that host. A transfer resumed after closing a tab requires its source or prefix and a separate credential. Expired output is unavailable once retention removes it.

**Operational dependencies.** The API and worker apply [migrations 0030 through 0036](../migrations) on startup. Use the matching control plane and console, and keep a tested database backup. [Rolling back the binaries](production-deployment.md#upgrade-and-rollback) leaves the database migrations in place. A grouped installation sends the existing package command to each agent. Update agents for new host behavior, such as setting ownership on multipart uploads. Review the [rolling update contract](../tutorials/08-agent-updates.md#rolling-update-contract) before a mixed-version deployment. This review used local builds and disposable services.

## Comparison with the previous console

Three checkpoints answer different questions. The recall comparison used the tagged v0.5.44 console (`6bdd19e5`) and the redesign based on `0517d166` with early fixes. The numeric baseline is the subsequent repair commit `b827c51e`. Several regressions had already been corrected there. Use `git show b827c51e:docs/operator-workflow-review.md` to see the earlier ratings and proposals.

| Operator intent | Evidence from the earlier comparison | Current behavior and regression check |
| --- | --- | --- |
| Share one search result | The former selector kept one match. A redesigned card search showed one result but the Share review covered three hosts. | [Share carries the matches](../frontend/tests/operator-workflows.spec.ts) across pages. Empty results cannot open a fleet-wide draft. |
| Share a selection after a new search | In the first repair pass, selecting the San Francisco host and searching for Frankfurt made the header propose Frankfurt. The selection menu still proposed San Francisco. | [Both Share paths](../frontend/tests/operator-workflows.spec.ts) now use the checked hosts. Explicitly checking every host saves those IDs. Only the unfiltered list with no checks suggests all servers for a future refresh. |
| Update agents from the fleet list | The action was inside More, separately from the top-level shortcut in Automation. | [The selection bar](../frontend/tests/servers-list.spec.ts) keeps Run, Files, Edit tags and Configure and adds the direct review for one or more agents. |
| Inspect a full filesystem | Opening a folder from a server’s Storage tab moved the operator into a different section. | [The Files link](../frontend/tests/console-host-storage.spec.ts) keeps the workspace, server, mount path and return route. |
| Act on the one host checked | Two IDs differing only in case expanded one checked row into two targets in Run. | [Fixed IDs](target-selectors.md) keep their case and membership. A typed selector retains its documented matching rules. |
| Optionally stage a three-host push | A one-job push previously supported a first host, pause and batches. The new form lost that choice. | [Order](../frontend/tests/operator-workflows.spec.ts) is available on eligible changes. Default delivery stays together, including a one-host update. |
| Identify one of many identical operations | The former list showed a short ID and the request’s authorization class. The redesign left repeated jobs with the same count and relative age indistinguishable. | [Job rows](../frontend/tests/jobs-list.spec.ts) show a reference, a privilege label when applicable, creation time and up to two target names. Repeat still uses the complete job. |
| Spot one unusual result | Sixteen distinct JSON versions could collapse into an unsearchable summary. | [Comparison](../frontend/tests/operator-workflows.spec.ts) exposes the distinct count, exact groups, text comparison and searchable output. |
| Save a plan without copying | The previous console could save a note and original destination. The redesign led into a copy. | [A draft](../frontend/tests/restore-page.spec.ts) has its own identity, contents and destination. Canceling a direct restore before dispatch sends no file. |
| Resume after a browser closes | An interrupted upload at 31% offered only a fresh start after reload. | [Portable settings](../frontend/tests/console-transfers.spec.ts) identify the exact transfer. A wrong source is rejected before more data is sent. |
| Use a saved dashboard | A provider’s seven-day bookmark opened an unfiltered Home. Top 12 could draw eight lines. Omitting `node-1` also omitted `node-10`. | [Former links](../frontend/tests/monitoring-pages.spec.ts), [line count and exact exclusions](../frontend/tests/operator-workflows.spec.ts) and [report scope](../frontend/tests/fleet-snapshot.spec.ts) have separate checks. |
| Locate earlier evidence | The old Artifacts destination led only to backup history. The session investigation path narrowed to recent activity. | [Artifacts and sessions](../frontend/tests/retained-evidence.spec.ts) search retained sources under their own permissions. The same session label on another host cannot replace the original. |
| Hand a selection to another tool | Copying a schedule ID or a live expression did not recover its frozen members. | [Copy fixed IDs](../frontend/tests/schedules-page.spec.ts) and [copy selected event IDs or hashes](../frontend/tests/activity-pages.spec.ts) are distinct from an export of all matches. |

Use Saved commands for the former Runbooks workflow. Jobs includes scheduled runs, stages and approvals. Monitoring owns ping placement on cards. Restore includes prepared plans. The comparison treats a move as a regression when the new path loses intent, adds repeated work or hides the result.

### Backend issues that changed the operator’s result

| Symptom | Correction | Evidence |
| --- | --- | --- |
| Disabling a rule with open episodes returned 500 | Close the original generation’s episodes in the same change before advancing the policy version. Preserve history. | [Policy write](../crates/api/src/repository/fleet/repository_alert_policies.rs) and [rule editor](../frontend/tests/alerts-rules-page.spec.ts) |
| One rejected event held later results for up to a day | Final refusals release the queue. Temporary failures keep ordered retries. Report oversized status failures and identify affected jobs. | [Gateway checks](../crates/gateway/src/runtime/tests_main.rs) and [Health](../frontend/tests/gateway-delivery.spec.ts) |
| Age-based file cleanup matched nothing | Interpret stored timestamps and the reviewed UTC cutoff consistently. Revalidate candidates and exclusions. | [Time comparisons](../crates/common/src/selection/tests_expression.rs) and [Maintenance](../frontend/tests/settings-maintenance.spec.ts) |
| Creating a job occasionally deadlocked | Retain the client lifecycle guard while allowing liveness writes. Retry once on PostgreSQL’s confirmed deadlock rollback. An unknown commit outcome requires the existing identity. | [Recording transaction](../crates/api/src/repository/jobs/repository_jobs.rs) and [PostgreSQL checks](../crates/api/src/repository/core/tests_postgres_reliability.rs) |
| Canceling a terminal job left its process alive | Stop the exact process group and retain one cancellation result. Ordinary Close completes the job. Disconnect deliberately leaves the shell running. | [Terminal runtime](../crates/agent/src/execution/terminal.rs) and [session controls](../frontend/tests/console-terminal-sessions.spec.ts) |
| A bad configuration template returned 500 | Validate defaults and rendered values as input, preserve the draft and return a request error. | [PostgreSQL validation](../crates/api/src/repository/core/tests_postgres_reliability.rs) and [configuration editor](../frontend/tests/config-change.spec.ts) |

**Dispatch after creation.** A separate deadlock delayed a target after the control plane had already accepted its job. A final check was waiting for exclusive access to the client row. It now permits ordinary heartbeat writes and checks the exact target under its original claim. Only a confirmed database deadlock rollback gets one fresh check. In the first 24-agent run, 23 hosts took about 16 seconds and one took 80.65 seconds after waiting for its lease. Two subsequent runs each recorded 24 attempts, no retries and zero database deadlocks. The slowest targets took 15.58 seconds and 15.55 seconds respectively. All three exercises ran a 15-second command and paused the API for six seconds. Timing varies with workload and equipment. [Checks and lock scope](../crates/api/src/repository/jobs/repository_jobs.rs) · [Fleet exercise](../scripts/smoke-docker-24-agent-fleet.sh)

**Tunnel status.** A successful status could disappear when the chart history arrived. Each direction now keeps the status and the latency from the same probe together. Concurrent measurements use the full timestamp and observation ID. Failure duration requires matching evidence. [Stored observation order](../crates/api/src/repository/network/repository_topology_graph.rs) · [Tunnel checks](../frontend/tests/network-tunnels.spec.ts)

**Cleanup.** The live review also found a separate cleanup stall. A one-shot worker could leave its own deletion queued, then wait indefinitely for completion. It now consumes the reviewed work and reads the durable receipt. Referenced archives stay protected. A cleanup count reflects committed deletion. [Fleet exercise](../scripts/smoke-docker-24-agent-fleet.sh) · [Backup exercise](../scripts/smoke-live-backup.sh)

## How to read the ratings

The unit is a task the operator can finish. For routine work, start with the correct selection and the permissions the role actually has. For advanced work, change the defaults, revisit saved work and follow a partial or uncertain result. Verify the review, submitted intent, resulting state and visible recovery path where applicable. A permission boundary, an exact target check and an explicit decision to reboot serve the operator. Counting how many times a user must repeat the same decision still matters.

**D and C retain the original scale.** An arrow shows an earlier rating and its current value. An unchanged number stays single. The 71 detailed tasks and seven additional criteria have current scores only. Each row name links to a representative check, workflow guide or interface contract. Page paths follow the route table. A dash means that an interface has no applicable surface, such as a visual hierarchy for a database transaction or a phone layout for the CLI.

| Measure | A 4 means | A 5 also requires |
| --- | --- | --- |
| **D** Daily convenience | One extra choice, review or lookup | The common action and result are directly available in context |
| **C** Advanced control | The important choices are present with a limited exception | The operator can express the important choices, inspect their effect and reuse or change them |
| **F** Findability | A named section, menu, tab or help path reveals the action | A direct, clearly labeled route from where the need arises |
| **Q** Scope and accuracy | Intent and state are correct, sometimes requiring a separate check | Direct evidence that the binding or displayed fact survives a conflicting choice, changed input, missing data or similar ambiguity |
| **R** Feedback and recovery | The consequence and next action are clear, with some manual recovery | A demonstrated in-context recovery, reversible edit or safe reconciliation of an uncertain result |
| **V** Visual clarity | Text, state, units and controls are legible, with a clear primary action | The priority, comparison or exception is apparent at a glance across the tested layouts |
| **K** Keyboard and accessibility | Named controls, usable focus and an accessible path for the task | Focused evidence of complete keyboard travel, an equivalent to a pointer gesture or explicit return to the work |
| **P** Phone and touch | The task works on a narrow touch screen, with appropriate scrolling or disclosure | The common path keeps the same direct actions and visible feedback without a separate layout workaround |
| **S** Scale and responsiveness | Paging, bounded work or explicit progress keeps the task usable, with stated limits | A scale case, retained-history boundary or demonstrated cost independent of list size for the critical path |

A **3** means reconstructing context, relying on another tool for an ordinary variation, or guessing how to complete the task. A **2** means repeated manual work per item, an unreliable outcome or a serious access barrier. A **1** means the task or control is unavailable. A wrong target, silent data loss, false success, inaccessible primary action or mandatory staging on ordinary jobs would cap the affected criterion at 3 until corrected. The lowest applicable score matters on every row.

**Two comparisons illustrate the scale.** Checking packages scores 5 for daily convenience because one action returns the host results. Installing the reviewed lists scores 4 because it takes one grouped decision. That same installation scores 5 for control because the operator can inspect distinct plans, choose delivery order and recheck just the failures. Updating selected agents scores 4 for daily convenience for the same review cost, and 5 for phone use because the direct action and final review stay available on the narrow screen.

### Calibration and coverage

- **Compare outcomes.** Check single and mixed results, equally named objects, IDs differing by case, missing grants, stale sources, same-count membership changes, interrupted requests and long histories. Keep newly found problems in the review even when the previous design had them too.
- **Check the design separately.** The visual review used [Frontend Design](https://github.com/anthropics/skills/blob/main/skills/frontend-design/SKILL.md) and [Web Interface Guidelines](https://github.com/vercel-labs/agent-skills/blob/main/skills/web-design-guidelines/SKILL.md) alongside the repository’s [type and color tokens](../frontend/src/ui/tokens.css). It favors readable Atkinson Next labels, Atkinson Mono identifiers, aligned numbers, status in words, stable controls and restrained use of emphasis. Dense comparisons and phone cards serve different tasks. Both must expose essential actions.
- **Require evidence for a 5.** First judge the visible workflow, then check whether the request, response, keyboard path or stressed state supports the stronger score. A clean screenshot cannot prove a command, a complete report or a usable keyboard path. Lack of a direct test of the stronger behavior keeps the score at 4 when the task itself is verified.
- **Keep differences visible.** This is an engineering assessment by one reviewer. There are no popularity weights, averages, invented satisfaction measurements or inferred scores for past versions. High marks on frequent actions cannot conceal a weaker recovery or administrative flow.

The baseline had **29 scores below 4 on 25 rows**. On the same 103 rows, 47 of the original 206 ratings rose across 39 rows. 159 stayed level and 0 fell. The expanded review has **1,542 applicable ratings**. The 24 remaining cells are marked inapplicable.

| Measure | Baseline below 4 | Now at 4 | Now at 5 | Inapplicable |
| --- | ---: | ---: | ---: | ---: |
| D · Daily convenience | 15 | 140 | 34 | 0 |
| C · Advanced control | 14 | 85 | 89 | 0 |
| F · Findability | Unscored | 99 | 75 | 0 |
| Q · Scope and accuracy | Unscored | 62 | 112 | 0 |
| R · Feedback and recovery | Unscored | 91 | 83 | 0 |
| V · Visual clarity | Unscored | 145 | 22 | 7 |
| K · Keyboard and accessibility | Unscored | 158 | 9 | 7 |
| P · Phone and touch | Unscored | 162 | 2 | 10 |
| S · Scale and responsiveness | Unscored | 124 | 50 | 0 |

## All 46 pages

### Home, servers, alerts and monitoring

| Page and evidence | D | C | F | Q | R | V | K | P | S | Operator experience and limits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| [Home](../frontend/tests/home-pages.spec.ts) `home` | 5 | 4 | 5 | 4 | 4 | 5 | 4 | 4 | 4 | The first screen leads to late renewals, urgent alerts, recent jobs and missed runs. A failed source keeps its own retry. Block order stays on this browser. |
| [All servers](../frontend/tests/servers-list.spec.ts) `servers` | 5 | 5 | 5 | 5 | 4 | 5 | 4 | 4 | 5 | Search, cards and table share one selection. Checked IDs win over matches across pages. Columns, density and actions work on phones, with scrolling for comparison. |
| [Tags](../frontend/tests/servers-tags.spec.ts) `servers/tags` | 4→5 | 4 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | Add or remove from an explicit selection and undo just the changed members. Review a schedule impact before applying it. Dragging order is optional. |
| [Server](../frontend/tests/server-page.spec.ts) `server` | 5 | 4 | 5 | 4 | 4 | 5 | 4 | 4 | 4 | Switch between a host’s metrics, tools, backups, settings and activity without selecting it again. A new connection can have no measurements yet. |
| [Current alerts](../frontend/tests/alerts-current-page.spec.ts) `alerts` | 5 | 4 | 5 | 5 | 5 | 4 | 4 | 4 | 5 | Acknowledge, mute and follow the affected subject in place. A changed episode invalidates the question. Conditions beyond the recent list remain reachable. |
| [Alert history](../frontend/tests/alerts-history-page.spec.ts) `alerts/history` | 4 | 4 | 4 | 5 | 4 | 4 | 4 | 4 | 5 | Search per server and time before taking a page. An episode ID breaks timestamp ties. Wider investigations still lead to Activity. |
| [Alert rules](../frontend/tests/alerts-rules-page.spec.ts) `alerts/rules` | 4 | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | Thresholds, timing, recovery, selectors and bulk changes are editable. Turning a rule off closes its current episodes with their existing history. |
| [Notifications](../frontend/tests/alerts-notifications-page.spec.ts) `alerts/notifications` | 3→4 | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 5 | Start from a rule, sender or destination and trace a delivery. Retry matching failures or just selected attempts. External recipients need a configured destination. |
| [Server charts](../frontend/tests/monitoring-pages.spec.ts) `monitoring` | 4 | 5 | 4 | 4 | 4 | 5 | 4 | 4 | 4 | Compare live or historical rankings. Pin, exclude, group, save and export. The report uses the chosen IDs and range. Dense curves need a legend on phones. |
| [Tunnel charts](../frontend/tests/monitoring-pages.spec.ts) `monitoring/tunnels` | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | Choose a tunnel and compare its ends and time range. Go to Network for a routing change. Sparse intervals stay visible as gaps. |
| [Ping targets](../frontend/tests/ping-targets.spec.ts) `monitoring/ping` | 5 | 4 | 5 | 5 | 5 | 4 | 4 | 4 | 4 | Promote a probe to cards in place. Address, color, order, pause and server membership remain editable. Refreshing saved members is explicit. |
| [Shared pages](../frontend/tests/shared-pages.spec.ts) `monitoring/shared` | 4 | 5 | 4 | 5 | 4 | 4 | 4 | 4 | 4 | Review page contents and recipients, retrieve the link, change expiry or revoke. A mixed assignment stays whole under a fleet filter. |

### Run, Jobs, Automation and Remote

| Page and evidence | D | C | F | Q | R | V | K | P | S | Operator experience and limits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| [Command](../frontend/tests/run-page.spec.ts) `run` | 4 | 5 | 5 | 5 | 5 | 5 | 4 | 4 | 4 | A simple command starts from targets or text. Options expose arguments, scripts, PTY, limits, order and scheduling. A privileged write still needs its exact review. |
| [Files on many servers](../frontend/tests/console-many-files.spec.ts) `run/files` | 4 | 4→5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | One form sends or collects across the selection. A single-job push supports stages. Multipart sessions have independent progress and recovery. |
| [Job history](../frontend/tests/jobs-list.spec.ts) `jobs` | 5 | 4→5 | 5 | 5 | 4 | 5 | 4 | 4 | 5 | Search retained jobs by command, result, schedule, target or stage. Paused jobs have their own view. Command text is opt-in. |
| [Schedules](../frontend/tests/schedules-page.spec.ts) `automation/schedules` | 4 | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 5 | Adopt a command, script or trigger. Check next run, retries, missed runs and fixed IDs. Review changed membership separately from the trigger. |
| [OS updates](../frontend/tests/console-os-updates.spec.ts) `automation/os-updates` | 3→4 | 3→4 | 5 | 5 | 5 | 5 | 4 | 4 | 4 | Check many hosts, then install all eligible plans in one review. See individual exclusions, changes and reboot needs. Package contents follow the host provider. |
| [Agent updates](../frontend/tests/agent-updates-page.spec.ts) `automation/agent-updates` | 4 | 5 | 5 | 5 | 5 | 5 | 4 | 4 | 4 | Use Update agents on the current match set or selected rows. One review leads to Jobs. Source, timeout and optional order stay editable. |
| [Terminal](../frontend/tests/console-terminal-sessions.spec.ts) `remote/terminal` | 4 | 4 | 5 | 5 | 5 | 4 | 4 | 4 | 4 | Return to an open shell, change tabs or disconnect. A read-only view never sends input. Full-window keyboard escape and phone keys are explicit. |
| [File browser](../frontend/tests/console-file-browser.spec.ts) `remote/files` | 5 | 4 | 5 | 5 | 5 | 4 | 4 | 4 | 4 | Edit, move, upload and download in the current folder. Pages keep large directories usable. Changed files require a new comparison before saving. |
| [Processes](../frontend/tests/managed-inventory.spec.ts) `remote/processes` | 4 | 4 | 4 | 4 | 5 | 4 | 4 | 4 | 4 | Switch between host processes and supervised programs. An empty full report replaces older names. Recheck just missing hosts. Retention limits past evidence. |
| [Services](../frontend/tests/console-host-services.spec.ts) `remote/services` | 4 | 3→4 | 5 | 4 | 4 | 4 | 4 | 4 | 4 | Use current service and boot state, then inspect the newest journal lines or open a diagnostic in Run. Native actions depend on the detected manager. |
| [Storage](../frontend/tests/console-host-storage.spec.ts) `remote/storage` | 5 | 3→4 | 5 | 4 | 4 | 4 | 4 | 4 | 4 | Find the mount, inspect capacity and take a diagnostic to Run. Opening its files stays in the server or Remote workspace where the task began. Storage itself is read-only. |
| [Transfers](../frontend/tests/console-transfers.spec.ts) `remote/transfers` | 4 | 4→5 | 5 | 5 | 5 | 4 | 4 | 4 | 5 | Progress and Continue stay beside the transfer. Search older sessions, reuse a saved source or import recovery settings. Resume tokens stay separate. |

### Network, backups and configuration

| Page and evidence | D | C | F | Q | R | V | K | P | S | Operator experience and limits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| [Map](../frontend/tests/network-map.spec.ts) `network` | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | Map and list share filters. The list supplies a keyboard and narrow-screen route to peers, state and costs. Fine layout work benefits from a wide canvas. |
| [Tunnels](../frontend/tests/network-tunnels.spec.ts) `network/tunnels` | 4 | 5 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | Compare each end’s settings, interface and probe. The state and latency come from the same observation. A manual mark changes display only. |
| [Port forwarding](../frontend/tests/network-forwarding.spec.ts) `network/port-forwarding` | 4 | 4→5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | Choose a direct target, tunnel or pool. Work in progress survives target-type changes. Reapply a saved rule and check the result. |
| [Adapters](../frontend/tests/adapter-impact.spec.ts) `network/adapters` | 3→4 | 5 | 4 | 5 | 4 | 4 | 4 | 4 | 4 | Preview affected endpoints, old and new commands, ownership and enabled state together. Track the reviewed revision through execution. |
| [Backup coverage](../frontend/tests/backups-page.spec.ts) `backups` | 5 | 4 | 5 | 5 | 4 | 5 | 4 | 4 | 5 | Find the latest usable archive per server, independently of the latest attempt. Start a backup from a gap or a checked set. |
| [Backup plans](../frontend/tests/backup-plans-page.spec.ts) `backups/plans` | 4 | 5 | 4 | 5 | 4 | 4 | 4 | 4 | 5 | Configure paths, retention and timing together. Ordinary scheduled backups keep their own editor. Cleanup shows eligibility before removing anything. |
| [Backup history](../frontend/tests/backups-page.spec.ts) `backups/history` | 4 | 4→5 | 5 | 5 | 5 | 4 | 4 | 4 | 5 | Find a saved archive by server, path or content. Recover from the recorded output job or explicitly choose another. Missing and pruned are distinguished. |
| [Restore](../frontend/tests/restore-page.spec.ts) `backups/restore` | 3→4 | 4→5 | 5 | 5 | 5 | 4 | 4 | 4 | 5 | Restore directly, save a plan, or copy and test first. Review paths and destination before upload. A prepared plan never counts as a restore. |
| [Configuration overview](../frontend/tests/config-servers.spec.ts) `config` | 4 | 4 | 5 | 5 | 5 | 4 | 4 | 4 | 4 | Compare saved and applied state side by side. Follow pending work or retry a failed revision in place. A changed configuration requires review. |
| [Presets](../frontend/tests/config-presets.spec.ts) `config/presets` | 4 | 5 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | Copy, edit and compare reusable settings. Review effects on the right members. Unchanged assignments do not require another job. |
| [Traffic and billing](../frontend/tests/traffic-calculation.spec.ts) `config/traffic` | 3→4 | 5 | 4 | 5 | 4 | 4 | 4 | 4 | 4 | Show the limiting direction, period and actual use. Expand the calculation for interface contributions. A prior period stays out of current totals. |
| [Server settings](../frontend/tests/config-server.spec.ts) `config/server` | 4 | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | On one server, compare inherited settings and overrides, reset a value and inspect what reached the agent. Advanced edits use the same review. |
| [Change settings](../frontend/tests/config-change.spec.ts) `config/change` | 3→4 | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | Start from the relevant change type with servers chosen. Preview per-server differences and follow partial results. A template with invalid values needs correction. |

### Activity and Settings

| Page and evidence | D | C | F | Q | R | V | K | P | S | Operator experience and limits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| [Activity](../frontend/tests/activity-pages.spec.ts) `activity` | 4 | 4→5 | 4 | 4 | 4 | 4 | 4 | 4 | 5 | Search by event, time and server. Export matches, copy selected hashes or follow a job or session. Some attribution requires a separate permission. |
| [Preferences](../frontend/tests/settings-preferences.spec.ts) `settings` | 5 | 4 | 5 | 4 | 5 | 5 | 4 | 4 | 4 | Choose landing page, appearance and display options. Saves merge the edited fields. Theme and local layouts stay device-specific. |
| [My account](../frontend/tests/team-and-account.spec.ts) `settings/account` | 4 | 4 | 5 | 4 | 4 | 4 | 4 | 4 | 4 | Manage personal sign-in, second factor and sessions. The active session is distinguishable. Expired authority needs a new sign-in. |
| [Team](../frontend/tests/team-and-account.spec.ts) `settings/team` | 4 | 5 | 4 | 4 | 4 | 4 | 4 | 4 | 5 | Inspect effective roles, scopes and sessions, then review the change for the account. Current sessions remain visible past older logins. |
| [Server keys](../frontend/tests/server-keys.spec.ts) `settings/server-keys` | 4 | 4 | 5 | 4 | 4 | 4 | 4 | 4 | 5 | Create an identity and copy the matching install command. Find live connections, older recorded builds and retired keys. Installation runs on the target. |
| [Health](../frontend/tests/gateway-delivery.spec.ts) `settings/health` | 5 | 4 | 5 | 4 | 4 | 4 | 4 | 4 | 4 | Move from delivery counters to the reason and affected job. Detailed output is permission-bound. The diagnostic list concentrates on recent problems. |
| [Control plane](../frontend/tests/settings-control-plane.spec.ts) `settings/control-plane` | 3→4 | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | Compare effective settings and edited values. A stale save is refused. Named restart instructions are ready to copy to the deployment host. |
| [Maintenance](../frontend/tests/settings-maintenance.spec.ts) `settings/maintenance` | 4 | 4 | 5 | 5 | 5 | 4 | 4 | 4 | 5 | Review drifting assignments or stored-file cleanup. Download all matches, see the exclusions and follow the job. Cancellation ends once the worker claims it. |
| [Retention](../frontend/tests/retention-workflows.spec.ts) `settings/retention` | 3→4 | 4→5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | Select domains for export or cleanup. Review one batch, retry only changed work and check history. Each domain keeps its own eligibility rules. |

## Cross-page workflows

| Task and evidence | D | C | F | Q | R | V | K | P | S | Operator experience and limits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| [First setup, sign-in and renewal](../frontend/tests/auth-first-run.spec.ts) | 4 | 4 | 5 | 4 | 5 | 4 | 4 | 4 | 4 | Setup, sign-in and retry follow the actual session. Other tabs can supply a successful renewal. An expired session still needs authentication. |
| [Enroll a server](../frontend/tests/server-keys.spec.ts) | 4 | 4 | 5 | 4 | 5 | 4 | 4 | 4 | 4 | The install command follows the selected gateway and identity. Existing public keys work too. Installation and initial connection happen on the host. |
| [Triage a renewal or traffic limit](../frontend/tests/home-pages.spec.ts) | 4→5 | 4 | 5 | 4 | 4 | 5 | 4 | 4 | 4 | The Home row opens the affected plan. Even a small overage reads above 100%. A server with a limit but no reading is counted separately. |
| [Publish just the searched servers](../frontend/tests/operator-workflows.spec.ts) | 4 | 5 | 5 | 5 | 4 | 4 | 4 | 4 | 5 | Share uses the checked servers across searches. With no checks, it follows all matches. Zero matches and no checks cannot open a fleet-wide draft. |
| [Read a public monitor](../frontend/tests/public-shared-page.spec.ts) | 5 | 3→4 | 5 | 5 | 4 | 5 | 4 | 4 | 4 | Compare, sort and export the public matches. The owner controls visibility. A narrower policy also removes old fields from totals and export. |
| [Fleet snapshot and export](../frontend/tests/fleet-snapshot.spec.ts) | 4 | 3→5 | 4 | 5 | 4 | 4 | 4 | 4 | 4 | Keep pins, omissions, group and time range through JSON export and linked job history. Current work is separate from jobs in the range. |
| [Run a saved command](../frontend/tests/run-saved.spec.ts) | 4 | 4→5 | 5 | 5 | 5 | 4 | 4 | 4 | 5 | Search beyond the newest templates. Use the command and time limit, edit the draft or create a schedule. Delivery order belongs to this run. |
| [Repeat or retry failed targets](../frontend/tests/job-page.spec.ts) | 5 | 4 | 5 | 5 | 5 | 4 | 4 | 4 | 4 | Run again on failed targets keeps exact IDs. Compatible stages can be reused or removed. A timed-out host may already have changed. |
| [Approve and recover a dispatch](../frontend/tests/jobs-list.spec.ts) | 4 | 4 | 4 | 5 | 5 | 4 | 4 | 4 | 5 | Find outstanding decisions across history. Retry dispatch after approval without approving twice. A changed request needs another decision. |
| [Manage a staged job](../frontend/tests/job-stages.spec.ts) | 4 | 5 | 5 | 5 | 5 | 4 | 4 | 4 | 5 | Inspect the first group, batch size, delay, failure allowance and pause. Resume is bound to the exact paused state, even in older history. |
| [Diagnose different results](../frontend/tests/operator-workflows.spec.ts) | 4 | 4→5 | 4 | 5 | 4 | 5 | 4 | 4 | 4 | See the distinct result count. Compare binary or normalized text, search JSON or download outputs. External content can require a separate fetch. |
| [Find an artifact](../frontend/tests/retained-evidence.spec.ts) | 4 | 3→5 | 5 | 5 | 4 | 4 | 4 | 4 | 5 | Search retained backup files, transfer sources and builds. Open the exact object beyond recent rows. Grants apply separately to each source. |
| [Check packages on many hosts](../frontend/tests/console-os-updates.spec.ts) | 5 | 4 | 5 | 4 | 4 | 4 | 4 | 4 | 4 | Check eligible hosts together. Cached lists and a fresh index read are distinct choices. An unsupported provider explains the omission. |
| [Install packages on one host](../frontend/tests/console-os-updates.spec.ts) | 4 | 3→4 | 5 | 5 | 4 | 4 | 4 | 4 | 4 | Read the actual package list, set a timeout, install the exact host plan and decide separately about reboot. The provider owns package selection. |
| [Install packages on many hosts](../frontend/tests/console-os-updates.spec.ts) | 2→4 | 2→5 | 5 | 5 | 5 | 4 | 4 | 4 | 5 | Ten different host plans take one grouped review. Default delivery is together. Recheck failed plans and review only eligible retries. |
| [Update selected agents](../frontend/tests/agent-updates-page.spec.ts) | 4 | 5 | 5 | 5 | 5 | 5 | 4 | 5 | 4 | The selection bar on All servers leads directly to final review. Staging is optional. An automatic restart needs the verified build to reconnect. |
| [Switch or roll back an agent](../frontend/tests/registry-history.spec.ts) | 4 | 5 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | Select a registered build or supply the digest. Download, activation and the previous local binary are distinct. A strict installation can require a registered hash. |
| [Collect files from many hosts](../frontend/tests/console-many-files.spec.ts) | 4 | 4→5 | 4 | 5 | 4 | 4 | 4 | 4 | 4 | Compare files by version. Expand and collapse names in each result group, then retry failed hosts. Large downloads have separate transfer progress. |
| [Resume in the same tab](../frontend/tests/remote-transfer-manager.spec.ts) | 5 | 4 | 5 | 5 | 5 | 4 | 4 | 4 | 4 | Continue uses the retained file and the receiver’s accepted offset. A completed file that fails verification needs a new attempt. |
| [Recover after closing the tab](../frontend/tests/console-transfers.spec.ts) | 3→4 | 4→5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | Import the settings and supply the separate token and matching source or saved prefix. A mismatched upload stops before transmission. |
| [Verify a tunnel or change a routing cost](../frontend/tests/network-routing.spec.ts) | 4 | 5 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | Check, ping or measure the tunnel, then inspect costs by direction. A rate limit is optional. Using the result for routing is a separate choice. |
| [Rehearse a migration](../frontend/tests/restore-page.spec.ts) | 4 | 4→5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | Save a destination, test the copy and record a replacement independently. Repeating the same migration after a lost response retrieves the original link. |
| [Undo a restore](../frontend/tests/restore-page.spec.ts) | 3→4 | 3→5 | 5 | 5 | 5 | 4 | 4 | 4 | 4 | Undo all eligible files in the report or a subset of destinations. Look up prior and pending attempts. Changed files stay intact. The original report must be retained. |
| [Investigate a terminal session](../frontend/tests/retained-evidence.spec.ts) | 3→4 | 3→5 | 4 | 5 | 4 | 4 | 4 | 4 | 5 | Follow a session and server together to the opening job and events. Sign-in correlation requires the matching operator and login. Missing identity remains unknown. |
| [Resolve target drift](../frontend/tests/settings-maintenance.spec.ts) | 4 | 5 | 5 | 5 | 5 | 4 | 4 | 4 | 5 | See added and removed members across schedules, probes and shares. Choose a subset or all eligible lists. Each resource has a separate outcome. |
| [Export or clean up retained data](../frontend/tests/retention-workflows.spec.ts) | 3→4 | 4→5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | Filter exports, preview eligible batches and revisit completed or remaining work. Job-output exports have a lower limit than metadata exports. |

## Shared controls

| Control and evidence | D | C | F | Q | R | V | K | P | S | Operator experience and limits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| [Sidebar, page tabs, pins and start page](../frontend/tests/console-shell.spec.ts) | 5 | 4 | 5 | 4 | 4 | 5 | 5 | 4 | 4 | Pin a destination or change the start page. The current tab stays visible after permission checks. Overflow has a menu with counts. |
| [Command palette, search suggestions and recent items](../frontend/tests/console-shell.spec.ts) | 5 | 4 | 5 | 4 | 4 | 4 | 5 | 4 | 4 | Go straight to the server tool or work already in progress. Search by label or synonym. Recent destinations and feedback are separate. |
| [Address links, Back, scroll and draft state](../frontend/tests/workspace-route-recovery.spec.ts) | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | Deep links restore the intended record and Back returns to the list. Late reads cannot replace a newer draft. Draft storage depends on the task. |
| [Fleet scope and server picker](../frontend/tests/scope-workflows.spec.ts) | 4 | 5 | 4 | 5 | 4 | 4 | 4 | 4 | 5 | Choose fixed IDs, exclusions, tags or expressions. Recalculate matches even when the fleet size stays constant. Saved tasks retain their full membership. |
| [Expressions, arguments, numbered text and tag inputs](../frontend/tests/expression-editor.spec.ts) | 4 | 5 | 4 | 5 | 4 | 4 | 5 | 4 | 4 | Use suggestions or edit an expression. Script bytes and argument boundaries survive review. A complex expression still needs knowledge of its fields. |
| [Lists, tables, cards and selection toolbar](../frontend/tests/console-data-grid.spec.ts) | 5 | 5 | 5 | 5 | 4 | 5 | 5 | 4 | 5 | Sort, search, choose columns, select and act across pages. On phones switch from cards to a horizontally scrollable table with the name pinned. |
| [Buttons, split actions, menus and popovers](../frontend/tests/console-shell.spec.ts) | 4 | 4 | 4 | 4 | 4 | 5 | 5 | 4 | 4 | The main action is visible beside related options. Menus can be operated from the keyboard. Infrequent actions need one extra opening. |
| [Fields, switches, choices and durations](../frontend/tests/config-traffic.spec.ts) | 4 | 4 | 5 | 4 | 4 | 4 | 4 | 4 | 4 | Units, ranges and invalid values are named. Optional settings keep working drafts. Some limits depend on the selected provider. |
| [Disclosures, steps and save bars](../frontend/tests/config-change.spec.ts) | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | The next action stays near the work. Optional details can be expanded. Errors inside collapsed options reveal their field. |
| [Dialogs, sheets, focus and keyboard navigation](../frontend/tests/console-unlock.spec.ts) | 4 | 4 | 5 | 4 | 5 | 4 | 5 | 4 | 4 | Escape, focus return and an editable retry work in dialogs. A touch opening avoids raising the keyboard unnecessarily. Nested choosers need a return step. |
| [Unlock, review and operation details](../frontend/tests/operator-workflows.spec.ts) | 4 | 4 | 5 | 5 | 5 | 4 | 4 | 4 | 4 | Unlock once for the current grant and inspect a frozen request. Changed intent invalidates the review. A refusal can be corrected without losing input. |
| [Progress, background steps, cancellation and job outcome](../frontend/tests/job-outcome.spec.ts) | 4 | 4 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | An accepted request, work in progress and a terminal outcome have distinct labels. Stop has its own receipt. A disconnected agent may reply later. |
| [Output viewer, code, copy and downloads](../frontend/tests/job-page.spec.ts) | 4 | 4→5 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | Copy exact values, search output, inspect structured results and download archives. Combined inline views are bounded and indicate omitted data. |
| [Charts, legends, date ranges and saved views](../frontend/tests/charts.spec.ts) | 4 | 5 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | Pick a preset or exact range, compare lines and inspect a legend. Values retain units and gaps. Dense multi-series work takes more room. |
| [Facts, badges, meters, timestamps and units](../frontend/tests/traffic-calculation.spec.ts) | 5 | 4 | 5 | 5 | 4 | 5 | 4 | 4 | 4 | Unknown, zero, stale, over-limit and expired measurements remain distinct. Timestamps can be inspected. Quota meters use the governing direction. |
| [Loading, empty, stale and failure states](../frontend/tests/source-problems.spec.ts) | 4 | 3→4 | 5 | 4 | 5 | 4 | 4 | 4 | 4 | Retry a failed source without replacing successful siblings. Old evidence is identified. Cut-off lists cannot certify that everything is healthy. |
| [Toasts, contextual help and disabled reasons](../frontend/tests/console-messages.spec.ts) | 4 | 3→4 | 4 | 4 | 5 | 4 | 4 | 4 | 4 | Reopen and search recent messages. Retry is available only for a current failed read. The list is limited to this signed-in tab. |
| [Refresh, reconnect and live subscriptions](../frontend/tests/fleet-refresh-coalescing.spec.ts) | 4 | 4 | 4 | 4 | 5 | 4 | 4 | 4 | 5 | Coalesce overlapping reads and catch up on return. Late replies cannot undo accepted changes. Cadence varies by source. |
| [Phone layout, touch and compact density](../frontend/tests/console-data-grid-order.spec.ts) | 4 | 3→4 | 4 | 4 | 4 | 5 | 4 | 5 | 4 | Cards keep actions near names. Table mode enables comparison, and short screens keep chart and map controls above navigation. Wide data still scrolls. |
| [Appearance, preferences and local state](../frontend/tests/settings-preferences.spec.ts) | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | Choose theme, accent, density and layouts. Account changes merge with newer values. Device-specific presentation stays local. |

## Supporting interfaces

| Interface and evidence | D | C | F | Q | R | V | K | P | S | Operator experience and limits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| [React console](../frontend/tests/console-quality.spec.ts) | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | All registered pages share scope, navigation, status and display conventions. The same routes support wide use and phone operation. |
| [One-shot CLI](../scripts/smoke-vpsctl-live-api.sh) | 3→4 | 5 | 5 | 5 | 4 | 4 | 4 | – | 4 | Exact IDs, argument vectors, direct updates, optional stage controls and follow status support both short commands and scripts. Privileged jobs need a grant. |
| [Interactive VTY](../tutorials/09-headless-cli-vty.md) | 4 | 4→5 | 4 | 4 | 4 | 4 | 4 | – | 4 | Reuse one session, select by exact ID or tags and continue after a refused command. Transfers report progress as they run. JSON automation uses the one-shot CLI. |
| [HTTP and WebSocket API](../docs/job-status-model.md) | 4 | 5 | 4 | 5 | 5 | – | – | – | 4 | Request IDs, exact target status, explicit timeouts and optional rollout policy are part of the interface. Check a receipt before retrying uncertain delivery. |
| [PostgreSQL job and alert records](../scripts/smoke-postgres-persistence.sh) | 5 | 4 | 4 | 5 | 5 | – | – | – | 5 | Recording and the final dispatch check each retry a confirmed deadlock rollback once. Disabling a rule closes its original episodes before changing the version. Database repair remains host work. |
| [Gateway and result delivery](../scripts/smoke-postgres-live-job-output.sh) | 5 | 3→4 | 4 | 5 | 5 | – | – | – | 4 | Permanent refusals release the queue. Temporary failures preserve ordered retries. Health links recent affected outputs to jobs when available. |
| [Agent execution and host tools](../scripts/smoke-live-agent-update.sh) | 4 | 5 | 4 | 4 | 4 | – | – | – | 4 | Commands reflect capabilities, exact process identities and update receipts. A previous binary and a compatible supervisor determine which recovery actions are available. |
| [Worker and background automation](../scripts/smoke-docker-24-agent-fleet.sh) | 4 | 5 | 4 | 5 | 5 | – | – | – | 4 | Schedules, delivery and cleanup have separate ownership. One-shot cleanup consumes its own reviewed work. Live progress follows committed file receipts. |
| [Artifact storage and retrieval](../scripts/smoke-live-backup.sh) | 4 | 4 | 4 | 5 | 4 | – | – | – | 4 | Verify bytes before reuse. Cleanup skips a referenced archive even in a mixed selection. Availability depends on storage and retained outputs. |
| [Shared targeting and configuration logic](../frontend/tests/server-choice.spec.ts) | 4 | 5 | 4 | 5 | 4 | – | – | – | 5 | Fixed IDs remain case-sensitive across tools. Expressions deliberately follow current matches. Busy or stale evidence is explicit during review. |
| [Release tooling and build information](../scripts/smoke-deploy-updater.sh) | 3→4 | 4 | 4 | 4 | 4 | 4 | 4 | – | 4 | Compare loaded and served releases, inspect installed services and copy a named restart. Execution remains an operator action on the deployment host. |

## Detailed tasks

These tasks have their own scores because the page-level rating can hide an exception, a permission boundary or repeated work.

### Access, membership and fleet actions

| Task and evidence | D | C | F | Q | R | V | K | P | S | Operator experience and limits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| [Set up or change two-step sign-in](../frontend/tests/team-and-account.spec.ts) | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | The code is drawn locally after checking the password. Going back discards it. Late answers cannot move setup to another account. |
| [Change roles and end sessions](../frontend/tests/access-history.spec.ts) | 4 | 5 | 4 | 5 | 4 | 4 | 4 | 4 | 5 | Current sessions and last sign-ins are independent of log volume. Review role defaults, account restrictions and the effect of a reset. The current session is identified. |
| [Create an identity or replace a key](../frontend/tests/server-keys.spec.ts) | 4 | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | Use a generated identity or the server’s own public key. Preserve its name and tags. A lost registration reply can be recovered. The install command depends on the chosen method. |
| [Verify connection and look up a retired key](../frontend/tests/access-history.spec.ts) | 4 | 4 | 5 | 4 | 4 | 4 | 4 | 4 | 5 | Check the new process and the build recorded at connection. Search older and retired identities. Older connections can lack build information. |
| [Reuse the current filter for new work](../frontend/tests/scope-workflows.spec.ts) | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | 5 | New drafts start in scope and can be broadened explicitly. An empty match set never silently becomes the whole fleet. Opening an existing assignment preserves its other members. |
| [Reorder groups and tags](../frontend/tests/fleet-tag-order.spec.ts) | 4 | 5 | 4 | 4 | 5 | 4 | 5 | 4 | 4 | Keyboard moves and dragging edit the same draft. New tags can arrive without losing local order. A failed save keeps the draft for another try. |
| [Compare hosts and hand off IDs](../frontend/tests/servers-list.spec.ts) | 5 | 4 | 5 | 4 | 4 | 5 | 4 | 4 | 4 | Compare named values side by side or copy IDs, addresses or the expression. Fixed membership and a filter that can change are distinct choices. |
| [Stop, restart or retire servers](../frontend/tests/servers-actions.spec.ts) | 4 | 4 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | Use a single signed job for stop or restart. Removing inventory shows each result and remaining tunnel cleanup. Retry failed removals independently. |

### Incident response and shared monitoring

| Task and evidence | D | C | F | Q | R | V | K | P | S | Operator experience and limits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| [Distinguish a mute from a resolution](../frontend/tests/alerts-current-page.spec.ts) | 5 | 4 | 5 | 5 | 5 | 4 | 4 | 4 | 4 | Acknowledge, set a mute duration or undo in the list. Only a one-time event can be closed by hand, with a reason. A change of episode ends its review. |
| [Find an incident in a burst](../frontend/tests/alerts-history-page.spec.ts) | 4 | 4 | 4 | 5 | 4 | 4 | 4 | 4 | 5 | The server and time filter reach the database before pagination. Tied timestamps have a stable order. A partial list keeps its warning. |
| [Change a live rule or retire it](../frontend/tests/alerts-rule-impact.spec.ts) | 4 | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | Review the affected episodes and automation as they load. Request missing counts again within the same review. Conflicts preserve the edit. Retiring a rule keeps its history. |
| [Test a webhook or send a message](../frontend/tests/alerts-notifications-page.spec.ts) | 4 | 5 | 4 | 5 | 4 | 4 | 4 | 4 | 4 | Inspect the example event or recipient list first. Changing an address is explicit. Editing unrelated fields preserves the existing signing choice. |
| [Retry a particular failed delivery](../frontend/tests/alerts-notifications-page.spec.ts) | 4 | 5 | 5 | 5 | 5 | 4 | 4 | 4 | 5 | Open a retained message from its rule or destination. Retry one, a checked subset or matching failures. A new attempt invalidates an older decision. |
| [Compare a provider over a custom period](../frontend/tests/monitoring-pages.spec.ts) | 4 | 5 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | Use the bookmarked period and group. Compare members and check which ones reported. Totals and averages depend on the metric. |
| [Keep or omit specific curves](../frontend/tests/operator-workflows.spec.ts) | 4 | 5 | 4 | 5 | 4 | 4 | 4 | 4 | 4 | Exclude an exact ID, keep a fixed selection or follow a ranking. A deliberate pin overrides an exclusion. The chart has a line limit. |
| [Change probe membership and display order](../frontend/tests/ping-targets.spec.ts) | 4 | 4 | 4 | 4 | 5 | 4 | 4 | 4 | 4 | Change assignments, placement on cards, colors or order independently. Refresh saved membership when the matching servers change. Failed servers remain identifiable. |
| [Change or retire active public links](../frontend/tests/shared-pages.spec.ts) | 4 | 5 | 4 | 5 | 4 | 4 | 4 | 4 | 4 | Retrieve a working link, revise visible details, extend a selection or revoke it. Review membership before saving. Reload the policy after a change. |

### Commands, automation and maintenance jobs

| Task and evidence | D | C | F | Q | R | V | K | P | S | Operator experience and limits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| [Run a read, executable or shell script](../frontend/tests/run-page.spec.ts) | 4 | 5 | 5 | 5 | 4 | 5 | 4 | 4 | 4 | A read can start directly. The review for a write preserves exact arguments or multiline script text, time limit and privilege choice. A terminal opens in Remote. |
| [Recover a missing response while submitting](../frontend/tests/run-request.spec.ts) | 4 | 4 | 5 | 5 | 5 | 4 | 4 | 4 | 4 | An uncertain outcome keeps the same request identity. A clear refusal requires a fresh review. Server-side matching decides the targets and a changed draft invalidates the question. |
| [Maintain a command library](../frontend/tests/run-saved.spec.ts) | 4 | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 5 | Rename a particular version, review an existing name before replacing it and keep a deliberate time limit when switching. A one-off command works without library access. |
| [Turn a run into a schedule](../frontend/tests/schedules-page.spec.ts) | 4 | 5 | 5 | 5 | 4 | 4 | 4 | 4 | 4 | Start from the reviewed script, targets and time limit. Change the timer or cron settings. An alert trigger takes arguments. Copying a schedule starts it disabled. |
| [Pause, repair or run a schedule now](../frontend/tests/schedules-page.spec.ts) | 4 | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 5 | Inspect last run and missed work. Resuming names an immediate catch-up. Run now cannot inherit a changed command while the review is open. Broken schedules remain editable. |
| [Use an optional staged order](../frontend/tests/operator-workflows.spec.ts) | 4 | 5 | 4 | 5 | 4 | 4 | 4 | 4 | 4 | New jobs start together. Request a first host, delay, batches and failure rule only when wanted. A repeat can retain compatible choices or return to all at once. |
| [Check status with a limited account](../frontend/tests/jobs-list.spec.ts) | 4 | 4 | 4 | 5 | 4 | 4 | 4 | 4 | 4 | A status reader can follow targets and exit codes. Commands, output, approvals and stage details follow their own grants. Restricted checks do not poll forbidden sources. |
| [Follow a job across an outage or cancellation](../frontend/tests/job-page.spec.ts) | 4 | 4 | 5 | 4 | 5 | 4 | 4 | 4 | 4 | Closing the stream leads to a fresh read of parent and target states. Offline delivery, cancellation and a completed failure have distinct outcomes. Check late side effects separately. |
| [Resolve different package and reboot outcomes](../frontend/tests/console-os-updates.spec.ts) | 4 | 4 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | Keep the host’s own receipt. A refused or stale installation prompts a new check on affected targets. Reboot remains a separate operator decision. |
| [Find an older build and prepare activation](../frontend/tests/registry-history.spec.ts) | 4 | 5 | 4 | 4 | 4 | 4 | 4 | 4 | 5 | Choose a build and digest even beyond the first registry page. Review its scope before use. Registry access and permission to send work are independent. |
| [Verify a requested restart](../frontend/tests/agent-updates-page.spec.ts) | 4 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | 4 | Follow the changed process and build after activation. Download only, already current, restart pending and restart verified are distinct. Manual switching still needs work on the host. |

### Remote work and files

| Task and evidence | D | C | F | Q | R | V | K | P | S | Operator experience and limits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| [Move between an active shell and its recording](../frontend/tests/console-terminal-sessions.spec.ts) | 4 | 5 | 5 | 5 | 5 | 4 | 4 | 4 | 4 | Disconnect keeps the process. Closing is explicit and a lost response triggers a lookup. Another operator’s shell opens read-only. Reconnect preserves the screen without repeating keys. |
| [Find an older terminal or multipart session](../frontend/tests/remote-history.spec.ts) | 4 | 4 | 4 | 4 | 5 | 4 | 4 | 4 | 5 | Search retained history for the selected servers. Keep both server and session ID through a link. A failed read can be retried without opening another shell. |
| [Work in a large directory or resolve a conflict](../frontend/tests/console-file-browser.spec.ts) | 4 | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | Use the path, tree or keyboard. Oversized responses split into pages. Compare the exact version before replacing changed content. Follow a link to its real destination to edit. |
| [Collect a version and distribute it](../frontend/tests/console-many-files.spec.ts) | 4 | 5 | 5 | 5 | 5 | 4 | 4 | 4 | 5 | Group servers by actual content, choose a source and send it to the checked destinations. A failure on one host leaves independent results and a smaller retry set. |
| [Choose ownership, bandwidth and continuation](../frontend/tests/console-transfers.spec.ts) | 4 | 5 | 4 | 5 | 4 | 4 | 4 | 4 | 4 | Specify owner policy and speed for a multipart upload. Resume from the receiver’s offset. A different source cannot resume the same transfer. A staged push requires a single job. |
| [Choose an older saved file](../frontend/tests/saved-file-library.spec.ts) | 4 | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 5 | Search by ID or digest and compare equal names. Validate size and content before attaching. Missing or changed bytes stop the handoff. |
| [Save completed downloads again](../frontend/tests/console-transfers.spec.ts) | 5 | 4 | 5 | 4 | 5 | 4 | 4 | 4 | 4 | Retrieve a retained result, verify it and save to disk. A bad download does not stop the rest. Large downloads depend on browser support. |
| [Control a supervised process](../frontend/tests/console-process-supervisor.spec.ts) | 4 | 5 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | Set launch options and inspect output. Stop and restart target the named program. A bad host clock cannot supply a reliable uptime. |
| [Recover an incomplete process list](../frontend/tests/managed-inventory.spec.ts) | 4 | 4 | 5 | 5 | 5 | 4 | 4 | 4 | 5 | Identify the missing host, read external reports in full and refresh the affected host. A later successful empty list clears obsolete entries. |
| [Distinguish temporary service state from startup](../frontend/tests/console-host-services.spec.ts) | 4 | 4 | 4 | 4 | 5 | 4 | 4 | 4 | 4 | Recheck the manager, identify masked or temporary state and choose log length. The command editor inherits the exact service. Capabilities depend on the host. |

### Network changes and measurements

| Task and evidence | D | C | F | Q | R | V | K | P | S | Operator experience and limits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| [Create or edit a tunnel](../frontend/tests/network-tunnel-editor.spec.ts) | 4 | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | Choose two ends and inspect the suggested addresses. Expose a missing underlay. Validate changes against the saved revision. Keep a draft if another operator edits first. |
| [Compare tests in each direction](../frontend/tests/network-tests.spec.ts) | 4 | 5 | 4 | 4 | 5 | 4 | 4 | 4 | 4 | Review the traffic impact and optional speed cap. Keep the first measurement even if the return leg fails. A new measurement needs its own request. |
| [Inspect routing costs](../frontend/tests/network-routing.spec.ts) | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | Ask both ends for current costs without applying a change. Inspect routing evidence separately from bandwidth. The two sides can differ. |
| [Import historical network totals](../frontend/tests/network-traffic-import.spec.ts) | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | Inspect retained vnStat data for the intended host and period. Older observations can still be imported. Actual source history limits coverage. |
| [Resolve an address or spread connections](../frontend/tests/network-forwarding.spec.ts) | 4 | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | Select a resolved address or configure a pool. A late answer cannot overwrite a newer destination. Each target type retains its draft. |
| [Recover a saved forwarding rule](../frontend/tests/network-forwarding.spec.ts) | 4 | 4 | 5 | 4 | 5 | 4 | 4 | 4 | 4 | Reapply a saved but unsent change. Follow removal separately and record a reason if forgetting the declaration. Inspection remains available to readers. |
| [Rename or change an adapter in use](../frontend/tests/network-adapters.spec.ts) | 4 | 5 | 4 | 5 | 4 | 4 | 4 | 4 | 4 | Rename without a restart. Changed commands require an exact review with affected endpoints. An adapter still in use cannot be removed. |

### Backups, recovery and policy

| Task and evidence | D | C | F | Q | R | V | K | P | S | Operator experience and limits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| [Back up a gap now](../frontend/tests/backups-page.spec.ts) | 5 | 4 | 5 | 5 | 5 | 4 | 4 | 4 | 5 | Start from the uncovered server or a set of IDs. A lost reply reuses the same request. Check the last usable file independently of a more recent failure. |
| [Choose a timer or a retention plan](../frontend/tests/backup-plans-page.spec.ts) | 4 | 5 | 4 | 5 | 4 | 4 | 4 | 4 | 5 | Both timers and plans contribute to coverage. A backup reader can open a plan without reading schedule commands. Plain timers keep the schedule editor. |
| [Preview and prune planned archives](../frontend/tests/backup-plans-page.spec.ts) | 4 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | 4 | See exactly which older copies qualify. Check the file receipt after the cleanup starts. A pending removal and a pruned file have different meanings. |
| [Recover missing backup contents](../frontend/tests/backups-page.spec.ts) | 4 | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 5 | Retrieve the recorded job’s output, choose another explicitly or supply a copy. Verify it and preserve the original order’s identity even after cleanup. |
| [Save and reopen a restore draft](../frontend/tests/restore-page.spec.ts) | 4 | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 5 | Save the source, paths, note and destination. The exact plan opens even with several drafts for one destination. Reopening the plan does not send files. |
| [Restore just some paths](../frontend/tests/restore-page.spec.ts) | 4 | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | Choose the subset and destination directory. Canceling before approval copies nothing. Verify a matching prior transfer before reusing it. |
| [Recover from a partial restore](../frontend/tests/restore-page.spec.ts) | 4 | 4 | 5 | 5 | 5 | 4 | 4 | 4 | 5 | A failed follow-up command can leave restored files. Inspect the report and choose eligible paths to undo. A late or lost answer preserves the same operation. |
| [Edit inherited settings and raw text](../frontend/tests/config-server.spec.ts) | 4 | 5 | 4 | 5 | 4 | 4 | 4 | 4 | 4 | Reset one override or edit the document. Save the difference and compare with live evidence. A failed refresh does not undo a saved change. |
| [Use a template across a selection](../frontend/tests/config-change.spec.ts) | 4 | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | Fill in values or edit text, inspect server-specific differences and keep the draft after refusal. Omitted values and explicit resets have different effects. |
| [Retry one failed configuration application](../frontend/tests/config-retry.spec.ts) | 4 | 5 | 5 | 5 | 5 | 4 | 4 | 4 | 4 | The saved revision and failed job must still match. Leave successful hosts alone and show the actual failure even if the viewer cannot open jobs. |
| [Check a bill when counters are missing](../frontend/tests/traffic-calculation.spec.ts) | 4 | 4 | 4 | 5 | 4 | 4 | 4 | 4 | 4 | Check the chargeable direction and reset period. A missing interface or stale period prevents a confident total. Detailed traffic depends on the available counters. |

### Operations and troubleshooting

| Task and evidence | D | C | F | Q | R | V | K | P | S | Operator experience and limits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| [Trace one action from the log](../frontend/tests/activity-pages.spec.ts) | 4 | 5 | 5 | 5 | 4 | 4 | 5 | 4 | 4 | Search by day, subject and address. Include background steps when needed, open a retained event by ID and copy only selected hashes. Keyboard navigation preserves the search. |
| [Find an exhausted resource](../frontend/tests/settings-health.spec.ts) | 5 | 4 | 5 | 4 | 4 | 4 | 4 | 4 | 4 | The warning points at the relevant limit. Adjust the range and depth of detail. A missing measurement remains unknown. |
| [Separate a stale tab from a mixed deployment](../frontend/tests/deployment.spec.ts) | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | Compare browser and served releases, individual component versions and environment-managed values. Restart named services on the host. A browser refresh covers only client code. |
| [Save shared configuration after another edit](../frontend/tests/settings-control-plane.spec.ts) | 4 | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | Inspect form and text together. Preserve unrelated lines. A newer revision keeps the draft for comparison and prevents sending an old review. |
| [Review storage cleanup and exclusions](../frontend/tests/settings-maintenance.spec.ts) | 4 | 4 | 4 | 5 | 4 | 4 | 4 | 4 | 5 | Check the exact candidates and excluded references. The full download rechecks the reviewed set. Cancellation is available before claim. Follow actual file outcomes in Activity. |
| [Change retention for just one domain](../frontend/tests/retention-workflows.spec.ts) | 4 | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | Choose the domain and policy fields independently. A completed receipt remains readable. A change to one candidate set needs only that domain reviewed again. |
| [Change display settings in two browsers](../frontend/tests/settings-preferences.spec.ts) | 5 | 4 | 5 | 5 | 5 | 4 | 4 | 4 | 4 | Merge pending account edits with newer choices. Retry or discard a refused preference. The theme and layout that fit a particular screen stay on that browser. |
| [Trace public history with limited visibility](../frontend/tests/public-shared-page.spec.ts) | 4 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | 4 | Open a permitted chart and return to the same selection. History links disappear when access ends. A shared unknown and a hidden field are distinct. |
| [Move through a long tab strip](../frontend/tests/console-short-windows.spec.ts) | 5 | 4 | 5 | 4 | 4 | 5 | 5 | 4 | 5 | Reach each tab forward and back without losing focus under the overflow control. The menu provides a named jump for a long list. |
| [Use a short window while working](../frontend/tests/console-short-windows.spec.ts) | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | Reach the folder editor, a live prompt and individual results under long headers. The header scrolls out of the way. Some controls below the first screen still require scrolling. |

### Opening and recovering the console

| Task and evidence | D | C | F | Q | R | V | K | P | S | Operator experience and limits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| [Open a bookmarked page during an interruption](../frontend/tests/console-page-recovery.spec.ts) | 4 | 4 | 4 | 4 | 5 | 4 | 4 | 4 | 4 | An interrupted first visit can reload once before interaction if the browser allows it. A persistent failure leaves the address and an explicit choice. |
| [Keep work open while a view is unavailable](../frontend/tests/console-page-recovery.spec.ts) | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | A failed section leaves the shell and active work in place. A separate tab reopens its address. In-memory choices and transfer sources belong to the original tab. |

### Combining selections and identifying repeated work

| Task and evidence | D | C | F | Q | R | V | K | P | S | Operator experience and limits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| [Assemble a job from several searches](../frontend/tests/console-data-grid.spec.ts) | 5 | 5 | 5 | 5 | 4 | 4 | 4 | 4 | 5 | Two different groups of 12 can be combined in place. Add just the missing matches or deselect earlier rows outside the search. An empty filter preserves checked IDs. |
| [Copy a selection across history pages](../frontend/tests/jobs-list.spec.ts) | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | 5 | The selection reports which rows lie outside this page. Even when the next search returns no jobs, Copy job IDs keeps the two original records in order. |
| [Identify repeated operations](../frontend/tests/jobs-list.spec.ts) | 5 | 4 | 5 | 5 | 4 | 4 | 4 | 4 | 5 | Use the job reference, creation time, authorization and server names before opening a result. A larger job keeps its count and shows a sample. The full job supplies all targets. |

## Evidence and limits

### What was exercised

| Question | Check and observation |
| --- | --- |
| Can a single selection reach the intended hosts? | The browser checks inspect body fields as well as button labels. A local API, gateway, PostgreSQL and agents with IDs differing only in case resolved one fixed ID. Three-target file pushes ran together by default and paused after one host when that order was requested. [Selection checks](../frontend/tests/operator-workflows.spec.ts) |
| Do different plans survive grouping? | Ten distinct hashes survived refresh in a grouped browser review. Separate [PostgreSQL cases](../crates/api/src/repository/core/tests_postgres_package_updates.rs) covered per-server plan binding, different providers, replay and mixed outcomes. Agent package-manager fixtures exercised host behavior. The action count is derived from the two interfaces. No live operating system upgrade was attempted. |
| Did the panel update an agent? | In a local browser, one click on the checked row’s **Update agent** action opened the final review on All servers. The exercise used **Update options** for a private HTTPS manifest and **Try anyway** on an unprivileged user-owned installation. One accepted job with no rollout updated v0.5.44 build 1779 to the v0.6.0 candidate build 1816. The job, dashboard, reconnect, running build and installed bytes agreed. The CLI exercise also covered activation and rollback. [Update exercise](../scripts/smoke-live-agent-update.sh) |
| Does recovery preserve the data? | Multipart send and receive resumed at byte 4,096 of 10,003 and matched the original. A 100-file rollback check refused the whole changed selection, then undid the 99 eligible files. The [archive limits](../tutorials/07-backup-restore-migration.md) still apply. |
| Can a busy neighbor hide older work? | Cases include simultaneous alerts, retained sessions, 1,001 backups and drafts, a file behind 1,000 later uploads with the same name, and a 203-host inventory. A real 36,249-byte process report restored all 30 names from external storage. [Saved versions](../frontend/tests/saved-file-library.spec.ts) · [Inventory](../frontend/tests/managed-inventory.spec.ts) |
| Can an operator combine searches or find one old job? | On a [101,212-job PostgreSQL fixture](../crates/api/src/repository/core/tests_postgres_job_search.rs), desktop and phone found the same 1,000 matches by name and ID. Both copied two IDs across pages after filtering to zero and opened one failed job on a retired host. The seven sampled query plans each used at most 13 index lookups for the server previews on a 12-row page plus one lookahead. Combining two disjoint local groups of 12 copied 24 distinct IDs. Run retained those 24 hosts and identified the one that would wait. |
| What happens to old records on upgrade? | The previous API installed all 29 tagged v0.5.44 migrations on PostgreSQL 16. The candidate then applied all seven additions. After a second startup, one exact protected archive was available again. Seven mismatches stayed hidden. Existing inventory, session, command, backup and archive records survived. Unknown connection builds and cleanup times stayed unknown. [Archive recovery checks](../crates/api/src/repository/core/tests_postgres_backup_history.rs) |
| Can the operator retrieve the same archive? | The [MinIO exercise](../scripts/smoke-minio-backup-artifact.sh) verified object bytes and duplicate handling. The prebuilt image was unavailable. The test used a local image built from the same April 2025 release, source revision `0d7408fc9969`. |
| What if a server, worker or connection fails? | A local 24-agent fleet completed a command across a six-second API pause. Tests also exercised a rejected output followed by success, terminal cancellation, cleanup with a protected archive, a single worker consuming its own queue and response loss. [Output exercise](../scripts/smoke-postgres-live-job-output.sh) · [Storage exercise](../scripts/smoke-live-backup.sh) |
| Does the rule review update without sending a change? | The [rule checks](../frontend/tests/alerts-rule-impact.spec.ts) delay the live feed through a switch, edit, bulk disable and delete. The review keeps its chosen policy versions, updates the episode count and shows the matching automation. Missing events and a missing page can be retried separately. |
| What if a console download fails? | Interrupting a script or its dependency produced a cached browser failure. One fresh request recovered an untouched initial visit. Typing in the palette, an active terminal, a persistent outage and a failed enrollment sheet have separate [browser checks](../frontend/tests/console-page-recovery.spec.ts). |
| Does switching away during startup discard the visit? | [Delayed page checks](../frontend/tests/fleet-refresh-coalescing.spec.ts) hold Home and its data in both arrival orders. The page catches up once. A stalled page gets a total of 15 seconds of visible time through two 20-second absences. |
| What if a Network visit is still loading when the operator switches away? | In a [queued visit](../frontend/tests/network-refresh.spec.ts) four page requests could start after the tab was hidden. A hidden or replaced visit now cancels those reads. On return the visible page loads its own sources once. User-initiated refreshes and receipts for saved changes keep their separate lifetimes. |
| Does the stage shortcut lead to the relevant controls? | On a phone the staged form used to open on the source settings. The [shortcut check](../frontend/tests/console-short-windows.spec.ts) reaches Order and First server immediately and tabs into the pause control. At 568 × 320 the batch size and delay are visible too. |
| Can a person actually reach the controls? | Initial axe scans flagged 102 of 140 desktop views and 40 of 140 phone views. These are counts of views with a finding, including repeated shared controls. A separate keyboard and touch pass found focus behind Review, a partially hidden server link, an unreachable file action and a near-empty rotated terminal. The new [short-window cases](../frontend/tests/console-short-windows.spec.ts) reproduced these failures before the corrections. |

### Validation coverage

The Playwright inventory contains **1,943 named tests in 166 files**. Each had a passing run in at least one applicable project. Runs overlap, so a desktop and phone pass of one test count as one covered case.

| Run | Passed | Skipped | Scope |
| --- | ---: | ---: | --- |
| Desktop Chrome | 1,883 | 16 | Production bundle |
| Mobile Chrome | 1,455 | 444 | Production bundle with touch input |
| Vite development server | 93 | 5 | Sign-in, session renewal and startup recovery on desktop and phone |
| Live API and fleet | 8 | 5 | One live API case and seven results from the 24-agent fleet |
| Focused browser rerun | 106 | 12 | Subset of the production cases using the repository’s Playwright configuration |
| Rust workspace | 2,142 | 26 | Locked dependencies and PostgreSQL 16 |

The skipped browser entries include cases assigned to a different project and those run with a live service. When the development-server checks ran alongside both production suites and screen captures, each browser exceeded a five-second assertion for a failed page download. The same assertion passed on both in the isolated run.

- **Screen coverage.** Chrome captured 143 signed-in addresses, 11 sign-in and public states, and 12 working examples in each of twelve profiles. All 1,992 current images had the expected dimensions. The recorded checks reported no layout failure, clipped label, browser exception or axe violation. Keyboard, focus and touch checks also exercise controls after scrolling, where a page title may have moved offscreen.
- **Interaction comparisons.** The same ten working examples were captured from the earlier repair commit and the current build under twelve layouts. The earlier capture set had 41 views with at least one axe finding out of 120. The updated set had none. The two additional examples show grouped installation and its optional order, which had no earlier equivalent.
- **Other engines.** The 143 signed-in addresses also ran in Firefox on a 1440 × 900 desktop and touch WebKit at 390 × 844. Both passes finished without a flagged layout, clipped control, page error or axe violation. These checks cover rendered views. The full interaction suite runs in Chrome.
- **Opt-in coverage.** Of the 26 Rust fixtures skipped by default, the 101,212-job browser exercise passed separately. The remaining 23 Linux networking checks and two long-running vnStat spill checks were not run.
- **Build checks.** The production frontend build, Rust formatting, frontend contract check and workspace Clippy with warnings denied passed. The changed shell scripts passed syntax checks and ShellCheck at warning level through their entry points.
- **Local services.** These included PostgreSQL 16, an API and gateway, background workers, a local HTTPS update service, disposable Linux agents and an object store. The fleet pause exercised work already in progress. Timing from one fixture only describes that particular run. The separate [deployment updater checks](../scripts/smoke-deploy-updater.sh) covered 38 scenarios using simulated Compose services, including a change to the served console, a stopped worker and an interrupted upgrade. No live deployment was restarted.

### How to repeat the checks

1. Compare [registered pages](../frontend/src/console/routes.ts) with the [list of detail views, editors and tabs](../frontend/tests/console-quality.spec.ts). Follow the row links for individual operations. Test the signed-out and [public page](../frontend/tests/public-shared-page.spec.ts) paths separately.
2. With the locked frontend dependencies, run `npm run build` in `frontend/` and run Playwright’s `desktop-chrome` and `mobile-chrome` projects. The [screenshot script](../scripts/smoke-frontend-screenshot-review.sh) captures the standard sweep. Exercise auth and entry-module recovery against the Vite development server. Test a production bundle for dynamic asset failures.
3. For the extended review use Chrome, reduced motion and axe-core 4.14.1. Check 1440 × 900 in light and dark, 390 × 844 in light and dark, 320 × 660, 320 × 568, 568 × 320, dark 844 × 390, dark 820 × 930, 960 × 480 and compact 1280 × 720 and 1920 × 1080. The widest profile uses 100 servers on fleet-heavy pages. Inspect actual loaded charts, terminal rows, clipped controls and hit areas, including keyboard travel past sticky headers and footers. The 960 × 480 case exercises reduced available space.
4. Set `VPSMAN_TEST_POSTGRES_URL` to an isolated PostgreSQL 16 instance allowed to create disposable test databases. Run `cargo test --workspace --locked --no-fail-fast`, `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets -- -D warnings` and [the frontend contract check](../scripts/check-frontend-contracts.sh). Use the [live API](../scripts/smoke-frontend-live-api.sh), [CLI](../scripts/smoke-vpsctl-live-api.sh) and [24-agent](../scripts/smoke-docker-24-agent-fleet.sh) exercises for the service boundary. The fleet run used `VPSMAN_DOCKER_FLEET_SIMULATE_API_BACKLOG=1` and a 15-second command so the pause occurred while work was active.

For a focused browser rerun from `frontend/`, use the repository’s [Playwright configuration](../frontend/playwright.config.ts) and an unused local port. Run entry-module tests against the development server and the Home request contract against the production bundle. The commands below use the default test port. The live-service exercises provision their own endpoints.

```sh
npm run build
VPSMAN_FRONTEND_TEST_HOST=127.0.0.1 \
VPSMAN_FRONTEND_PRODUCTION_TEST=1 \
VPSMAN_FRONTEND_TEST_SERVER_COMMAND='npm run preview -- --host 127.0.0.1 --port 5174' \
npm run test:ui -- operator-workflows.spec agent-updates-page.spec console-short-windows.spec \
  alerts-rule-impact.spec fleet-refresh-coalescing.spec home-snapshot-bootstrap.spec --workers=2

npm run test:ui -- auth-session.spec auth-transport-recovery.spec \
  workspace-route-recovery.spec console-page-recovery.spec --workers=1
```

The checks used fixtures, browser emulation and local services. They do not establish human preference, screen-reader certification, behavior on every physical device, public webhook delivery, production rollout readiness or behavior on every Linux distribution. A platform-specific command still depends on the installed agent, service manager and permissions.
