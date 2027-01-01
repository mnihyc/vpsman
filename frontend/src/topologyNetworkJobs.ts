import type {
  JobOperation,
  TunnelEndpointSide,
  TunnelPlan,
} from "./types";

export type NetworkSpeedDirection = "left_to_right" | "right_to_left";

/** The server at one end of the tunnel, which is asked to do it. */
function serverAt(plan: TunnelPlan, side: TunnelEndpointSide): string {
  return side === "left" ? plan.left_client_id : plan.right_client_id;
}

export function buildNetworkStatusOperation(
  planId: string,
  plan: TunnelPlan,
  side: TunnelEndpointSide,
): { clientId: string; operation: JobOperation } {
  return {
    clientId: serverAt(plan, side),
    operation: { type: "network_status", plan_id: planId, plan, side },
  };
}

export function buildNetworkProbeOperation(
  planId: string,
  plan: TunnelPlan,
  side: TunnelEndpointSide,
  count: number,
  intervalMs: number,
): { clientId: string; operation: JobOperation } {
  return {
    clientId: serverAt(plan, side),
    operation: {
      type: "network_probe",
      plan_id: planId,
      plan,
      side,
      count,
      interval_ms: intervalMs,
    },
  };
}

export function buildNetworkSpeedTestOperation(
  planId: string,
  plan: TunnelPlan,
  direction: NetworkSpeedDirection,
  durationSecs: number,
  maxBytes: number,
  rateLimitKbps: number,
  port: number,
  connectTimeoutMs: number,
): { clientId: string; operation: JobOperation } {
  const serverSide = networkSpeedServerSide(direction);
  return {
    clientId: serverAt(plan, serverSide),
    operation: {
      type: "network_speed_test",
      plan_id: planId,
      plan,
      server_side: serverSide,
      duration_secs: durationSecs,
      max_bytes: maxBytes,
      rate_limit_kbps: rateLimitKbps,
      port,
      connect_timeout_ms: connectTimeoutMs,
    },
  };
}

export function networkSpeedServerSide(
  direction: NetworkSpeedDirection,
): TunnelEndpointSide {
  return direction === "left_to_right" ? "right" : "left";
}
