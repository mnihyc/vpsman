import { useState } from "react";
import { useConsole } from "../../../console/ConsoleContext";
import { useServers } from "../../../console/navigation";
import { browserSavesToDisk, isSaveCanceled } from "../../../downloadSink";
import { MAX_BROWSER_RESUMABLE_DOWNLOAD_BYTES } from "../../../resumableFileTransfer";
import { toast } from "../../../ui/display";
import { counted } from "../text";
import { describeTransferError } from "./transferErrors";
import { savedFileName, type TransferRow } from "./transferRows";

export type SaveProblem = {
  failed: { row: TransferRow; text: string }[];
  total: number;
};

/**
 * Saves finished downloads again, from the copy the control plane has kept.
 * The server is not asked, so it may be offline. Size and hash are checked
 * before a file is handed over.
 */
export function useSaveTransfers() {
  const { dashboard } = useConsole();
  const { name } = useServers();
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState<SaveProblem | null>(null);

  async function save(rows: readonly TransferRow[]) {
    const failed: SaveProblem["failed"] = [];
    const saved: string[] = [];
    setProblem(null);
    setSaving(new Set(rows.map((row) => row.id)));
    for (const row of rows) {
      const fileName =
        rows.length > 1 ? savedFileName(row, name(row.clientId)) : row.name;
      try {
        const copy = await dashboard.createFileTransferHandoff(
          row.clientId,
          row.sessionId,
        );
        // The browser asks for a place on disk only once per click.
        const toDisk =
          rows.length === 1 &&
          copy.size_bytes > MAX_BROWSER_RESUMABLE_DOWNLOAD_BYTES &&
          browserSavesToDisk();
        await dashboard.saveFileTransferHandoff(copy.download_path, {
          expectedSha256Hex: copy.sha256_hex,
          expectedSizeBytes: copy.size_bytes,
          fileName,
          mode: toDisk ? "stream-to-file" : "browser-download",
        });
        saved.push(fileName);
      } catch (error) {
        if (isSaveCanceled(error)) continue;
        failed.push({ row, text: describeTransferError(error).text });
      }
    }
    setSaving(new Set());
    if (failed.length > 0) setProblem({ failed, total: rows.length });
    if (saved.length > 0) {
      toast({
        title:
          rows.length === 1
            ? `Saved ${saved[0]}`
            : `Saved ${counted(saved.length, "file")}`,
        tone: "ok",
      });
    }
  }

  return { clearProblem: () => setProblem(null), problem, save, saving };
}
