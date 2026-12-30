import { useRef } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import type { FleetAlertPolicyRecord } from "../../types";
import { Button } from "../../ui/controls";
import { ReactionWords } from "./ReactionWords";
import { openAlertsOf, ruleImpact, type RuleChange } from "./ruleImpact";
import { alertCount } from "./useAlertActions";
import { useConfigurationActions } from "./useConfigurationActions";
import { useAlertCoverage } from "./useCurrentAlerts";
import { useLatestCallback } from "./useLatestCallback";

/** Check the latest evidence, including alerts received during a dry run. */
export function useMayCloseAlerts() {
  const { alerts, complete } = useAlertCoverage();
  return useLatestCallback((changes: readonly RuleChange[]) =>
    changes.some(
      ({ checkIds }) =>
        checkIds.size > 0 &&
        (!complete || openAlertsOf(checkIds, alerts).length > 0),
    ),
  );
}

function wholeRules(
  rules: readonly FleetAlertPolicyRecord[],
  reason: "policy_deleted" | "policy_disabled",
): RuleChange[] {
  return rules.map((rule) => ({
    rule,
    checkIds: new Set(rule.rules.map((check) => check.id)),
    reason,
  }));
}

/** Turning rules on or off and deleting them, with what it sets off. */
export function useRuleActions() {
  const { dashboard } = useConsole();
  const mayClose = useMayCloseAlerts();
  return useConfigurationActions<FleetAlertPolicyRecord>({
    deleteDetail: (rules) => (
      <>
        Past alerts stay in the history. This cannot be undone.{" "}
        <Consequences
          changes={wholeRules(rules, "policy_deleted")}
          what="Deleting"
        />
      </>
    ),
    items: dashboard.fleetAlertPolicies,
    mutate: dashboard.bulkMutateFleetAlertPolicies,
    noun: "rule",
    // Turning off closes what is open. Turning on only starts to watch.
    switchDetail: (enabled, rules) => {
      if (enabled) return null;
      const changes = wholeRules(rules, "policy_disabled");
      return mayClose(changes) ? (
        <Consequences changes={changes} what="Turning off" />
      ) : null;
    },
  });
}

export type RuleActions = ReturnType<typeof useRuleActions>;

/** Keep the action and policy versions fixed while the evidence fills in. */
export function Consequences({
  changes,
  what,
  canRestart = false,
}: {
  changes: readonly RuleChange[];
  what: "Turning off" | "Deleting" | "Saving";
  canRestart?: boolean;
}) {
  const { dashboard } = useConsole();
  const { byId } = useServers();
  const { alerts, complete, pending, retry } = useAlertCoverage();
  const status = useRef<HTMLSpanElement>(null);
  const impacts = changes.map((change) =>
    ruleImpact({
      ...change,
      alerts,
      schedules: dashboard.schedules,
      servers: byId,
      webhooks: dashboard.webhookRules,
    }),
  );
  const count = impacts.reduce(
    (total, impact) => total + impact.ends.length,
    0,
  );
  return (
    <>
      <span ref={status} role="status" tabIndex={-1}>
        {!complete ? (
          <>
            {pending
              ? "Checking open alerts…"
              : "The full alert list is unavailable."}{" "}
            {count > 0
              ? `Closes at least ${alertCount(count)} and may trigger automation. `
              : `${what} can close open alerts and trigger automation. `}
          </>
        ) : count === 0 ? (
          "No open alerts will close."
        ) : (
          <>
            Closes {alertCount(count)} that {count === 1 ? "is" : "are"} open
            now.{" "}
          </>
        )}
        {(!complete || count > 0) && (
          <>
            <ReactionWords
              schedules={unique(impacts.flatMap((impact) => impact.schedules))}
              webhooks={unique(impacts.flatMap((impact) => impact.webhooks))}
              what={what}
            />
            {canRestart && "If the problem is still there, a new alert starts."}
          </>
        )}
      </span>
      {!complete && !pending && (
        <span className="alertImpactRetry">
          <Button
            onClick={() => {
              // The button disappears after a good read. Keep focus on the answer.
              status.current?.focus({ preventScroll: true });
              retry();
            }}
            size="sm"
          >
            Check again
          </Button>
        </span>
      )}
    </>
  );
}

function unique<T extends { id: string }>(items: T[]): T[] {
  return [...new Map(items.map((item) => [item.id, item])).values()];
}
