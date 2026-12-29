import { useCallback, useEffect, useMemo, useState } from "react";
import { useConsole } from "../console/ConsoleContext";
import { errorText } from "../errorText";
import {
  agentsMatchingExpression,
  parseSearchExpression,
  vpsRuleSearchUnavailable,
} from "../searchExpression";
import { searchProblem } from "../searchProblem";
import type { AgentView } from "../types";
import { useVpsRuleSearchContext } from "../vpsRuleSearchContext";

/** Wait for a short pause in typing instead of asking on every keystroke. */
const TYPING_DELAY_MS = 300;

export type ServerResolution = {
  /** Why there is no answer: a mistake in the expression or a failed request. */
  error: string | null;
  retry: () => void;
  /**
   * The servers the expression stands for. While `checking` this is the
   * browser's own reading of it; the control plane's answer replaces it.
   */
  servers: AgentView[];
  state: "checking" | "failed" | "invalid" | "none" | "ready";
};

/**
 * Asks the control plane which servers an expression stands for. For display
 * only: a review resolves again before anything is signed.
 */
export function useServerResolution(expression: string): ServerResolution {
  const { agents, dashboard } = useConsole();
  const resolve = dashboard.resolveJobTargets;
  const rules = useVpsRuleSearchContext();
  const trimmed = expression.trim();
  const parseError = useMemo(
    () =>
      trimmed ? searchProblem(parseSearchExpression(trimmed).error) : null,
    [trimmed],
  );
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{
    error: string | null;
    selection: string;
    servers: AgentView[];
  } | null>(null);
  const local = useMemo(
    () =>
      !trimmed || parseError || vpsRuleSearchUnavailable(trimmed, rules)
        ? []
        : agentsMatchingExpression(agents, trimmed, rules),
    [agents, parseError, rules, trimmed],
  );
  // A rename, tag edit, health change or new rule can move a server
  // into or out of a selector without changing the fleet size. A heartbeat
  // that changes no membership should not trigger another network read.
  const membership = vpsRuleSearchUnavailable(trimmed, rules) ? agents : local;
  const selection = JSON.stringify([
    dashboard.apiToken?.epoch,
    trimmed,
    membership.map((server) => server.id).sort(),
    attempt,
  ]);

  useEffect(() => {
    if (!trimmed || parseError) {
      setAnswer(null);
      return undefined;
    }
    let current = true;
    const timer = window.setTimeout(() => {
      resolve({ selector_expression: trimmed })
        .then((response) => {
          if (!current) return;
          setAnswer({
            error: null,
            selection,
            servers: response.targets,
          });
        })
        .catch((error: unknown) => {
          if (!current) return;
          setAnswer({
            error: errorText(error),
            selection,
            servers: [],
          });
        });
    }, TYPING_DELAY_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [parseError, resolve, selection, trimmed]);

  const live = useMemo(
    () => new Map(agents.map((agent) => [agent.id, agent])),
    [agents],
  );
  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  if (!trimmed) return { error: null, retry, servers: [], state: "none" };
  if (parseError) {
    return { error: parseError, retry, servers: [], state: "invalid" };
  }
  if (!answer || answer.selection !== selection) {
    return { error: null, retry, servers: local, state: "checking" };
  }
  if (answer.error) {
    return { error: answer.error, retry, servers: local, state: "failed" };
  }
  return {
    error: null,
    retry,
    // Who is in the answer is settled; whether they are online keeps changing.
    servers: answer.servers.map((server) => live.get(server.id) ?? server),
    state: "ready",
  };
}
