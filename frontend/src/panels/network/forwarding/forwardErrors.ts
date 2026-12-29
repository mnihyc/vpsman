import { ApiResponseError } from "../../../api";
import { errorText } from "../../../errorText";
import type { ForwardField } from "./forwardDraft";

type Refusal = { field?: ForwardField; message: string };

/** Refusals of the control plane in words, at the field where they are fixed. */
const REFUSALS: Record<string, Refusal> = {
  hostname_invalid: {
    field: "targetInput",
    message: "This is not a valid name. Look it up again.",
  },
  port_forward_agent_not_found: {
    field: "clientId",
    message: "This server was deleted in the meantime. Choose another one.",
  },
  port_forward_agent_unavailable: {
    field: "clientId",
    message: "This server is suspended or its key was revoked.",
  },
  port_forward_port_claim_conflict: {
    field: "incoming",
    message: "Another rule on this server already takes one of these ports.",
  },
  port_forward_rule_name_conflict: {
    field: "name",
    message: "Another rule on this server already has this name.",
  },
  port_forward_rule_not_found: {
    message: "This rule no longer exists.",
  },
  port_forward_rule_not_removal_pending: {
    message:
      "The server has confirmed the removal in the meantime. There is nothing left to forget.",
  },
  port_forward_rule_snapshot_stale: {
    message:
      "Someone changed this rule in the meantime. Look at it again and repeat what you wanted to do.",
  },
};

export function forwardRefusal(error: unknown): Refusal {
  const known =
    error instanceof ApiResponseError ? REFUSALS[error.code] : undefined;
  return known ?? { message: errorText(error) };
}
