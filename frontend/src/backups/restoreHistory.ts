import type { JobTargetStatus } from "../types";

/** A job may cover several servers. The address, output and Undo all
 * identify the exact target in addition to the job. */
export function restoreAddress(jobId: string, clientId: string) {
  return {
    view: "Backups" as const,
    subpage: "restore",
    item: "recent",
    tab: `${jobId}:${clientId}`,
  };
}

export type RestoreEntry = {
  job_id: string;
  client_id: string;
  name: string;
  kind: "test" | "restore" | "undo";
  created_at: string;
  status: JobTargetStatus;
  exit_code: number | null;
  message: string | null;
  backup_id: string | null;
  source_restore_job_id: string | null;
  report: { files: number; failed: number; command_failed: boolean } | null;
};
