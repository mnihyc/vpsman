import { AlertDefinitions } from "./AlertDefinitions";
import { Ellipsis } from "lucide-react";
import { useMemo } from "react";
import { alertSeverityLabel, alertSeverityTone } from "../../alertPresentation";
import { ServerChoiceText } from "../../components/ServerChoiceText";
import { useConsole } from "../../console/ConsoleContext";
import {
  RouteButton,
  RouteLink,
  useNavigation,
} from "../../console/navigation";
import type { FleetAlertPolicyRecord, PolicyRuleRecord } from "../../types";
import { Button, IconButton, Menu, Switch } from "../../ui/controls";
import { CopyValue, Empty, Facts, Status, Time } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { Disclosure } from "../../ui/page";
import { formatTime } from "../../utils";
import { byImportance } from "./alertList";
import { AlertRows } from "./AlertRows";
import { checkWords } from "./checkWords";
import { checkFromRecord, coversAllServers } from "./ruleDraft";
import { listenersOf, listenerWords, schedulesOf } from "./ruleImpact";
import { openAlertsByRule, ruleServers } from "./ruleWords";
import { SheetPart } from "./SheetPart";
import { useAlertCoverage } from "./useCurrentAlerts";
import { useMayReadWebhooks } from "./useMayReadWebhooks";
import type { RuleActions } from "./useRuleActions";

const ALERTS_SHOWN = 8;

/** One rule in plain words: what it watches, what is open, who is told. */
export function RuleSheet({
  actions,
  id,
  onClose,
}: {
  actions: RuleActions;
  /** Null keeps the sheet closed. */
  id: string | null;
  onClose: () => void;
}) {
  const { dashboard } = useConsole();
  const { go } = useNavigation();
  const rule =
    dashboard.fleetAlertPolicies.find((candidate) => candidate.id === id) ??
    null;
  const open = (tab: "copy" | "edit") =>
    go("Observability", "alerts", { item: id, tab });
  return (
    <Sheet
      actions={
        rule &&
        actions.allowed && (
          <Menu
            items={[
              { label: "Duplicate", onSelect: () => open("copy") },
              {
                label: "Delete…",
                onSelect: () => actions.remove([rule], onClose),
                separatorBefore: true,
                tone: "danger",
              },
            ]}
            label="More actions"
            trigger={<IconButton icon={Ellipsis} label="More actions" />}
          />
        )
      }
      description={rule && ruleServers(rule)}
      footer={
        rule &&
        actions.allowed && (
          <>
            <span data-align="start">
              <Switch
                checked={rule.enabled}
                disabled={actions.busy}
                label={rule.enabled ? "On" : "Off"}
                onChange={(enabled) => actions.setEnabled(enabled, [rule])}
              />
            </span>
            <Button onClick={() => open("edit")} variant="primary">
              Edit rule
            </Button>
          </>
        )
      }
      onClose={onClose}
      open={id !== null}
      size="lg"
      title={rule?.name ?? "Rule"}
    >
      {rule ? (
        <div className="alertDetail">
          {actions.failure}
          <RuleDetail rule={rule} />
        </div>
      ) : (
        <AlertDefinitions source="fleet alert policies" requireCurrent>
          <Empty
            actions={<Button onClick={onClose}>Show all rules</Button>}
            title="This rule does not exist"
          >
            It may have been deleted. Its past alerts are still in the history.
          </Empty>
        </AlertDefinitions>
      )}
    </Sheet>
  );
}

function RuleDetail({ rule }: { rule: FleetAlertPolicyRecord }) {
  const { alerts, complete } = useAlertCoverage();
  const open = useMemo(
    () => (openAlertsByRule(alerts).get(rule.id) ?? []).sort(byImportance),
    [alerts, rule.id],
  );
  return (
    <div className="alertDetail">
      <SheetPart title={rule.rules.length === 1 ? "Watches" : "Checks"}>
        <ul className="alertChecks">
          {rule.rules.map((check) => (
            <CheckLine
              check={check}
              key={check.id}
              named={rule.rules.length > 1}
            />
          ))}
        </ul>
      </SheetPart>
      <SheetPart title="Servers">
        <p>
          {coversAllServers(rule.selector_expression) ? (
            "All servers, including new ones"
          ) : (
            <ServerChoiceText expression={rule.selector_expression} />
          )}
        </p>
        {rule.enabled && rule.incomplete_vps_count > 0 && (
          <p className="muted">
            {rule.incomplete_vps_count === 1
              ? "1 server has not reported what this rule needs."
              : `${rule.incomplete_vps_count} servers have not reported what this rule needs.`}
          </p>
        )}
      </SheetPart>
      <SheetPart
        actions={
          <RouteLink subpage="alerts" tab={`rule-${rule.id}`} view="Fleet">
            Show in the list
          </RouteLink>
        }
        title={
          open.length > 0
            ? `Open alerts (${open.length}${complete ? "" : "+"})`
            : "Open alerts"
        }
      >
        {open.length > 0 ? (
          <AlertRows alerts={open.slice(0, ALERTS_SHOWN)} />
        ) : (
          <p className="muted">
            {complete
              ? "None right now."
              : "No matching alerts in the loaded results."}
          </p>
        )}
      </SheetPart>
      <Told rule={rule} />
      {rule.notes && (
        <SheetPart title="Notes">
          <p>{rule.notes}</p>
        </SheetPart>
      )}
      <TechnicalDetails rule={rule} />
    </div>
  );
}

function CheckLine({
  check,
  named,
}: {
  check: PolicyRuleRecord;
  named: boolean;
}) {
  const words = checkWords(checkFromRecord(check));
  return (
    <li data-off={!check.enabled || undefined}>
      <Status tone={check.enabled ? alertSeverityTone(check.severity) : "off"}>
        {check.enabled ? alertSeverityLabel(check.severity) : "Off"}
      </Status>
      <div>
        {words.when ?? (
          <>
            <code>{words.whenText}</code> {words.hold}
          </>
        )}
        <small>
          {named && `${check.name}. `}
          {words.clears}
          {words.clearsText && (
            <>
              {": "}
              <code>{words.clearsText}</code>
            </>
          )}
        </small>
      </div>
    </li>
  );
}

/** Webhooks and schedules that react, whether they are on or not. */
function Told({ rule }: { rule: FleetAlertPolicyRecord }) {
  const { dashboard, permissions } = useConsole();
  const mayReadWebhooks = useMayReadWebhooks();
  const { schedules, webhookRules } = dashboard;
  const checks = rule.rules.filter((check) => check.enabled);
  const listeners = listenersOf(rule, checks, webhookRules);
  const jobs = schedulesOf(rule, checks, schedules);
  return (
    <SheetPart
      actions={
        mayReadWebhooks &&
        permissions.manageAlerts && (
          <RouteLink
            subpage="webhooks"
            tab={`new-rule-${rule.id}`}
            view="Observability"
          >
            Add webhook
          </RouteLink>
        )
      }
      title="Who is told"
    >
      {!mayReadWebhooks ? (
        <p className="muted">
          Your account may not see webhooks. That needs the permissions “Alert
          rules and notifications” and “Jobs, output and files”.
        </p>
      ) : dashboard.fleetListReads["webhook rules"]?.error !== null ? (
        <p>Webhook coverage is unavailable.</p>
      ) : listeners.length === 0 ? (
        <p>Nobody. Its alerts only show up in this console.</p>
      ) : (
        <ul className="alertReactions">
          {listeners.map((listener) => (
            <li key={listener.webhook.id}>
              <RouteLink
                subpage="webhooks"
                tab={`webhook-${listener.webhook.id}`}
                view="Observability"
              >
                {listener.webhook.name}
              </RouteLink>
              <span className="muted">{listenerWords(listener)}</span>
            </li>
          ))}
        </ul>
      )}
      {jobs.length > 0 && (
        <ul className="alertReactions">
          {jobs.map((schedule) => (
            <li key={schedule.id}>
              <RouteLink
                item={schedule.id}
                subpage="schedules"
                view="Automation"
              >
                {schedule.name}
              </RouteLink>
              <span className="muted">
                runs a job{schedule.enabled ? "" : ", but it is off"}
              </span>
            </li>
          ))}
        </ul>
      )}
      {permissions.manageAlertSchedules && jobs.length === 0 && (
        <div className="btnRow">
          <RouteButton
            size="sm"
            subpage="schedules"
            tab="new"
            view="Automation"
          >
            Run a job when this happens
          </RouteButton>
        </div>
      )}
    </SheetPart>
  );
}

function TechnicalDetails({ rule }: { rule: FleetAlertPolicyRecord }) {
  return (
    <Disclosure label="Technical details">
      <div className="alertTechnical">
        <Facts
          items={[
            {
              label: "Rule",
              value: <CopyValue label="rule id" value={rule.id} />,
            },
            {
              label: "Last checked",
              value: <Time value={rule.last_evaluated_at} />,
            },
            { label: "Changed", value: <Time value={rule.updated_at} /> },
            { label: "Created", value: <Time value={rule.created_at} /> },
          ]}
        />
        {rule.rules.map((check) => (
          <Facts
            items={[
              { label: "Check", value: check.name },
              {
                label: "Id",
                value: <CopyValue label="check id" value={check.id} />,
              },
              {
                label: "Condition",
                value: <code>{check.trigger_condition_expression}</code>,
              },
              {
                label: "Data",
                value: <span className="code">{check.evidence_source}</span>,
              },
              {
                label: "Version",
                value: `${check.rule_version}, counts since ${formatTime(check.armed_at)} (${check.armed_after_evidence_seq})`,
              },
              Boolean(check.system_seed_key) && {
                label: "Built-in",
                value: <span className="code">{check.system_seed_key}</span>,
              },
            ]}
            key={check.id}
          />
        ))}
      </div>
    </Disclosure>
  );
}
