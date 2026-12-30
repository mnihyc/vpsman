import type { AuthSession } from "../authSession";
import { useCallback, useRef, useState } from "react";
import {
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  apiPut,
  isApiUnauthorized,
  LatestReadConsumer,
} from "../api";
import type {
  AllocateTunnelEndpointsRequest,
  AllocateTunnelEndpointsResponse,
  BulkTunnelPlanLifecycleResponse,
  ClearTunnelPlanEvidenceOutcome,
  ClearTunnelPlanEvidenceRequest,
  ClearTunnelPlanEvidenceResponse,
  CreateTunnelPlanRequest,
  NetworkAdapterDefinitionRecord,
  NetworkAdapterMutationResponse,
  NetworkAdapterPreviewResponse,
  UpdateNetworkAdapterDefinitionRequest,
  UpdateNetworkAdapterDetailsRequest,
  NetworkObservationTrendRecord,
  NetworkOspfUpdatePlanRecord,
  TunnelPlanExport,
  TunnelPlanInput,
  TunnelPlanPreviewResponse,
  TunnelPlanCorruptRecord,
  TunnelPlanListItem,
  TopologyGraph,
  TunnelPlanOspfJobsResponse,
  TunnelPlanRecord,
  TunnelPlanMutationResponse,
  TunnelPlanRevisionTarget,
  TunnelPlanEvidenceScope,
  UpsertNetworkAdapterDefinitionRequest,
  UpdateTunnelConnectionAssessmentRequest,
  UpdateTunnelPlanOspfCostRequest,
  UpdateTunnelPlanRequest,
} from "../types";
import { errorText } from "../errorText";
import { retainMutationSuccessAfterRefresh } from "../utils";
import {
  buildNetworkEvidenceSearch,
  decodeNetworkObservations,
  readNetworkRange,
  type CompactNetworkObservations,
  type NetworkEvidenceQuery,
} from "../networkEvidence";

const TOPOLOGY_SOURCE_ORDER = [
  "tunnelPlans",
  "networkAdapterDefinitions",
  "ospfUpdatePlans",
  "topologyGraph",
] as const;

export type TopologySource = (typeof TOPOLOGY_SOURCE_ORDER)[number];

type TopologyReadOptions = {
  /** Stop a passive read when its page is no longer visible. */
  signal?: AbortSignal;
  /** A mutation receipt can report individual refresh failures. */
  rethrow?: boolean;
};

const SIGN_IN_AGAIN = "Sign in again.";

/** As many as there can be tunnels, so no tunnel misses its routing cost. */
const ROUTING_LIMIT = 1_000;

const TOPOLOGY_SOURCE_LABELS: Record<TopologySource, string> = {
  tunnelPlans: "Tunnels",
  networkAdapterDefinitions: "Adapters",
  ospfUpdatePlans: "Routing costs",
  topologyGraph: "Live tunnel state",
};

export function useTopologyData(
  apiToken: AuthSession | null,
  onUnauthorized: () => void,
  onAuditChanged: () => Promise<void>,
  onRuntimeConfigChanged: () => Promise<void>,
) {
  const apiTokenRef = useRef(apiToken);
  apiTokenRef.current = apiToken;
  const [tunnelPlans, setTunnelPlans] = useState<TunnelPlanRecord[]>([]);
  const [networkAdapterDefinitions, setNetworkAdapterDefinitions] = useState<
    NetworkAdapterDefinitionRecord[]
  >([]);
  const [tunnelPlanCorruptions, setTunnelPlanCorruptions] = useState<
    TunnelPlanCorruptRecord[]
  >([]);
  const [ospfUpdatePlans, setOspfUpdatePlans] = useState<
    NetworkOspfUpdatePlanRecord[]
  >([]);
  const [topologyGraph, setTopologyGraph] =
    useState<TopologyGraph>(emptyTopologyGraph());
  const [topologyError, setTopologyError] = useState<string | null>(null);
  const [topologyLoading, setTopologyLoading] = useState(false);
  const [topologySourceLoadingVersion, setTopologySourceLoadingVersion] =
    useState(0);
  /** When each source last answered. Missing means it has not loaded yet. */
  const [topologyLoadedAt, setTopologyLoadedAt] = useState<
    Partial<Record<TopologySource, number>>
  >({});
  const topologyErrors = useRef<Partial<Record<TopologySource, string>>>({});
  const topologyPendingLoads = useRef(new Set<string>());
  const [topologyGraphQuery, setTopologyGraphQuery] =
    useState<NetworkEvidenceQuery>(() => ({ window: readNetworkRange() }));
  const topologyGraphQueryRef = useRef(topologyGraphQuery);
  const topologyLoadGenerations = useRef<Record<TopologySource, number>>({
    tunnelPlans: 0,
    networkAdapterDefinitions: 0,
    ospfUpdatePlans: 0,
    topologyGraph: 0,
  });
  const topologyLoadConsumers = useRef<
    Record<TopologySource, LatestReadConsumer>
  >({
    tunnelPlans: new LatestReadConsumer(),
    networkAdapterDefinitions: new LatestReadConsumer(),
    ospfUpdatePlans: new LatestReadConsumer(),
    topologyGraph: new LatestReadConsumer(),
  });

  const topologySourcesError = useCallback(
    (sources: readonly TopologySource[]) => {
      void topologyError;
      const sourceErrors: Partial<Record<TopologySource, string>> = {};
      for (const source of sources) {
        const message = topologyErrors.current[source];
        if (message) sourceErrors[source] = message;
      }
      return summarizeTopologyErrors(sourceErrors);
    },
    [topologyError],
  );

  const topologySourcesLoading = useCallback(
    (sources: readonly TopologySource[]) => {
      void topologySourceLoadingVersion;
      return sources.some((source) =>
        Array.from(topologyPendingLoads.current).some((pending) =>
          pending.startsWith(`${source}:`),
        ),
      );
    },
    [topologySourceLoadingVersion],
  );

  const beginTopologyLoad = useCallback((source: TopologySource) => {
    const generation = topologyLoadGenerations.current[source] + 1;
    topologyLoadGenerations.current[source] = generation;
    for (const pending of topologyPendingLoads.current) {
      if (pending.startsWith(`${source}:`)) {
        topologyPendingLoads.current.delete(pending);
      }
    }
    topologyPendingLoads.current.add(`${source}:${generation}`);
    setTopologyLoading(true);
    setTopologySourceLoadingVersion((version) => version + 1);
    delete topologyErrors.current[source];
    setTopologyError(summarizeTopologyErrors(topologyErrors.current));
    return generation;
  }, []);

  const finishTopologyLoad = useCallback(
    (source: TopologySource, generation: number) => {
      topologyPendingLoads.current.delete(`${source}:${generation}`);
      setTopologyLoading(topologyPendingLoads.current.size > 0);
      setTopologySourceLoadingVersion((version) => version + 1);
    },
    [],
  );

  const loadTopologySource = useCallback(
    async <T>(
      source: TopologySource,
      path: string,
      apply: (value: T) => void,
      reset: () => void,
      { signal, rethrow }: TopologyReadOptions = {},
    ) => {
      if (signal?.aborted || apiTokenRef.current !== apiToken) {
        return;
      }
      const generation = beginTopologyLoad(source);
      const sharedLoad = topologyLoadConsumers.current[source].enqueue(
        async () => {
          try {
            const value = await apiGet<T>(path, apiToken, signal);
            if (
              signal?.aborted ||
              apiTokenRef.current !== apiToken ||
              topologyLoadGenerations.current[source] !== generation
            ) {
              return;
            }
            apply(value);
            setTopologyLoadedAt((current) => ({
              ...current,
              [source]: Date.now(),
            }));
            delete topologyErrors.current[source];
            setTopologyError(summarizeTopologyErrors(topologyErrors.current));
          } catch (error) {
            if (
              signal?.aborted ||
              apiTokenRef.current !== apiToken ||
              topologyLoadGenerations.current[source] !== generation
            ) {
              return;
            }
            if (isApiUnauthorized(error)) {
              onUnauthorized();
              reset();
              topologyErrors.current[source] = SIGN_IN_AGAIN;
            } else {
              topologyErrors.current[source] = errorText(error);
            }
            setTopologyError(summarizeTopologyErrors(topologyErrors.current));
            throw error;
          } finally {
            finishTopologyLoad(source, generation);
          }
        },
      );
      return rethrow ? sharedLoad : sharedLoad.catch(() => undefined);
    },
    [apiToken, beginTopologyLoad, finishTopologyLoad, onUnauthorized],
  );

  const loadTunnelPlans = useCallback(
    (signal?: AbortSignal) =>
      loadTopologySource<TunnelPlanListItem[]>(
        "tunnelPlans",
        "/api/v1/tunnel-plans",
        (items) => {
          setTunnelPlans(items.filter(isHealthyTunnelPlan));
          setTunnelPlanCorruptions(items.filter(isCorruptTunnelPlan));
        },
        () => {
          setTunnelPlans([]);
          setTunnelPlanCorruptions([]);
        },
        { signal },
      ),
    [loadTopologySource],
  );

  const queryNetworkObservations = useCallback(
    (query: NetworkEvidenceQuery = {}) =>
      apiGet<CompactNetworkObservations>(
        `/api/v1/network/observations?${buildNetworkEvidenceSearch(query)}&format=compact`,
        apiToken,
      ).then(decodeNetworkObservations),
    [apiToken],
  );

  const loadNetworkAdapterDefinitions = useCallback(
    (signal?: AbortSignal) =>
      loadTopologySource<NetworkAdapterDefinitionRecord[]>(
        "networkAdapterDefinitions",
        "/api/v1/network-adapter-definitions",
        setNetworkAdapterDefinitions,
        () => setNetworkAdapterDefinitions([]),
        { signal },
      ),
    [loadTopologySource],
  );

  const queryNetworkTrends = useCallback(
    (query: NetworkEvidenceQuery = {}) =>
      apiGet<NetworkObservationTrendRecord[]>(
        `/api/v1/network/observation-trends?${buildNetworkEvidenceSearch(query)}`,
        apiToken,
      ),
    [apiToken],
  );

  const loadOspfUpdatePlans = useCallback(
    (options?: TopologyReadOptions) =>
      loadTopologySource<NetworkOspfUpdatePlanRecord[]>(
        "ospfUpdatePlans",
        `/api/v1/network/ospf-update-plans?limit=${ROUTING_LIMIT}`,
        setOspfUpdatePlans,
        () => setOspfUpdatePlans([]),
        options,
      ),
    [loadTopologySource],
  );

  /** Without a query it reloads the range that is already chosen. */
  const loadTopologyGraph = useCallback(
    (
      query: NetworkEvidenceQuery | null = null,
      options?: TopologyReadOptions,
    ) => {
      if (query) {
        topologyGraphQueryRef.current = copyNetworkEvidenceQuery(query);
        setTopologyGraphQuery(topologyGraphQueryRef.current);
      }
      const chosen = topologyGraphQueryRef.current;
      return loadTopologySource<TopologyGraph>(
        "topologyGraph",
        `/api/v1/network/topology-graph?${buildNetworkEvidenceSearch({
          ...chosen,
          limit: chosen.limit ?? 240,
        })}`,
        setTopologyGraph,
        () => setTopologyGraph(emptyTopologyGraph()),
        options,
      );
    },
    [loadTopologySource],
  );

  /** What every tunnel screen shows: the tunnels, their live state and costs. */
  const loadTunnelNetwork = useCallback(
    (signal?: AbortSignal) =>
      Promise.all([
        loadTunnelPlans(signal),
        loadTopologyGraph(null, { signal }),
        loadOspfUpdatePlans({ signal }),
      ]).then(() => undefined),
    [loadOspfUpdatePlans, loadTopologyGraph, loadTunnelPlans],
  );

  /** New results arrived. A custom range has a fixed end, so it stays as it is. */
  const refreshTunnelResults = useCallback(async () => {
    await Promise.all([
      loadOspfUpdatePlans(),
      ...(topologyGraphQueryRef.current.window === "custom"
        ? []
        : [loadTopologyGraph()]),
    ]);
  }, [loadOspfUpdatePlans, loadTopologyGraph]);

  /** Reloads what a finished job may have changed on the open page. */
  const refreshAfterNetworkJob = useCallback(
    async (commandType: string) => {
      switch (commandType) {
        case "network_probe":
        case "network_speed_test":
        case "network_status":
          await refreshTunnelResults();
          break;
        // Reported costs are current state, not history: any range shows them.
        case "network_routing_apply":
        case "network_routing_status":
        case "runtime_config_sync":
          await loadTunnelNetwork();
          break;
      }
    },
    [loadTunnelNetwork, refreshTunnelResults],
  );

  const previewTunnelPlan = useCallback(
    (request: TunnelPlanInput, signal?: AbortSignal, planId?: string) =>
      apiPost<TunnelPlanPreviewResponse>(
        `/api/v1/tunnel-plans/preview${planId ? `?plan_id=${encodeURIComponent(planId)}` : ""}`,
        apiToken,
        request,
        signal,
      ),
    [apiToken],
  );

  /**
   * The change is saved, whatever happens to the refresh: pages that cannot
   * load say so themselves. Only the tunnels are worth waiting for.
   */
  const refreshAfterTunnelChange = useCallback(
    ({ settings = true }: { settings?: boolean } = {}) => {
      void Promise.allSettled([
        onAuditChanged(),
        ...(settings ? [onRuntimeConfigChanged()] : []),
      ]);
      return loadTunnelNetwork();
    },
    [loadTunnelNetwork, onAuditChanged, onRuntimeConfigChanged],
  );

  /** Shows a saved tunnel at once. Reads that began before it are dropped. */
  const showSavedTunnel = useCallback(
    (saved: TunnelPlanRecord) => {
      if (apiTokenRef.current !== apiToken) return;
      setTunnelPlans((current) => [
        saved,
        ...current.filter(({ id }) => id !== saved.id),
      ]);
      void refreshAfterTunnelChange();
    },
    [apiToken, refreshAfterTunnelChange],
  );

  const createTunnelPlan = useCallback(
    async (request: CreateTunnelPlanRequest) => {
      const response = await apiPost<TunnelPlanMutationResponse>(
        "/api/v1/tunnel-plans",
        apiToken,
        request,
      );
      showSavedTunnel(response.plan);
      return response;
    },
    [apiToken, showSavedTunnel],
  );

  const createNetworkAdapterDefinition = useCallback(
    async (request: UpsertNetworkAdapterDefinitionRequest) => {
      const response = await apiPost<NetworkAdapterDefinitionRecord>(
        "/api/v1/network-adapter-definitions",
        apiToken,
        request,
      );
      await retainMutationSuccessAfterRefresh(() =>
        Promise.all([loadNetworkAdapterDefinitions(), onAuditChanged()]).then(
          () => undefined,
        ),
      );
      return response;
    },
    [apiToken, loadNetworkAdapterDefinitions, onAuditChanged],
  );

  const updateNetworkAdapterDefinition = useCallback(
    async (
      adapterId: string,
      request: UpdateNetworkAdapterDefinitionRequest,
    ) => {
      const response = await apiPut<NetworkAdapterMutationResponse>(
        `/api/v1/network-adapter-definitions/${encodeURIComponent(adapterId)}`,
        apiToken,
        request,
      );
      await retainMutationSuccessAfterRefresh(() =>
        Promise.all([
          loadNetworkAdapterDefinitions(),
          loadTunnelPlans(),
          onAuditChanged(),
        ]).then(() => undefined),
      );
      return response;
    },
    [apiToken, loadNetworkAdapterDefinitions, loadTunnelPlans, onAuditChanged],
  );

  const previewNetworkAdapterDefinition = useCallback(
    (adapterId: string, request: UpsertNetworkAdapterDefinitionRequest) =>
      apiPost<NetworkAdapterPreviewResponse>(
        `/api/v1/network-adapter-definitions/${encodeURIComponent(adapterId)}/preview`,
        apiToken,
        request,
      ),
    [apiToken],
  );

  const updateNetworkAdapterDetails = useCallback(
    async (adapterId: string, request: UpdateNetworkAdapterDetailsRequest) => {
      const response = await apiPatch<NetworkAdapterDefinitionRecord>(
        `/api/v1/network-adapter-definitions/${encodeURIComponent(adapterId)}/metadata`,
        apiToken,
        request,
      );
      await retainMutationSuccessAfterRefresh(() =>
        Promise.all([loadNetworkAdapterDefinitions(), onAuditChanged()]).then(() => undefined),
      );
      return response;
    },
    [apiToken, loadNetworkAdapterDefinitions, onAuditChanged],
  );

  const deleteNetworkAdapterDefinition = useCallback(
    async (adapterId: string) => {
      await apiDelete(
        `/api/v1/network-adapter-definitions/${encodeURIComponent(adapterId)}`,
        apiToken,
      );
      await retainMutationSuccessAfterRefresh(() =>
        Promise.all([loadNetworkAdapterDefinitions(), onAuditChanged()]).then(
          () => undefined,
        ),
      );
    },
    [apiToken, loadNetworkAdapterDefinitions, onAuditChanged],
  );

  const updateTunnelPlan = useCallback(
    async (planId: string, request: UpdateTunnelPlanRequest) => {
      const response = await apiPut<TunnelPlanMutationResponse>(
        `/api/v1/tunnel-plans/${encodeURIComponent(planId)}`,
        apiToken,
        request,
      );
      showSavedTunnel(response.plan);
      return response;
    },
    [apiToken, showSavedTunnel],
  );

  const rotateTunnelPlanCredentials = useCallback(
    async (target: TunnelPlanRevisionTarget) => {
      const response = await apiPost<TunnelPlanMutationResponse>(
        `/api/v1/tunnel-plans/${encodeURIComponent(target.plan_id)}/credentials/rotate`,
        apiToken,
        { confirmed: true, expected_revision: target.expected_revision },
      );
      await refreshAfterTunnelChange();
      return response;
    },
    [apiToken, refreshAfterTunnelChange],
  );

  const allocateTunnelEndpoints = useCallback(
    async (request: AllocateTunnelEndpointsRequest) =>
      apiPost<AllocateTunnelEndpointsResponse>(
        "/api/v1/tunnel-plans/allocate",
        apiToken,
        request,
      ),
    [apiToken],
  );

  const exportTunnelPlan = useCallback(
    async (planId: string) =>
      apiGet<TunnelPlanExport>(
        `/api/v1/tunnel-plans/${encodeURIComponent(planId)}/plan`,
        apiToken,
      ),
    [apiToken],
  );

  const setTunnelPlanEnabled = useCallback(
    async (targets: TunnelPlanRevisionTarget[], enabled: boolean, reapply = false) => {
      const response = await apiPost<BulkTunnelPlanLifecycleResponse>(
        "/api/v1/tunnel-plans/lifecycle",
        apiToken,
        {
          confirmed: true,
          enabled,
          ...(reapply ? { reapply: true } : {}),
          items: targets.map(({ plan_id, expected_revision }) => ({
            plan_id,
            expected_revision,
          })),
        },
      );
      await refreshAfterTunnelChange();
      return response;
    },
    [apiToken, refreshAfterTunnelChange],
  );

  const deleteTunnelPlan = useCallback(
    async (target: TunnelPlanRevisionTarget) => {
      const response = await apiPost<TunnelPlanMutationResponse>(
        `/api/v1/tunnel-plans/${encodeURIComponent(target.plan_id)}/delete`,
        apiToken,
        { confirmed: true, expected_revision: target.expected_revision },
      );
      await refreshAfterTunnelChange();
      return response;
    },
    [apiToken, refreshAfterTunnelChange],
  );

  const clearTunnelPlanEvidence = useCallback(
    async (
      targets: TunnelPlanRevisionTarget[],
      scope: TunnelPlanEvidenceScope,
    ): Promise<ClearTunnelPlanEvidenceOutcome> => {
      const request: ClearTunnelPlanEvidenceRequest = {
        confirmed: true,
        scope,
        targets,
      };
      const response = await apiPost<ClearTunnelPlanEvidenceResponse>(
        "/api/v1/tunnel-plans/evidence/clear",
        apiToken,
        request,
      );
      const refreshes = await Promise.allSettled([
        loadOspfUpdatePlans({ rethrow: true }),
        loadTopologyGraph(null, { rethrow: true }),
        onAuditChanged(),
      ]);
      const labels = ["Routing costs", "Live tunnel state", "Activity"];
      return {
        ...response,
        refresh_warnings: refreshes.flatMap((result, index) =>
          result.status === "rejected"
            ? [`${labels[index]}: ${errorText(result.reason)}`]
            : [],
        ),
      };
    },
    [
      apiToken,
      loadOspfUpdatePlans,
      loadTopologyGraph,
      onAuditChanged,
    ],
  );

  const updateTunnelConnectionAssessment = useCallback(
    async (
      planId: string,
      request: UpdateTunnelConnectionAssessmentRequest,
    ) => {
      await apiPut<TunnelPlanRecord>(
        `/api/v1/tunnel-plans/${encodeURIComponent(planId)}/connection-assessment`,
        apiToken,
        request,
      );
      await refreshAfterTunnelChange({ settings: false });
    },
    [apiToken, refreshAfterTunnelChange],
  );

  const updateTunnelPlanOspfCost = useCallback(
    async (planId: string, request: UpdateTunnelPlanOspfCostRequest) => {
      const response = await apiPost<TunnelPlanOspfJobsResponse>(
        `/api/v1/tunnel-plans/${encodeURIComponent(planId)}/ospf-cost`,
        apiToken,
        request,
      );
      await refreshAfterTunnelChange({ settings: false });
      return response;
    },
    [apiToken, refreshAfterTunnelChange],
  );

  const refreshTunnelPlanOspfStatus = useCallback(
    async (planId: string) => {
      const response = await apiPost<TunnelPlanOspfJobsResponse>(
        `/api/v1/tunnel-plans/${encodeURIComponent(planId)}/ospf-status`,
        apiToken,
        {},
      );
      await refreshAfterTunnelChange({ settings: false });
      return response;
    },
    [apiToken, refreshAfterTunnelChange],
  );

  const clearTopology = useCallback(() => {
    apiTokenRef.current = null;
    for (const source of TOPOLOGY_SOURCE_ORDER) {
      topologyLoadGenerations.current[source] += 1;
      topologyLoadConsumers.current[source].discardPending();
    }
    topologyPendingLoads.current.clear();
    topologyErrors.current = {};
    setTunnelPlans([]);
    setNetworkAdapterDefinitions([]);
    setTunnelPlanCorruptions([]);
    setOspfUpdatePlans([]);
    setTopologyGraph(emptyTopologyGraph());
    setTopologyError(null);
    setTopologyLoadedAt({});
    setTopologyLoading(false);
    setTopologySourceLoadingVersion((version) => version + 1);
  }, []);

  return {
    previewTunnelPlan,
    allocateTunnelEndpoints,
    clearTunnelPlanEvidence,
    clearTopology,
    createTunnelPlan,
    createNetworkAdapterDefinition,
    deleteNetworkAdapterDefinition,
    deleteTunnelPlan,
    exportTunnelPlan,
    loadNetworkAdapterDefinitions,
    loadTopologyGraph,
    loadTunnelNetwork,
    loadTunnelPlans,
    networkAdapterDefinitions,
    queryNetworkObservations,
    queryNetworkTrends,
    refreshAfterNetworkJob,
    refreshTunnelResults,
    ospfUpdatePlans,
    refreshTunnelPlanOspfStatus,
    rotateTunnelPlanCredentials,
    setTunnelPlanEnabled,
    updateTunnelConnectionAssessment,
    updateNetworkAdapterDefinition,
    previewNetworkAdapterDefinition,
    updateNetworkAdapterDetails,
    updateTunnelPlanOspfCost,
    updateTunnelPlan,
    topologyError,
    topologyGraph,
    topologyGraphQuery,
    topologyLoadedAt,
    topologyLoading,
    topologySourcesError,
    topologySourcesLoading,
    tunnelPlans,
    tunnelPlanCorruptions,
  };
}

function copyNetworkEvidenceQuery(
  query: NetworkEvidenceQuery,
): NetworkEvidenceQuery {
  return {
    ...query,
    planIds: query.planIds ? [...query.planIds] : undefined,
  };
}

function emptyTopologyGraph(): TopologyGraph {
  return {
    edges: [],
    end_unix: 0,
    generated_at: "",
    nodes: [],
    start_unix: 0,
  };
}

function isCorruptTunnelPlan(
  plan: TunnelPlanListItem,
): plan is TunnelPlanCorruptRecord {
  return "configuration_error" in plan;
}

function isHealthyTunnelPlan(
  plan: TunnelPlanListItem,
): plan is TunnelPlanRecord {
  return !isCorruptTunnelPlan(plan);
}

function summarizeTopologyErrors(
  errors: Partial<Record<TopologySource, string>>,
): string | null {
  const entries = TOPOLOGY_SOURCE_ORDER.flatMap((source) => {
    const message = errors[source];
    return message ? [{ label: TOPOLOGY_SOURCE_LABELS[source], message }] : [];
  });
  if (entries.some((entry) => entry.message === SIGN_IN_AGAIN)) {
    return SIGN_IN_AGAIN;
  }
  const labelsByMessage = new Map<string, string[]>();
  for (const entry of entries) {
    const labels = labelsByMessage.get(entry.message) ?? [];
    labels.push(entry.label);
    labelsByMessage.set(entry.message, labels);
  }
  const failures = Array.from(
    labelsByMessage,
    ([message, labels]) => `${labels.join(", ")}: ${message}`,
  );
  return failures.length > 0 ? failures.join(" · ") : null;
}
