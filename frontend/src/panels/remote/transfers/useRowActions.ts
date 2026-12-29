import { useState } from "react";
import type { ConsoleDataGridAction } from "../../../components/ConsoleDataGrid";
import { useConsole } from "../../../console/ConsoleContext";
import { useByteCountFormatter } from "../../../panelDisplay";
import { LOOK_ONLY, type ServerAccess } from "../access";
import { useRemoteBackground } from "../background";
import { readEntry } from "../files/openItem";
import { parentPath } from "../files/paths";
import { startDownload } from "../files/useDownloads";
import { useOpenTools } from "../ToolLink";
import { describeTransferError } from "./transferErrors";
import {
  missingCopyText,
  type TransferRow,
  type TransferStage,
} from "./transferRows";
import { leavesUnfinishedFile, useTransferActions } from "./useTransfers";

/** What can be done with a row of the list, whoever has started the transfer. */
export function useRowActions({
  accessOf,
  onSave,
  onUploadAgain,
  saving,
  stageOf,
}: {
  accessOf: (row: TransferRow) => ServerAccess;
  onSave: (row: TransferRow) => void;
  /** The file has to be chosen again, which only a form can ask for. */
  onUploadAgain: (row: TransferRow) => void;
  saving: ReadonlySet<string>;
  stageOf: (row: TransferRow) => TransferStage;
}) {
  const { dashboard, privilege } = useConsole();
  const { transfers } = useRemoteBackground();
  const formatBytes = useByteCountFormatter();
  const own = useTransferActions();
  const openTools = useOpenTools();
  const [problem, setProblem] = useState<{
    text: string;
    title: string;
  } | null>(null);

  async function downloadAgain(row: TransferRow) {
    const material = await privilege.ensure(`to download ${row.name}`);
    if (!material) return;
    setProblem(null);
    const jobs = { clientId: row.clientId, dashboard, material };
    try {
      // The file may be another one by now, or none.
      const entry = await readEntry(jobs, row.path);
      await startDownload(
        jobs,
        transfers,
        entry,
        formatBytes,
        row.record?.rate_limit_kbps ?? 0,
      );
    } catch (error) {
      setProblem({
        text: describeTransferError(error).text,
        title: `Could not download ${row.name}`,
      });
    }
  }

  function startOver(row: TransferRow) {
    if (row.local) void own.startOver(row.local);
    else if (row.direction === "upload") onUploadAgain(row);
    else void downloadAgain(row);
  }

  const blocked = {
    description: ([row]: TransferRow[]) =>
      (row && accessOf(row).blocked) ?? "",
    disabled: ([row]: TransferRow[]) => !row || accessOf(row).blocked !== null,
  };
  /** The first one that applies is also the button in the row. */
  const steps: ConsoleDataGridAction<TransferRow>[] = [
    {
      description: ([row]) =>
        row && saving.has(row.id)
          ? "It is being saved"
          : LOOK_ONLY,
      disabled: ([row]) =>
        !row || saving.has(row.id) || !accessOf(row).operate,
      hidden: ([row]) => !row || stageOf(row) !== "ready",
      label: "Save",
      onSelect: ([row]) => onSave(row),
    },
    {
      hidden: ([row]) => !row?.local || !own.canStop(row.local),
      label: "Stop",
      onSelect: ([row]) => row.local && own.stop(row.local),
    },
    {
      ...blocked,
      hidden: ([row]) => !row?.local?.resumable,
      label: "Continue",
      onSelect: ([row]) => row.local && void own.continue(row.local),
    },
    {
      ...blocked,
      hidden: ([row]) => !row || stageOf(row) !== "broken",
      label: "Start over",
      onSelect: ([row]) => startOver(row),
    },
  ];
  const menu: ConsoleDataGridAction<TransferRow>[] = [
    ...steps,
    {
      ...blocked,
      hidden: ([row]) => !row?.record || missingCopyText(row.record) === null,
      label: "Download again",
      onSelect: ([row]) => void downloadAgain(row),
    },
    {
      hidden: ([row]) => !row || accessOf(row).server === null,
      label: "Show the folder",
      onSelect: ([row]) =>
        openTools(row.clientId).open("files", { path: parentPath(row.path) }),
    },
    {
      ...blocked,
      hidden: ([row]) => !row?.local || !leavesUnfinishedFile(row.local),
      label: "Give up…",
      onSelect: ([row]) => row.local && void own.remove(row.local),
      tone: "danger",
    },
    {
      // Everything the control plane has recorded stays in the list.
      hidden: ([row]) =>
        !row?.local ||
        row.record !== null ||
        stageOf(row) === "moving" ||
        leavesUnfinishedFile(row.local),
      label: "Remove from the list",
      onSelect: ([row]) => row.local && void own.remove(row.local),
    },
  ];

  return {
    clearProblem: () => setProblem(null),
    menu,
    problem,
    /** The next step for a row, when there is an obvious one. */
    quick: (row: TransferRow) => {
      const step = steps.find((action) => !action.hidden?.([row]));
      return (
        step && {
          busy: saving.has(row.id),
          disabledReason: step.disabled?.([row])
            ? (step.description?.([row]) ?? null)
            : null,
          label: step.label,
          onSelect: () => step.onSelect([row]),
        }
      );
    },
  };
}
