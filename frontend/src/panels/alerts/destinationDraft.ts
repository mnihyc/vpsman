import type {
  FleetAlertNotificationChannelRecord,
  FleetAlertNotificationChannelRequest,
} from "../../types";
import {
  addressProblem,
  intervalProblem,
  labelProblem,
  tooLong,
} from "./webhookDraft";

/** A destination for manual sends while someone edits it. */
export type DestinationDraft = {
  address: string;
  categories: string[];
  enabled: boolean;
  id: string | null;
  name: string;
  notes: string;
  /** Seconds before the same alert may be sent to it again. */
  repeatAfter: number | null;
  scope: DestinationScope;
  /** What each kind of scope names, also while another one is chosen. */
  scopeValues: Record<NamedScope, string>;
  severity: string;
  states: string[];
};

export type DestinationScope = NamedScope | "global";
type NamedScope = "client" | "provider" | "tag";

const NO_SCOPE_VALUES = { client: "", provider: "", tag: "" };

export const NEW_DESTINATION: DestinationDraft = {
  address: "",
  categories: [],
  enabled: true,
  id: null,
  name: "",
  notes: "",
  repeatAfter: 300,
  scope: "global",
  scopeValues: NO_SCOPE_VALUES,
  severity: "critical",
  states: [],
};

export function draftFromDestination(
  destination: FleetAlertNotificationChannelRecord,
): DestinationDraft {
  const scope = destination.scope_kind as DestinationScope;
  return {
    address: destination.target,
    categories: [...destination.categories],
    enabled: destination.enabled,
    id: destination.id,
    name: destination.name,
    notes: destination.notes ?? "",
    repeatAfter: destination.cooldown_secs,
    scope,
    scopeValues:
      scope === "global"
        ? NO_SCOPE_VALUES
        : { ...NO_SCOPE_VALUES, [scope]: destination.scope_value ?? "" },
    severity: destination.min_severity,
    states: [...destination.operator_states],
  };
}

export function destinationRequest(
  draft: DestinationDraft,
): FleetAlertNotificationChannelRequest {
  return {
    id: draft.id ?? undefined,
    name: draft.name.trim(),
    scope_kind: draft.scope,
    scope_value:
      draft.scope === "global" ? null : draft.scopeValues[draft.scope].trim(),
    min_severity: draft.severity,
    categories: draft.categories,
    operator_states: draft.states,
    // The only kind there is.
    delivery_kind: "webhook",
    target: draft.address.trim(),
    cooldown_secs: draft.repeatAfter,
    enabled: draft.enabled,
    notes: draft.notes.trim() || null,
    confirmed: true,
  };
}

export type DestinationProblems = Partial<
  Record<"address" | "name" | "notes" | "repeatAfter" | "scopeValue", string>
>;

export function destinationProblems(
  draft: DestinationDraft,
  otherNames: ReadonlySet<string>,
): DestinationProblems {
  const problems: DestinationProblems = {};
  const put = (field: keyof DestinationProblems, problem: string | null) => {
    if (problem) problems[field] = problem;
  };
  put("name", labelProblem(draft.name, otherNames));
  put("address", addressProblem(draft.address));
  if (draft.scope !== "global" && !draft.scopeValues[draft.scope].trim()) {
    put("scopeValue", SCOPE_MISSING[draft.scope]);
  }
  put(
    "repeatAfter",
    draft.repeatAfter === null
      ? "Enter a time up to 30 days"
      : intervalProblem(draft.repeatAfter),
  );
  put("notes", tooLong(draft.notes.trim(), 1_024));
  return problems;
}

const SCOPE_MISSING: Record<NamedScope, string> = {
  client: "Choose a server",
  provider: "Choose a provider",
  tag: "Choose a tag",
};
