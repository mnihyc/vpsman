import type { FileTransferSessionRecord } from "../../../typesFileTransfer";
import { timestampMillis } from "../../../utils";
import { pathName } from "../files/paths";
import { isMoving, type LocalTransfer } from "./transferManager";

/**
 * One transfer in the list: started by this browser, recorded by the control
 * plane, or both. Records also hold transfers of other people and of earlier
 * visits, but only files that went in parts; a small one is a single job.
 */
export type TransferRow = {
  /** When it began or last moved, in milliseconds. */
  at: number;
  clientId: string;
  /** More than one when a file goes to several servers at once. */
  clientIds: readonly string[];
  direction: "download" | "upload";
  id: string;
  local: LocalTransfer | null;
  name: string;
  path: string;
  record: FileTransferSessionRecord | null;
  sessionId: string;
  sizeBytes: number | null;
};

export function transferRows(
  local: readonly LocalTransfer[],
  records: readonly FileTransferSessionRecord[],
): TransferRow[] {
  const key = (clientId: string, sessionId: string) =>
    `${clientId}:${sessionId}`;
  const known = new Map(
    records.map((record) => [key(record.client_id, record.session_id), record]),
  );
  const own = local.map((transfer): TransferRow => {
    const id = key(transfer.clientId, transfer.id);
    const record = known.get(id) ?? null;
    // Every server has a record of its own; the browser has sent it once.
    for (const clientId of transfer.clientIds) {
      known.delete(key(clientId, transfer.id));
    }
    return {
      at: transfer.finishedAt ?? transfer.startedAt,
      clientId: transfer.clientId,
      clientIds: transfer.clientIds,
      direction: transfer.direction,
      id,
      local: transfer,
      name: transfer.fileName,
      path: transfer.path,
      record,
      sessionId: transfer.id,
      sizeBytes: transfer.sizeBytes,
    };
  });
  const others = [...known].map(
    ([id, record]): TransferRow => ({
      at: timestampMillis(record.observed_at),
      clientId: record.client_id,
      clientIds: [record.client_id],
      direction: record.direction,
      id,
      local: null,
      name: pathName(record.path),
      path: record.path,
      record,
      sessionId: record.session_id,
      sizeBytes: record.size_bytes,
    }),
  );
  return [...own, ...others];
}

/**
 * A part is one job. At the lowest speed limit it takes about a minute, so
 * after twice that time the browser that sent the parts has been closed.
 */
export const INTERRUPTED_AFTER_MS = 120_000;

export type RecordState =
  /** Finished, but the control plane no longer has a copy to save. */
  | "gone"
  | "interrupted"
  | "moving"
  | "ready"
  | "stopped"
  | "unknown"
  | "uploaded";

export function recordState(
  record: FileTransferSessionRecord,
  nowMs: number,
): RecordState {
  switch (record.status) {
    case "completed":
      if (record.direction === "upload") return "uploaded";
      return record.handoff_available ? "ready" : "gone";
    case "started":
    case "transferring":
      return nowMs - timestampMillis(record.observed_at) > INTERRUPTED_AFTER_MS
        ? "interrupted"
        : "moving";
    case "aborted":
      return "stopped";
    default:
      return "unknown";
  }
}

/** What a person can do about it; the filter of the list. */
export type TransferStage = "broken" | "finished" | "moving" | "ready";

export function transferStage(row: TransferRow, nowMs: number): TransferStage {
  const { local, record } = row;
  if (local && isMoving(local)) return "moving";
  if (local?.state === "failed" || local?.state === "stopped") return "broken";
  switch (record && recordState(record, nowMs)) {
    case "ready":
      return "ready";
    case "interrupted":
      return "broken";
    case "moving":
      // The record is a little behind the browser that has just finished.
      return local ? "finished" : "moving";
    default:
      return "finished";
  }
}

/**
 * The stage of every row. When the same file was sent or fetched again, only
 * the last attempt can be unfinished; an earlier one that broke off is history.
 * What this browser still holds keeps its own stage, because it can be
 * continued or given up.
 */
export function transferStages(
  rows: readonly TransferRow[],
  nowMs: number,
): Map<string, TransferStage> {
  const attempt = (row: TransferRow, clientId: string) =>
    JSON.stringify([clientId, row.direction, row.path]);
  const latest = new Map<string, number>();
  for (const row of rows) {
    for (const clientId of row.clientIds) {
      const key = attempt(row, clientId);
      latest.set(key, Math.max(latest.get(key) ?? 0, row.at));
    }
  }
  return new Map(
    rows.map((row) => {
      const stage = transferStage(row, nowMs);
      const repeated =
        !row.local && row.at < (latest.get(attempt(row, row.clientId)) ?? 0);
      return [row.id, stage === "broken" && repeated ? "finished" : stage];
    }),
  );
}

/** Why a finished download cannot be saved again, null when it can. */
export function missingCopyText(
  record: FileTransferSessionRecord,
): string | null {
  if (
    record.status !== "completed" ||
    record.direction !== "download" ||
    record.handoff_available
  ) {
    return null;
  }
  return record.handoff_evidence_status === "retained_outputs_pruned"
    ? "The stored copy was cleaned up. Download the file again."
    : "The stored copy cannot be verified. Download the file again.";
}

/** How much of a recorded transfer has arrived, 0 to 100. */
export function recordPercent(
  record: FileTransferSessionRecord,
): number | null {
  const { progress_bytes: done, size_bytes: size } = record;
  if (size === null || size <= 0) return null;
  return Math.min(100, Math.floor((done / size) * 100));
}

/** The same for a row, or null when it is complete or has no parts. */
export function unfinishedPercent({ local, record }: TransferRow): number | null {
  const percent = local
    ? local.parted && local.sizeBytes && !["done", "skipped"].includes(local.state)
      ? Math.floor((local.doneBytes / local.sizeBytes) * 100)
      : null
    : record && recordPercent(record);
  return percent === null || percent >= 100 ? null : percent;
}

/** Several files from several servers must not get the same name. */
export function savedFileName(row: TransferRow, server: string): string {
  return `${server}-${row.sessionId.slice(0, 8)}-${row.name}`
    .replace(/[\\/\u0000-\u001f\u007f]+/g, "_")
    .slice(0, 160);
}
