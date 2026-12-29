import {
  buildPrivilegeAssertion,
  canonicalDbPrivilegeIntent,
  textPayloadHashHex,
  type PrivilegeAssertion,
  type PrivilegeMaterial,
} from "../../privilege";
import { awaitsApproval } from "../../tunnelRouting";
import type {
  NetworkOspfUpdatePlanRecord,
  UpdateTunnelPlanOspfCostRequest,
} from "../../types";

/**
 * Approving a routing cost. The operator approves one exact suggestion: both
 * costs, both update commands and what the servers reported at that moment.
 */
export function approvalBlockedReason(
  update: NetworkOspfUpdatePlanRecord,
): string | null {
  const costs = [
    update.left_recommended_ospf_cost,
    update.right_recommended_ospf_cost,
  ];
  if (
    !costs.every(
      (cost) => Number.isInteger(cost) && cost >= 1 && cost <= 65_535,
    )
  ) {
    return "The suggested cost has not arrived for both ends yet";
  }
  if (
    !update.left_adapter_definition_hash ||
    !update.right_adapter_definition_hash
  ) {
    return "Both servers need a command that sets the cost";
  }
  if (
    update.left_ospf_status !== "verified" ||
    update.right_ospf_status !== "verified"
  ) {
    return "Check the current cost on both servers first";
  }
  return awaitsApproval(update) ? null : "Nothing waits for approval";
}

/** Exactly what is on screen, so nothing newer can slip into the approval. */
export function approvalRequest(
  update: NetworkOspfUpdatePlanRecord,
): UpdateTunnelPlanOspfCostRequest {
  const blocked = approvalBlockedReason(update);
  if (
    blocked ||
    !update.left_adapter_definition_hash ||
    !update.right_adapter_definition_hash
  ) {
    throw new Error(blocked ?? "Nothing waits for approval");
  }
  return {
    confirmed: true,
    left_adapter_definition_hash: update.left_adapter_definition_hash,
    left_current_ospf_cost: update.left_current_ospf_cost,
    left_desired_ospf_cost: update.left_recommended_ospf_cost,
    plan_revision: update.plan_revision,
    recommendation_id: update.recommendation_id,
    right_adapter_definition_hash: update.right_adapter_definition_hash,
    right_current_ospf_cost: update.right_current_ospf_cost,
    right_desired_ospf_cost: update.right_recommended_ospf_cost,
  };
}

/** The server builds the same text and compares its hash. Order matters. */
function approvalPayload(
  planId: string,
  request: UpdateTunnelPlanOspfCostRequest,
): string {
  return [
    "v4",
    planId,
    request.plan_revision,
    request.recommendation_id.trim(),
    request.left_current_ospf_cost ?? "none",
    request.right_current_ospf_cost ?? "none",
    request.left_desired_ospf_cost,
    request.right_desired_ospf_cost,
    request.left_adapter_definition_hash,
    request.right_adapter_definition_hash,
  ].join("|");
}

export async function signApproval(
  update: Pick<
    NetworkOspfUpdatePlanRecord,
    "left_client_id" | "plan_id" | "right_client_id"
  >,
  request: UpdateTunnelPlanOspfCostRequest,
  privilegeMaterial: PrivilegeMaterial,
): Promise<PrivilegeAssertion> {
  const payloadHash = await textPayloadHashHex(
    approvalPayload(update.plan_id, request),
  );
  return buildPrivilegeAssertion({
    intent: canonicalDbPrivilegeIntent({
      action: "network.ospf_cost.apply",
      confirmed: true,
      payloadHash,
      resolvedTargets: [update.left_client_id, update.right_client_id],
      target: `tunnel_plan:${update.plan_id}`,
    }),
    privilegeMaterial,
  });
}
