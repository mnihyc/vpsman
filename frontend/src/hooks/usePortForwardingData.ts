import type { AuthSession } from "../authSession";
import { useCallback, useRef, useState } from "react";
import {
  apiGet,
  apiPost,
  apiPut,
  isApiUnauthorized,
  LatestReadConsumer,
} from "../api";
import { errorText } from "../errorText";
import type {
  CreatePortForwardRuleRequest,
  PortForwardBulkAction,
  PortForwardBulkResponse,
  PortForwardMutationRequest,
  PortForwardMutationResponse,
  PortForwardMode,
  PortForwardRuleListItem,
  ResolveHostnameResponse,
  UpdatePortForwardRuleRequest,
} from "../types";

const SIGN_IN_AGAIN = "Sign in again.";
const SUPERSEDED = "A newer refresh replaced this one.";

export function usePortForwardingData(
  apiToken: AuthSession | null,
  onUnauthorized: () => void,
  onAuditChanged: () => Promise<void>,
  onAdapterBindingsChanged: () => Promise<void>,
) {
  const [portForwardRules, setPortForwardRules] = useState<
    PortForwardRuleListItem[]
  >([]);
  const [portForwardError, setPortForwardError] = useState<string | null>(null);
  /** When the rules last arrived. Null until they have loaded once. */
  const [portForwardLoadedAt, setPortForwardLoadedAt] = useState<number | null>(
    null,
  );
  const [portForwardLoading, setPortForwardLoading] = useState(false);
  const portForwardLoadGeneration = useRef(0);
  const portForwardLoadConsumer = useRef(
    new LatestReadConsumer<string | null>(),
  );
  const currentApiToken = useRef(apiToken);
  currentApiToken.current = apiToken;

  const loadPortForwardRules = useCallback(
    (signal?: AbortSignal): Promise<string | null> => {
      if (currentApiToken.current !== apiToken) {
        return Promise.resolve(
          "You signed in again before the rules could load.",
        );
      }
      const generation = portForwardLoadGeneration.current + 1;
      portForwardLoadGeneration.current = generation;
      setPortForwardLoading(true);
      setPortForwardError(null);
      return portForwardLoadConsumer.current.enqueue(async () => {
        try {
          const records = await apiGet<PortForwardRuleListItem[]>(
            "/api/v1/port-forward-rules",
            apiToken,
            signal,
          );
          if (
            signal?.aborted ||
            portForwardLoadGeneration.current !== generation ||
            currentApiToken.current !== apiToken
          ) {
            return SUPERSEDED;
          }
          setPortForwardRules(records);
          setPortForwardLoadedAt(Date.now());
          return null;
        } catch (error) {
          if (
            signal?.aborted ||
            portForwardLoadGeneration.current !== generation ||
            currentApiToken.current !== apiToken
          ) {
            return SUPERSEDED;
          }
          if (isApiUnauthorized(error)) {
            onUnauthorized();
            setPortForwardRules([]);
            setPortForwardLoadedAt(null);
            setPortForwardError(SIGN_IN_AGAIN);
            return SIGN_IN_AGAIN;
          }
          const message = errorText(error);
          setPortForwardError(message);
          return message;
        } finally {
          if (
            portForwardLoadGeneration.current === generation &&
            currentApiToken.current === apiToken
          ) {
            setPortForwardLoading(false);
          }
        }
      });
    },
    [apiToken, onUnauthorized],
  );

  const refreshAfterMutation = useCallback(async () => {
    await Promise.allSettled([loadPortForwardRules(), onAuditChanged(), onAdapterBindingsChanged()]);
  }, [loadPortForwardRules, onAuditChanged, onAdapterBindingsChanged]);

  const createPortForwardRule = useCallback(
    async (request: CreatePortForwardRuleRequest) => {
      const response = await apiPost<PortForwardMutationResponse>(
        "/api/v1/port-forward-rules",
        apiToken,
        request,
      );
      if (currentApiToken.current !== apiToken) {
        return response;
      }
      await refreshAfterMutation();
      return response;
    },
    [apiToken, refreshAfterMutation],
  );

  const updatePortForwardRule = useCallback(
    async (ruleId: string, request: UpdatePortForwardRuleRequest) => {
      const response = await apiPut<PortForwardMutationResponse>(
        `/api/v1/port-forward-rules/${encodeURIComponent(ruleId)}`,
        apiToken,
        request,
      );
      if (currentApiToken.current !== apiToken) {
        return response;
      }
      await refreshAfterMutation();
      return response;
    },
    [apiToken, refreshAfterMutation],
  );

  const mutatePortForwardRule = useCallback(
    async (
      ruleId: string,
      operation: "enable" | "disable" | "delete" | "forget" | "reapply",
      request: PortForwardMutationRequest,
    ) => {
      const response = await apiPost<PortForwardMutationResponse>(
        `/api/v1/port-forward-rules/${encodeURIComponent(ruleId)}/${operation}`,
        apiToken,
        request,
      );
      if (currentApiToken.current !== apiToken) {
        return response;
      }
      await refreshAfterMutation();
      return response;
    },
    [apiToken, refreshAfterMutation],
  );

  const bulkMutatePortForwardRules = useCallback(
    async (
      action: PortForwardBulkAction,
      items: Array<{ id: string; expected_revision: number }>,
      reason?: string,
    ) => {
      const response = await apiPost<PortForwardBulkResponse>(
        "/api/v1/port-forward-rules/bulk",
        apiToken,
        { action, confirmed: true, items, reason: reason || null },
      );
      if (currentApiToken.current !== apiToken) {
        return response;
      }
      await refreshAfterMutation();
      return response;
    },
    [apiToken, refreshAfterMutation],
  );

  const resolvePortForwardHostname = useCallback(
    (hostname: string, mode: PortForwardMode = "dnat") =>
      apiPost<ResolveHostnameResponse>(
        "/api/v1/network/resolve-hostname",
        apiToken,
        { hostname, mode },
      ),
    [apiToken],
  );

  const clearPortForwarding = useCallback(() => {
    portForwardLoadGeneration.current += 1;
    portForwardLoadConsumer.current.discardPending(null);
    currentApiToken.current = null;
    setPortForwardRules([]);
    setPortForwardError(null);
    setPortForwardLoadedAt(null);
    setPortForwardLoading(false);
  }, []);

  return {
    bulkMutatePortForwardRules,
    clearPortForwarding,
    createPortForwardRule,
    loadPortForwardRules,
    mutatePortForwardRule,
    portForwardError,
    portForwardLoadedAt,
    portForwardLoading,
    portForwardRules,
    resolvePortForwardHostname,
    updatePortForwardRule,
  };
}
