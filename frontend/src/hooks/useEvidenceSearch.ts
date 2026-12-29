import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiPost, ApiResponseError } from "../api";
import type {
  ConsoleDataGridRemote,
  ConsoleDataGridRemoteRequest,
} from "../components/ConsoleDataGrid";
import { useConsole } from "../console/ConsoleContext";
import { errorText } from "../errorText";
import { jobSearchCompletion, type JobSearchField } from "../jobHistorySearch";
import { composeJobQuery } from "../panels/jobs/jobQuery";
import { useSteadyRefresh } from "./useSteadyRefresh";

type Page<T> = { rows: T[]; total: number; fields: JobSearchField[] };

const NO_HINTS = new Map();
const SEARCH_DELAY_MS = 200; // Same keyboard debounce as the job search.

/** Filter and sort before taking a page. A late answer from another account,
 * tab, filter or server selection cannot replace the requested records. */
export function useEvidenceSearch<T>(
  endpoint: string,
  help: string,
  condition: string | null = null,
) {
  const { dashboard, scope } = useConsole();
  const { apiToken, documentVisible, operator } = dashboard;
  const [request, setRequest] = useState<ConsoleDataGridRemoteRequest | null>(
    null,
  );
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ key: string; value: Page<T> } | null>(
    null,
  );
  const [failure, setFailure] = useState<{
    key: string;
    reason: string;
    invalid: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const refresh = useCallback(() => setRevision((n) => n + 1), []);
  // Historical records change slowly. Refresh an open, visible list once per minute.
  useSteadyRefresh(refresh, 60_000);

  const members = scope.active
    ? scope.agents.map((agent) => agent.id).sort()
    : undefined;
  const scopeKey = JSON.stringify([
    operator?.id,
    operator?.role,
    operator?.scopes,
    members,
    condition,
  ]);
  useEffect(() => setPage(0), [scopeKey]);
  const body =
    request &&
    JSON.stringify({
      q: composeJobQuery(request.query, [condition]),
      sort: request.sorting,
      limit: request.pageSize,
      offset: page * request.pageSize,
      client_ids: members,
    });
  const key = JSON.stringify([scopeKey, apiToken?.epoch, body]);
  const requested = useRef<string | null>(null);
  const onRequest = useCallback((next: ConsoleDataGridRemoteRequest) => {
    const signature = JSON.stringify(next);
    if (requested.current === signature) return;
    requested.current = signature;
    setRequest(next);
    setPage(0);
  }, []);
  useEffect(() => {
    if (!body || !apiToken || !documentVisible) return;
    const controller = new AbortController();
    setLoading(true);
    const timer = window.setTimeout(
      async () => {
        try {
          const value = await apiPost<Page<T>>(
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
          setResult({ key, value });
          setFailure(null);
        } catch (error) {
          if (!controller.signal.aborted)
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
        } finally {
          if (!controller.signal.aborted) setLoading(false);
        }
      },
      request?.query ? SEARCH_DELAY_MS : 0,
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
    revision,
    documentVisible,
    request?.query,
  ]);

  const shown = result?.key === key ? result.value : null;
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
    [error, fields, help, loading, onRequest, page, request, shown],
  );
  return { rows: shown?.rows ?? [], remote, refresh };
}
