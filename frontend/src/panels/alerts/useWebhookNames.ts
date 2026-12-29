import { useMemo } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import type { WebhookNames } from "./webhookWords";

/** Names for the rules, checks, schedules and servers a webhook is limited to. */
export function useWebhookNames(): WebhookNames {
  const { dashboard } = useConsole();
  const { fleetAlertPolicies, schedules } = dashboard;
  const { name: server } = useServers();
  return useMemo(
    () => ({
      check: (id) =>
        fleetAlertPolicies
          .flatMap((rule) => rule.rules)
          .find((check) => check.id === id)?.name ?? null,
      rule: (id) =>
        fleetAlertPolicies.find((rule) => rule.id === id)?.name ?? null,
      schedule: (id) =>
        schedules.find((schedule) => schedule.id === id)?.name ?? null,
      server,
    }),
    [fleetAlertPolicies, schedules, server],
  );
}
