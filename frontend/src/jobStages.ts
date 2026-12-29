import { targetIsFinal, type StateLook } from "./jobLabels";
import type { JobRolloutSummary } from "./jobHistorySearch";
import type { JobRolloutRecord } from "./types";

/** One step of a job that runs in stages, the first server being step one. */
export type JobStage = {
  clientIds: string[];
  done: number;
  /** Did not succeed, skipped servers included, as the control plane counts. */
  failed: number;
  index: number;
  label: string;
  state: "current" | "done" | "next";
};

export function jobStages(rollout: JobRolloutRecord): JobStage[] {
  const finished = rollout.status === "completed";
  return Array.from({ length: rollout.total_batches }, (_, index) => {
    const targets = rollout.targets.filter(
      (target) => target.batch_index === index,
    );
    return {
      clientIds: targets.map((target) => target.client_id),
      done: targets.filter(({ status }) => targetIsFinal(status)).length,
      failed: targets.filter(
        ({ status }) => targetIsFinal(status) && status !== "completed",
      ).length,
      index,
      label:
        index > 0
          ? `Stage ${index}`
          : rollout.canary_client_ids.length === 1
            ? "First server"
            : `First ${rollout.canary_client_ids.length} servers`,
      state:
        finished || index < rollout.current_batch
          ? "done"
          : index === rollout.current_batch
            ? "current"
            : "next",
    };
  });
}

/** Failures since the last time somebody looked and continued. */
export function newFailures(rollout: JobRolloutRecord): number {
  const all = rollout.targets.filter(
    ({ status, batch_index }) =>
      batch_index <= rollout.current_batch &&
      targetIsFinal(status) &&
      status !== "completed",
  ).length;
  return Math.max(0, all - rollout.failure_baseline);
}

const PAUSE_REASONS: Record<string, string> = {
  canary_review: "The first server is done. Look at it, then continue.",
  operator_requested: "Paused by an operator.",
};

/** Where the job stands, in one or two short sentences. */
export function stageText(rollout: JobRolloutRecord): string {
  switch (rollout.status) {
    case "completed":
      return "All stages are done.";
    case "aborted":
      return "Stopped. The remaining servers did not get the command.";
    case "paused": {
      if (rollout.pause_reason === "failure_threshold") {
        const failures = newFailures(rollout);
        return `Paused after ${failures} ${failures === 1 ? "failure" : "failures"}. Check them, then continue or stop.`;
      }
      return (
        PAUSE_REASONS[rollout.pause_reason ?? ""] ??
        "Paused. Look at the results, then continue."
      );
    }
    case "running":
      return `Pauses after ${rollout.max_failures + 1} ${rollout.max_failures === 0 ? "failure" : "failures"}.`;
  }
}

export function stagesLook(rollout: Pick<JobRolloutRecord, "status">): StateLook {
  switch (rollout.status) {
    case "aborted":
      return { label: "Stopped", tone: "off" };
    case "completed":
      return { label: "Done", tone: "ok" };
    case "paused":
      return { label: "Waiting for you", tone: "warn" };
    case "running":
      return { active: true, label: "Running", tone: "info" };
  }
}

export function stagesEnded(rollout: JobRolloutRecord): boolean {
  return rollout.status === "completed" || rollout.status === "aborted";
}

/** Which step it is at, for example "stage 2 of 5". */
export function stagePosition(rollout: JobRolloutRecord | JobRolloutSummary): string {
  const numbered = rollout.total_batches - 1;
  if (rollout.current_batch === 0) {
    const count = "canary_count" in rollout ? rollout.canary_count : rollout.canary_client_ids.length;
    return count === 1 ? "first server" : `first ${count} servers`;
  }
  return `stage ${Math.min(rollout.current_batch, numbered)} of ${numbered}`;
}

/** Only queued targets wait for Continue. Dispatched work can already retry. */
export function queuedInCurrentStage(rollout: JobRolloutRecord): number {
  return rollout.targets.filter(
    (target) =>
      target.batch_index === rollout.current_batch &&
      target.status === "queued",
  ).length;
}

/** The server may start now, as far as the stages are concerned. */
export function inCurrentStage(
  rollout: JobRolloutRecord,
  clientId: string,
): boolean {
  return (
    rollout.status === "running" &&
    rollout.targets.some(
      (target) =>
        target.client_id === clientId &&
        target.batch_index <= rollout.current_batch,
    )
  );
}
