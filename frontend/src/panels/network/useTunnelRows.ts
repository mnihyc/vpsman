import { useCallback, useMemo } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { serverReach } from "../../runTargets";
import { tunnelEnds, type TunnelEnd } from "../../tunnelEnds";
import {
  awaitsApproval,
  routingState,
  type RoutingState,
} from "../../tunnelRouting";
import {
  tunnelEdges,
  tunnelStatus,
  type TunnelGroup,
  type TunnelStatus,
  type TunnelStatusContext,
} from "../../tunnelStatus";
import type {
  NetworkOspfUpdatePlanRecord,
  TopologyGraphEdge,
  TunnelPlanRecord,
} from "../../types";
import { useScopedServers } from "../../console/useScopedServers";
import { useSettingsAnswers } from "./useSettingsAnswers";

/** A tunnel with everything that is known about it right now. */
export type TunnelRow = {
  /** Live state. Missing while the tunnel is off or a server is suspended. */
  edge: TopologyGraphEdge | undefined;
  ends: [TunnelEnd, TunnelEnd];
  id: string;
  needsApproval: boolean;
  plan: TunnelPlanRecord;
  routing: RoutingState | null;
  status: TunnelStatus;
  update: NetworkOspfUpdatePlanRecord | undefined;
};

const GROUP_ORDER: readonly TunnelGroup[] = [
  "problem",
  "working",
  "unconfirmed",
  "loading",
  "healthy",
  "off",
];

/** Every tunnel, the ones that need a look first. */
export function useTunnelRows() {
  const servers = useScopedServers();
  const { dashboard } = useConsole();
  const { byId, name } = useServers();
  const {
    ospfUpdatePlans,
    topologyError,
    topologyGraph,
    topologyLoadedAt,
    topologyLoading,
    tunnelPlans,
  } = dashboard;
  const live = topologyLoadedAt.topologyGraph
    ? "ready"
    : topologyError && !topologyLoading
      ? "failed"
      : "loading";
  const answer = useSettingsAnswers(tunnelPlans);
  const rows = useMemo(() => {
    const reach = (clientId: string) => {
      const server = byId.get(clientId);
      return server && serverReach(server);
    };
    const context: TunnelStatusContext = {
      answer,
      live,
      name,
      offline: (clientId) => reach(clientId) === "offline",
      suspended: (clientId) => reach(clientId) === "suspended",
    };
    const edges = tunnelEdges(topologyGraph);
    const updates = new Map(
      ospfUpdatePlans.map((update) => [update.plan_id, update]),
    );
    return tunnelPlans
      .map((plan): TunnelRow => {
        const edge = plan.enabled ? edges.get(plan.id) : undefined;
        const update = updates.get(plan.id);
        return {
          edge,
          ends: tunnelEnds(plan, edge, context),
          id: plan.id,
          needsApproval: Boolean(
            plan.enabled && update && awaitsApproval(update),
          ),
          plan,
          routing: routingState(plan, update),
          status: tunnelStatus(plan, edge, context),
          update,
        };
      })
      .sort(
        (left, right) =>
          GROUP_ORDER.indexOf(left.status.group) -
            GROUP_ORDER.indexOf(right.status.group) ||
          left.plan.name.localeCompare(right.plan.name),
      );
  }, [answer, byId, live, name, ospfUpdatePlans, topologyGraph, tunnelPlans]);
  const inScope = useMemo(
    () =>
      servers
        ? rows.filter(
            ({ plan }) =>
              servers.has(plan.left_client_id) ||
              servers.has(plan.right_client_id),
          )
        : rows,
    [rows, servers],
  );
  const loaded = Boolean(topologyLoadedAt.tunnelPlans);
  const costsLoaded = Boolean(topologyLoadedAt.ospfUpdatePlans);
  return {
    error: topologyError,
    /** The rows for the servers chosen in the sidebar. */
    inScope,
    /** Whether the answer to a filter is in, so that a 0 really means none. */
    knows: useCallback(
      (filter: TunnelFilter) =>
        loaded &&
        (filter === "cost"
          ? costsLoaded
          : filter === "all" || filter === "off" || live !== "loading"),
      [costsLoaded, live, loaded],
    ),
    /** False until the list has arrived once, so "none yet" is never a guess. */
    loaded,
    loadedAt: topologyLoadedAt.tunnelPlans ?? null,
    loading: topologyLoading,
    rows,
  };
}

export type TunnelFilter =
  | "all"
  | "cost"
  | "healthy"
  | "off"
  | "problems"
  | "unconfirmed";

export function matchesTunnelFilter(
  row: TunnelRow,
  filter: TunnelFilter,
): boolean {
  switch (filter) {
    case "cost":
      return row.needsApproval;
    case "healthy":
      return row.status.group === "healthy";
    case "off":
      return row.status.group === "off";
    case "problems":
      return row.status.group === "problem";
    case "unconfirmed":
      return row.status.group === "unconfirmed";
    default:
      return true;
  }
}
