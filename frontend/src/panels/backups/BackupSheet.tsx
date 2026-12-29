import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { writtenNote, type BackupRow } from "../../backups/backupRows";
import { downloadName, fileStateLabel } from "../../backups/runState";
import { LazyDetails } from "../../components/RequestDetails";
import { useConsole } from "../../console/ConsoleContext";
import {
  JobLink,
  RouteLink,
  ServerLink,
  useNavigation,
  useServers,
} from "../../console/navigation";
import { errorText } from "../../errorText";
import { saveBlob } from "../../saveBlob";
import { formatByteCount } from "../../telemetryMetrics";
import type { BackupRequestRecord } from "../../types";
import { Button, Menu } from "../../ui/controls";
import {
  CopyValue,
  Empty,
  Facts,
  LoadingRows,
  Notice,
  Status,
  Time,
  type Fact,
} from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { StoreFileDialog, type StoreFileMode } from "./StoreFileDialog";

/** One backup: what is in it, and what can be done with it. */
export function BackupSheet({
  loading,
  lookupError,
  onRetry,
  onClose,
  onRunAgain,
  open,
  row,
}: {
  loading: boolean;
  lookupError?: string | null;
  onRetry?: () => void;
  onClose: () => void;
  /** Opens "Back up now" with the same servers and contents. */
  onRunAgain: (backup: BackupRequestRecord) => void;
  open: boolean;
  row: BackupRow | null;
}) {
  const { permissions } = useConsole();
  const { go } = useNavigation();
  const { name } = useServers();
  const download = useBackupDownload();
  const [storing, setStoring] = useState<StoreFileMode | null>(null);
  const backup = row?.backup ?? null;
  const ready = row?.state.code === "ready";
  // The control plane accepts a file only for a backup that has none.
  const withoutFile =
    row !== null &&
    backup !== null &&
    !backup.artifact_id &&
    (row.state.code === "no_file" || row.state.code === "cleaned_up");
  const noStore = permissions.manageBackups
    ? null
    : "Your account may not change backups";
  return (
    <Sheet
      actions={
        row &&
        backup && (
          <>
            {ready && (
              <>
                <Button
                  busy={download.running === backup.id}
                  onClick={() => void download.start(row)}
                >
                  Download
                </Button>
                <Button
                  onClick={() => go("Backups", "restore", { item: backup.id })}
                  variant="primary"
                >
                  Restore
                </Button>
              </>
            )}
            <Menu
              items={[
                {
                  disabledReason: permissions.runJobs
                    ? null
                    : "Your account may not run jobs",
                  label: "Back up again",
                  onSelect: () => onRunAgain(backup),
                },
                withoutFile && {
                  description: "Rebuilds the file from what the job sent",
                  disabledReason: noStore,
                  label: "Recover the file",
                  onSelect: () => setStoring("recover"),
                  separatorBefore: true,
                },
                withoutFile && {
                  description: "Stores a copy you downloaded before",
                  disabledReason: noStore,
                  label: "Upload the file",
                  onSelect: () => setStoring("upload"),
                },
              ]}
              label="More for this backup"
              trigger={<Button iconRight={ChevronDown}>More</Button>}
            />
          </>
        )
      }
      onClose={onClose}
      open={open}
      size="lg"
      title={row ? `Backup of ${name(row.clientId)}` : "Backup"}
    >
      {lookupError ? (
        <Notice
          tone="bad"
          action={onRetry && <Button onClick={onRetry}>Retry</Button>}
        >
          {lookupError}
        </Notice>
      ) : row ? (
        <div className="autoSheet">
          {download.problem && (
            <Notice
              onDismiss={download.dismiss}
              title="The file could not be downloaded"
              tone="bad"
            >
              {download.problem}
            </Notice>
          )}
          <div className="autoStatus">
            <Status pulse={row.state.pulse} tone={row.state.tone}>
              <strong>{row.state.label}</strong>
            </Status>
            {row.state.detail && <p>{row.state.detail}</p>}
          </div>
          <BackupFacts row={row} />
          <BackupDetails row={row} />
          {backup && storing && (
            <StoreFileDialog
              backup={backup}
              mode={storing}
              onStored={onRetry}
              onClose={() => setStoring(null)}
            />
          )}
        </div>
      ) : loading ? (
        <LoadingRows label="Loading the backup" rows={4} />
      ) : (
        <Empty title="This backup is no longer available" />
      )}
    </Sheet>
  );
}

function BackupFacts({
  row: { backup, clientId, createdAt, file },
}: {
  row: BackupRow;
}) {
  const note = backup && writtenNote(backup);
  const facts: Array<Fact | null> = [
    { label: "Server", value: <ServerLink id={clientId} /> },
    { label: "Made", value: <Time value={createdAt} /> },
    file && { label: "Size", value: formatByteCount(file.size_bytes) },
    backup && { label: "Contents", value: <Contents backup={backup} /> },
    backup && { label: "Started by", value: <StartedBy backup={backup} /> },
    backup?.source_job_id
      ? {
          label: "Job",
          value: <JobLink id={backup.source_job_id}>Open job</JobLink>,
        }
      : null,
    backup?.artifact_output_job_id &&
    backup.artifact_output_job_id !== backup.source_job_id
      ? {
          label: "File from",
          value: (
            <JobLink id={backup.artifact_output_job_id}>
              Open source job
            </JobLink>
          ),
        }
      : null,
    note ? { label: "Note", value: note } : null,
  ];
  return <Facts items={facts} />;
}

function Contents({ backup }: { backup: BackupRequestRecord }) {
  return (
    <>
      {backup.paths.length > 0 && (
        <ul className="bakPaths">
          {backup.paths.map((path) => (
            <li key={path}>
              <code>{path}</code>
            </li>
          ))}
        </ul>
      )}
      {backup.include_config && <span>Agent settings</span>}
      {backup.paths.length > 0 && (
        <span className="muted">
          {backup.missing_path_policy === "skip"
            ? "Missing paths were skipped"
            : "It fails when a path is missing"}
          {backup.follow_symlinks && ", links were followed"}
        </span>
      )}
    </>
  );
}

/** The plan that made it, or the person. */
export function StartedBy({ backup }: { backup: BackupRequestRecord }) {
  const { dashboard, permissions } = useConsole();
  const id = backup.source_schedule_id;
  if (!id) return <>By hand</>;
  const plan = dashboard.backupPolicies.find((item) => item.schedule_id === id);
  if (plan)
    return (
      <RouteLink item={id} subpage="policies" view="Backups">
        {plan.name}
      </RouteLink>
    );
  if (!permissions.readSchedules) return <>Scheduled</>;
  const schedule = dashboard.schedules.find((item) => item.id === id);
  if (
    !schedule &&
    dashboard.schedulesEvidenceAvailable &&
    !dashboard.schedulesTruncated &&
    !dashboard.schedulesLoading
  ) {
    return <>Deleted schedule</>;
  }
  return (
    <RouteLink item={id} subpage="schedules" view="Automation">
      {schedule?.name ?? "Schedule"}
    </RouteLink>
  );
}

function BackupDetails({ row: { backup, file } }: { row: BackupRow }) {
  const copy = (label: string, value: string | null | undefined) =>
    value ? { label, value: <CopyValue label={label} value={value} /> } : null;
  return (
    <LazyDetails>
      {() => (
        <Facts
          items={[
            copy("Backup ID", backup?.id),
            copy("File ID", file?.id),
            copy("Path in storage", file?.object_key),
            copy("File, SHA-256", file?.sha256_hex),
            file && { label: "File state", value: fileStateLabel(file.status) },
            backup && {
              label: "Backup state",
              value: <code>{backup.status}</code>,
            },
            copy("Request, SHA-256", backup?.payload_hash),
            copy("Operator ID", backup?.actor_id),
          ]}
        />
      )}
    </LazyDetails>
  );
}

/** Saves the stored file of a backup to the operator's computer. */
export function useBackupDownload() {
  const { downloadBackupArtifact } = useConsole().dashboard;
  const [running, setRunning] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  async function start({ backup, file }: Pick<BackupRow, "backup" | "file">) {
    if (!backup || !file || running) return;
    setRunning(backup.id);
    setProblem(null);
    try {
      saveBlob(
        await downloadBackupArtifact(backup.id),
        downloadName(file, backup),
      );
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setRunning(null);
    }
  }
  return { dismiss: () => setProblem(null), problem, running, start };
}
