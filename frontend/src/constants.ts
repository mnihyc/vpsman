import type { FleetSummary } from "./types";

export const DEFAULT_MONITORING_REFRESH_INTERVAL_SECS = 15;
export const MONITORING_REFRESH_INTERVAL_MS =
  DEFAULT_MONITORING_REFRESH_INTERVAL_SECS * 1_000;

export const emptySummary: FleetSummary = {
  never: 0,
  offline: 0,
  online: 0,
  suspended: 0,
  revoked: 0,
  running_jobs: 0,
  stale: 0,
  total: 0,
  unknown: 0,
  warnings: 0,
};

export const FLEET_DETAIL_LIMIT = 200;
export const HISTORY_DETAIL_LIMIT = 1_000;

export const ACCESS_TOKEN_STORAGE_KEY = "vpsman.accessToken";
export const REFRESH_TOKEN_STORAGE_KEY = "vpsman.refreshToken";
