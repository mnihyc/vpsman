import type { FrozenJob } from "../frozenJob";
import { DEFAULT_MAX_JOB_TIMEOUT_SECS } from "../jobMaxTimeout";
import { selectorNote } from "../runRequest";
import { backupOperation, type BackupScopeDraft } from "./backupScope";

/** "Back up now": one job for all chosen servers. */
export function freezeBackupJob(
  selectorExpression: string,
  servers: ReadonlyArray<{ id: string }>,
  scope: BackupScopeDraft,
): FrozenJob {
  return {
    job_id: crypto.randomUUID(),
    selector_expression: selectorNote(selectorExpression, servers),
    target_client_ids: servers.map((server) => server.id),
    destructive: true,
    confirmed: true,
    command: "backup",
    argv: [],
    operation: backupOperation(scope),
    max_timeout_secs: DEFAULT_MAX_JOB_TIMEOUT_SECS,
    force_unprivileged: false,
    privileged: true,
  };
}
