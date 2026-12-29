import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { errorText } from "../../errorText";
import { signJob, type FrozenJob } from "../../frozenJob";
import { useJobAttempt } from "../../hooks/useJobAttempt";
import { useRecentJobs } from "../../hooks/useRecentJobs";
import { useSteadyRefresh } from "../../hooks/useSteadyRefresh";
import {
  freezeChecks,
  freezeInstall,
  readInstallResult,
  updateCount,
  type ServerUpdates,
} from "../../osUpdates/packagePlans";
import { serverCount } from "../../runTargets";
import type {
  CreateJobResponse,
  HostPackageUpdateApplyResult,
  HostPackageUpdatePlanRecord,
  JobTargetRecord,
} from "../../types";
import { toast } from "../../ui/display";
import { finishServerJob, ServerJobError } from "../remote/serverJob";

const REREAD_MS = 120_000;
const REREAD_WHILE_CHECKING_MS = 10_000;
const RUNNING_INSTALLS_SHOWN = 100;

/** A check for updates on some servers, followed until all have answered. */
type UpdateCheck = {
  jobId: string;
  label: string;
  targetCount: number;
};

/** An installation started here, during and after it. */
export type UpdateInstall = {
  failure: string | null;
  jobId: string;
  /** The new list could not be read after the installation had ended. */
  recheckFailed: boolean;
  result: HostPackageUpdateApplyResult | null;
  running: boolean;
};

export type PackageUpdates = ReturnType<typeof usePackageUpdates>;

/**
 * The stored update lists of all servers, and the jobs that renew a list or
 * install it. Several servers can be worked on at once, one job per server.
 * The result for `openServer` is on screen, the others are announced.
 */
export function usePackageUpdates(openServer: string | null) {
  const { dashboard, privilege } = useConsole();
  const { name } = useServers();
  const { loadHostPackageUpdatePlan, loadHostPackageUpdatePlans } = dashboard;
  const onScreen = useRef(openServer);
  onScreen.current = openServer;

  /* Lists ----------------------------------------------------------------- */

  const [plans, setPlans] = useState<HostPackageUpdatePlanRecord[] | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const reading = useRef(0);

  const reload = useCallback(async () => {
    reading.current += 1;
    const current = reading.current;
    try {
      const next = await loadHostPackageUpdatePlans();
      if (reading.current !== current) return;
      setPlans(next);
      setError(null);
    } catch (failure) {
      if (reading.current === current) setError(errorText(failure));
    }
  }, [loadHostPackageUpdatePlans]);
  useEffect(() => void reload(), [reload]);

  async function reloadOne(clientId: string) {
    const next = await loadHostPackageUpdatePlan(clientId);
    // A list that was requested earlier would bring the old plan back.
    reading.current += 1;
    setPlans((current) => [
      ...(current ?? []).filter((plan) => plan.client_id !== clientId),
      next,
    ]);
  }

  /* Checks ------------------------------------------------------------------ */

  const [checks, setChecks] = useState<UpdateCheck[]>([]);
  const [checkProblem, setCheckProblem] = useState<{
    retry: () => void;
    text: string;
  } | null>(null);
  const [starting, setStarting] = useState(false);
  const startingRef = useRef(false);

  async function send(job: FrozenJob, reason: string) {
    if (!job.privileged) return dashboard.createJob(job);
    const material = await privilege.ensure(reason);
    return material && dashboard.createJob(await signJob(job, material));
  }

  /** Asks the reachable ones of these servers what they could update. */
  const check = (rows: readonly ServerUpdates[], fetchLists: boolean) =>
    startChecks(freezeChecks(rows, fetchLists));

  async function startChecks(jobs: readonly FrozenJob[]) {
    if (startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    setCheckProblem(null);
    let answered = 0;
    try {
      for (const job of jobs) {
        const started = await send(job, "to fetch new package lists");
        // Cancelled while unlocking: nothing more is started.
        if (!started) return;
        answered += 1;
        const [only] = job.target_client_ids;
        setChecks((current) => [
          ...current,
          {
            jobId: started.job_id,
            label: `Check ${job.target_client_ids.length === 1 ? name(only) : serverCount(started.target_count)}`,
            targetCount: started.target_count,
          },
        ]);
      }
      void reload();
    } catch (failure) {
      setCheckProblem({
        // Goes on with the same jobs, so none of them can start twice.
        retry: () => void startChecks(jobs.slice(answered)),
        text: errorText(failure),
      });
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  }

  /** Everything went well: the lists say it. Otherwise the reasons stay. */
  function checkFinished(
    { jobId, targetCount }: UpdateCheck,
    targets: JobTargetRecord[],
  ) {
    void reload();
    if (targets.some((target) => target.status !== "completed")) return;
    dismissCheck(jobId);
    toast({ title: `Checked ${serverCount(targetCount)}` });
  }

  function dismissCheck(jobId: string) {
    setChecks((current) => current.filter((item) => item.jobId !== jobId));
  }

  useSteadyRefresh(
    reload,
    checks.length > 0 ? REREAD_WHILE_CHECKING_MS : REREAD_MS,
  );

  /* Installations -------------------------------------------------------------- */

  const [installs, setInstalls] = useState<ReadonlyMap<string, UpdateInstall>>(
    new Map(),
  );
  const elsewhere = useRunningInstalls();
  const setInstall = (clientId: string, install: UpdateInstall) =>
    setInstalls((current) => new Map(current).set(clientId, install));

  const attempt = useJobAttempt();

  /** Signs and starts the reviewed installation; it is followed from there. */
  async function install(row: ServerUpdates, job: FrozenJob): Promise<boolean> {
    const started = await send(job, `to install updates on ${name(row.server.id)}`);
    if (!started) return false;
    attempt.answered();
    setInstall(row.server.id, {
      failure: null,
      jobId: started.job_id,
      recheckFailed: false,
      result: null,
      running: true,
    });
    void follow(row, started);
    return true;
  }

  /** Goes on when the page is left, so that the list is renewed in any case. */
  async function follow(row: ServerUpdates, started: CreateJobResponse) {
    const clientId = row.server.id;
    const outcome = await installOutcome(started, clientId);
    const recheckFailed = outcome.answered && !(await recheck(row));
    const { failure, result } = outcome;
    setInstall(clientId, {
      failure,
      jobId: started.job_id,
      recheckFailed,
      result,
      running: false,
    });
    if (onScreen.current === clientId) return;
    toast(
      failure === null
        ? {
            detail: result?.reboot_required_after
              ? "It needs a restart to finish them."
              : undefined,
            title: `${updateCount(result?.applied_package_count ?? 0)} installed on ${name(clientId)}`,
          }
        : {
            detail: `${failure}.`,
            title: `Updates failed on ${name(clientId)}`,
            tone: "bad",
          },
    );
  }

  async function installOutcome(started: CreateJobResponse, clientId: string) {
    let answered = true;
    let failure: string | null = null;
    try {
      await finishServerJob(dashboard, started, clientId);
    } catch (reason) {
      failure = errorText(reason);
      answered = reason instanceof ServerJobError && reason.status === "failed";
    }
    try {
      const result = readInstallResult(
        await (
          await dashboard.downloadJobOutputStream(
            started.job_id,
            clientId,
            "stdout",
          )
        ).text(),
      );
      const left = result.remaining_packages.length;
      return {
        answered,
        failure: result.completed
          ? failure
          : `${updateCount(result.applied_package_count)} installed, ${left} left; the job shows what the package manager said`,
        result,
      };
    } catch (reason) {
      // Without a result only the job's own reason counts, if it has one.
      return { answered, failure: failure ?? errorText(reason), result: null };
    }
  }

  /** Reads the list again from what the server knows now. */
  async function recheck(row: ServerUpdates): Promise<boolean> {
    try {
      const [job] = freezeChecks([row], false);
      const started = job && (await dashboard.createJob(job));
      if (!started) return false;
      await finishServerJob(dashboard, started, row.server.id);
      await reloadOne(row.server.id);
      return true;
    } catch {
      return false;
    }
  }

  return {
    check,
    checkFinished,
    checkProblem,
    checks,
    dismissCheck,
    dismissCheckProblem: () => setCheckProblem(null),
    error,
    install,
    installs,
    isInstalling: (clientId: string) =>
      installs.get(clientId)?.running || elsewhere.has(clientId),
    plans,
    /** The installation as it is reviewed and sent. */
    prepareInstall: (row: ServerUpdates) => attempt.of(freezeInstall(row)),
    reload,
    starting,
  };
}

/** Servers with an installation under way, whoever started it. */
function useRunningInstalls(): ReadonlySet<string> {
  const { loadJobTargets } = useConsole().dashboard;
  const { jobs } = useRecentJobs(
    "type = package_update_apply && status in [queued, running]",
    RUNNING_INSTALLS_SHOWN,
  );
  const [serverOf, setServerOf] = useState<ReadonlyMap<string, string>>(
    new Map(),
  );
  const asked = useRef(new Set<string>());
  useEffect(() => {
    for (const { id } of jobs ?? []) {
      if (asked.current.has(id)) continue;
      asked.current.add(id);
      loadJobTargets(id).then(
        ([target]) =>
          target &&
          setServerOf((current) => new Map(current).set(id, target.client_id)),
        () => asked.current.delete(id),
      );
    }
  }, [jobs, loadJobTargets]);
  return useMemo(
    () => new Set((jobs ?? []).flatMap(({ id }) => serverOf.get(id) ?? [])),
    [jobs, serverOf],
  );
}
