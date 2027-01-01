import { useMemo, useSyncExternalStore } from "react";
import { useConfirm } from "../../../console/confirm";
import { useConsole } from "../../../console/ConsoleContext";
import { useServers } from "../../../console/navigation";
import { useByteCountFormatter } from "../../../panelDisplay";
import type { Tone } from "../../../ui/display";
import { useRemoteBackground } from "../background";
import { counted, serversText } from "../text";
import { useWaitingJobs } from "../waitingJobs";
import { timeLeftText } from "./transferChoice";
import { isMoving, type LocalTransfer } from "./transferManager";
import {
  recordPercent,
  recordState,
  type TransferRow,
  type TransferStage,
} from "./transferRows";

/** The transfers this browser has started, the newest first. */
export function useLocalTransfers(
  clientId: string | null,
): readonly LocalTransfer[] {
  const { transfers } = useRemoteBackground();
  const all = useSyncExternalStore(transfers.subscribe, transfers.getSnapshot);
  return useMemo(
    () =>
      clientId
        ? all.filter((transfer) => transfer.clientIds.includes(clientId))
        : all,
    [all, clientId],
  );
}

export type TransferLook = {
  active?: boolean;
  /** Says more than the label: progress, or what went wrong. */
  detail: string | null;
  label: string;
  tone: Tone;
};

export function useTransferLook(): (transfer: LocalTransfer) => TransferLook {
  const formatBytes = useByteCountFormatter();
  const { name } = useServers();
  const waiting = useWaitingJobs();
  return (transfer) => {
    const { doneBytes, error, failedOn, parted, sizeBytes, speed } = transfer;
    const missing =
      failedOn.length === 0
        ? null
        : failedOn.length === 1
          ? `Not on ${name(failedOn[0].clientId)}. ${failedOn[0].text}`
          : `Not on ${failedOn.length} of ${transfer.clientIds.length} servers`;
    const note = missing ?? transfer.note;
    const progress =
      sizeBytes === null
        ? null
        : `${formatBytes(doneBytes)} of ${formatBytes(sizeBytes)}`;
    switch (transfer.state) {
      case "waiting":
        return { detail: null, label: "Waiting", tone: "off" };
      case "running":
        if (transfer.jobId && waiting.has(transfer.jobId)) {
          return {
            active: true,
            detail: parted && doneBytes > 0 ? progress : null,
            label: "Waiting for the server",
            tone: "info",
          };
        }
        return {
          active: true,
          detail: parted
            ? [
                progress,
                speed !== null && `${formatBytes(speed)}/s`,
                sizeBytes !== null &&
                  timeLeftText(sizeBytes - doneBytes, speed),
              ]
                .filter(Boolean)
                .join(", ")
            : null,
          label: transfer.direction === "upload" ? "Uploading" : "Downloading",
          tone: "info",
        };
      case "stopping":
        return { active: true, detail: progress, label: "Stopping", tone: "info" };
      case "stopped":
        return {
          detail: parted ? progress : null,
          label: "Stopped",
          tone: "warn",
        };
      case "failed":
        return { detail: error?.text ?? null, label: "Failed", tone: "bad" };
      case "skipped":
        return {
          detail: "A file with this name was there and was left as it was.",
          label: "Not uploaded",
          tone: "warn",
        };
      case "done":
        return {
          detail: note,
          label: transfer.direction === "upload" ? "Uploaded" : "Downloaded",
          tone: note ? "warn" : "ok",
        };
    }
  };
}

/** The same for the whole list, which also knows of other browsers. */
export function useRowLook(
  nowMs: number,
  stageOf: (row: TransferRow) => TransferStage,
): (row: TransferRow) => TransferLook {
  const localLook = useTransferLook();
  return (row) => {
    const { local, record } = row;
    if (local) return localLook(local);
    if (!record) return { detail: null, label: "Unknown", tone: "off" };
    const percent = recordPercent(record);
    switch (recordState(record, nowMs)) {
      case "moving":
        return {
          active: true,
          detail: `${percent === null ? "" : `${percent}%, `}in another browser`,
          label: record.direction === "upload" ? "Uploading" : "Downloading",
          tone: "info",
        };
      case "interrupted":
        return stageOf(row) === "broken"
          ? {
              detail: percent === null ? null : `${percent}% arrived`,
              label: "Interrupted",
              tone: "warn",
            }
          : { detail: "repeated later", label: "Interrupted", tone: "off" };
      case "uploaded":
        return { detail: null, label: "Uploaded", tone: "ok" };
      case "ready":
        return { detail: null, label: "Ready to save", tone: "ok" };
      case "gone":
        return { detail: null, label: "No longer available", tone: "off" };
      case "stopped":
        return {
          detail: percent === null ? null : `${percent}% arrived`,
          label: "Stopped",
          tone: "off",
        };
      case "unknown":
        return { detail: null, label: "Unknown", tone: "off" };
    }
  };
}

/** An upload in parts leaves what has arrived beside the final file. */
export function leavesUnfinishedFile(transfer: LocalTransfer): boolean {
  return (
    transfer.direction === "upload" &&
    transfer.parted &&
    transfer.doneBytes > 0 &&
    ["failed", "stopped"].includes(transfer.state)
  );
}

/** What can be done with a transfer of this browser. */
export function useTransferActions() {
  const { privilege } = useConsole();
  const { name } = useServers();
  const confirm = useConfirm();
  const { transfers } = useRemoteBackground();
  const reason = (transfer: LocalTransfer) =>
    `to ${transfer.direction === "upload" ? "upload" : "download"} ${transfer.fileName}`;
  return {
    canStop: (transfer: LocalTransfer) =>
      transfer.state === "waiting" ||
      (transfer.state === "running" && transfer.parted),
    continue: async (transfer: LocalTransfer) => {
      const material = await privilege.ensure(reason(transfer));
      if (material) transfers.resume(transfer.id, material);
    },
    remove: async (transfer: LocalTransfer) => {
      if (!leavesUnfinishedFile(transfer)) {
        transfers.remove(transfer.id);
        return;
      }
      const material = await privilege.ensure(reason(transfer));
      if (!material) return;
      await confirm({
        cancelLabel: "Keep it",
        confirmLabel: "Delete the unfinished file",
        detail: `What has arrived of ${transfer.fileName} is deleted on ${serversText(transfer.clientIds, name)}. It cannot be continued then.`,
        run: () => transfers.discardUpload(transfer.id, material),
        title: "Give up this upload?",
        tone: "danger",
      });
    },
    startOver: async (transfer: LocalTransfer) => {
      const material = await privilege.ensure(reason(transfer));
      if (material) await transfers.startOver(transfer.id, material);
    },
    stop: (transfer: LocalTransfer) => transfers.stop(transfer.id),
  };
}

/** "uploading 35%", "downloading 3 files", or null when nothing moves. */
export function movingText(transfers: readonly LocalTransfer[]): string | null {
  const moving = transfers.filter(isMoving);
  if (moving.length === 0) return null;
  const uploads = moving.filter(({ direction }) => direction === "upload");
  const verb =
    uploads.length === moving.length
      ? "uploading"
      : uploads.length === 0
        ? "downloading"
        : "moving";
  const files = moving.length > 1 ? ` ${counted(moving.length, "file")}` : "";
  // A file that is sent in one piece has no progress to speak of.
  const measured = moving.every(({ parted, sizeBytes }) => parted && sizeBytes);
  const sum = (key: "doneBytes" | "sizeBytes") =>
    moving.reduce((total, transfer) => total + (transfer[key] ?? 0), 0);
  const share = measured
    ? ` ${Math.floor((sum("doneBytes") / sum("sizeBytes")) * 100)}%`
    : "";
  return `${verb}${files}${share}`;
}
