import { useCallback, useEffect, useRef, useState } from "react";
import { apiGet, apiPost, apiPut } from "../api";
import { useConsole } from "../console/ConsoleContext";
import { MONITORING_REFRESH_INTERVAL_MS } from "../constants";
import { errorText } from "../errorText";
import { useSteadyRefresh } from "../hooks/useSteadyRefresh";
import type {
  BulkPingTargetLifecycleRequest,
  BulkPingTargetLifecycleResponse,
  BulkUpdatePingTargetsResponse,
  MakePrimaryPingTargetRequest,
  PingTargetDetailView,
  PingTargetMutationResponse,
  PingTargetView,
} from "../types";
import {
  withDisplay,
  type ArrangedTarget,
  type SavedDisplay,
} from "./pingArrangement";
import {
  byPingOrder,
  isApplying,
  keepServerCheck,
  savedPingTarget,
  syncOutcome,
  uniqueSorted,
  withPingTarget,
  type PingReview,
  type SyncOutcome,
} from "./pingTargets";
import { useOwnedList, type ReadResult } from "./useOwnedList";

const PATH = "/api/v1/ping-targets";
/** Targets are checked once a minute, so nothing here changes faster. */
const REFRESH_MS = 60_000;

export type PingDetail = {
  error: string | null;
  id: string;
  view: PingTargetDetailView | null;
};

export type PingTargetsData = {
  applyServers: (
    targetIds: string[],
    previewHash: string,
  ) => Promise<BulkUpdatePingTargetsResponse | null>;
  changeState: (
    action: BulkPingTargetLifecycleRequest["action"],
    targets: readonly PingTargetView[],
  ) => Promise<BulkPingTargetLifecycleResponse | null>;
  /** The open target with its servers. */
  detail: PingDetail | null;
  error: string | null;
  loadedAt: number | null;
  loading: boolean;
  /** What the last change of a target did, until the list is read again. */
  outcomes: Readonly<Record<string, SyncOutcome>>;
  /** Which servers would come and go. Changes nothing. */
  previewServers: (
    targetIds: string[],
  ) => Promise<BulkUpdatePingTargetsResponse | null>;
  refresh: () => Promise<ReadResult>;
  /** Null when somebody else has signed in meanwhile. */
  save: (
    review: PingReview,
  ) => Promise<{ outcome: SyncOutcome; target: PingTargetView } | null>;
  saveArrangement: (rows: ArrangedTarget[]) => Promise<void>;
  /** Shows a target on the cards of these servers. */
  showOnCards: (
    target: PingTargetView,
    clientIds: readonly string[],
  ) => Promise<ReadResult | null>;
  targets: PingTargetView[];
};

/** Everything about ping targets, and the only place that changes them. */
export function usePingTargets(openId: string | null): PingTargetsData {
  const { apiToken } = useConsole().dashboard;
  const [detail, setDetail] = useState<PingDetail | null>(null);
  const [outcomes, setOutcomes] = useState<Record<string, SyncOutcome>>({});
  const detailRead = useRef(0);
  const {
    claim: claimList,
    error,
    forSession,
    loadedAt,
    loading,
    refresh: readList,
    rows: targets,
    setRows,
  } = useOwnedList<PingTargetView>({
    onSession: () => {
      detailRead.current += 1;
      setDetail(null);
      setOutcomes({});
    },
    read: (session) => apiGet<PingTargetView[]>(PATH, session),
  });

  const readDetail = useCallback(
    async (id: string) => {
      const own = ++detailRead.current;
      try {
        const view = await forSession(
          apiGet<PingTargetDetailView>(
            `${PATH}/${encodeURIComponent(id)}`,
            apiToken,
          ),
        );
        if (!view || detailRead.current !== own) return;
        setDetail({ error: null, id, view });
        setRows((rows) =>
          rows.some((row) => row.id === id)
            ? withPingTarget(rows, view.target)
            : rows,
        );
      } catch (cause) {
        if (detailRead.current !== own) return;
        setDetail((current) => ({
          error: errorText(cause),
          id,
          view: current?.id === id ? current.view : null,
        }));
      }
    },
    [apiToken, forSession, setRows],
  );

  useEffect(() => {
    if (openId && apiToken) void readDetail(openId);
  }, [apiToken, openId, readDetail]);

  /** An answer to a change owns what it brings, older reads do not count. */
  const claim = useCallback(() => {
    detailRead.current += 1;
    return claimList();
  }, [claimList]);

  const refresh = useCallback(async () => {
    const result = await readList();
    if (result.accepted) {
      setOutcomes({});
      if (openId) await readDetail(openId);
    }
    return result;
  }, [openId, readDetail, readList]);

  const applying = targets.some((target) =>
    isApplying(target, outcomes[target.id]),
  );
  useSteadyRefresh(
    refresh,
    applying ? MONITORING_REFRESH_INTERVAL_MS : REFRESH_MS,
  );

  return {
    applyServers: async (targetIds, previewHash) => {
      const response = await forSession(
        apiPost<BulkUpdatePingTargetsResponse>(
          `${PATH}/update-targets`,
          apiToken,
          { target_ids: targetIds, preview_hash: previewHash, confirmed: true },
        ),
      );
      if (!response) return null;
      claim();
      await refresh();
      return response;
    },
    changeState: async (action, changed) => {
      const response = await forSession(
        apiPost<BulkPingTargetLifecycleResponse>(
          `${PATH}/lifecycle`,
          apiToken,
          {
            action,
            confirmed: true,
            target_ids: uniqueSorted(changed.map((target) => target.id)),
          } satisfies BulkPingTargetLifecycleRequest,
        ),
      );
      if (!response) return null;
      claim();
      await refresh();
      return response;
    },
    detail: detail?.id === openId ? detail : null,
    error,
    loadedAt,
    loading,
    outcomes,
    previewServers: (targetIds) =>
      forSession(
        apiPost<BulkUpdatePingTargetsResponse>(
          `${PATH}/update-targets`,
          apiToken,
          { target_ids: targetIds, confirmed: false },
        ),
      ),
    refresh,
    save: async (review) => {
      const response = await forSession(
        review.original
          ? apiPut<PingTargetMutationResponse>(
              `${PATH}/${encodeURIComponent(review.original.id)}`,
              apiToken,
              review.request,
            )
          : apiPost<PingTargetMutationResponse>(PATH, apiToken, review.request),
      );
      if (!response) return null;
      const target = savedPingTarget(response.target.target, review);
      const outcome = syncOutcome(response.runtime_sync);
      const readAgain = claim();
      setRows((rows) => withPingTarget(rows, target));
      setDetail({
        error: null,
        id: target.id,
        view: { ...response.target, target },
      });
      setOutcomes((current) => ({ ...current, [target.id]: outcome }));
      if (readAgain) void readList({ quiet: true });
      return { outcome, target };
    },
    saveArrangement: async (rows) => {
      const response = await forSession(
        apiPut<SavedDisplay[]>(`${PATH}/display`, apiToken, { targets: rows }),
      );
      if (!response) {
        throw new Error("Somebody else has signed in. Nothing more was saved.");
      }
      const display = new Map(response.map((row) => [row.target_id, row]));
      const readAgain = claim();
      setRows((current) =>
        current.map((target) => withDisplay(target, display)).sort(byPingOrder),
      );
      setDetail((current) =>
        current?.view
          ? {
              ...current,
              view: {
                ...current.view,
                target: withDisplay(current.view.target, display),
              },
            }
          : current,
      );
      if (readAgain) void readList();
    },
    showOnCards: async (target, clientIds) => {
      const response = await forSession(
        apiPost<PingTargetMutationResponse>(
          `${PATH}/${encodeURIComponent(target.id)}/primary`,
          apiToken,
          {
            client_ids: uniqueSorted(clientIds),
          } satisfies MakePrimaryPingTargetRequest,
        ),
      );
      if (!response) return null;
      const shown = keepServerCheck(response.target.target, target);
      claim();
      setRows((rows) => withPingTarget(rows, shown));
      setDetail({
        error: null,
        id: shown.id,
        view: { ...response.target, target: shown },
      });
      // The cards showed another target before, whose number changed too.
      return readList({ quiet: true });
    },
    targets,
  };
}
