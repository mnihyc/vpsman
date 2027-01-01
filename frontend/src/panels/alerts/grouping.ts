import { useState } from "react";
import type { ConsoleDataGridGroup } from "../../components/ConsoleDataGrid";
import type { FleetAlertRecord } from "../../types";
import { alertRule } from "./alertSummary";

export type AlertGrouping = "none" | "rule" | "server";

export const GROUP_OPTIONS: Array<{ label: string; value: AlertGrouping }> = [
  { label: "None", value: "none" },
  { label: "Rule", value: "rule" },
  { label: "Server", value: "server" },
];

const STORAGE_KEY = "vpsman.alerts.groupBy";

/** The same for current and past alerts, and remembered in this browser. */
export function useGrouping(): [
  AlertGrouping,
  (grouping: AlertGrouping) => void,
] {
  const [grouping, setGrouping] = useState<AlertGrouping>(() => {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === "rule" || stored === "server" ? stored : "none";
  });
  return [
    grouping,
    (next) => {
      localStorage.setItem(STORAGE_KEY, next);
      setGrouping(next);
    },
  ];
}

/** Groups in the order of their most important alert. Rows come sorted. */
export function alertGrouping(
  grouping: AlertGrouping,
  rows: readonly FleetAlertRecord[],
  serverName: (id: string) => string,
): ((alert: FleetAlertRecord) => ConsoleDataGridGroup | null) | undefined {
  if (grouping === "none") return undefined;
  const groups = new Map<string, ConsoleDataGridGroup>();
  const idOf = (alert: FleetAlertRecord) => {
    if (grouping === "server") return alert.client_id ?? "";
    const rule = alertRule(alert);
    return rule ? rule.ruleId || rule.ruleName : "";
  };
  for (const alert of rows) {
    const id = idOf(alert);
    if (groups.has(id)) continue;
    groups.set(id, {
      id,
      label: !id
        ? grouping === "server"
          ? "Without a server"
          : "Rule not known"
        : grouping === "server"
          ? serverName(id)
          : (alertRule(alert)?.ruleName ?? id),
      order: groups.size,
    });
  }
  return (alert) => groups.get(idOf(alert)) ?? null;
}
