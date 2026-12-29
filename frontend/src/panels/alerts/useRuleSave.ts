import { useEffect, useRef, useState } from "react";
import { ApiResponseError } from "../../api";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import type {
  FleetAlertPolicyRecord,
  PolicyDryRunRequest,
  PolicyDryRunResponse,
} from "../../types";
import { toast } from "../../ui/display";
import {
  previewProblems,
  previewRequest,
  saveRequest,
  type RuleDraft,
} from "./ruleDraft";
import {
  checksThatEnd,
  comingAlerts,
  ruleImpact,
  type ComingAlerts,
  type RuleImpact,
} from "./ruleImpact";
import { useAlertCoverage } from "./useCurrentAlerts";

/** A rule as the control plane checked it, and what saving it would set off. */
export type CheckedRule = {
  coming: ComingAlerts;
  impact: RuleImpact | null;
  /** Frozen: this is what will be saved, whatever is typed afterwards. */
  request: PolicyDryRunRequest;
  response: PolicyDryRunResponse;
};

export function asksBefore({ coming, impact }: CheckedRule): boolean {
  return (
    coming.count > 0 || !!impact?.incomplete || (impact?.ends.length ?? 0) > 0
  );
}

export type RuleSaveStep =
  | "asking"
  | "checking"
  | "idle"
  | "preparing"
  | "saving";

const NONE: ReadonlyMap<number, string> = new Map();

/**
 * Checks a rule with the control plane and saves exactly what was checked. An
 * edit throws the check away; a check that comes back later is ignored.
 */
export function useRuleSave({
  base,
  onSaved,
}: {
  base: FleetAlertPolicyRecord | null;
  onSaved: (rule: FleetAlertPolicyRecord) => void;
}) {
  const { dashboard } = useConsole();
  const { byId } = useServers();
  const { alerts, complete } = useAlertCoverage();
  const generation = useRef(0);
  const saving = useRef(false);
  const [step, setStep] = useState<RuleSaveStep>("idle");
  const [checked, setChecked] = useState<CheckedRule | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [problems, setProblems] = useState(NONE);
  useEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );

  async function check(
    request: PolicyDryRunRequest,
  ): Promise<CheckedRule | null> {
    const mine = ++generation.current;
    setChecked(null);
    setProblems(NONE);
    try {
      const response = await dashboard.dryRunFleetAlertPolicy(request);
      if (mine !== generation.current) return null;
      const found = previewProblems(request, response);
      if (found.size > 0) {
        setProblems(found);
        setStep("idle");
        return null;
      }
      const ending = base && checksThatEnd(base, request);
      const next: CheckedRule = {
        coming: comingAlerts(base, request, response),
        impact: base &&
          ending && {
            incomplete: !complete && ending.size > 0,
            ...ruleImpact({
              alerts,
              checkIds: ending,
              reason:
                base.enabled && request.enabled === false
                  ? "policy_disabled"
                  : base.selector_expression !== request.selector_expression
                    ? "policy_scope_changed"
                    : "policy_changed",
              rule: base,
              schedules: dashboard.schedules,
              servers: byId,
              webhooks: dashboard.webhookRules,
            }),
          },
        request,
        response,
      };
      setChecked(next);
      return next;
    } catch (failure) {
      if (mine !== generation.current) return null;
      setError(failure);
      setStep("idle");
      return null;
    }
  }

  async function commit({ request, response }: CheckedRule) {
    if (saving.current) return;
    saving.current = true;
    const asked = step === "asking";
    setError(null);
    setStep("saving");
    try {
      const saved = await dashboard.upsertFleetAlertPolicy(
        saveRequest(request, response.preview_hash),
      );
      toast({ title: base ? "Rule saved" : "Rule created" });
      onSaved(saved);
    } catch (failure) {
      setError(failure);
      if (serversChanged(failure)) {
        // The numbers in the question are outdated, so it has to be asked anew.
        setStep("checking");
        if (await check(request)) setStep("idle");
      } else {
        setStep(asked ? "asking" : "idle");
      }
    } finally {
      saving.current = false;
    }
  }

  return {
    /** Forgets what was checked; every edit calls this. */
    cancel() {
      if (saving.current) return;
      generation.current += 1;
      setChecked(null);
      setError(null);
      setProblems(NONE);
      setStep("idle");
    },
    checked,
    /** Shows what the rule would do now, without saving it. */
    async checkNow(draft: RuleDraft) {
      if (saving.current) return;
      setError(null);
      setStep("checking");
      if (await check(previewRequest(draft))) setStep("idle");
    },
    /** Confirms the open question. */
    confirm() {
      if (checked) void commit(checked);
    },
    error,
    problems,
    /** Checks, asks when something would end or start, and saves. */
    async save(draft: RuleDraft) {
      if (saving.current || step !== "idle") return;
      setError(null);
      setStep("preparing");
      const next = await check(previewRequest(draft));
      if (!next) return;
      if (asksBefore(next)) setStep("asking");
      else await commit(next);
    },
    /** Leaves the question without saving. */
    stay() {
      setStep("idle");
    },
    step,
  };
}

function serversChanged(error: unknown): boolean {
  return (
    error instanceof ApiResponseError &&
    error.code === "fleet_alert_policy_preview_hash_mismatch"
  );
}
