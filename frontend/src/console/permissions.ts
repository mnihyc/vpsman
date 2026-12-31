import type { OperatorView } from "../types";

export type Permissions = {
  admin: boolean;
  /** Create and change alert-triggered schedules. */
  manageAlertSchedules: boolean;
  /** Acknowledge, mute, resolve alerts and change rules. */
  manageAlerts: boolean;
  readAlerts: boolean;
  readNotifications: boolean;
  manageNotifications: boolean;
  /** Create and change backup plans, which are schedules too. */
  manageBackupPlans: boolean;
  /** Upload, recover and clean up stored backups, save restores. */
  manageBackups: boolean;
  /** Change agent settings, presets, templates, traffic and billing. */
  manageConfiguration: boolean;
  /** Register agent releases. */
  manageReleases: boolean;
  readReleases: boolean;
  /** Create and change tunnels, port forwarding and adapters. */
  manageNetwork: boolean;
  /** Create, change, pause and delete schedules. */
  manageSchedules: boolean;
  /** Backups and the plans that make them. */
  readBackups: boolean;
  /** Output, approvals and delivery order. Fleet readers can still inspect target status. */
  readJobDetails: boolean;
  readSchedules: boolean;
  readTemplates: boolean;
  manageTemplates: boolean;
  /** Run commands and other jobs on servers. */
  runJobs: boolean;
};

/**
 * Mirrors what the API enforces, so people are told why something is not
 * available instead of getting a rejected request.
 */
export function permissionsOf(operator: OperatorView | null): Permissions {
  const scopes = new Set(operator?.scopes ?? []);
  const may = (...needed: string[]) =>
    scopes.has("*") || needed.every((scope) => scopes.has(scope));
  const operates = operator?.role === "operator" || operator?.role === "admin";
  return {
    admin: operator?.role === "admin",
    manageAlertSchedules:
      operates &&
      may("fleet:read", "backups:read", "jobs:write", "schedules:write"),
    readAlerts: may("fleet:read", "backups:read"),
    readNotifications: may("integrations:read"),
    manageNotifications:
      operates && may("integrations:read", "integrations:write"),
    manageAlerts:
      operates && may("fleet:read", "backups:read", "integrations:write"),
    manageBackupPlans: operates && may("backups:write", "schedules:write"),
    manageBackups: operates && may("backups:write"),
    manageConfiguration: operates && may("config:write"),
    manageReleases: operates && may("config:write"),
    readReleases: may("config:read"),
    manageNetwork: operates && may("network:write"),
    readBackups: may("backups:read"),
    manageSchedules: operates && may("schedules:write"),
    readJobDetails: may("jobs:read"),
    readSchedules: may("schedules:read"),
    readTemplates: may("templates:read"),
    manageTemplates: operates && may("templates:write"),
    runJobs: operates && may("jobs:write"),
  };
}
