import { useConsole } from "../../console/ConsoleContext";
import {
  RouteLink,
  useUnsavedGuard,
  useServers,
} from "../../console/navigation";
import { TrafficCalculation } from "./TrafficCalculation";
import { Button } from "../../ui/controls";
import { Empty, LoadingRows, Notice } from "../../ui/display";
import { FormNotice } from "../../ui/FormNotice";
import { SaveBar, Section } from "../../ui/page";
import { ServerFactFields } from "./FactFields";
import { NO_CHANGE, useMayChange } from "./mayChange";
import { alertRulesUsing } from "./trafficFacts";
import { useServerFacts, type ServerFactsForm } from "./useServerFacts";
import "../../ui/pages/config.css";

/** What one server's plan costs and allows, and how much of it is used. */
export function ServerTraffic({ clientId }: { clientId: string }) {
  return <ServerTrafficView clientId={clientId} key={clientId} />;
}

/** What a person who is about to leave the page reads. */
export const unsavedTraffic = (server: string) =>
  `Traffic & billing of ${server} has not been saved.`;

function ServerTrafficView({ clientId }: { clientId: string }) {
  const { name } = useServers();
  const form = useServerFacts(clientId);
  useUnsavedGuard(form.changed, unsavedTraffic(name(clientId)));
  return (
    <>
      <Section reading>
        <ServerTrafficForm clientId={clientId} form={form} />
      </Section>
      <SaveBar
        message={
          form.edited.length === 1 ? "1 change" : `${form.edited.length} changes`
        }
        open={form.changed}
      >
        <Button disabled={form.saving} onClick={form.discard}>
          Discard
        </Button>
        <Button
          busy={form.saving}
          onClick={() => void form.save()}
          variant="primary"
        >
          Save changes
        </Button>
      </SaveBar>
    </>
  );
}

/** The same form for a page and for the sheet over the traffic table. */
export function ServerTrafficForm({
  clientId,
  form,
}: {
  clientId: string;
  form: ServerFactsForm;
}) {
  const { name } = useServers();
  const mayChange = useMayChange();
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
    <div className="columns" ref={form.place}>
      <div className="cfgForm">
        {!mayChange && (
          <Notice tone="info">{NO_CHANGE}. You can look at everything.</Notice>
        )}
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
          <FormNotice title="Not saved" tone="bad">
            {form.error}
          </FormNotice>
        )}
      </div>
      <TrafficCalculation
        clientId={clientId}
        changed={form.edited.some(
          (key) => key.startsWith("traffic.") || key === "network.interfaces",
        )}
      />
    </div>
  );
}

/** Who else reads a value that is about to change. */
export function AlertRuleUse({ keys }: { keys: readonly string[] }) {
  const { dashboard } = useConsole();
  const rules = alertRulesUsing(dashboard.fleetAlertPolicies, keys);
  if (rules.length === 0) return null;
  return (
    <p className="muted">
      {rules.length === 1
        ? "An alert rule reads"
        : `${rules.length} alert rules read`}{" "}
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
