import { useCallback, useEffect, useRef, useState } from "react";
import { ApiResponseError, ApiTransportError } from "../../api";
import { useConsole } from "../../console/ConsoleContext";
import { errorText } from "../../errorText";
import {
  useReviewGenerationGuard,
  waitForReviewRender,
} from "../../hooks/useReviewGenerationGuard";
import { allFinal } from "../../jobResults";
import { sendPatiently, SHORT_PATIENCE_MS } from "../../patientRequest";
import { wasRefused } from "../../runRequest";
import type {
  JobOutputRecord,
  JobTargetRecord,
  TunnelPlanRecord,
} from "../../types";
import {
  isLatestRun,
  isWatched,
  nextRun,
  rememberTest,
  useTestMemory,
  useTestOptions,
  watchTest,
  type TestProblem,
  type TestRun,
  type TestRunJob,
} from "./testMemory";
import { readTestResults } from "./testResults";
import {
  buildTunnelTest,
  storeTestOptions,
  testNeedsUnlock,
  testOptionErrors,
  testRequest,
  type EndChoice,
  type SpeedChoice,
  type TestKind,
  type TestOption,
  type TunnelTest,
} from "./tunnelTest";

function problemOf(failure: unknown): TestProblem {
  return {
    mayRun:
      failure instanceof ApiTransportError ||
      (failure instanceof ApiResponseError && !wasRefused(failure)),
    text: errorText(failure),
  };
}

const UNLOCK_REASONS: Record<TestKind, string> = {
  ping: "to run a ping test",
  speed: "to run a speed test",
  status: "to check the interface",
};

/**
 * Runs pings, speed tests and status checks on one tunnel. A speed test is
 * reviewed first; any change to the form closes that review.
 */
export function useTunnelTest(
  plan: TunnelPlanRecord,
  /** Called for a test that ends while it is on screen. */
  onFinished?: () => void,
) {
  const { dashboard, privilege } = useConsole();
  const {
    captureReviewGeneration,
    invalidateReviewGeneration,
    isReviewGenerationCurrent,
  } = useReviewGenerationGuard();
  const { ends, run, speed } = useTestMemory(plan.id);
  const [options, setOptions] = useTestOptions();
  const [optionErrors, setOptionErrors] = useState<
    Partial<Record<TestOption, string>>
  >({});
  const [error, setError] = useState<TestProblem | null>(null);
  const [preparing, setPreparing] = useState<TestKind | null>(null);
  const [review, setReview] = useState<TunnelTest | null>(null);
  const [starting, setStarting] = useState(false);
  /** The tunnel can change while somebody types the super password. */
  const latestPlan = useRef(plan);
  latestPlan.current = plan;
  useEffect(() => watchTest(plan.id), [plan.id]);

  const running = run !== null && !run.finished;
  const finishedRef = useRef(onFinished);
  finishedRef.current = onFinished;
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !running) finishedRef.current?.();
    wasRunning.current = running;
  }, [running]);

  const closeReview = useCallback(() => {
    invalidateReviewGeneration();
    setReview(null);
    setError(null);
  }, [invalidateReviewGeneration]);

  // The review shows the tunnel as it was, so a newer one closes it.
  useEffect(() => setReview(null), [plan.id, plan.revision]);

  function changeOption(option: TestOption, value: string) {
    closeReview();
    const next = { ...options, [option]: value };
    setOptions(next);
    setOptionErrors(({ [option]: _fixed, ...rest }) => rest);
  }

  async function start(kind: TestKind) {
    const problems = testOptionErrors(kind, options);
    setOptionErrors(problems);
    if (Object.keys(problems).length > 0) return;
    setError(null);
    setPreparing(kind);
    const generation = captureReviewGeneration();
    try {
      if (testNeedsUnlock(kind)) {
        const unlocked = await privilege.ensure(UNLOCK_REASONS[kind]);
        if (!unlocked) return;
      }
      if (kind === "speed") await waitForReviewRender();
      if (!isReviewGenerationCurrent(generation)) return;
      const test = buildTunnelTest({
        ends,
        kind,
        options,
        plan: latestPlan.current,
        speed,
      });
      storeTestOptions(options);
      if (kind === "speed") setReview(test);
      else await execute(test);
    } catch (failure) {
      setError(problemOf(failure));
    } finally {
      setPreparing(null);
    }
  }

  /** Sends exactly what was reviewed; its job ids make a repeat harmless. */
  async function confirm() {
    if (!review || starting) return;
    setStarting(true);
    setError(null);
    try {
      await execute(review);
    } catch (failure) {
      const problem = problemOf(failure);
      // A clear no uses the job ids up, so the next try is another test.
      if (!problem.mayRun) setReview(null);
      setError(problem);
    } finally {
      setStarting(false);
    }
  }

  async function execute(test: TunnelTest) {
    // Kept for the way back, which starts when the way there has finished.
    const material = testNeedsUnlock(test.kind)
      ? await privilege.ensure(UNLOCK_REASONS[test.kind])
      : null;
    if (testNeedsUnlock(test.kind) && !material) return;
    const { planId } = test;
    const number = nextRun(planId);
    const startedAt = Date.now();
    // Whoever looks at something else finds the results on coming back, but a
    // job can also wait for days until its server is there.
    const followed = () =>
      isLatestRun(planId, number) &&
      (isWatched(planId) || Date.now() - startedAt < FOLLOW_AWAY_MS);
    let current: TestRun = {
      error: null,
      finished: false,
      jobs: [],
      kind: test.kind,
      results: [],
      total: test.jobs.length,
    };
    const publish = (change: Partial<TestRun>) => {
      current = { ...current, ...change };
      if (isLatestRun(planId, number)) rememberTest(planId, { run: current });
    };
    /** Nobody knows how it went on, so nothing is said about it. */
    const giveUp = () => {
      if (isLatestRun(planId, number)) rememberTest(planId, { run: null });
    };
    const follow = async (job: TestRunJob, expected: number) => {
      const update = (change: Partial<TestRunJob>) =>
        publish({
          jobs: current.jobs.map((entry) =>
            entry.jobId === job.jobId ? { ...entry, ...change } : entry,
          ),
        });
      const finished = await untilFinished(
        job.jobId,
        expected,
        dashboard.loadJobTargets,
        followed,
        (targets) => update({ targets }),
      );
      if (!finished) return;
      const outputs = await loadFinalOutputs(
        job.jobId,
        dashboard.loadJobOutputs,
      );
      publish({ results: [...current.results, ...readTestResults(outputs)] });
      update({ finished: true });
    };
    const following: Promise<void>[] = [];
    for (const [index, { from, job }] of test.jobs.entries()) {
      if (!followed()) return giveUp();
      let response;
      try {
        response = await sendPatiently(
          async () => dashboard.createJob(await testRequest(job, material)),
          SHORT_PATIENCE_MS,
        );
      } catch (failure) {
        // The first one failing means nothing ran: the caller shows it.
        if (index === 0) throw failure;
        publish({ error: problemOf(failure) });
        break;
      }
      const started: TestRunJob = {
        finished: false,
        from,
        jobId: response.job_id,
        sentAt: Date.now(),
        targets: [],
      };
      if (index === 0) {
        setReview(null);
        setStarting(false);
      }
      publish({ jobs: [...current.jobs, started] });
      const done = follow(started, Math.max(0, response.target_counts.total));
      // Two speed tests at once would slow each other down; pings do not.
      if (test.kind === "speed") await done;
      else following.push(done);
    }
    await Promise.all(following);
    if (!followed()) return giveUp();
    publish({ finished: true });
    void dashboard.refreshTunnelResults();
  }

  return {
    changeOption,
    closeReview,
    confirm: () => void confirm(),
    ends,
    error,
    optionErrors,
    options,
    preparing,
    review,
    run,
    running,
    setEnds: (next: EndChoice) => {
      closeReview();
      rememberTest(plan.id, { ends: next });
    },
    setSpeed: (next: SpeedChoice) => {
      closeReview();
      rememberTest(plan.id, { speed: next });
    },
    speed,
    start: (kind: TestKind) => void start(kind),
    starting,
    /** Its jobs stay and run when their servers are ready. */
    stopWaiting: () => {
      nextRun(plan.id);
      rememberTest(plan.id, { run: null });
    },
  };
}

export type TunnelTestControls = ReturnType<typeof useTunnelTest>;

const FIRST_POLL_MS = 500;
const LATER_POLL_MS = 2_000;
const FOLLOW_AWAY_MS = 10 * 60_000;

/** False when nobody follows the job any more. */
async function untilFinished(
  jobId: string,
  expected: number,
  loadTargets: (jobId: string) => Promise<JobTargetRecord[]>,
  followed: () => boolean,
  onProgress: (targets: JobTargetRecord[]) => void,
): Promise<boolean> {
  const started = Date.now();
  while (followed()) {
    try {
      const targets = await loadTargets(jobId);
      onProgress(targets);
      if (allFinal(targets, expected)) return true;
    } catch {
      // The job goes on without us; the next answer tells how it is doing.
    }
    await pause(Date.now() - started < 30_000 ? FIRST_POLL_MS : LATER_POLL_MS);
  }
  return false;
}

/** The result can arrive a moment after the job is marked as finished. */
async function loadFinalOutputs(
  jobId: string,
  loadOutputs: (jobId: string) => Promise<JobOutputRecord[]>,
): Promise<JobOutputRecord[]> {
  let outputs: JobOutputRecord[] = [];
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      outputs = await loadOutputs(jobId);
    } catch {
      // Try again; without output the state of the job is still shown.
    }
    if (outputs.some((output) => output.stream === "status" && output.done)) {
      break;
    }
    await pause(250);
  }
  return outputs;
}

function pause(millis: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, millis));
}
