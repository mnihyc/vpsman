import { useEffect, useMemo, useRef, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { exactServerExpression } from "../../serverChoice";
import type { VpsRuleValueRecord } from "../../types";
import { toast } from "../../ui/display";
import { focusFirstMistake } from "../../ui/firstMistake";
import {
  tryNormalizeVpsRuleValue,
  VPS_RULE_KEYS,
  type VpsRuleKey,
} from "../../vpsRules";
import { configErrorText, isStaleReview } from "./configErrors";
import {
  editsForServer,
  factChange,
  factChangeIsEmpty,
  factsByServer,
  FactsPartlySavedError,
  reviewChanges,
  reviewFactChange,
  reviewProblems,
  saveFactChange,
  type FactApi,
  type FactEdits,
  type ServerFacts,
} from "./trafficFacts";

type Fields = Partial<Record<VpsRuleKey, string>>;

export function useFactApi(): FactApi {
  const { dashboard } = useConsole();
  const { bulkUnsetVpsRules, bulkUpsertVpsRules, dryRunVpsRules } = dashboard;
  return useMemo(
    () => ({
      dryRun: dryRunVpsRules,
      unset: bulkUnsetVpsRules,
      upsert: bulkUpsertVpsRules,
    }),
    [bulkUnsetVpsRules, bulkUpsertVpsRules, dryRunVpsRules],
  );
}

/**
 * Traffic and billing facts of one server. Every field is shown, so saving
 * needs no extra review: the control plane checks the values first, and the
 * save stops when it knows other values than the ones on screen.
 */
export function useServerFacts(clientId: string) {
  const { dashboard } = useConsole();
  const { name } = useServers();
  const api = useFactApi();
  const { loadEffectiveVpsRules, vpsRuleEvidenceAvailable, vpsRuleValues } =
    dashboard;
  const shared = useMemo(
    () => factsOf(vpsRuleValues, clientId),
    [clientId, vpsRuleValues],
  );
  /** Read for this server alone, which is newer than what all pages share. */
  const [own, setOwn] = useState<ServerFacts | null>(null);
  const saved = own ?? shared;
  /** Once known they stay so, or a failed refresh would take the form away. */
  const [knew, setKnew] = useState(false);
  const known = knew || own !== null || vpsRuleEvidenceAvailable;
  if (known && !knew) setKnew(true);
  /** Only fields somebody typed in; all others follow what is saved. */
  const [typed, setTyped] = useState<Fields>({});
  const [errors, setErrors] = useState<Partial<Record<VpsRuleKey, string>>>({});
  const [error, setError] = useState<string | null>(null);
  /** Where the fields stand, to go to the one that is wrong. */
  const place = useRef<HTMLDivElement>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [version, setVersion] = useState(0);
  const generation = useRef(0);

  useEffect(() => {
    let current = true;
    setLoading(true);
    loadEffectiveVpsRules(clientId)
      .then((rows) => {
        if (!current) return;
        setOwn(factsOf(rows, clientId));
        setLoadError(null);
      })
      .catch((failure) => {
        if (current) setLoadError(configErrorText(failure));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [clientId, loadEffectiveVpsRules, version]);

  const fields = useMemo<Record<VpsRuleKey, string>>(
    () =>
      Object.fromEntries(
        VPS_RULE_KEYS.map((key) => [
          key,
          typed[key] ?? saved[key]?.value_raw ?? "",
        ]),
      ) as Record<VpsRuleKey, string>,
    [saved, typed],
  );
  const edits = useMemo(() => editsForServer(saved, typed), [saved, typed]);
  const edited = Object.keys(edits) as VpsRuleKey[];

  function type(key: VpsRuleKey, text: string) {
    generation.current += 1;
    setTyped((current) => ({ ...current, [key]: text }));
    setErrors(({ [key]: _gone, ...rest }) => rest);
    setError(null);
  }

  /** Writes a complete value the usual way once the field is left. */
  function tidy(key: VpsRuleKey) {
    setTyped((current) => {
      const text = current[key];
      const tidied =
        text === undefined ? null : tryNormalizeVpsRuleValue(key, text);
      return tidied === null ? current : { ...current, [key]: tidied };
    });
  }

  function discard() {
    generation.current += 1;
    setTyped({});
    setErrors({});
    setError(null);
  }

  function refuse(problems: Partial<Record<VpsRuleKey, string>>): false {
    setErrors(problems);
    focusFirstMistake(place.current);
    return false;
  }

  async function save(): Promise<boolean> {
    const result = factChange(edits);
    if (result.problems) return refuse(result.problems);
    if (factChangeIsEmpty(result.change)) return true;
    const current = ++generation.current;
    setSaving(true);
    setErrors({});
    setError(null);
    try {
      const review = await reviewFactChange(
        api,
        exactServerExpression([clientId]),
        result.change,
      );
      if (current !== generation.current) return false;
      const refused = reviewProblems(review);
      if (refused.length > 0) {
        return refuse(
          Object.fromEntries(
            refused.map((row) => [row.key, row.problems.join(" ")]),
          ),
        );
      }
      const moved = reviewChanges(review).some(
        (row) =>
          row.before !== (saved[row.key as VpsRuleKey]?.value_raw ?? null),
      );
      if (moved) {
        setVersion((value) => value + 1);
        throw new Error(
          "Somebody else changed these values meanwhile. The current ones are shown now. Check them and save again.",
        );
      }
      await saveFactChange(api, review);
      setOwn(savedAfter(saved, clientId, edits, result.change.set));
      setTyped({});
      setVersion((value) => value + 1);
      toast({ title: `Traffic & billing of ${name(clientId)} saved` });
      return true;
    } catch (failure) {
      setError(configErrorText(failure));
      if (isStaleReview(failure) || failure instanceof FactsPartlySavedError) {
        setVersion((value) => value + 1);
      }
      return false;
    } finally {
      setSaving(false);
    }
  }

  return {
    changed: edited.length > 0,
    discard,
    edited,
    error,
    errors,
    fields,
    loadError,
    /** False until somebody can tell a missing value from an unknown one. */
    known,
    loading: loading && !known,
    place,
    reload: () => setVersion((value) => value + 1),
    save,
    saved,
    saving,
    tidy,
    type,
  };
}

export type ServerFactsForm = ReturnType<typeof useServerFacts>;

function factsOf(
  rows: readonly VpsRuleValueRecord[],
  clientId: string,
): ServerFacts {
  return factsByServer(rows).get(clientId) ?? {};
}

/** What is saved now, until the control plane has been asked again. */
function savedAfter(
  saved: ServerFacts,
  clientId: string,
  edits: FactEdits,
  set: Record<string, string>,
): ServerFacts {
  const next: ServerFacts = { ...saved };
  for (const key of VPS_RULE_KEYS) {
    if (edits[key]?.kind === "clear") delete next[key];
    else if (set[key] !== undefined) {
      next[key] = {
        client_id: clientId,
        key,
        parsed_display: set[key],
        source_id: null,
        source_kind: "operator",
        state: "ok",
        updated_at: new Date().toISOString(),
        updated_by: null,
        validation_errors: [],
        value_json: null,
        value_raw: set[key],
      };
    }
  }
  return next;
}
