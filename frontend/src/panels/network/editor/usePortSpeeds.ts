import { useEffect, useMemo, useState } from "react";
import { apiGet } from "../../../api";
import { useConsole } from "../../../console/ConsoleContext";
import type { VpsRuleValueRecord } from "../../../types";
import {
  portSpeedFromRule,
  tunnelBandwidthSuggestion,
  type PortSpeedResolution,
  type TunnelBandwidthSuggestion,
} from "../tunnelPrefill";

const NOTHING_CHOSEN: PortSpeedResolution = {
  selectionKey: "",
  speeds: {},
  status: "ready",
};

/** The port speeds noted for the chosen servers, as a bandwidth to plan with. */
export function useBandwidthSuggestion(
  leftClientId: string,
  rightClientId: string,
  enabled: boolean,
): TunnelBandwidthSuggestion {
  const { apiToken } = useConsole().dashboard;
  const clientIds = useMemo(
    () => [...new Set([leftClientId, rightClientId].filter(Boolean))],
    [leftClientId, rightClientId],
  );
  const selectionKey = clientIds.join("\0");
  const [resolution, setResolution] =
    useState<PortSpeedResolution>(NOTHING_CHOSEN);

  useEffect(() => {
    if (!enabled) return undefined;
    if (clientIds.length === 0) {
      setResolution(NOTHING_CHOSEN);
      return undefined;
    }
    let current = true;
    const settle = (
      status: PortSpeedResolution["status"],
      speeds: PortSpeedResolution["speeds"] = {},
    ) => {
      if (current) setResolution({ selectionKey, speeds, status });
    };
    settle("loading");
    void Promise.all(
      clientIds.map(async (clientId) => {
        const rows = await apiGet<VpsRuleValueRecord[]>(
          `/api/v1/vps-rules?limit=10&client_id=${encodeURIComponent(clientId)}&key=network.port_speed`,
          apiToken,
        );
        const rules = rows.filter(
          (row) =>
            row.client_id === clientId && row.key === "network.port_speed",
        );
        if (rules.length > 1) throw new Error("More than one port speed");
        return [
          clientId,
          rules.length === 0 ? null : portSpeedFromRule(rules[0]),
        ] as const;
      }),
    ).then(
      (entries) => settle("ready", Object.fromEntries(entries)),
      // Without a suggestion the person types the bandwidth.
      () => settle("error"),
    );
    return () => {
      current = false;
    };
  }, [apiToken, clientIds, enabled, selectionKey]);

  return useMemo(
    () => tunnelBandwidthSuggestion(clientIds, selectionKey, resolution),
    [clientIds, resolution, selectionKey],
  );
}
