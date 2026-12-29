import { selectorExpressionForClientIds } from "../../searchExpression";
import type {
  FleetAlertPolicyRecord,
  VpsRuleChangePreview,
  VpsRulesBulkUnsetRequest,
  VpsRulesBulkUpsertRequest,
  VpsRulesDryRunRequest,
  VpsRulesDryRunResponse,
  VpsRuleValueRecord,
} from "../../types";
import {
  isVpsRuleKey,
  normalizeVpsRuleValue,
  tryNormalizeVpsRuleValue,
  VPS_RULE_KEYS,
  vpsRuleDefinition,
  type VpsRuleKey,
} from "../../vpsRules";

/**
 * Traffic and billing facts of a server: price, quota, reset day and which
 * interfaces count. The control plane keeps them; servers never receive them.
 */
export type ServerFacts = Partial<Record<VpsRuleKey, VpsRuleValueRecord>>;

/** The form's sections, in the order people think about a plan. */
export const FACT_GROUPS: ReadonlyArray<{
  keys: readonly VpsRuleKey[];
  title: string;
}> = [
  {
    keys: [
      "product.name",
      "billing.price",
      "billing.cycle",
      "network.port_speed",
    ],
    title: "Plan",
  },
  {
    keys: ["traffic.quota.total", "traffic.reset_day", "traffic.selectors"],
    title: "Traffic",
  },
  {
    keys: [
      "traffic.quota.rx",
      "traffic.quota.tx",
      "network.interfaces",
      "network.rate.interfaces",
    ],
    title: "Rarely needed",
  },
];

export function factLabel(key: string): string {
  return vpsRuleDefinition(key)?.label ?? key;
}

export function factsByServer(
  rows: readonly VpsRuleValueRecord[],
): ReadonlyMap<string, ServerFacts> {
  const servers = new Map<string, ServerFacts>();
  for (const row of rows) {
    if (!isVpsRuleKey(row.key)) continue;
    const facts = servers.get(row.client_id) ?? {};
    facts[row.key] = row;
    servers.set(row.client_id, facts);
  }
  return servers;
}

/* Edits ------------------------------------------------------------------------- */

export type FactEdit = { kind: "clear" } | { kind: "set"; text: string };

/** Only what is to be changed. A key that is not listed stays as it is. */
export type FactEdits = Partial<Record<VpsRuleKey, FactEdit>>;

/** One server: every field is shown, so an emptied field means "clear it". */
export function editsForServer(
  facts: ServerFacts,
  fields: Partial<Record<VpsRuleKey, string>>,
): FactEdits {
  const edits: FactEdits = {};
  for (const key of VPS_RULE_KEYS) {
    const text = fields[key];
    if (text === undefined) continue;
    const saved = facts[key]?.value_raw;
    if (!text.trim()) {
      if (saved !== undefined) edits[key] = { kind: "clear" };
      continue;
    }
    if (
      saved === undefined ||
      normalizeVpsRuleValue(key, text) !== normalizeVpsRuleValue(key, saved)
    ) {
      edits[key] = { kind: "set", text };
    }
  }
  return edits;
}

/** What the API is asked to do. Clearing and setting are separate requests. */
export type FactChange = {
  clear: VpsRuleKey[];
  set: Record<string, string>;
};

export function factChange(
  edits: FactEdits,
):
  | { change: FactChange; problems: null }
  | { change: null; problems: Partial<Record<VpsRuleKey, string>> } {
  const change: FactChange = { clear: [], set: {} };
  const problems: Partial<Record<VpsRuleKey, string>> = {};
  for (const key of VPS_RULE_KEYS) {
    const edit = edits[key];
    if (!edit) continue;
    if (edit.kind === "clear") {
      change.clear.push(key);
      continue;
    }
    const value = tryNormalizeVpsRuleValue(key, edit.text);
    if (value === null) problems[key] = factFormatHint(key, edit.text);
    else change.set[key] = value;
  }
  return Object.keys(problems).length > 0
    ? { change: null, problems }
    : { change, problems: null };
}

export function factChangeIsEmpty(change: FactChange): boolean {
  return change.clear.length === 0 && Object.keys(change.set).length === 0;
}

const QUOTA_HINT = "Enter a number above 0, for example 4 or 1.5.";
const INTERFACES_HINT =
  "Choose 1 to 16 interfaces. A name has no spaces, commas or colons.";

const FORMAT_HINTS: Record<VpsRuleKey, string> = {
  "billing.cycle": "Enter a day that this month has, from 1 to 31.",
  "billing.price": "Enter an amount such as 29.90.",
  "network.interfaces": `${INTERFACES_HINT} It may end with *.`,
  "network.port_speed":
    "Enter a number above 0 with at most three decimals, for example 1.5.",
  "network.rate.interfaces": INTERFACES_HINT,
  "product.name": "Enter a name of at most 160 bytes.",
  "traffic.quota.rx": QUOTA_HINT,
  "traffic.quota.total": QUOTA_HINT,
  "traffic.quota.tx": QUOTA_HINT,
  "traffic.reset_day": "Enter a day from 1 to 31.",
  "traffic.selectors": INTERFACES_HINT,
};

/** What "Set to" begins with: something complete where nothing must be typed. */
export function firstFactText(key: VpsRuleKey): string {
  return key === "traffic.selectors" || key.endsWith("interfaces") ? "*" : "";
}

function factFormatHint(key: VpsRuleKey, text: string): string {
  return text.trim() ? FORMAT_HINTS[key] : "Enter a value, or choose Clear.";
}

/* Review and save --------------------------------------------------------------------- */

export type FactApi = {
  dryRun: (request: VpsRulesDryRunRequest) => Promise<VpsRulesDryRunResponse>;
  unset: (request: VpsRulesBulkUnsetRequest) => Promise<VpsRulesDryRunResponse>;
  upsert: (
    request: VpsRulesBulkUpsertRequest,
  ) => Promise<VpsRulesDryRunResponse>;
};

export type FactReviewRow = {
  after: string | null;
  before: string | null;
  clientId: string;
  key: string;
  name: string;
  /** Why the control plane refuses this value. Empty when it is fine. */
  problems: string[];
};

export type FactReview = {
  change: FactChange;
  clearPreview: VpsRulesDryRunResponse | null;
  expression: string;
  matchedServers: number;
  /** Values that really change, and values that cannot be saved. */
  rows: FactReviewRow[];
  setPreview: VpsRulesDryRunResponse | null;
  /** Values that already are what was entered. */
  unchanged: number;
};

export async function reviewFactChange(
  api: FactApi,
  expression: string,
  change: FactChange,
): Promise<FactReview> {
  const clearPreview =
    change.clear.length > 0
      ? await api.dryRun({
          keys: change.clear,
          operation: "unset",
          selector_expression: expression,
          values: {},
        })
      : null;
  const setPreview =
    Object.keys(change.set).length > 0
      ? await api.dryRun({
          keys: [],
          operation: "upsert",
          selector_expression: expression,
          values: change.set,
        })
      : null;
  const clearsRenewal = change.clear.includes("billing.cycle");
  const all = [
    ...(clearPreview?.changes ?? []).map((row) => reviewRow(row, false)),
    // The renewal day is cleared first, so it cannot clash with the new price.
    ...(setPreview?.changes ?? []).map((row) => reviewRow(row, clearsRenewal)),
  ];
  const rows = all.filter((row) => row.problems.length > 0 || rowChanges(row));
  return {
    change,
    clearPreview,
    expression,
    matchedServers: Math.max(
      clearPreview?.matched_vps_count ?? 0,
      setPreview?.matched_vps_count ?? 0,
    ),
    rows,
    setPreview,
    unchanged: all.length - rows.length,
  };
}

export function reviewProblems(review: FactReview): FactReviewRow[] {
  return review.rows.filter((row) => row.problems.length > 0);
}

export function reviewChanges(review: FactReview): FactReviewRow[] {
  return review.rows.filter((row) => row.problems.length === 0);
}

function reviewRow(
  row: VpsRuleChangePreview,
  ignoreRenewalClash: boolean,
): FactReviewRow {
  const codes = (
    row.validation_errors.length > 0
      ? row.validation_errors
      : row.validation === "ok"
        ? []
        : [row.validation]
  ).filter((code) => !(ignoreRenewalClash && RENEWAL_CLASHES[code]));
  return {
    after: row.after,
    before: row.before,
    clientId: row.client_id,
    // A clash is told where it can be ended, not where it was caused.
    key: RENEWAL_CLASHES[codes[0]]?.at ?? row.key,
    name: row.display_name || row.client_id,
    problems: codes.map(factProblem),
  };
}

function rowChanges(row: FactReviewRow): boolean {
  return (
    normalizeVpsRuleValue(row.key, row.before) !==
    normalizeVpsRuleValue(row.key, row.after)
  );
}

/** Raised when the cleared values were saved but the new ones were not. */
export class FactsPartlySavedError extends Error {
  constructor(reason: string) {
    super(
      `The cleared values are saved, the new values are not. ${reason}`,
    );
    this.name = "FactsPartlySavedError";
  }
}

/**
 * Saves exactly what was reviewed. The control plane compares the preview
 * hash, so a value or a server that changed meanwhile stops the save.
 */
export async function saveFactChange(
  api: FactApi,
  review: FactReview,
): Promise<number> {
  const { change, clearPreview, expression, setPreview } = review;
  let saved = 0;
  if (clearPreview) {
    await api.unset({
      confirmed: true,
      keys: change.clear,
      preview_hash: clearPreview.preview_hash,
      selector_expression: expression,
    });
    saved += clearPreview.changed_row_count;
  }
  if (!setPreview) return saved;
  if (!clearPreview) {
    await api.upsert({
      confirmed: true,
      preview_hash: setPreview.preview_hash,
      selector_expression: expression,
      values: change.set,
    });
    return saved + setPreview.changed_row_count;
  }
  // Clearing changed the values the first preview was made from, and may
  // change which servers an expression finds. Preview again for the same
  // servers and go on only if the outcome is the one that was reviewed.
  try {
    const servers = selectorExpressionForClientIds(
      setPreview.changes.map((row) => row.client_id),
    );
    const fresh = await api.dryRun({
      keys: [],
      operation: "upsert",
      selector_expression: servers,
      values: change.set,
    });
    if (!sameOutcome(setPreview, fresh)) {
      throw new Error("Something changed meanwhile. Check the values again.");
    }
    await api.upsert({
      confirmed: true,
      preview_hash: fresh.preview_hash,
      selector_expression: servers,
      values: change.set,
    });
    return saved + fresh.changed_row_count;
  } catch (error) {
    throw new FactsPartlySavedError(
      error instanceof Error ? error.message : "Try again.",
    );
  }
}

function sameOutcome(
  reviewed: VpsRulesDryRunResponse,
  fresh: VpsRulesDryRunResponse,
): boolean {
  const outcome = (preview: VpsRulesDryRunResponse) =>
    preview.changes
      .map((row) => JSON.stringify([row.client_id, row.key, row.before, row.after]))
      .sort()
      .join("\n");
  return fresh.invalid_row_count === 0 && outcome(reviewed) === outcome(fresh);
}

export type FactChangeGroup = {
  after: string | null;
  before: string | null;
  key: string;
  servers: FactReviewRow[];
};

/** "Traffic quota: 3TB to 4TB" once, with the servers it applies to. */
export function groupFactRows(
  rows: readonly FactReviewRow[],
): FactChangeGroup[] {
  const groups = new Map<string, FactChangeGroup>();
  for (const row of rows) {
    const id = JSON.stringify([row.key, row.before, row.after]);
    const group = groups.get(id);
    if (group) group.servers.push(row);
    else {
      groups.set(id, {
        after: row.after,
        before: row.before,
        key: row.key,
        servers: [row],
      });
    }
  }
  return [...groups.values()].sort(
    (left, right) =>
      VPS_RULE_KEYS.indexOf(left.key as VpsRuleKey) -
        VPS_RULE_KEYS.indexOf(right.key as VpsRuleKey) ||
      right.servers.length - left.servers.length,
  );
}

/** Refused because price and renewal day do not go together. */
const RENEWAL_CLASHES: Record<
  string,
  { at: VpsRuleKey; text: string } | undefined
> = {
  billing_cycle_disabled_price_invalid: {
    at: "billing.cycle",
    text: "A hidden price has no renewal day. Clear it.",
  },
  billing_cycle_requires_price: {
    at: "billing.price",
    text: "Set a price, or clear the renewal day.",
  },
  billing_long_cycle_requires_month_day: {
    at: "billing.cycle",
    text: "The price is for longer than a month. Choose the month too.",
  },
  billing_month_cycle_requires_day: {
    at: "billing.cycle",
    text: "The price is per month. Choose Every month.",
  },
};

function factProblem(code: string): string {
  const known = RENEWAL_CLASHES[code];
  if (known) return known.text;
  const words = code.replace(/_/g, " ");
  return `${words[0]?.toUpperCase() ?? ""}${words.slice(1)}.`;
}

/* Where facts are used -------------------------------------------------------------------- */

export type AlertRuleUse = {
  enabled: boolean;
  policyId: string;
  ruleId: string;
  ruleName: string;
};

/** Alert rules whose conditions read one of these values. */
export function alertRulesUsing(
  policies: readonly FleetAlertPolicyRecord[],
  keys: readonly string[],
): AlertRuleUse[] {
  return policies
    .flatMap((policy) =>
      policy.rules
        .filter((rule) =>
          [rule.trigger_condition_expression, rule.resolve_condition_expression]
            .filter((expression): expression is string => Boolean(expression))
            .some((expression) => keys.some((key) => expression.includes(key))),
        )
        .map((rule) => ({
          enabled: policy.enabled && rule.enabled,
          policyId: policy.id,
          ruleId: rule.id,
          ruleName: rule.name || policy.name,
        })),
    )
    .sort((left, right) => left.ruleName.localeCompare(right.ruleName));
}
