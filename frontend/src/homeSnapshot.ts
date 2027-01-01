import type {
  AgentView,
  BackupRequestRecord,
  FleetAlertRecord,
  FleetSummary,
  JobHistoryRecord,
  MonitoringCardView,
  OperatorView,
  ScheduleRecord,
  SystemDashboardRecord,
  TelemetryNetworkRateRecord,
  TelemetryRollupRecord,
} from "./types";

/**
 * What Home shows of all servers. The rest of the answer is left out: the
 * other areas read their own lists, and Monitoring its own charts.
 */
export const HOME_SNAPSHOT_PATH =
  "/api/v1/home/snapshot?include_system_history=false&omit=audit,backup_artifacts,dashboard_overview,file_transfers,terminal_sessions";

export type SnapshotSource<T> = {
  data: T | null;
  error: string | null;
};

export type HomeSnapshotRecord = {
  generated_at: string;
  operator: OperatorView;
  summary: SnapshotSource<FleetSummary>;
  agents: SnapshotSource<AgentView[]>;
  telemetry_rollups: SnapshotSource<TelemetryRollupRecord[]>;
  telemetry_network_rates: SnapshotSource<TelemetryNetworkRateRecord[]>;
  fleet_alerts: SnapshotSource<FleetAlertRecord[]>;
  monitoring_cards: SnapshotSource<MonitoringCardView[]>;
  jobs: SnapshotSource<JobHistoryRecord[]>;
  backups: SnapshotSource<BackupRequestRecord[]>;
  schedules: SnapshotSource<ScheduleRecord[]>;
  system_dashboard: SnapshotSource<SystemDashboardRecord>;
};

export function unavailableSnapshotSource<T>(error: string): SnapshotSource<T> {
  return { data: null, error };
}

export function snapshotSourceAvailable<T>(
  source: SnapshotSource<T>,
): source is { data: T; error: null } {
  return source.data !== null && source.error === null;
}

export function snapshotSourceError(
  label: string,
  source: SnapshotSource<unknown>,
): string | null {
  return snapshotSourceAvailable(source)
    ? null
    : `${label}: ${source.error ?? "snapshot source unavailable"}`;
}
