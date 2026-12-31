import { Ellipsis } from "lucide-react";
import { useMemo } from "react";
import {
  alertSeverityLabel,
  alertSeverityTone,
  alertState,
  presentFleetAlert,
} from "../../alertPresentation";
import { useConsole } from "../../console/ConsoleContext";
import {
  RouteButton,
  RouteLink,
  ServerLink,
  useNavigation,
} from "../../console/navigation";
import type { FleetAlertRecord } from "../../types";
import { Button, IconButton, Menu, Tooltip } from "../../ui/controls";
import {
  Badge,
  CodeBlock,
  CopyValue,
  Empty,
  Facts,
  LoadingRows,
  Notice,
  Status,
  Time,
  toast,
} from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { Disclosure } from "../../ui/page";
import { formatFullTime, formatMoment } from "../../utils";
import { alertsFor } from "./alertActions";
import { mutedUntil } from "./alertColumns";
import {
  alertCause,
  alertCheckWords,
  alertRule,
  alertSummary,
  alertText,
  alertValues,
} from "./alertSummary";
import { alertTimeline } from "./alertTimeline";
import { upperFirst } from "./checkWords";
import { JobServers } from "./JobServers";
import { useDeliveryHistory } from "./useDeliveryHistory";
import { useRecordById } from "../../hooks/useRecordById";
import { SheetPart } from "./SheetPart";
import {
  useAlert,
  useCurrentAlerts,
  useOperatorName,
} from "./useCurrentAlerts";
import { useAlertActions, type AlertActions } from "./useAlertActions";
import "../../ui/pages/alerts.css";

/**
 * One alert: what is wrong, why it was raised, what happened since, and what
 * can be done. The same sheet everywhere an alert is mentioned.
 */
export function AlertSheet({
  id,
  known,
  onClose,
}: {
  /** Null keeps the sheet closed. */
  id: string | null;
  /** Alerts the page loaded itself, such as older ones. */
  known?: readonly FleetAlertRecord[];
  onClose: () => void;
}) {
  const { dashboard } = useConsole();
  const local = useAlert(id, known);
  const remote = useRecordById<FleetAlertRecord>(
    "/api/v1/fleet-alerts",
    local ? null : id,
  );
  const alert = local ?? (remote.value?.id === id ? remote.value : null);
  const current = useCurrentAlerts();
  const choices = useMemo(
    () => (alert ? [...current, alert] : current),
    [alert, current],
  );
  const actions = useAlertActions(choices);
  const loading =
    !alert &&
    !dashboard.fleetAlertsEvidenceAvailable &&
    !dashboard.fleetAlertHistoryEvidenceAvailable &&
    !dashboard.apiError;
  return (
    <>
      <Sheet
        actions={alert && <MoreActions actions={actions} alert={alert} />}
        description={alert && <Where alert={alert} />}
        footer={
          alert &&
          presentFleetAlert(alert).current && (
            <MainActions actions={actions} alert={alert} />
          )
        }
        onClose={onClose}
        open={id !== null}
        size="lg"
        title={alert ? alertSummary(alert).title : "Alert"}
      >
        {alert ? (
          <div className="alertDetail">
            {actions.failure}
            <AlertDetail alert={alert} />
          </div>
        ) : loading || remote.loading ? (
          <LoadingRows label="Loading the alert" rows={4} />
        ) : (
          <Empty
            actions={
              <RouteButton subpage="alert_history" view="Fleet">
                Open history
              </RouteButton>
            }
            title="This alert is not in the loaded lists"
          >
            {remote.error ??
              "It may have ended a while ago. Look for it in the history."}
            {remote.error && <Button onClick={remote.retry}>Retry</Button>}
          </Empty>
        )}
      </Sheet>
      {actions.dialogs}
    </>
  );
}

function Where({ alert }: { alert: FleetAlertRecord }) {
  const facts = presentFleetAlert(alert);
  return (
    <span className="alertWhere">
      {alert.client_id && <ServerLink id={alert.client_id} />}
      {!facts.malformed && (
        <span>
          {facts.current ? "Started " : "Ended "}
          <Time
            value={
              facts.current
                ? alert.lifecycle.triggered_at
                : alert.lifecycle.resolved_at
            }
          />
        </span>
      )}
    </span>
  );
}

/* Actions ----------------------------------------------------------------------- */

function MainActions({
  actions,
  alert,
}: {
  actions: AlertActions;
  alert: FleetAlertRecord;
}) {
  const facts = presentFleetAlert(alert);
  if (!actions.allowed) {
    return (
      <span className="muted" data-align="start">
        Your account can look at alerts but not change them
      </span>
    );
  }
  const can = (action: Parameters<typeof alertsFor>[0]) =>
    alertsFor(action, [alert]).length > 0;
  const untouched = facts.operatorState === "open";
  return (
    <>
      {can("close") && (
        <Button disabled={actions.busy} onClick={() => actions.close([alert])}>
          Close…
        </Button>
      )}
      <Button
        disabled={actions.busy}
        onClick={() => actions.change("mute", [alert])}
      >
        {facts.operatorState === "muted" ? "Mute longer…" : "Mute…"}
      </Button>
      {!untouched && (
        <Button
          disabled={actions.busy}
          onClick={() => actions.change("clear", [alert])}
        >
          Reopen
        </Button>
      )}
      {can("acknowledge") && (
        <Button
          busy={actions.busy}
          onClick={() => actions.change("acknowledge", [alert])}
          variant="primary"
        >
          Acknowledge
        </Button>
      )}
    </>
  );
}

function MoreActions({
  actions,
  alert,
}: {
  actions: AlertActions;
  alert: FleetAlertRecord;
}) {
  const { href } = useNavigation();
  const rule = alertRule(alert);
  return (
    <Menu
      items={[
        actions.allowed &&
          alertsFor("escalate", [alert]).length > 0 && {
            description: "Keeps it at the top of the list",
            label: "Mark urgent",
            onSelect: () => actions.change("escalate", [alert]),
          },
        Boolean(rule?.ruleId) && {
          href: href("Observability", "alerts", { item: rule?.ruleId }),
          label: "Open the rule",
        },
        {
          label: "Copy link",
          onSelect: () =>
            void copyLink(href("Fleet", "alerts", { item: alert.id })),
        },
      ]}
      label="More actions"
      trigger={<IconButton icon={Ellipsis} label="More actions" />}
    />
  );
}

async function copyLink(hash: string) {
  const { origin, pathname } = window.location;
  try {
    await navigator.clipboard.writeText(`${origin}${pathname}${hash}`);
    toast({ title: "Link copied" });
  } catch {
    toast({
      detail: "Your browser blocked clipboard access.",
      title: "Could not copy the link",
      tone: "bad",
    });
  }
}

/* Content -------------------------------------------------------------------------- */

function AlertDetail({ alert }: { alert: FleetAlertRecord }) {
  const facts = presentFleetAlert(alert);
  const state = alertState(alert);
  return (
    <>
      {facts.malformed && (
        <Notice title="Part of this alert cannot be read" tone="warn">
          It is shown as it was stored. It cannot be changed here.
        </Notice>
      )}
      <div className="alertBadges">
        <Badge tone={alertSeverityTone(alert.severity)}>
          {alertSeverityLabel(alert.severity)}
        </Badge>
        {!facts.malformed && (
          <Badge tone={state.key === "urgent" ? "bad" : "off"}>
            {facts.current ? state.label : "Ended"}
            {state.key === "muted" &&
              alert.muted_until_unix &&
              ` until ${mutedUntil(alert.muted_until_unix)}`}
          </Badge>
        )}
        {facts.recordKind === "event" && <Badge>One-time</Badge>}
      </div>
      <Why alert={alert} />
      {alert.target_kind === "job" && (
        <JobServers jobId={alert.target_id} key={alert.target_id} />
      )}
      <CauseLink alert={alert} />
      <Happened alert={alert} />
      <TechnicalDetails alert={alert} />
    </>
  );
}

function Why({ alert }: { alert: FleetAlertRecord }) {
  const { dashboard } = useConsole();
  const facts = presentFleetAlert(alert);
  const words = alertCheckWords(alert);
  const rule = alertRule(alert);
  // An alert can start in the moment its rule is turned off. Nothing looks at
  // it again until the rule is back on.
  const left =
    facts.recordKind === "condition" &&
    dashboard.fleetAlertPolicies.some(
      ({ enabled, id }) => id === rule?.ruleId && !enabled,
    );
  const values = alertValues(alert);
  const text = alertText(alert);
  return (
    <SheetPart title="Why">
      {text && <p>{text}</p>}
      {words && (
        <p>
          {words.when ?? (
            <>
              <code>{words.whenText}</code> {words.hold}
            </>
          )}
        </p>
      )}
      {(values.length > 0 || rule || words) && (
        <Facts
          items={[
            ...values.map((value) => ({
              label: value.label,
              value: [
                value.atStart && `${value.atStart} at the start`,
                facts.current && value.latest && `${value.latest} last seen`,
                value.atEnd && `${value.atEnd} at the end`,
              ]
                .filter(Boolean)
                .join(", "),
            })),
            rule && {
              label: "Rule",
              value: rule.ruleId ? (
                <RouteLink
                  item={rule.ruleId}
                  subpage="alerts"
                  view="Observability"
                >
                  {rule.ruleName}
                </RouteLink>
              ) : (
                rule.ruleName
              ),
            },
            Boolean(rule?.checkName) &&
              rule?.checkName !== rule?.ruleName && {
                label: "Check",
                value: rule?.checkName,
              },
            facts.current &&
              words && {
                label: "Ends",
                value: left ? (
                  "Not by itself, because its rule is turned off"
                ) : (
                  <>
                    {upperFirst(words.ends)}
                    {words.clearsText && (
                      <>
                        {": "}
                        <code>{words.clearsText}</code>
                      </>
                    )}
                  </>
                ),
              },
            // A one-time problem is not looked at again.
            facts.current &&
              facts.recordKind === "condition" && {
                label: facts.active ? "Last seen" : "No data since",
                value: <Time value={alert.lifecycle.last_confirmed_at} />,
              },
          ]}
        />
      )}
    </SheetPart>
  );
}

const CAUSES = {
  backup: { label: "Open the backup", subpage: "requests", view: "Backups" },
  job: { label: "Open the job", subpage: "history", view: "Jobs" },
  tunnel: {
    label: "Open the tunnel",
    subpage: "tunnel_plans",
    view: "Network",
  },
} as const;

/** What to look at next. The server itself is already linked in the header. */
function CauseLink({ alert }: { alert: FleetAlertRecord }) {
  const cause = alertCause(alert);
  if (!cause || cause.kind === "server") return null;
  const { label, subpage, view } = CAUSES[cause.kind];
  return (
    <div className="btnRow">
      <RouteButton item={cause.id} subpage={subpage} view={view}>
        {label}
      </RouteButton>
    </div>
  );
}

function Happened({ alert }: { alert: FleetAlertRecord }) {
  const operatorName = useOperatorName();
  const history = useDeliveryHistory({ kind: "alert", id: alert.id });
  const events = alertTimeline(alert, history.messages, operatorName);
  if (events.length === 0) return null;
  const told = events.some((event) => event.message);
  return (
    <SheetPart title="What happened">
      <ol className="alertTimeline">
        {events.map((event) => (
          <li key={event.key}>
            <Tooltip content={formatFullTime(event.at)}>
              <time className="muted" dateTime={event.at}>
                {formatMoment(event.at)}
              </time>
            </Tooltip>
            <div>
              {event.message ? (
                <RouteLink
                  subpage="webhooks"
                  tab={`message-${event.message.id}`}
                  view="Observability"
                >
                  {event.text}
                </RouteLink>
              ) : (
                event.text
              )}
              {event.note && <small>{event.note}</small>}
            </div>
            {event.state && (
              <Status tone={event.state.tone}>{event.state.label}</Status>
            )}
          </li>
        ))}
      </ol>
      {history.error && (
        <Notice
          tone="warn"
          action={<Button onClick={history.refresh}>Retry</Button>}
        >
          {history.error}
        </Notice>
      )}
      {history.loading && !told && (
        <LoadingRows label="Loading deliveries" rows={1} />
      )}
      {history.more && (
        <Button size="sm" disabled={history.loading} onClick={history.next}>
          Show older messages
        </Button>
      )}
      {!history.permitted ? (
        <p className="muted">
          Your account may not see messages. That needs the permission “Alert
          rules and notifications”.
        </p>
      ) : !history.hooks ? (
        <p className="muted">
          Only manual sends are listed. Messages of webhooks also need the
          permission “Jobs, output and files”.
        </p>
      ) : (
        !told &&
        !history.loading &&
        !history.error && (
          <p className="muted">No retained message about this alert.</p>
        )
      )}
    </SheetPart>
  );
}

function TechnicalDetails({ alert }: { alert: FleetAlertRecord }) {
  const rule = alertRule(alert);
  return (
    <Disclosure label="Technical details">
      <div className="alertTechnical">
        <Facts
          items={[
            {
              label: "Alert",
              value: <CopyValue label="alert id" value={alert.id} />,
            },
            alert.client_id !== null && {
              label: "Server",
              value: <CopyValue label="server id" value={alert.client_id} />,
            },
            {
              label: "About",
              value: (
                <span className="code">
                  {alert.target_kind}:{alert.target_id}
                </span>
              ),
            },
            { label: "Text", value: alert.detail },
            {
              label: "State",
              value: <span className="code">{alert.status}</span>,
            },
            {
              label: "Repeat",
              value: alert.lifecycle?.trigger_generation ?? "–",
            },
            Boolean(rule?.checkId) && {
              label: "Check",
              value: <CopyValue label="check id" value={rule?.checkId ?? ""} />,
            },
            Boolean(rule?.expression) && {
              label: "Condition",
              value: <code>{rule?.expression}</code>,
            },
          ]}
        />
        <CodeBlock copyLabel="Copy data">
          {JSON.stringify(alert.evidence, null, 2)}
        </CodeBlock>
      </div>
    </Disclosure>
  );
}
