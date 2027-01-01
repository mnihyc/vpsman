import { Download, History } from "lucide-react";
import type { BackupRow } from "../../backups/backupRows";
import type { ConsoleDataGridAction } from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation } from "../../console/navigation";
import type { BackupRequestRecord } from "../../types";
import { Notice } from "../../ui/display";
import { useBackupDownload } from "./BackupSheet";

/** What can be done with one backup, the same in every list of backups. */
export function useBackupActions({
  onRunAgain,
}: {
  /** Opens "Back up now" with the same server and contents. */
  onRunAgain?: (backup: BackupRequestRecord) => void;
} = {}) {
  const { permissions } = useConsole();
  const { go } = useNavigation();
  const download = useBackupDownload();
  const notReady = ([row]: BackupRow[]) => row.state.code !== "ready";
  const rowActions: ConsoleDataGridAction<BackupRow>[] = [
    {
      hidden: notReady,
      label: "Restore",
      onSelect: ([row]) => go("Backups", "restore", { item: row.id }),
      quick: History,
    },
    {
      hidden: notReady,
      label: "Download",
      onSelect: ([row]) => void download.start(row),
      quick: Download,
    },
  ];
  if (onRunAgain) {
    rowActions.push({
      disabled: () => !permissions.runJobs,
      hidden: ([row]) => !row.backup,
      label: "Back up again",
      onSelect: ([row]) => row.backup && onRunAgain(row.backup),
    });
  }
  return {
    problem: download.problem && (
      <Notice
        onDismiss={download.dismiss}
        title="The file could not be downloaded"
        tone="bad"
      >
        {download.problem}
      </Notice>
    ),
    rowActions,
  };
}
