import { useState, type ReactNode } from "react";
import type { BackupScopeDraft } from "../../backups/backupScope";
import { JobOutcome } from "../../components/JobOutcome";
import { useInitialServers } from "../../console/useScopedServers";
import { useConsole } from "../../console/ConsoleContext";
import { serverCount } from "../../runTargets";
import type { CreateJobResponse, JobTargetRecord } from "../../types";
import { toast } from "../../ui/display";
import "../../ui/pages/automation.css";
import { BackUpNowSheet } from "./BackUpNowSheet";

type BackupChoice = {
  scope?: BackupScopeDraft;
  /** A selector expression. */
  servers?: string;
};

/**
 * "Back up now" for a page: the form, and one line for each backup that is
 * still running or that failed. Render `sheet` once and `outcome` where the
 * person is looking.
 */
export function useBackUpNow(): {
  open: (choice?: BackupChoice) => void;
  outcome: ReactNode;
  sheet: ReactNode;
} {
  const servers = useInitialServers();
  const { refreshBackupHistory } = useConsole().dashboard;
  const [choice, setChoice] = useState<BackupChoice | null>(null);
  const [jobs, setJobs] = useState<CreateJobResponse[]>([]);

  function dismiss(jobId: string) {
    setJobs((current) => current.filter((job) => job.job_id !== jobId));
  }

  function finished(job: CreateJobResponse, targets: JobTargetRecord[]) {
    refreshBackupHistory();
    if (targets.some((target) => target.status !== "completed")) return;
    dismiss(job.job_id);
    toast({ title: `${serverCount(job.target_count)} backed up` });
  }

  return {
    open: (next = {}) => setChoice({ servers, ...next }),
    outcome: jobs.length > 0 && (
      <div className="autoOutcomes">
        {jobs.map((job) => (
          <JobOutcome
            jobId={job.job_id}
            key={job.job_id}
            label={`Back up ${serverCount(job.target_count)}`}
            onDismiss={() => dismiss(job.job_id)}
            onFinished={(targets) => finished(job, targets)}
            targetCount={job.target_count}
          />
        ))}
      </div>
    ),
    sheet: choice && (
      <BackUpNowSheet
        initialScope={choice.scope}
        initialServers={choice.servers}
        onClose={() => setChoice(null)}
        onStarted={(job) => {
          setJobs((current) => [...current, job]);
          setChoice(null);
          // The new backups are listed as running from now on.
          refreshBackupHistory();
        }}
      />
    ),
  };
}
