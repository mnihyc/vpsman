export const DEFAULT_MAX_JOB_TIMEOUT_SECS = 3600;
export const MAX_CONFIGURABLE_JOB_TIMEOUT_SECS = 7 * 24 * 60 * 60;

export function clampJobMaxTimeoutSecs(value: number): number {
  if (!Number.isFinite(value)) {
    return 1;
  }
  return Math.trunc(
    Math.min(Math.max(value, 1), MAX_CONFIGURABLE_JOB_TIMEOUT_SECS),
  );
}

// One console talks to one installation. Unlock (including a restored grant)
// and fleet and target reads refresh this value. Never infer it from a server's
// local capabilities, which can differ even within one selection.
let installationLimit = MAX_CONFIGURABLE_JOB_TIMEOUT_SECS;

export function observeJobLimit(seconds: number | undefined): void {
  if (seconds !== undefined && Number.isSafeInteger(seconds) && seconds > 0) {
    installationLimit = Math.min(seconds, MAX_CONFIGURABLE_JOB_TIMEOUT_SECS);
  }
}

/** For automatic operations, before freezing their request or signing it. */
export function automaticJobTimeout(
  seconds = DEFAULT_MAX_JOB_TIMEOUT_SECS,
): number {
  return Math.min(clampJobMaxTimeoutSecs(seconds), installationLimit);
}

/** A limit chosen by a person must never be silently shortened. */
export function jobTimeoutProblem(seconds: number | null): string | null {
  if (seconds === null) return null;
  if (!Number.isSafeInteger(seconds) || seconds < 1)
    return "Enter at least one second, or leave it empty";
  if (seconds > MAX_CONFIGURABLE_JOB_TIMEOUT_SECS)
    return "7 days is the longest possible";
  return seconds > installationLimit
    ? `This installation allows at most ${installationLimit} seconds per job`
    : null;
}

export function reviewedJobTimeout(seconds: number | null): number {
  const problem = jobTimeoutProblem(seconds);
  if (problem) throw new Error(problem);
  return seconds ?? automaticJobTimeout();
}
