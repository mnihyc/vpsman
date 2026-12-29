import type { ReactNode } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { RouteLink, useUnsavedGuard, useServers } from "../../console/navigation";
import { useByteCountFormatter } from "../../panelDisplay";
import { serverTraffic } from "../../servers/serverTraffic";
import { Button } from "../../ui/controls";
import {
  Empty,
  Facts,
  LoadingRows,
  Meter,
  Notice,
  Status,
  Time,
} from "../../ui/display";
import { ServerFactFields } from "./FactFields";
import { NO_CHANGE, useMayChange } from "./mayChange";
import { alertRulesUsing } from "./trafficFacts";
import { resetDayText, trafficLook } from "./trafficLook";
import { useServerFacts, type ServerFactsForm } from "./useServerFacts";
import "../../ui/pages/config.css";

/** What one server's plan costs and allows, and how much of it is used. */
export function ServerTraffic({ clientId }: { clientId: string }) {
  return <ServerTrafficView clientId={clientId} key={clientId} />;
}

function ServerTrafficView({ clientId }: { clientId: string }) {
  const mayChange = useMayChange();
  const form = useServerFacts(clientId);
  return (
    <ServerTrafficForm clientId={clientId} form={form}>
      <div className="cfgFlowFoot">
        <Button
          busy={form.saving}
          disabledReason={
            !mayChange
              ? NO_CHANGE
              : form.changed
                ? null
                : "Nothing has changed"
          }
          onClick={() => void form.save()}
          variant="primary"
        >
          Save changes
        </Button>
        {form.changed && (
          <Button disabled={form.saving} onClick={form.discard}>
            Discard
          </Button>
        )}
      </div>
    </ServerTrafficForm>
  );
}

/** The same form for a page and for the sheet over the traffic table. */
export function ServerTrafficForm({
  children,
  clientId,
  form,
}: {
  children?: ReactNode;
  clientId: string;
  form: ServerFactsForm;
}) {
  const { name } = useServers();
  const mayChange = useMayChange();
  useUnsavedGuard(
    form.changed,
    `Traffic & billing of ${name(clientId)} has not been saved.`,
  );
  if (form.loading) return <LoadingRows label="Loading values" rows={6} />;
  if (!form.known) {
    return (
      <Empty
        actions={
          <Button onClick={form.reload} variant="primary">
            Try again
          </Button>
        }
        title={`The values of ${name(clientId)} cannot be loaded`}
      >
        {form.loadError}
      </Empty>
    );
  }
  return (
    <div className="cfgForm">
      <TrafficNow clientId={clientId} />
      {form.loadError && (
        <Notice
          action={
            <Button onClick={form.reload} size="sm">
              Try again
            </Button>
          }
          title="Could not refresh. You see the last known values."
          tone="warn"
        >
          {form.loadError}
        </Notice>
      )}
      <fieldset className="cfgLock" disabled={form.saving || !mayChange}>
        <ServerFactFields clientId={clientId} form={form} />
      </fieldset>
      <AlertRuleUse keys={form.edited} />
      {form.error && (
        <Notice title="Not saved" tone="bad">
          {form.error}
        </Notice>
      )}
      {children}
    </div>
  );
}

function TrafficNow({ clientId }: { clientId: string }) {
  const { dashboard } = useConsole();
  const bytes = useByteCountFormatter();
  const traffic = serverTraffic(
    dashboard.trafficAccounting.find((row) => row.client_id === clientId),
  );
  const look = trafficLook(traffic);
  const { record } = traffic;
  return (
    <Facts
      items={[
        {
          label: "Traffic",
          value: (
            <Status tone={look.tone}>
              {traffic.problem ? `${look.label}: ${traffic.problem}` : look.label}
            </Status>
          ),
        },
        traffic.usedBytes !== null && {
          label: "Used",
          value: (
            <span className="cfgUsed">
              {traffic.quotaBytes === null
                ? `${bytes(traffic.usedBytes)}${traffic.unlimited ? ", unlimited" : ""}`
                : `${bytes(traffic.usedBytes)} of ${bytes(traffic.quotaBytes)}`}
              {traffic.percent !== null && (
                <Meter
                  label="Share of the quota"
                  tone={traffic.over ? "bad" : undefined}
                  value={traffic.percent}
                />
              )}
            </span>
          ),
        },
        record !== null &&
          record.reset_day !== null && {
            label: "Resets",
            // Without recent data the last known period may have ended long ago.
            value:
              record.cycle_end && Date.parse(record.cycle_end) > Date.now() ? (
                <Time value={record.cycle_end} />
              ) : (
                resetDayText(record.reset_day, record.reset_hour)
              ),
          },
      ]}
    />
  );
}

/** Who else reads a value that is about to change. */
export function AlertRuleUse({ keys }: { keys: readonly string[] }) {
  const { dashboard } = useConsole();
  const rules = alertRulesUsing(dashboard.fleetAlertPolicies, keys);
  if (rules.length === 0) return null;
  return (
    <p className="muted">
      {rules.length === 1 ? "An alert rule reads" : `${rules.length} alert rules read`}{" "}
      this:{" "}
      {rules.slice(0, 3).map((rule, index) => (
        <span key={rule.ruleId}>
          {index > 0 && ", "}
          <RouteLink item={rule.policyId} subpage="alerts" view="Observability">
            {rule.ruleName}
          </RouteLink>
        </span>
      ))}
      {rules.length > 3 && ` and ${rules.length - 3} more`}
    </p>
  );
}
