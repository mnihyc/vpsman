import { ApiResponseError } from "../../api";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation, useServers } from "../../console/navigation";
import type { FleetAlertPolicyRecord } from "../../types";
import { ReactionWords } from "./ReactionWords";
import { ruleImpact, type RuleImpact } from "./ruleImpact";
import { openAlertsByRule, switchRefused } from "./ruleWords";
import { alertCount } from "./useAlertActions";
import { useConfigurationActions } from "./useConfigurationActions";
import { useCurrentAlerts } from "./useCurrentAlerts";

/** Turning rules on or off and deleting them, with what it sets off. */
export function useRuleActions() {
  const { dashboard } = useConsole();
  const { byId } = useServers();
  const { go } = useNavigation();
  const alerts = useCurrentAlerts();
  const { fleetAlertPolicies, schedules, webhookRules } = dashboard;

  function impactOf(
    rules: readonly FleetAlertPolicyRecord[],
    reason: "policy_deleted" | "policy_disabled",
  ): RuleImpact {
    const impacts = rules.map((rule) =>
      ruleImpact({
        alerts,
        checkIds: new Set(rule.rules.map((check) => check.id)),
        reason,
        rule,
        schedules,
        servers: byId,
        webhooks: webhookRules,
      }),
    );
    return {
      ends: impacts.flatMap((impact) => impact.ends),
      schedules: unique(impacts.flatMap((impact) => impact.schedules)),
      webhooks: unique(impacts.flatMap((impact) => impact.webhooks)),
    };
  }

  return useConfigurationActions<FleetAlertPolicyRecord>({
    deleteDetail: (rules) => {
      const impact = impactOf(rules, "policy_deleted");
      return (
        <>
          Past alerts stay in the history. This cannot be undone.{" "}
          {impact.ends.length > 0 && (
            <Consequences impact={impact} what="Deleting" />
          )}
        </>
      );
    },
    items: fleetAlertPolicies,
    mutate: dashboard.bulkMutateFleetAlertPolicies,
    noun: "rule",
    // Turning off closes what is open; turning on only starts to watch.
    switchDetail: (enabled, rules) => {
      const impact = enabled ? null : impactOf(rules, "policy_disabled");
      return impact && impact.ends.length > 0 ? (
        <Consequences impact={impact} what="Turning off" />
      ) : null;
    },
    // The control plane cannot close alerts in this request (v0.5.44), but it
    // can when the rule is saved as turned on or off.
    wayOut: (error, enabled, rules) => {
      const open = openAlertsByRule(alerts);
      const busy = rules.filter(({ id }) => open.has(id));
      if (busy.length === 0 || !failedInside(error)) return null;
      const [{ id: item }] = busy;
      const tab = enabled ? "turn-on" : "turn-off";
      return {
        action:
          busy.length === 1
            ? {
                label: `Turn ${enabled ? "on" : "off"} in the editor`,
                onClick: () => go("Observability", "alerts", { item, tab }),
              }
            : null,
        ...switchRefused(enabled, rules, busy),
      };
    },
  });
}

/** The control plane broke down over the request instead of refusing it. */
function failedInside(error: unknown): boolean {
  return (
    error instanceof ApiResponseError &&
    error.code === "fleet_alert_policy_mutation_failed"
  );
}

export type RuleActions = ReturnType<typeof useRuleActions>;

export function Consequences({
  impact,
  what,
}: {
  impact: RuleImpact;
  /** Starts the second sentence: "Turning off", "Deleting", "Saving". */
  what: string;
}) {
  return (
    <>
      Closes {alertCount(impact.ends.length)} that{" "}
      {impact.ends.length === 1 ? "is" : "are"} open now.{" "}
      <ReactionWords
        schedules={impact.schedules}
        webhooks={impact.webhooks}
        what={what}
      />
    </>
  );
}

function unique<T extends { id: string }>(items: T[]): T[] {
  return [...new Map(items.map((item) => [item.id, item])).values()];
}
