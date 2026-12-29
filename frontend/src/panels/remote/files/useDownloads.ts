import { useState } from "react";
import { useConsole } from "../../../console/ConsoleContext";
import { browserSavesToDisk } from "../../../downloadSink";
import type { FileBrowserEntry } from "../../../fileBrowser";
import { useByteCountFormatter } from "../../../panelDisplay";
import { useRemoteBackground } from "../background";
import { PlainError } from "../text";
import { downloadPlan } from "../transfers/transferChoice";
import { describeTransferError } from "../transfers/transferErrors";
import type { TransferManager } from "../transfers/transferManager";
import type { FileJobs } from "./fileJobs";
import { followLinks } from "./openItem";

export type DownloadProblem = { name: string; text: string };

/**
 * Starts one download in the way that fits its size. It goes on in the
 * background, whatever page is open.
 */
export async function startDownload(
  jobs: FileJobs,
  transfers: TransferManager,
  entry: FileBrowserEntry,
  formatBytes: (bytes: number) => string,
  rateLimitKbps = 0,
): Promise<void> {
  // The size of a link says nothing about the file behind it.
  const item = await followLinks(jobs, entry);
  const plan = item.is_dir
    ? ({ kind: "single" } as const)
    : downloadPlan(
        item.size_bytes,
        { canSaveToDisk: browserSavesToDisk(), rateLimitKbps },
        formatBytes,
      );
  if (plan.kind === "refused") throw new PlainError(plan.reason);
  await transfers.download({
    clientId: jobs.clientId,
    item,
    material: jobs.material,
    plan,
    rateLimitKbps,
  });
}

export function useDownloads(clientId: string, serverName: string) {
  const { dashboard, privilege } = useConsole();
  const { transfers } = useRemoteBackground();
  const formatBytes = useByteCountFormatter();
  const [problem, setProblem] = useState<DownloadProblem | null>(null);

  async function download(items: readonly FileBrowserEntry[]) {
    const material = await privilege.ensure(
      `to download files from ${serverName}`,
    );
    if (!material) return;
    setProblem(null);
    const jobs = { clientId, dashboard, material };
    for (const entry of items) {
      try {
        await startDownload(jobs, transfers, entry, formatBytes);
      } catch (error) {
        setProblem({
          name: entry.name,
          text: describeTransferError(error).text,
        });
      }
    }
  }

  return { clearProblem: () => setProblem(null), download, problem };
}
