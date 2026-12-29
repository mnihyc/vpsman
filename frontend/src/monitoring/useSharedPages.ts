import { useCallback, useRef, useState } from "react";
import { apiGet, apiPost, apiPut } from "../api";
import { useConsole } from "../console/ConsoleContext";
import { useSteadyRefresh } from "../hooks/useSteadyRefresh";
import type {
  BulkUpdateMonitoringShareTargetsRequest,
  BulkUpdateMonitoringShareTargetsResponse,
  CreateMonitoringShareRequest,
  CreateMonitoringShareResponse,
  ExtendMonitoringSharesRequest,
  MonitoringShareRevisionView,
  MonitoringSharesMutationResponse,
  MonitoringShareUrlResponse,
  MonitoringShareView,
  RevokeMonitoringSharesRequest,
  UpdateMonitoringShareRequest,
  UpdateMonitoringShareResponse,
} from "../types";
import {
  coversShares,
  keepShareChecks,
  mergeShares,
  shareLink,
  supersedes,
  withRevisions,
} from "./shares";
import { useOwnedList, type ReadResult } from "./useOwnedList";

const PATH = "/api/v1/monitoring-shares";
const PAGE_SIZE = 1_000;
/** Visits and the end of a page are the only things that change by themselves. */
const REFRESH_MS = 60_000;

export type SharedPagesData = {
  applyEdit: (
    shareId: string,
    request: UpdateMonitoringShareRequest,
    previewHash: string,
  ) => Promise<MonitoringShareView | null>;
  /** `refreshed` is false when the list could not be read again after it. */
  applyServers: (
    shareIds: string[],
    previewHash: string,
  ) => Promise<{ refreshed: boolean } | null>;
  /** Why nothing may be changed at the moment. */
  blockedReason: string | null;
  create: (
    request: CreateMonitoringShareRequest,
  ) => Promise<{ link: string; share: MonitoringShareView } | null>;
  error: string | null;
  extend: (
    shareIds: string[],
    secs: number,
  ) => Promise<MonitoringShareView[] | null>;
  loadedAt: number | null;
  loading: boolean;
  /** What an edit would change. Changes nothing. */
  previewEdit: (
    shareId: string,
    request: UpdateMonitoringShareRequest,
  ) => Promise<UpdateMonitoringShareResponse | null>;
  /** Which servers would come and go. Changes nothing. */
  previewServers: (
    shareIds: string[],
  ) => Promise<BulkUpdateMonitoringShareTargetsResponse | null>;
  readLink: (shareId: string) => Promise<string | null>;
  refresh: () => Promise<ReadResult>;
  revoke: (shareIds: string[]) => Promise<MonitoringShareView[] | null>;
  shares: MonitoringShareView[];
};

/**
 * Pages shared with people outside, and the only place that changes them.
 * Every method answers null when somebody else has signed in meanwhile.
 */
export function useSharedPages(): SharedPagesData {
  const { apiToken } = useConsole().dashboard;
  // Newer than any list that does not know them yet.
  const revisions = useRef(new Map<string, MonitoringShareRevisionView>());
  const [reconciling, setReconciling] = useState(false);
  const [refreshRequired, setRefreshRequired] = useState(false);
  const {
    claim,
    error,
    forSession,
    loadedAt,
    loading,
    refresh: readList,
    rows: shares,
    setRows,
  } = useOwnedList<MonitoringShareView>({
    accept: (loaded) => {
      const listed = mergeShares([], loaded);
      for (const share of listed) {
        const revision = revisions.current.get(share.id);
        if (revision && supersedes(share, revision)) {
          revisions.current.delete(share.id);
        }
      }
      return withRevisions(listed, revisions.current.values());
    },
    onSession: () => {
      revisions.current.clear();
      setReconciling(false);
      setRefreshRequired(false);
    },
    read: async (session, wanted) => {
      const records: MonitoringShareView[] = [];
      for (let offset = 0; wanted(); offset += PAGE_SIZE) {
        const page = await apiGet<MonitoringShareView[]>(
          `${PATH}?limit=${PAGE_SIZE}&offset=${offset}`,
          session,
        );
        records.push(...page);
        if (page.length < PAGE_SIZE) break;
      }
      return records;
    },
  });

  const refresh = useCallback(async () => {
    const result = await readList();
    if (result.accepted) setRefreshRequired(false);
    return result;
  }, [readList]);
  useSteadyRefresh(() => (reconciling ? undefined : refresh()), REFRESH_MS);

  /** The answer to a change is shown at once and not taken back by a list. */
  function show(
    change: (current: MonitoringShareView[]) => MonitoringShareView[],
  ) {
    const readAgain = claim();
    setRows(change);
    if (readAgain) void readList();
  }

  return {
    applyEdit: async (shareId, request, previewHash) => {
      const response = await forSession(
        apiPut<UpdateMonitoringShareResponse>(
          `${PATH}/${encodeURIComponent(shareId)}`,
          apiToken,
          {
            ...request,
            confirmed: true,
            preview_hash: previewHash,
          } satisfies UpdateMonitoringShareRequest,
        ),
      );
      if (!response) return null;
      if (!response.applied || !response.share) {
        throw new Error(
          "The control plane did not confirm the change. Refresh the list and look at the page again.",
        );
      }
      const { share } = response;
      show((current) => mergeShares(current, [share]));
      return share;
    },
    applyServers: async (shareIds, previewHash) => {
      const response = await forSession(
        apiPost<BulkUpdateMonitoringShareTargetsResponse>(
          `${PATH}/update-targets`,
          apiToken,
          {
            confirmed: true,
            preview_hash: previewHash,
            share_ids: shareIds,
          } satisfies BulkUpdateMonitoringShareTargetsRequest,
        ),
      );
      if (!response) return null;
      if (!response.applied || !coversShares(response.revisions, shareIds)) {
        throw new Error(
          "The control plane did not confirm the change for every page. Refresh the list and look at them again.",
        );
      }
      claim();
      for (const revision of response.revisions) {
        revisions.current.set(revision.share_id, revision);
      }
      setRows((current) => withRevisions(current, response.revisions));
      // Edits compare revisions, so they wait until the list is certain.
      setRefreshRequired(false);
      setReconciling(true);
      const { accepted } = await readList({ quiet: true });
      setReconciling(false);
      if (!accepted) setRefreshRequired(true);
      return { refreshed: accepted };
    },
    blockedReason: reconciling
      ? "The list is being read again"
      : refreshRequired
        ? "The list could not be read again after the last change. Refresh it first"
        : null,
    create: async (request) => {
      const response = await forSession(
        apiPost<CreateMonitoringShareResponse>(PATH, apiToken, request),
      );
      if (!response) return null;
      const share = {
        ...response.share,
        target_update_available: false,
        target_update_evidence_available: true,
      };
      show((current) => mergeShares(current, [share]));
      return {
        link: shareLink(response.fragment_path, window.location.href),
        share,
      };
    },
    error,
    extend: async (shareIds, secs) => {
      const response = await forSession(
        apiPost<MonitoringSharesMutationResponse>(`${PATH}/extend`, apiToken, {
          extend_by_secs: secs,
          share_ids: shareIds,
        } satisfies ExtendMonitoringSharesRequest),
      );
      if (!response) return null;
      show((current) =>
        mergeShares(current, keepShareChecks(response.shares, current)),
      );
      return response.shares;
    },
    loadedAt,
    loading,
    previewEdit: (shareId, request) =>
      forSession(
        apiPut<UpdateMonitoringShareResponse>(
          `${PATH}/${encodeURIComponent(shareId)}`,
          apiToken,
          request,
        ),
      ),
    previewServers: (shareIds) =>
      forSession(
        apiPost<BulkUpdateMonitoringShareTargetsResponse>(
          `${PATH}/update-targets`,
          apiToken,
          {
            share_ids: shareIds,
          } satisfies BulkUpdateMonitoringShareTargetsRequest,
        ),
      ),
    readLink: async (shareId) => {
      const response = await forSession(
        apiGet<MonitoringShareUrlResponse>(
          `${PATH}/${encodeURIComponent(shareId)}/url`,
          apiToken,
        ),
      );
      return (
        response && shareLink(response.fragment_path, window.location.href)
      );
    },
    refresh,
    revoke: async (shareIds) => {
      const response = await forSession(
        apiPost<MonitoringSharesMutationResponse>(`${PATH}/revoke`, apiToken, {
          share_ids: shareIds,
        } satisfies RevokeMonitoringSharesRequest),
      );
      if (!response) return null;
      show((current) => mergeShares(current, response.shares));
      return response.shares;
    },
    shares,
  };
}
