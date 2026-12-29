import { useCallback, useMemo, useSyncExternalStore } from "react";
import { apiGet } from "../../api";
import { useConsole } from "../../console/ConsoleContext";
import type { ReadRequest } from "../../monitoring/pageReader";
import { usePageReads } from "../../monitoring/usePageReads";
import { selectorExpressionForClientIds } from "../../searchExpression";
import type {
  AgentView,
  MonitoringCardsPageView,
  MonitoringCardView,
} from "../../types";
import {
  currentServerCards,
  serverCardsSession,
  subscribeServerCards,
} from "../serverCardsStore";
import type { ServerRow } from "../serverRow";
import { useRows } from "../useServerRows";

/** As often as the control plane works new metrics into a card. */
const REFRESH_MS = 15_000;
const NOTHING: ReadonlyMap<string, ReadRequest> = new Map();

/**
 * One server, whatever the filter in the sidebar says. Ping, billing and
 * system facts come from its own card, so opening a server does not read the
 * whole fleet. Coming from the list, the card shown there is used at once.
 */
export function useServerRow(server: AgentView): {
  cardError: string | null;
  /** The first values are still on their way. */
  pending: boolean;
  row: ServerRow;
} {
  const { apiError, apiToken, fleetMetricsKnown } = useConsole().dashboard;
  const { id } = server;
  // The control plane measures nothing for a suspended server.
  const measured = server.status !== "suspended";
  const requests = useMemo(
    () => (measured ? new Map([[id, cardRequest(id)]]) : NOTHING),
    [id, measured],
  );
  const read = useCallback(
    (path: string) => apiGet<MonitoringCardsPageView>(path, apiToken),
    [apiToken],
  );
  const { error, view } = usePageReads({
    parallel: 1,
    read,
    refreshMs: REFRESH_MS,
    requests,
  }).entry(id);
  const listed = useSyncExternalStore(subscribeServerCards, currentServerCards);
  const card =
    view?.items.find((item) => item.client.id === id) ??
    (serverCardsSession() === apiToken ? listed.cards.get(id) : undefined);

  const servers = useMemo(() => [server], [server]);
  const cards = useMemo(
    () =>
      new Map<string, MonitoringCardView>(card && measured ? [[id, card]] : []),
    [card, id, measured],
  );
  const settled = !measured || Boolean(card ?? view ?? error);
  const [row] = useRows(servers, { cards, error, settled });
  // What could not be read is not on its way, it is unknown.
  const pending = (!fleetMetricsKnown && apiError === null) || !settled;
  return { cardError: error, pending, row };
}

function cardRequest(id: string): ReadRequest {
  const query = new URLSearchParams({
    include_history: "false",
    limit: "1",
    offset: "0",
    selector_expression: selectorExpressionForClientIds([id]),
  });
  return { path: `/api/v1/monitoring/cards?${query}`, subject: id };
}
