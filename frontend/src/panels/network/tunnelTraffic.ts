import { useCallback, useMemo } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { serverReach } from "../../runTargets";
import { SAME_MOMENT_MS } from "../../servers/serverMetrics";
import type { TelemetryNetworkRateRecord, TunnelPlanRecord } from "../../types";
import { timestampMillis } from "../../utils";

/** What each of the two servers sends through a tunnel, in Mbps. */
export type TunnelTraffic = [first: number | null, second: number | null];

/**
 * What goes through the tunnels right now, from the speeds of their
 * interfaces. Either server can tell: what one of them sends, the other one
 * receives.
 */
export function useTunnelTraffic(): (
  plan: TunnelPlanRecord,
) => TunnelTraffic | null {
  const { telemetryNetworkRates } = useConsole().dashboard;
  const { byId } = useServers();
  const { reported, speeds } = useMemo(() => {
    const reported = new Map<string, number>();
    const speeds = new Map<string, TelemetryNetworkRateRecord>();
    for (const speed of telemetryNetworkRates) {
      const at = timestampMillis(speed.bucket_start);
      const key = keyOf(speed.client_id, speed.interface);
      const known = speeds.get(key);
      if (!known || at > timestampMillis(known.bucket_start)) {
        speeds.set(key, speed);
      }
      reported.set(
        speed.client_id,
        Math.max(at, reported.get(speed.client_id) ?? 0),
      );
    }
    return { reported, speeds };
  }, [telemetryNetworkRates]);
  return useCallback(
    (plan) => {
      if (!plan.enabled) return null;
      const speedOn = (clientId: string) => {
        const server = byId.get(clientId);
        const speed = speeds.get(keyOf(clientId, plan.plan.interface_name));
        // A server reports the speeds of all its interfaces together. One that
        // is much older than the others belongs to an interface that is gone.
        return server &&
          serverReach(server) === "ready" &&
          speed &&
          (reported.get(clientId) ?? 0) - timestampMillis(speed.bucket_start) <=
            SAME_MOMENT_MS
          ? speed
          : null;
      };
      const left = speedOn(plan.left_client_id);
      const right = speedOn(plan.right_client_id);
      if (!left && !right) return null;
      return [
        inMegabits(left?.tx_bps_avg ?? right?.rx_bps_avg),
        inMegabits(right?.tx_bps_avg ?? left?.rx_bps_avg),
      ];
    },
    [byId, reported, speeds],
  );
}

function keyOf(clientId: string, name: string): string {
  return `${clientId}\u0000${name}`;
}

function inMegabits(bitsPerSecond: number | undefined): number | null {
  return bitsPerSecond === undefined ? null : bitsPerSecond / 1_000_000;
}
