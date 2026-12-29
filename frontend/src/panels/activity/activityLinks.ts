import type { AuditLogRecord } from "../../types";
import type { ActiveView } from "../../types";

export type ActivityLink = {
  item: string;
  label: string;
  subpage: string;
  view: ActiveView;
};

/** Things with a page of their own, by the kind in an entry's target. */
const PAGES: Record<string, Omit<ActivityLink, "item">> = {
  backup_policy: { label: "Open plan", subpage: "policies", view: "Backups" },
  backup_request: { label: "Open backup", subpage: "requests", view: "Backups" },
  configuration_preset: {
    label: "Open preset",
    subpage: "sources",
    view: "Config",
  },
  fleet_alert_policy: {
    label: "Open rule",
    subpage: "alerts",
    view: "Observability",
  },
  monitoring_share: {
    label: "Open shared page",
    subpage: "shared_views",
    view: "Observability",
  },
  network_adapter_definition: {
    label: "Open adapter",
    subpage: "adapters",
    view: "Network",
  },
  operator: { label: "Open account", subpage: "operators", view: "Access" },
  ping_target: {
    label: "Open ping target",
    subpage: "ping_targets",
    view: "Observability",
  },
  port_forward_rule: {
    label: "Open port forwarding",
    subpage: "port_forwards",
    view: "Network",
  },
  schedule: {
    label: "Open schedule",
    subpage: "schedules",
    view: "Automation",
  },
  tunnel_plan: {
    label: "Open tunnel",
    subpage: "tunnel_plans",
    view: "Network",
  },
};

/** The page of the thing an entry is about, unless that thing is gone. */
export function targetLink(audit: AuditLogRecord): ActivityLink | null {
  if (/deleted$/.test(audit.action)) return null;
  const separator = audit.target.indexOf(":");
  if (separator < 1) return null;
  const page = PAGES[audit.target.slice(0, separator)];
  const item = audit.target.slice(separator + 1).trim();
  return page && item && item !== "bulk" ? { ...page, item } : null;
}
