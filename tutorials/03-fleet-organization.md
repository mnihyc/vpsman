# Tutorial 03: Fleet Organization

Use tags for provider, location, ownership, and operational selection. This
keeps bulk actions predictable when managing 20+ VPSs.

## Work with a server filter

The sidebar filter narrows server lists. New schedules, one-off backups,
backup plans, monitoring shares, ping targets and server-based alert rules
start with that filter. You can edit or remove it. A selection handed over
from another page takes precedence.

A saved schedule, backup plan, ping target or shared page appears if any
of its assigned servers matches. Its saved server list stays intact, even
when some members are outside the filter. Review the targets before running
or editing. **Settings > Saved server lists** also shows lists that would add
a matching server. Direct links still open the record they name.

Alert rules follow the servers that match now. A rule about the outcome of
a whole job covers the fleet because the job itself has no single server.
Team, deployment and other installation-wide settings remain global.

## Create Tags

Tick servers under **Servers** and choose **Edit tags**. Type a tag to
create it and add it to all of them. **Remove** takes the tag off those that
have it. Either action offers **Undo**. If the change affects which servers
match a schedule, the console shows that impact before you apply it.
**Servers > Tags** lists all tags with their servers and what uses them. There
they are deleted, dragged into the order they are shown in everywhere, and
switched on or off for the server list.

From a shell:

```sh
cargo run -p vpsctl -- tag-create --name provider:provider-a --confirmed
cargo run -p vpsctl -- tag-create --name region:sfo --confirmed
cargo run -p vpsctl -- tag-create --name edge --confirmed
cargo run -p vpsctl -- tag-create --name bgp --confirmed
cargo run -p vpsctl -- tag-create --name lab --confirmed
```

Add them to servers:

```sh
cargo run -p vpsctl -- agent-tag --client-id edge-01 --tag provider:provider-a --confirmed
cargo run -p vpsctl -- agent-tag --client-id edge-01 --tag region:sfo --confirmed
cargo run -p vpsctl -- agent-tag --client-id edge-01 --tag edge --confirmed
cargo run -p vpsctl -- agent-tag --client-id edge-01 --tag bgp --confirmed
```

## Resolve Before Bulk Operations

Bulk operations should resolve the exact target set before dispatch:

```sh
cargo run -p vpsctl -- bulk-resolve --tags edge
cargo run -p vpsctl -- bulk-resolve --tags provider:provider-a,region:sfo
cargo run -p vpsctl -- bulk-resolve --tags id:edge-01
cargo run -p vpsctl -- bulk-resolve --clients edge-01 --tags lab
```

These commands are the headless path. In the console, tick servers in the list,
or choose them by tag, by name, or with an expression in the form itself. The
list of servers is settled when the change is reviewed, and only those are
changed.

Use `--clients <client_id>` for destructive one-off work. It means exactly that
server, while `id:<client_id>` is a search that ignores case. Use tags for
operational groups, provider labels, countries, regions, or optional
`pool:<name>` labels.

## Daily Fleet Views

```sh
cargo run -p vpsctl -- summary
cargo run -p vpsctl -- agents
cargo run -p vpsctl -- fleet-alerts
cargo run -p vpsctl -- telemetry-rollups --latest
cargo run -p vpsctl -- telemetry-network-rates --latest
cargo run -p vpsctl -- gateway-sessions
```

### Find what needs attention

**Servers > List** has every server, problems first. The status says what is
wrong, such as "Offline for 2 h" or "Last backup failed". The numbers above the
list are filters: **Need attention**, **Online**, and **Offline** narrow it
down, and a second click shows all servers again. The search finds names, IDs,
addresses, and tags, and takes the same expressions as the shell, such as
`name:ams* && status:offline`.

**Tag**, **Provider**, **Country**, **Group**, and **Sort** are beside the
search. Columns can be added, moved, and resized. **Servers > Cards** shows the
same servers as cards. Going from one to the other keeps the search, the
filters, the order, and the selected servers, and so does a look at a server or
at the tags. Other areas work the same way: what you searched for and filtered
by stays until you leave the area. To see everything again, click the entry of
the open list once more. The browser's Back button brings back each step with
its scroll position.

A value that is not known is shown as `–`, never as zero. Bars turn amber from
80 % and red from 90 %, load and traffic above 100 %. That is only a color: a
server needs attention when it is offline or sends no metrics, when it has an
open warning or critical alert, an exceeded quota or a ping that fails or loses
packets, and when its last backup failed. Traffic needs counted interfaces and a
reset day under **Configuration > Traffic & billing**; a quota is optional.

A click opens the server, and the buttons in its row lead straight to its
terminal and files or run a command. Its page starts with what is wrong, each
problem linked to its cause, then shows what it is doing now, and has a tab for
metrics, terminal, files, processes, services, storage, network, configuration,
backups, and activity. **Actions** has what the menu of the row has: rename,
tags, suspend, restart, delete.

### Work with a part of the fleet

The filter above the navigation, **All servers** at first, limits every page to
some servers until it is cleared: a name, a tag, or an expression such as
`provider:hetzner && status:offline`. Save the ones you use often; they are then
one click away there and in the command palette (Ctrl K).

### Investigate a fleet snapshot

Open **Monitoring > Servers**, choose a period and select **Snapshot**.
Pinned servers take precedence. With no pins the report follows the fleet
filter, including exclusions. **Servers to include** lets you switch between
pins, all matches and matches after chart exclusions. A hidden chart line
still counts toward the totals unless you choose the last option.

**Included servers** at the end lists the exact IDs behind the summary. **Export
JSON** keeps that list and the period with the result. Unavailable servers and
incomplete evidence are marked. A job touching two members of a group counts
once. A server with multiple tags can appear in more than one group.

**Jobs in range** finds jobs created during the reported period, including
background steps. **Running now** also includes jobs queued or started
earlier. Both search the same server IDs. The job itself can span additional
servers. Review its original targets before repeating it.

For a fixed selection, send `POST /api/v1/dashboard/overview?scope_kind=clients&window=7d&all_groups=true`
with a JSON body such as `{"client_ids":["edge-a","edge-c"]}`. The GET route
retains the single server, provider, country, tag and whole-fleet filters.
Without `all_groups`, the compact overview returns the leading groups and
reports any truncation in `groups_truncated`.

## Manage Ping Targets

**Monitoring > Ping targets** holds reusable ICMP or TCP checks that are
independent from tunnel tests. The buttons in each row edit and pause it. **New
ping target** asks for the host, whether to ping it or to connect to a TCP port,
a name, and the servers that check it, at first all of them. The list of servers
is fixed when you save. Changing other fields keeps the list; changing the choice
of servers works it out again.

When tags change later, a target says **others match now**. **Update servers**
shows exactly which servers would be added and removed before anything changes.
Open a target to see its servers; the star in a row, or **Show on cards** for
several, makes it the one target they show on their card. Every target that
checks a server is in its charts, under **Metrics > Ping**. **Order and colors**
arranges all targets once for everyone.

Changing the address starts a new history. The state of a target says whether
every server has the change yet. A server checks at most 16 active targets, with
three attempts each every 60 seconds. Pausing or deleting the target of a card
leaves **Paused** or **Not set up** there; no other target takes its place by
itself.

## Share Servers With Others

**Monitoring > Shared pages** creates read-only pages for people without an
account. **New shared page** asks for a name, the servers, how long the link
works, and what visitors see: resources, network speed, traffic, ping results,
system, provider and location, price, and history. The names of the servers and
whether they are online are always visible. To start from a choice of servers,
select them under **Servers** and use **Share**.

A link works for one day unless you choose another time, from one minute to 365
days. It is shown once the page exists, and **Copy link** gets it again later.
Whoever has it can open the page, so treat it like a password. The servers stay
as they were reviewed until **Update servers** or **Edit** changes them. **Edit**
also changes the name and what visitors see, and keeps the link.

Active, expired and revoked pages have their own lists. The buttons in each row
copy the link, edit the page and extend it. Select active pages to update their
servers, to extend them, up to 365 days from then, or to revoke them at once and
for good. An expired or revoked link never works again; **Share again** fills in
a new page like it. Each distinct visitor creates one
`monitoring_share.visitor_opened` event with source IP and bounded User-Agent
evidence. Later polling updates the last visit without creating another event
for that visitor.

Public pages look like the pages of the console. They expose only what you chose
and opaque keys that belong to the page, never server IDs or network addresses,
internal configuration, actions, jobs, terminals, files, backups, audit data, or
operator identity. Names appear as you entered them.

Visitors can use **Compare** to line up the servers they have filtered,
select **Columns** and download the comparison as JSON. It covers every
match in the current order, including rows below the fold. The export contains
only the shown fields and the time the list was loaded. Unreported values
stay null. **Traffic used** adds the bytes counted by each server's rules in
its current period. **Measured in** and **Measured out** show both directions
before those rules were applied.

## Set Up Alert Rules

Alerts come only from rules that are on, under **Alerts > Rules**. The starter
rules for CPU, memory, disk, and traffic are off at first: check their servers,
limits, and times, then turn them on.

Inspect filtered alerts from CLI or VTY:

```sh
cargo run -p vpsctl -- fleet-alerts --severity critical
cargo run -p vpsctl -- fleet-alerts --client-id edge-01 --limit 20
```

An alert says which rule raised it and what was measured. Use this to adjust the
rule deliberately instead of muting useful warnings. In the console, **Alerts**
starts with what needs attention. **Acknowledge** takes one click and can be
undone, and **Mute** and **Close** have a button in each row; **Mark urgent**
and **Reopen** are in the menu of the row and, like the others, in the bar that
appears once rows are selected. Severity, kind, and grouping stand above the
list with the number of alerts for each choice. They and the search stay while
you change between the views and **History**.

Change the state of an alert without changing its rule:

```sh
alert_id="$(cargo run -p vpsctl -- fleet-alerts --severity warning --limit 1 | jq -r '.[0].id')"
cargo run -p vpsctl -- fleet-alert-state-update \
  --alert-id "$alert_id" \
  --action mute \
  --muted-for-secs 14400 \
  --reason maintenance \
  --confirmed
cargo run -p vpsctl -- fleet-alerts --operator-state muted --include-muted
cargo run -p vpsctl -- fleet-alert-export --include-muted --limit 200
```

Use `--action acknowledge`, `--action escalate`, or `--action clear` for the
same alert id when the operational state changes.

For traffic rules, save the quota, reset day, and counted interfaces of each VPS
first, under **Configuration > Traffic & billing** or from the CLI. Alert rules
read these values but do not change them.

```sh
cargo run -p vpsctl -- vps-rules preview \
  --selector 'tag:edge' \
  --set traffic.reset_day=14 \
  --set traffic.quota.total=3TB \
  --set traffic.selectors=eth0+tx,ens3

cargo run -p vpsctl -- vps-rules upsert \
  --selector 'tag:edge' \
  --set traffic.reset_day=14 \
  --set traffic.quota.total=3TB \
  --set traffic.selectors=eth0+tx,ens3 \
  --confirmed
```

**Traffic & billing** also takes optional facts that are only shown: price,
renewal day, product, and port speed. On the CLI they are
`billing.price=29.90 CNY/m`, `billing.cycle=15`, and
`network.port_speed=1.5 Gbps`. Quarterly, half-yearly, and yearly prices renew
on a day of a month, `06-15` on the CLI; the renewal day is independent of the
day the traffic resets. **Unlimited** as a quota, **Never** as a reset day, and
**Hidden** as a price are `-1` on the CLI. They are not the same as a value
that is not set. Port speed is display-only, although a new tunnel plan can
prefill its editable Mbps bandwidth from one endpoint or the lower of both
endpoints.

Then choose **New rule** under **Alerts > Rules** and start with **Traffic quota
nearly used**:

1. **Servers**: choose tags or single servers, or enter an expression such as
   `tag:edge && provider:hetzner`.
2. **What to watch**: traffic quota used, at least 80%.
3. **Raise the alert**: once it lasts 5 minutes.
4. **End the alert**: when something else is true, below 70%, once that lasts
   2 minutes. Without this step it ends as soon as the first condition is no
   longer true, so usage around the limit would raise it again and again.
5. **Check now** shows which servers it would affect, and **Who is told** lists
   the webhooks that react. Then choose **Create rule**.

**Write as text** shows the condition as an expression, for everything the
choices cannot say. **Use choices** goes back; a text that says more than the
choices waits until you choose **Write as text** again:

```text
Raise the alert: traffic.cycle_percent >= 80
End the alert:   traffic.cycle_percent < 70
```

A missing or stale quota or counter is **No data**: it pauses the waiting time
and never counts as back to normal.

A server's page shows its counters, period, and quota under **Configuration >
Traffic & billing**, and its alerts under **Activity > Alerts**.

A new alert emits only `alert.triggered`, its end only `alert.resolved`;
nothing is emitted while it lasts or has no data. Webhook payloads use `alert`,
`policy`, and `policy_rule` for the alert as it was stored, `matched_vps` for
matched VPSs, and `rule` for the webhook.

Alert events ignore the minimum interval of a webhook, because an alert that
lasts is not raised again. Delivery remains retryable, so consumers should
deduplicate by `event.id` and use the alert ID, trigger generation, lifecycle
state, and timestamps rather than assuming HTTP arrival order.

In the API and the CLI, a new alert is `triggered`, and `persisting` once it was
confirmed again; both are the same alert with the same generation. `unknown`
means no data: it neither ends the alert nor raises a new one. `resolved` ends
the generation, and the next time the problem appears a new one starts.

Resolution reasons are explicit and stable: `condition_recovered`,
`recovery_expression_matched`, `policy_scope_exited`, `policy_scope_changed`,
`policy_disabled`, `policy_changed`, and `policy_deleted`. Automation should
branch on those values; missing evidence is Unknown, never an implicit
recovery.

**Alerts** lists what rules found on servers, tunnels, jobs, and backups. Each
alert is in one view: **Needs attention**, **Acknowledged**, **Muted**, or **No
data**. One-time alerts, such as a failed job, can also be closed by hand with a
reason. What ended is under **History**, with how long it lasted and why it
ended.

### Dispatch a job from a confirmed alert

Open **Automation > Schedules**, create a schedule, and choose **When an alert
changes** instead of **At set times**. Such a schedule reacts only to alerts that
start or end after it was saved. For a traffic control workflow, create two
schedules over the same reviewed target snapshot:

```text
Mitigation expression: alert.triggered && alert.category:traffic
Recovery expression:   alert.resolved && alert.category:traffic
```

Narrow by the ID of a rule or check, from the rule's **Technical details**, when
only that one should control the command. Raw `vps.status`, job, or telemetry
events cannot start a schedule; put that logic in the alert rule, so its times
and end condition remove flapping once for webhooks and schedules alike.

An omitted argv template is an explicit no-op, `["/bin/true"]`, which is useful
while validating the expression. A direct shell-free mitigation can render
immutable alert fields without changing argv boundaries:

```json
[
  "/usr/local/sbin/apply-traffic-limit",
  "--episode",
  "{alert.episode_id}",
  "--severity",
  "{alert.severity}"
]
```

The review shows the command filled in for a sample alert. `argv[0]` is always
literal; rendered values are never split into more arguments. Event schedules
retain their separately reviewed fixed VPS targets: the alert subject filters the
edge but never silently retargets the job. A durable receipt creates at most one
job per matching schedule and edge. Deferred-window edges are skipped, and a
matching recovery job waits for that same schedule's mitigation job to finish.

Direct schedule/job/backup/capability ancestry prevents known automation
cycles. A shell command's indirect effect on later agent or telemetry state
cannot currently carry that causation token, so make such commands idempotent
and filter them to a specific policy or rule.

To investigate a missed notification, open the alert's timeline for the
messages about that episode. A webhook or destination shows its recent
messages, the failure reason and when another attempt is due. **Failed** asks
for failures at that destination even when newer successes filled the log.
**Show older messages** goes back further. A missing record cannot establish
whether a notification was attempted before history was cleaned up.

**Retry message** prepares one delivery. Under **Alerts > Message log** select
individual rows or search and use **Retry matching**. A selection is bound to
its recorded IDs, state and attempt counts. The worker can claim one in the
meantime. A message that has exhausted its attempts is left out. A queued
message can be sent now. With no filters, **Retry failed** reviews up to 50
failures from each source.

Webhooks send by themselves. Destinations for manual sends get the current
alerts only when someone chooses **Send now** under **Alerts > Manual sends**,
or from the CLI:

```sh
cargo run -p vpsctl -- fleet-alert-notification-channel-upsert \
  --name edge-webhook \
  --scope-kind tag \
  --scope-value edge \
  --min-severity warning \
  --categories agent_status,network,traffic \
  --operator-states open,escalated \
  --delivery-kind webhook \
  --target https://hooks.example/vpsman \
  --cooldown-secs 3600 \
  --confirmed
cargo run -p vpsctl -- fleet-alert-notification-dispatch --dry-run --include-muted
cargo run -p vpsctl -- fleet-alert-notification-dispatch --confirmed --include-muted
cargo run -p vpsctl -- fleet-alert-notification-process --status queued --delivery-kind webhook --dry-run
cargo run -p vpsctl -- fleet-alert-notification-process --status queued --delivery-kind webhook --confirmed
cargo run -p vpsctl -- fleet-alert-notifications --status failed
```

Add more destinations when different alerts need different receivers:

```sh
cargo run -p vpsctl -- fleet-alert-notification-channel-upsert \
  --name core-webhook \
  --scope-kind tag \
  --scope-value core \
  --min-severity warning \
  --categories agent_status,network \
  --operator-states open,escalated \
  --delivery-kind webhook \
  --target https://hooks.example/vpsman/core \
  --cooldown-secs 3600 \
  --confirmed
cargo run -p vpsctl -- fleet-alert-notification-dispatch --dry-run --include-muted
cargo run -p vpsctl -- fleet-alert-notification-dispatch --confirmed --include-muted
cargo run -p vpsctl -- fleet-alert-notification-process --status failed --delivery-kind webhook --dry-run
cargo run -p vpsctl -- fleet-alert-notification-process --status failed --delivery-kind webhook --confirmed
cargo run -p vpsctl -- fleet-alert-notifications --status failed
```

For unattended processing, run the worker in one-shot mode during validation or
as the normal background service in production:

```sh
VPSMAN_POSTGRES_URL=postgres://vpsman:vpsman@127.0.0.1:5432/vpsman \
  target/debug/vpsman-worker --once \
  --notification-delivery-limit 25 \
  --notification-retention-days 90 \
  --notification-retention-prune-limit 1000 \
  --notification-webhook-timeout-secs 5
```

The worker uses the same queued webhook outbox. Notification targets must use
HTTPS, except localhost HTTP for lab receivers. Failed rows keep attempt counts,
error details, and the next retry timestamp until they are delivered or become
permanently failed. Normal audit records remain the durable evidence trail for
channel changes, dispatches, and processing.

**Alerts** also has **Webhooks**, **Manual sends**, and one **Message log** for
both. From the log, failed messages can be retried, waiting ones sent at once,
and old ones cleaned up. A webhook can be tested with a recent alert before
anyone relies on it. Its form keeps what was chosen for each kind of event, and
the servers stay the same for all of them.

## Operator Rules

- Treat tags as operational intent: `edge`, `bgp`, `lab`, `backup-critical`.
- Treat namespaced tags as infrastructure ownership: `provider:provider-a`,
  `country:US`, `region:sfo`, `pool:legacy`, or reseller/account labels.
  Country and region are independent tags: the list shows the country, and the
  region too if **Settings > Preferences** says so.
- Do not dispatch destructive work from a fuzzy mental target set. Resolve and
  inspect first.
- Keep unprivileged targets visible. Degraded operations are useful signals,
  not errors to hide.
