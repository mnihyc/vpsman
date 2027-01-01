import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AuthSession } from "../authSession";
import { apiPost, ApiResponseError } from "../api";
import type {
  ConsoleDataGridRemote,
  ConsoleDataGridRemoteRequest,
} from "../components/ConsoleDataGrid";
import { useConsole } from "../console/ConsoleContext";
import { SEARCH_TYPING_DELAY_MS } from "../constants";
import { errorText } from "../errorText";
import { jobSearchCompletion, type JobSearchField } from "../jobHistorySearch";
import { useListPage } from "../listMemory";
import { composeJobQuery } from "../panels/jobs/jobQuery";
import { useSteadyRefresh } from "./useSteadyRefresh";

type Page<T, Summary> = {
  rows: T[];
  total: number;
  fields: JobSearchField[];
  summary?: Summary | null;
};

/** Optional memory for one response, only for the same query, account
 * and grants. Reopening a list still revalidates it. */
export type EvidenceCache<T, S> = WeakMap<
  AuthSession,
  { key: string; value: Page<T, S>; revision?: number }
>;

type Options<T, S> = {
  last?: EvidenceCache<T, S>;
  /** An explicit server detail owns its scope, even outside the list's filter. */
  clientId?: string;
  /** Team session history is account-based, independent of server selection. */
  accountHistory?: boolean;
  enabled?: boolean;
  /** A direct detail needs a single record even when no grid is mounted. */
  initialRequest?: ConsoleDataGridRemoteRequest;
  /** Use a faster cadence for visible work in progress. */
  refreshEvery?: (rows: T[]) => number;
  /** Reread the displayed page after a mutation or a live update. */
  revision?: number;
  /** A sibling live projection has changed or was manually refreshed. */
  source?: unknown;
  queryText?: (text: string) => string;
};

const NO_HINTS = new Map();

/** Filter and sort before taking a page. A late answer from another account,
 * tab, filter or server selection cannot replace the requested records. */
export function useEvidenceSearch<T, Summary = never>(
  endpoint: string,
  help: string,
  condition: string | null = null,
  options: Options<T, Summary> = {},
) {
  const { dashboard, scope } = useConsole();
  const { apiToken, documentVisible, operator } = dashboard;
  const [request, setRequest] = useState<ConsoleDataGridRemoteRequest | null>(
    options.initialRequest ?? null,
  );
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    value: Page<T, Summary>;
  } | null>(null);
  const [failure, setFailure] = useState<{
    key: string;
    reason: string;
    invalid: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const refresh = useCallback(() => setRevision((n) => n + 1), []);

  const members = options.clientId
    ? [options.clientId]
    : !options.accountHistory && scope.active
      ? scope.agents.map((agent) => agent.id).sort()
      : undefined;
  const scopeKey = JSON.stringify([
    operator?.id,
    operator?.role,
    operator?.scopes,
    members,
    condition,
  ]);
  const [page, setPage] = useListPage(
    // A single record beside the list is not a page of it.
    options.initialRequest ? `${endpoint} ${condition}` : endpoint,
    request && JSON.stringify([scopeKey, request]),
  );
  const body =
    options.enabled !== false &&
    request &&
    JSON.stringify({
      q: composeJobQuery(options.queryText?.(request.query) ?? request.query, [
        condition,
      ]),
      sort: request.sorting,
      limit: request.pageSize,
      offset: page * request.pageSize,
      client_ids: members,
    });
  const key = JSON.stringify([endpoint, scopeKey, apiToken?.epoch, body]);
  const requested = useRef<string | null>(null);
  const onRequest = useCallback((next: ConsoleDataGridRemoteRequest) => {
    const signature = JSON.stringify(next);
    if (requested.current === signature) return;
    requested.current = signature;
    setRequest(next);
  }, []);
  useEffect(() => {
    if (!body || !apiToken || !documentVisible) return;
    const controller = new AbortController();
    setLoading(true);
    const timer = window.setTimeout(
      async () => {
        try {
          const value = await apiPost<Page<T, Summary>>(
            endpoint,
            apiToken,
            JSON.parse(body),
            controller.signal,
          );
          if (controller.signal.aborted) return;
          if (!value.rows.length && page > 0) {
            // Retention may have removed the page the operator was viewing.
            setPage(0);
            return;
          }
          options.last?.set(apiToken, {
            key,
            value,
            revision: options.revision,
          });
          setResult({ key, value });
          setFailure(null);
        } catch (error) {
          if (!controller.signal.aborted) {
            if (
              error instanceof ApiResponseError &&
              [401, 403].includes(error.status)
            ) {
              options.last?.delete(apiToken);
              setResult(null);
            }
            setFailure({
              key,
              reason:
                error instanceof ApiResponseError
                  ? (error.detail ?? error.message)
                  : errorText(error),
              invalid:
                error instanceof ApiResponseError &&
                error.code === "invalid_evidence_search",
            });
          }
        } finally {
          if (!controller.signal.aborted) setLoading(false);
        }
      },
      request?.query ? SEARCH_TYPING_DELAY_MS : 0,
    );
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    apiToken,
    endpoint,
    body,
    key,
    page,
    setPage,
    revision,
    options.revision,
    options.source,
    options.last,
    documentVisible,
    request?.query,
  ]);

  const previous = apiToken && options.last?.get(apiToken);
  const shown =
    result?.key === key
      ? result.value
      : previous?.key === key && previous.revision === options.revision
        ? previous.value
        : null;
  // Historical records change slowly. Refresh an open, visible list once per minute.
  useSteadyRefresh(
    refresh,
    options.refreshEvery?.(shown?.rows ?? []) ?? 60_000,
  );
  const error = failure?.key === key ? failure : null;
  const fields = result?.value.fields;
  const remote = useMemo<ConsoleDataGridRemote>(
    () => ({
      completionProvider: (value, caret) =>
        jobSearchCompletion(value, caret, fields ?? [], NO_HINTS),
      onCompletionLookup: () => undefined,
      error: error?.reason ?? null,
      queryError: error?.invalid ? error.reason : null,
      hasNextPage:
        !!shown && !!request && (page + 1) * request.pageSize < shown.total,
      loading: loading || (!shown && !error),
      help,
      onRequest,
      onPageChange: setPage,
      pageIndex: page,
      total: shown?.total ?? 0,
    }),
    [error, fields, help, loading, onRequest, page, request, setPage, shown],
  );
  return {
    rows: shown?.rows ?? [],
    available: shown !== null,
    summary: shown?.summary ?? null,
    remote,
    refresh,
  };
}
