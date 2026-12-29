import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import type { FleetAlertPolicyRecord } from "../../types";
import { ReactionWords } from "./ReactionWords";
import { ruleImpact, type RuleImpact } from "./ruleImpact";
import { alertCount } from "./useAlertActions";
import { useConfigurationActions } from "./useConfigurationActions";
import { useAlertCoverage } from "./useCurrentAlerts";

/** Turning rules on or off and deleting them, with what it sets off. */
export function useRuleActions() {
  const { dashboard } = useConsole();
  const { byId } = useServers();
  const { alerts, complete } = useAlertCoverage();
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
      incomplete: !complete,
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
          {(impact.incomplete || impact.ends.length > 0) && (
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
      return impact && (impact.incomplete || impact.ends.length > 0) ? (
        <Consequences impact={impact} what="Turning off" />
      ) : null;
    },
  });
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
      {impact.incomplete ? (
        <>
          The full alert list is unavailable. {what} can close open alerts and
          trigger automation.{" "}
        </>
      ) : (
        <>
          Closes {alertCount(impact.ends.length)} that{" "}
          {impact.ends.length === 1 ? "is" : "are"} open now.{" "}
        </>
      )}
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
