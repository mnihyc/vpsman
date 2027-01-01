import { cleanTerminalText } from "./jobOutput";
import {
  targetIsFinal,
  targetDetail,
  targetStatusLook,
  type StateLook,
} from "./jobLabels";
import type { JobOutputComparisonRecord, JobTargetRecord } from "./types";

/** Servers that ended the same way, for the same reason, with the same output. */
export type ResultGroup = {
  clientIds: string[];
  key: string;
  look: StateLook;
  /**
   * The error they all wrote, or the first line of the output they share once
   * that was compared.
   */
  preview: string | null;
  /** Why, when there is something to explain. */
  reason: string | null;
};

type ComparedOutput = { digest: string; preview: string | null };

/** What needs a person comes first, what went well comes after it. */
const ORDER: Record<StateLook["tone"], number> = {
  bad: 0,
  warn: 1,
  info: 2,
  ok: 3,
  off: 4,
};

export function groupResults(
  targets: readonly JobTargetRecord[],
  isOffline: (clientId: string) => boolean,
  {
    compared,
    errors,
  }: {
    compared?: ReadonlyMap<string, ComparedOutput>;
    /** The error line of servers that failed. */
    errors: ReadonlyMap<string, string>;
  },
): ResultGroup[] {
  const groups = new Map<string, ResultGroup>();
  for (const target of targets) {
    const look = targetStatusLook(target.status, {
      offline: isOffline(target.client_id),
    });
    const reason = targetDetail(target);
    // An error line helps explain a failure, but cannot prove two results
    // are equal. Keep the comparison identity whenever it is available.
    const error = errors.get(target.client_id);
    const output = targetIsFinal(target.status) ? compared?.get(target.client_id) : undefined;
    const key = JSON.stringify([target.status, look.label, target.exit_code, reason, output?.digest ?? error]);
    const group = groups.get(key);
    if (group) {
      group.clientIds.push(target.client_id);
    } else {
      groups.set(key, {
        clientIds: [target.client_id],
        key,
        look,
        preview: error ?? output?.preview ?? null,
        reason,
      });
    }
  }
  return [...groups.values()].sort(
    (left, right) =>
      ORDER[left.look.tone] - ORDER[right.look.tone] ||
      left.look.label.localeCompare(right.look.label) ||
      right.clientIds.length - left.clientIds.length,
  );
}

/**
 * Preserve each distinct result, including structured output with a single
 * member. Previews only describe a result, never determine its identity. JSON
 * is one when a command wrote it. As a report of the agent it only repeats
 * what the reason says in words.
 */
export function comparedOutputs(
  comparison: JobOutputComparisonRecord | null,
  { fromCommand }: { fromCommand: boolean },
): Map<string, ComparedOutput> {
  const compared = new Map<string, ComparedOutput>();
  for (const group of comparison?.groups ?? []) {
    // Large output was compared by its hash; there is no text to show then.
    const hashed = group.output_compare_basis === "binary_metadata";
    const report = !fromCommand && /^\s*[[{]/.test(group.preview);
    const preview = hashed || report ? null : previewLine(group.preview);
    for (const clientId of group.client_ids) {
      compared.set(clientId, { digest: group.output_digest_hex, preview });
    }
  }
  return compared;
}

/** What the API puts there when a server wrote nothing. */
export const NO_OUTPUT = "No retained output";

function previewLine(preview: string): string | null {
  if (preview.trim() === NO_OUTPUT) return null;
  return (
    cleanTerminalText(preview)
      .split("\n")
      .map((line) => line.trim())
      .find(Boolean) ?? null
  );
}

/** Servers that did not get their command yet because they are offline. */
export function waitingForServer(
  targets: readonly JobTargetRecord[],
  isOffline: (clientId: string) => boolean,
): JobTargetRecord[] {
  return targets.filter(
    (target) => target.status === "dispatching" && isOffline(target.client_id),
  );
}

export function allFinal(
  targets: readonly JobTargetRecord[],
  expected: number,
): boolean {
  return (
    targets.length >= expected &&
    targets.every((target) => targetIsFinal(target.status))
  );
}

/**
 * The server whose result people most likely want to read first: one with a
 * problem, else one that is done, else the first.
 */
export function firstToLookAt(groups: readonly ResultGroup[]): string | null {
  const group =
    groups.find(({ look }) => look.tone === "bad" || look.tone === "warn") ??
    groups.find(({ look }) => look.tone === "ok") ??
    groups[0];
  return group?.clientIds[0] ?? null;
}

/** The server has nothing to show yet, not even output so far. */
export function notStarted(target: JobTargetRecord): boolean {
  return target.status === "queued" || target.status === "dispatching";
}

/** Servers on which a job did not succeed and could be tried again. */
export function failedServers(targets: readonly JobTargetRecord[]): string[] {
  return targets
    .filter(
      ({ status }) =>
        targetIsFinal(status) && status !== "completed" && status !== "skipped",
    )
    .map((target) => target.client_id);
}

/** Servers that ran it and can say in their error output why it failed. */
export function mayExplain(targets: readonly JobTargetRecord[]): string[] {
  return targets
    .filter(({ status }) => status === "failed" || status === "agent_timeout")
    .map((target) => target.client_id);
}

/** Without an answer, the command may have run although nothing says so. */
export function mayHaveRun(targets: readonly JobTargetRecord[]): string[] {
  return targets
    .filter(({ status }) =>
      ["agent_lost", "agent_timeout", "control_timeout"].includes(status),
    )
    .map((target) => target.client_id);
}
