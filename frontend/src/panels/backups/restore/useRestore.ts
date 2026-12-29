import { useEffect, useMemo, useRef, useState } from "react";
import {
  copyPath,
  freezeRestoreJob,
  freezeUndoJob,
  signReplacement,
  signRestorePlan,
  type CopiedFile,
  type RestoreRun,
} from "../../../backups/restore";
import {
  restoreOutcome,
  type undoOperation,
  undoOutcome,
  type RestoreOutcome,
  type UndoOutcome,
} from "../../../backups/restoreOutcome";
import { downloadName } from "../../../backups/runState";
import { useConsole } from "../../../console/ConsoleContext";
import { errorText } from "../../../errorText";
import { signJob, type FrozenJob } from "../../../frozenJob";
import { useJobAttempt } from "../../../hooks/useJobAttempt";
import type { PrivilegeMaterial } from "../../../privilege";
import type {
  BackupArtifactRecord,
  BackupRequestRecord,
  CreateJobResponse,
  JobOutputRecord,
  MigrationLinkRecord,
  RestorePlanRecord,
} from "../../../types";
import { useRemoteBackground } from "../../remote/background";
import { finishServerJob } from "../../remote/serverJob";
import {
  isMoving,
  type TransferManager,
} from "../../remote/transfers/transferManager";
import { useRestoreCopy } from "./useRestoreCopy";
import { useLocalTransfers } from "../../remote/transfers/useTransfers";

/** Backups hold keys and passwords, so only root may read the copy. */
const COPY_MODE = 0o600;
const LIST_WAIT_MS = 10_000;

/** One of the jobs of a restore, while it runs and afterwards. */
export type StepRun<T> = {
  jobId: string;
  outcome: T | null;
  /** Why it did not work, or null. */
  problem: string | null;
  running: boolean;
};

export type Restore = ReturnType<typeof useRestore>;

/**
 * Everything one restore does: bring the file to the server, test it, restore
 * it, take it back. Each step is a job of its own, and copying goes on when
 * the page is left.
 */
export function useRestore({
  backup,
  file,
  serverId,
}: {
  backup: BackupRequestRecord;
  file: BackupArtifactRecord;
  serverId: string;
}) {
  const { dashboard, privilege } = useConsole();
  const { transfers } = useRemoteBackground();
  const latest = useRef(dashboard);
  latest.current = dashboard;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // Also finds a copy that was started before the page was left.
  const copying =
    useLocalTransfers(serverId).find(
      (transfer) => transfer.path === copyPath(backup.id) && isMoving(transfer),
    ) ?? null;
  const receipt = useRestoreCopy(serverId, file, !!copying);
  const { copy } = receipt;
  /** The file is there, but the control plane has not confirmed it yet. */
  const sent = useRef<string | null>(null);
  /** Before and after the transfer itself, while the browser has to wait. */
  const [waiting, setWaiting] = useState<"confirm" | "fetch" | null>(null);
  const [problem, setProblem] = useState<{
    step: "copy" | "restore" | "test";
    text: string;
  } | null>(null);
  const [test, setTest] = useState<StepRun<RestoreOutcome> | null>(null);
  const [restored, setRestored] = useState<StepRun<RestoreOutcome> | null>(
    null,
  );
  const [undone, setUndone] = useState<StepRun<UndoOutcome> | null>(null);
  const testAttempt = useJobAttempt();
  const restoreAttempt = useJobAttempt();

  /* Copying ------------------------------------------------------------------ */

  /** The copy on the server; made now when there is none yet. */
  async function ensureCopy(material: PrivilegeMaterial): Promise<CopiedFile> {
    // When confirmation was delayed, wait for the exact transfer.
    // Another upload of the same archive might point at another path.
    if (sent.current) return confirmedCopy(sent.current);
    if (copy) return copy;
    return sendCopy(material);
  }

  /** Brings the file from the control plane to the server. */
  async function sendCopy(material: PrivilegeMaterial): Promise<CopiedFile> {
    setWaiting("fetch");
    let content: Blob;
    try {
      content = await latest.current.downloadBackupArtifact(backup.id);
    } finally {
      setWaiting(null);
    }
    const id = transfers.upload({
      clientId: serverId,
      file: new File([content], downloadName(file, backup)),
      expectedSha256: file.sha256_hex,
      material,
      options: {
        existingPolicy: "replace",
        group: "",
        mode: COPY_MODE,
        owner: "",
        ownershipPolicy: "fail",
        rateLimitKbps: 0,
      },
      path: copyPath(backup.id),
      plan: { kind: "parts", save: "browser" },
    });
    receipt.beginUpload();
    try {
      await transferDone(transfers, id);
    } catch (error) {
      receipt.uploadFailed();
      throw error;
    }
    sent.current = id;
    return confirmedCopy(id);
  }

  /**
   * For a copy that is listed but gone from the server, where a restart often
   * empties /tmp.
   */
  async function copyAgain() {
    setProblem(null);
    setTest(null);
    try {
      const material = await privilege.ensure("to copy this backup again");
      if (material) await sendCopy(material);
    } catch (error) {
      setProblem({ step: "copy", text: errorText(error) });
    }
  }

  /**
   * Path, size and hash of a restore come from the control plane's record of
   * the specific upload started in this tab.
   */
  async function confirmedCopy(sessionId: string): Promise<CopiedFile> {
    setWaiting("confirm");
    try {
      const until = Date.now() + LIST_WAIT_MS;
      for (;;) {
        let jobsError: string | null = null;
        const found = await receipt.lookup(sessionId).catch((error) => {
          jobsError = errorText(error);
          return null;
        });
        if (found && found.path === copyPath(backup.id)) {
          sent.current = null;
          receipt.accept(found);
          return found;
        }
        if (Date.now() > until) {
          throw new Error(
            jobsError
              ? `The file was sent, but the control plane cannot confirm it. ${jobsError}`
              : "The file was sent, but the control plane does not list it yet. Try again in a moment.",
          );
        }
        await pause(1000);
      }
    } finally {
      setWaiting(null);
    }
  }

  /* Jobs ------------------------------------------------------------------------ */

  async function follow(started: CreateJobResponse): Promise<{
    outputs: JobOutputRecord[];
    problem: string | null;
  }> {
    let failure: string | null = null;
    try {
      await finishServerJob(latest.current, started, serverId);
    } catch (error) {
      failure = errorText(error);
    }
    // A failed job can still have restored files, which only its output says.
    const outputs = await latest.current
      .loadJobOutputs(started.job_id, serverId)
      .catch(() => [] as JobOutputRecord[]);
    return { outputs, problem: failure };
  }

  /**
   * Checks the file on the server without writing anything. Needs no question:
   * the copy goes into /tmp, and the test changes nothing.
   */
  async function runTest(options: RestoreOptions) {
    setProblem(null);
    setTest(null);
    let step: "copy" | "test" = "copy";
    try {
      const material = await privilege.ensure("to test this restore");
      if (!material) return;
      const source = await ensureCopy(material);
      step = "test";
      const job = testAttempt.of(
        freezeRestoreJob(runOf(source, options, true)),
      );
      const started = await latest.current.createJob(
        await signJob(job, material),
      );
      testAttempt.answered();
      setTest({
        jobId: started.job_id,
        outcome: null,
        problem: null,
        running: true,
      });
      const { outputs, problem: failure } = await follow(started);
      setTest({
        jobId: started.job_id,
        outcome: restoreOutcome(outputs, serverId),
        problem: failure,
        running: false,
      });
    } catch (error) {
      setProblem({ step, text: errorText(error) });
    }
  }

  function runOf(
    source: CopiedFile,
    options: RestoreOptions,
    dryRun: boolean,
  ): RestoreRun {
    return { copy: source, dryRun, scope: backup, serverId, ...options };
  }

  /** A direct restore waits for confirmation before writing even its
   * temporary copy. The transfer supplies the last part of the signed job. */
  async function prepare(
    options: RestoreOptions,
    material: PrivilegeMaterial,
  ): Promise<FrozenJob> {
    setProblem(null);
    const source = await ensureCopy(material);
    if (!alive.current)
      throw new Error("The restore page closed before the file was ready.");
    return restoreAttempt.of(freezeRestoreJob(runOf(source, options, false)));
  }

  /** Sends exactly the reviewed restore. Resolves once it is accepted. */
  async function send(
    job: FrozenJob,
    material: PrivilegeMaterial,
    replacement: Replacement | null,
  ): Promise<void> {
    const signed = await signJob(job, material);
    const started = replacement
      ? (
          await latest.current.createMigrationRun({
            link: await signReplacement(
              await replacementPlan(replacement, material),
              replacement.note,
              material,
            ),
            job: signed,
          })
        ).restore_job
      : await latest.current.createJob(signed);
    restoreAttempt.answered();
    setUndone(null);
    setRestored({
      jobId: started.job_id,
      outcome: null,
      problem: null,
      running: true,
    });
    void follow(started).then(({ outputs, problem: failure }) => {
      if (!alive.current) return;
      setRestored({
        jobId: started.job_id,
        outcome: restoreOutcome(outputs, serverId),
        problem: failure,
        running: false,
      });
    });
  }

  /* Replacing a server ----------------------------------------------------------- */

  async function saveDraft(
    folder: string | null,
    note: string | null,
    material: PrivilegeMaterial,
  ) {
    return latest.current.createRestorePlan(
      await signRestorePlan(
        { folder, note, scope: backup, serverId },
        material,
      ),
    );
  }

  /** The record that names both servers; an earlier identical one is used. */
  async function replacementPlan(
    replacement: Replacement,
    material: PrivilegeMaterial,
  ): Promise<RestorePlanRecord> {
    // The operator may retry the same confirmation after the plan was
    // created but before the migration result was received.
    replacement.plan ??= await saveDraft(
      replacement.folder,
      replacement.note,
      material,
    );
    return replacement.plan;
  }

  /** Records the replacement without restoring anything. */
  async function recordReplacement(
    replacement: Replacement,
    material: PrivilegeMaterial,
  ): Promise<MigrationLinkRecord> {
    return latest.current.createMigrationLink(
      await signReplacement(
        await replacementPlan(replacement, material),
        replacement.note,
        material,
      ),
    );
  }

  /* Undo ------------------------------------------------------------------------ */

  const undo = useUndo({
    onStarted: (run) => alive.current && setUndone(run),
    serverId,
  });

  return {
    /** One of the steps is running, so nothing else can start. */
    busy: Boolean(
      waiting ||
      copying ||
      test?.running ||
      restored?.running ||
      undone?.running,
    ),
    copy,
    copyAgain,
    receipt,
    clearTest: () => {
      setTest(null);
      setProblem(null);
    },
    /** The upload to the server, while it runs. */
    copying,
    prepare,
    problem,
    recordReplacement,
    saveDraft,
    restored,
    runTest,
    send,
    stopCopying: () => copying && transfers.stop(copying.id),
    test,
    undo,
    undone,
    /** "fetch": it comes from the control plane. "confirm": it has arrived. */
    waiting,
  };
}

export type RestoreOptions = Pick<
  RestoreRun,
  "afterCommand" | "folder" | "timeLimitSecs" | "withoutRoot"
>;

export type Replacement = {
  folder: string | null;
  /** Cannot be changed once it is saved. */
  note: string | null;
  /** An identical record that exists already. */
  plan: RestorePlanRecord | null;
};

/** What is already recorded about moving this backup to that server. */
export function useKnownReplacement(
  backup: BackupRequestRecord,
  serverId: string,
  folder: string | null,
  planId?: string,
): { link: MigrationLinkRecord | null; plan: RestorePlanRecord | null } {
  const { migrationLinks, restorePlans } = useConsole().dashboard;
  return useMemo(() => {
    // The control plane only accepts a restore that matches its record.
    const plan =
      restorePlans.find(
        (item) =>
          (planId === undefined || item.id === planId) &&
          item.source_backup_request_id === backup.id &&
          item.target_client_id === serverId &&
          item.include_config === backup.include_config &&
          item.destination_root === folder &&
          item.paths.join("\n") === backup.paths.join("\n"),
      ) ?? null;
    const link = plan
      ? migrationLinks.find((item) => item.restore_plan_id === plan.id)
      : undefined;
    return { link: link ?? null, plan };
  }, [backup, folder, migrationLinks, planId, restorePlans, serverId]);
}

/** Takes back what a restore wrote, for the flow and for the list of restores. */
export function useUndo({
  onStarted,
  serverId,
}: {
  /** Called when it is accepted and again when it has ended. */
  onStarted: (run: StepRun<UndoOutcome>) => void;
  serverId: string;
}) {
  const { dashboard } = useConsole();
  const latest = useRef(dashboard);
  latest.current = dashboard;
  const attempt = useJobAttempt();
  return {
    /** The review already owns the exact report and file selection. */
    async send(
      operation: ReturnType<typeof undoOperation>,
      options: Pick<RestoreRun, "timeLimitSecs" | "withoutRoot">,
      material: PrivilegeMaterial,
      remaining: number,
    ): Promise<void> {
      const job = attempt.of(freezeUndoJob(operation, serverId, options));
      const started = await latest.current.createJob(
        await signJob(job, material),
      );
      attempt.answered();
      const run = { jobId: started.job_id, outcome: null, problem: null };
      onStarted({ ...run, running: true });
      void (async () => {
        let problem: string | null = null;
        try {
          await finishServerJob(latest.current, started, serverId);
        } catch (error) {
          problem = errorText(error);
        }
        const outputs = await latest.current
          .loadJobOutputs(started.job_id, serverId)
          .catch(() => [] as JobOutputRecord[]);
        const result = undoOutcome(outputs, serverId);
        onStarted({
          ...run,
          outcome: result && {
            ...result,
            remaining: Math.max(0, remaining - result.undone),
          },
          problem:
            problem ??
            (!result
              ? "The agent did not return a complete undo report."
              : null),
          running: false,
        });
      })();
    },
  };
}

/** Resolves when an upload has arrived, and says why when it has not. */
function transferDone(manager: TransferManager, id: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const look = () => {
      const transfer = manager.get(id);
      switch (transfer?.state) {
        case "done":
          break;
        case "running":
        case "stopping":
        case "waiting":
          return;
        case "failed": {
          const { detail = null, text = "The copy failed." } =
            transfer.error ?? {};
          reject(new Error(detail ? `${text} ${detail}` : text));
          break;
        }
        case "skipped":
          reject(new Error("A file with this name is already on the server"));
          break;
        default:
          reject(new Error("Copying was stopped"));
      }
      stop();
      resolve();
    };
    const stop = manager.subscribe(look);
    look();
  });
}

function pause(milliseconds: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}
