import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { useTrafficTime } from "./useTrafficTime";
import { useConsole } from "../console/ConsoleContext";
import type { SnapshotSource } from "../homeSnapshot";
import type { AgentView, MonitoringCardView } from "../types";
import {
  currentServerCards,
  NO_CARDS,
  serverCardsSession,
  subscribeServerCards,
  watchServerCards,
  type ServerCards,
} from "./serverCardsStore";
import {
  attentionRows,
  buildServerRows,
  serverCounts,
  type ServerCounts,
  type ServerRow,
} from "./serverRow";

export type ServerRows = {
  /** Servers that need a person, worst first. */
  attention: ServerRow[];
  cards: ServerCards;
  /** Everything that can show a problem is read: no problem means all is fine. */
  complete: boolean;
  counts: ServerCounts;
  /** Quotas and prices are read: a server without them has none. */
  limitsKnown: boolean;
  /** Servers in the current scope, by name. */
  rows: ServerRow[];
};

/**
 * Every server in the current scope with its newest values and its problems.
 * Home passes the cards of its own first answer so it stays one request.
 */
export function useServerRows({
  history = false,
  refreshMs,
  seed,
  refreshSeed = false,
}: {
  /** Also reads the short metrics history behind the sparklines. */
  history?: boolean;
  refreshMs?: number;
  seed?: SnapshotSource<MonitoringCardView[]> | null;
  refreshSeed?: boolean;
} = {}): ServerRows {
  const { dashboard, scope } = useConsole();
  const cards = useServerCards({ history, refreshMs, seed, refreshSeed });
  const rows = useRows(scope.agents, cards);
  // They come with the cards, which is all that Home reads, or as rules.
  const limitsKnown =
    dashboard.vpsRuleEvidenceAvailable ||
    (cards.settled && cards.error === null);
  const complete =
    cards.settled &&
    dashboard.fleetAlertsEvidenceAvailable &&
    dashboard.fleetMetricsKnown &&
    limitsKnown;
  return useMemo(
    () => ({
      attention: attentionRows(rows),
      cards,
      complete,
      counts: serverCounts(rows),
      limitsKnown,
      rows,
    }),
    [cards, complete, limitsKnown, rows],
  );
}

/** What the fleet's data and the cards at hand say about these servers. */
export function useRows(
  servers: readonly AgentView[],
  { cards, error, settled }: Pick<ServerCards, "cards" | "error" | "settled">,
): ServerRow[] {
  const { dashboard, preferences } = useConsole();
  const now = useTrafficTime({ records: dashboard.trafficAccounting, cards });
  return useMemo(
    () =>
      buildServerRows({
        alerts: dashboard.fleetAlerts,
        alertsCapped: dashboard.fleetAlertsTruncated,
        alertsKnown: dashboard.fleetAlertsEvidenceAvailable,
        backups: dashboard.backups,
        cards,
        cardsCurrent: error === null,
        // Cards carry metrics too: before both have answered, a gap says nothing.
        metricsKnown: dashboard.fleetMetricsKnown && settled,
        nameMode: preferences.vps_name_display_mode,
        now,
        rates: dashboard.telemetryNetworkRates,
        rollups: dashboard.telemetryRollups,
        rules: dashboard.vpsRuleValues,
        rulesKnown: dashboard.vpsRuleEvidenceAvailable,
        servers,
        traffic: dashboard.trafficAccounting,
        uptimes: dashboard.telemetryUptimes,
      }),
    [
      cards,
      dashboard.backups,
      dashboard.fleetAlerts,
      dashboard.fleetAlertsEvidenceAvailable,
      dashboard.fleetAlertsTruncated,
      dashboard.fleetMetricsKnown,
      dashboard.telemetryNetworkRates,
      dashboard.telemetryRollups,
      dashboard.telemetryUptimes,
      dashboard.trafficAccounting,
      dashboard.vpsRuleEvidenceAvailable,
      dashboard.vpsRuleValues,
      error,
      now,
      preferences.vps_name_display_mode,
      servers,
      settled,
    ],
  );
}

function useServerCards({
  history,
  refreshMs,
  seed,
  refreshSeed,
}: {
  history: boolean;
  refreshMs?: number;
  seed: SnapshotSource<MonitoringCardView[]> | null | undefined;
  refreshSeed: boolean;
}): ServerCards {
  const { apiToken } = useConsole().dashboard;
  const current = useSyncExternalStore(
    subscribeServerCards,
    currentServerCards,
  );
  const watch = useCallback(() => {
    if (!apiToken) return undefined;
    return watchServerCards(
      { history, refreshMs, seed, refreshSeed },
      apiToken,
    );
  }, [apiToken, history, refreshMs, seed, refreshSeed]);
  useEffect(watch, [watch]);
  // Never show the cards of the account that was signed in before.
  return serverCardsSession() === apiToken ? current : NO_CARDS;
}
