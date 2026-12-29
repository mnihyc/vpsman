import type { NetworkOspfUpdatePlanRecord, TunnelPlanRecord } from "./types";
import type { Tone } from "./ui/display";

/**
 * The OSPF cost of a tunnel, in words, and the one thing to do next. Costs,
 * suggestions and states come from the server; nothing is computed here.
 */
export type RoutingState = {
  action: "approve" | "check" | "setup" | null;
  /** Approving is possible, but look at the reason first. */
  caution: string | null;
  detail: string | null;
  label: string;
  tone: Tone;
};

export function routingState(
  plan: TunnelPlanRecord,
  update: NetworkOspfUpdatePlanRecord | undefined,
): RoutingState | null {
  if (!plan.plan.ospf) return null;
  if (!plan.enabled) return state("off", "Off while the tunnel is off");
  if (!update) return state("off", endCostLabel(plan.ospf_status).label);
  const { healthy_probe_streak: good, required_healthy_probe_streak: needed } =
    update.evidence;
  switch (update.status) {
    case "adapter_unavailable":
      return state("warn", "No update command", {
        action: "setup",
        detail: "Neither the server's preset nor this tunnel names a command to read and set the cost.",
      });
    case "needs_adapter_status":
      return state("warn", "Check the current cost first", { action: "check" });
    case "noop":
      return state("ok", "Cost is right");
    case "below_minimum_delta":
      return state("ok", "Small difference, ignored", {
        detail: "The suggested cost differs by less than the minimum change set for this tunnel.",
      });
    case "automatic_waiting_evidence":
      return state("off", `Waiting for good tests, ${good} of ${needed}`);
    case "automatic_ready":
      return state("info", "About to update");
    case "in_progress":
      return state("info", "Updating");
    case "review_required":
      return state("warn", "New cost to approve", { action: "approve" });
    case "review_degraded":
      return state("warn", "New cost to approve", {
        action: "approve",
        caution: "Some recent tests failed. Look at the history before you approve.",
      });
    case "review_planned_baseline":
      return state("warn", "New cost to approve", {
        action: "approve",
        caution: "There are no recent tests. The suggestion uses the values planned for this tunnel.",
      });
    default:
      return state("off", sentence(update.status));
  }
}

function state(
  tone: Tone,
  label: string,
  extra: Partial<Pick<RoutingState, "action" | "caution" | "detail">> = {},
): RoutingState {
  return {
    action: extra.action ?? null,
    caution: extra.caution ?? null,
    detail: extra.detail ?? null,
    label,
    tone,
  };
}

/** Someone has to approve this cost before it changes. */
export function awaitsApproval(update: NetworkOspfUpdatePlanRecord): boolean {
  return (
    update.control_mode === "reviewed" &&
    ["review_required", "review_degraded", "review_planned_baseline"].includes(
      update.status,
    )
  );
}

/** What the server last reported about the cost at one end. */
export function endCostLabel(status: string): { label: string; tone: Tone } {
  switch (status) {
    case "verified":
      return { label: "Confirmed", tone: "ok" };
    case "pending":
      return { label: "Checking", tone: "info" };
    case "unverified":
      return { label: "Not checked yet", tone: "off" };
    case "stale":
      return { label: "Out of date", tone: "warn" };
    case "partial":
      return { label: "Failed at one end", tone: "bad" };
    case "failed":
      return { label: "Check failed", tone: "bad" };
    case "disabled":
      return { label: "Off", tone: "off" };
    default:
      return { label: sentence(status), tone: "off" };
  }
}

/** Both costs as one short text: "14", or "L31/R47" when the ends differ. */
export function costText(
  left: number | null | undefined,
  right: number | null | undefined,
): string {
  if (left != null && left === right) return String(left);
  return `L${left ?? "?"}/R${right ?? "?"}`;
}

export function routingModeLabel(mode: string): string {
  return mode === "automatic" ? "Automatic" : "Ask me first";
}

export function updaterSourceLabel(
  source: NetworkOspfUpdatePlanRecord["left_updater_source"],
): string {
  if (source === "configuration_preset") return "Server preset";
  return source === "plan_override" ? "This tunnel's own adapter" : "Not set";
}

function sentence(code: string): string {
  const text = code.replace(/[_-]+/g, " ").trim();
  return text ? text[0].toUpperCase() + text.slice(1) : "Unknown";
}
