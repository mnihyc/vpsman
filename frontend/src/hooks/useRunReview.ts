import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useConsole } from "../console/ConsoleContext";
import { useNavigation } from "../console/navigation";
import { errorText } from "../errorText";
import { automaticJobTimeout } from "../jobMaxTimeout";
import { sendPatiently, SHORT_PATIENCE_MS } from "../patientRequest";
import type { PrivilegeMaterial } from "../privilege";
import {
  freezeRun,
  jobRequest,
  repeatStages,
  signAgain,
  wasRefused,
  type FrozenRun,
  type Stages,
} from "../runRequest";
import {
  fixedTargets,
  needOf,
  nothingToRunText,
  planRun,
  serverCount,
} from "../runTargets";
import type {
  AgentView,
  CreateJobResponse,
  JobOperation,
  JobRolloutPolicy,
} from "../types";
import { toast } from "../ui/display";
import {
  useReviewGenerationGuard,
  waitForReviewRender,
} from "./useReviewGenerationGuard";

/** What the operator wants to run, as the form says it right now. */
export type RunDraft = {
  /** Called once per review, because a file may have to be read first. */
  buildOperation: () => JobOperation | Promise<JobOperation>;
  forceUnprivileged: boolean;
  leaveOutOffline: boolean;
  /** Null uses the installation default at review. */
  maxTimeoutSecs: number | null;
  /** Automatic suggestions follow the limit returned with the fresh targets. */
  suggestedLimit?: boolean;
  selectorExpression: string;
  fixedClientIds?: readonly string[];
  /**
   * The order of the job that is run again, instead of `stages`. Some of its
   * servers may be suspended by now, so it is settled with the others.
   */
  repeatOrder?: JobRolloutPolicy | null;
  stages: Stages | null;
  /** Completes "Needed ..." when the console has to be unlocked first. */
  unlockReason: string;
};

export type OpenReview = {
  draft: RunDraft;
  /** Why it is still open after an attempt, or why it cannot be sent as is. */
  problem: { kind: "expired" | "refused" | "unanswered"; text: string } | null;
  run: FrozenRun;
  /** Every server the control plane resolved, before any was left out. */
  servers: AgentView[];
};

export type RunReview = {
  /**
   * Closes the review and ignores one that is still being prepared. Call it
   * from a layout effect whenever the form changes.
   */
  close: () => void;
  /** Sends the frozen copy, or prepares a new one when it cannot be used. */
  confirm: () => void;
  /** Why no review could be prepared. */
  error: string | null;
  /**
   * Resolves, freezes and signs, then opens the review. Operations that only
   * read are sent right away; they open the review only when that fails.
   */
  prepare: (draft: RunDraft) => void;
  review: OpenReview | null;
  step: "idle" | "preparing" | "sending";
};

type State = Pick<RunReview, "error" | "review" | "step">;

const IDLE: State = { error: null, review: null, step: "idle" };
const EXPIRED: NonNullable<OpenReview["problem"]> = {
  kind: "expired",
  text: "This was prepared more than five minutes ago, and servers may have changed since. Check it again before you run it.",
};

/**
 * The path from a filled-in form to a started job. It keeps four promises:
 * the servers come from the control plane, what is shown is what was signed,
 * a change to the form closes the review, and one review starts one job.
 */
export function useRunReview(
  onAccepted: (job: CreateJobResponse, run: FrozenRun) => void,
): RunReview {
  const { dashboard, privilege } = useConsole();
  const { createJob, resolveJobTargets } = dashboard;
  const { ensure } = privilege;
  const { openJob } = useNavigation();
  const {
    captureReviewGeneration,
    invalidateReviewGeneration,
    isReviewGenerationCurrent,
  } = useReviewGenerationGuard();
  const [state, setState] = useState<State>(IDLE);
  const sending = useRef(false);
  const signedWith = useRef<string | null>(null);
  const accepted = useRef(onAccepted);
  accepted.current = onAccepted;

  const close = useCallback(() => {
    // A request that is on its way cannot be taken back by closing.
    if (sending.current) return;
    invalidateReviewGeneration();
    signedWith.current = null;
    setState(IDLE);
  }, [invalidateReviewGeneration]);

  const send = useCallback(
    async (
      review: OpenReview,
      material: PrivilegeMaterial,
      visible: boolean,
    ) => {
      if (sending.current) return;
      sending.current = true;
      // Only leaving the page makes this stale; closing waits for the answer.
      const generation = captureReviewGeneration();
      setState({
        error: null,
        review: visible ? { ...review, problem: null } : null,
        step: "sending",
      });
      // What was signed for the review is sent once; every repeat signs anew.
      let unused = review.problem === null;
      try {
        const job = await sendPatiently(async () => {
          const run = unused
            ? review.run
            : await signAgain(review.run, material);
          unused = false;
          return createJob(jobRequest(run));
        }, SHORT_PATIENCE_MS);
        sending.current = false;
        if (!isReviewGenerationCurrent(generation)) {
          toast({
            action: { label: "Open job", onClick: () => openJob(job.job_id) },
            title: `Started on ${serverCount(review.run.servers.length)}`,
            tone: "info",
          });
          return;
        }
        signedWith.current = null;
        setState(IDLE);
        accepted.current(job, review.run);
      } catch (error) {
        sending.current = false;
        if (!isReviewGenerationCurrent(generation)) {
          toast({
            detail: errorText(error),
            title: wasRefused(error)
              ? "The job you just sent was refused"
              : "The job you just sent may not have started",
            tone: "bad",
          });
          return;
        }
        const kind = wasRefused(error) ? "refused" : "unanswered";
        setState({
          error: null,
          review: { ...review, problem: { kind, text: errorText(error) } },
          step: "idle",
        });
      }
    },
    [captureReviewGeneration, createJob, isReviewGenerationCurrent, openJob],
  );

  const prepare = useCallback(
    async (draft: RunDraft) => {
      if (sending.current) return;
      const generation = captureReviewGeneration();
      setState((current) => ({ ...current, error: null, step: "preparing" }));
      try {
        const material = await ensure(draft.unlockReason);
        if (!isReviewGenerationCurrent(generation)) return;
        if (!material) {
          setState(IDLE);
          return;
        }
        signedWith.current = material.superKeyHex;
        await waitForReviewRender();
        const resolved = await resolveJobTargets({
          selector_expression: draft.selectorExpression,
        });
        const targets = fixedTargets(resolved.targets, draft.fixedClientIds);
        if (
          draft.fixedClientIds &&
          targets.length !== new Set(draft.fixedClientIds).size
        ) {
          throw new Error(
            "Some selected servers are no longer available. Review the selection before running.",
          );
        }
        if (!isReviewGenerationCurrent(generation)) return;
        const operation = await draft.buildOperation();
        const plan = planRun(targets, {
          force: draft.forceUnprivileged,
          leaveOutOffline: draft.leaveOutOffline,
          need: needOf(operation),
        });
        const nothing = nothingToRunText(plan);
        if (nothing) throw new Error(nothing);
        const run = await freezeRun({
          forceUnprivileged: draft.forceUnprivileged,
          maxTimeoutSecs:
            draft.suggestedLimit && draft.maxTimeoutSecs !== null
              ? automaticJobTimeout(draft.maxTimeoutSecs)
              : draft.maxTimeoutSecs,
          operation,
          privilegeMaterial: material,
          selectorExpression: draft.selectorExpression,
          servers: plan.submitted,
          stages: draft.repeatOrder
            ? repeatStages(
                draft.repeatOrder,
                plan.submitted.map(({ id }) => id),
              )
            : draft.stages,
        });
        if (!isReviewGenerationCurrent(generation)) return;
        const review = { draft, problem: null, run, servers: targets };
        if (run.needsConfirmation || run.rollout) {
          setState({ error: null, review, step: "idle" });
        } else {
          await send(review, material, false);
        }
      } catch (error) {
        if (!isReviewGenerationCurrent(generation)) return;
        setState((current) => ({
          error: errorText(error),
          // Preparing again from an open review keeps it open.
          review: current.review && {
            ...current.review,
            problem: { kind: "refused", text: errorText(error) },
          },
          step: "idle",
        }));
      }
    },
    [
      captureReviewGeneration,
      ensure,
      isReviewGenerationCurrent,
      resolveJobTargets,
      send,
    ],
  );

  const submit = useCallback(
    async (review: OpenReview) => {
      const generation = captureReviewGeneration();
      // Asks only when the console was locked while the job was on its way.
      const material = await ensure(review.draft.unlockReason);
      if (material && isReviewGenerationCurrent(generation)) {
        await send(review, material, true);
      }
    },
    [captureReviewGeneration, ensure, isReviewGenerationCurrent, send],
  );

  const { review, step } = state;
  const confirm = useCallback(() => {
    if (!review || step !== "idle") return;
    const { problem, run } = review;
    if (problem?.kind === "expired" || problem?.kind === "refused") {
      void prepare(review.draft);
    } else if (!problem && isExpired(run)) {
      setState({ error: null, review: { ...review, problem: EXPIRED }, step });
    } else {
      // Without an answer the job may have started. The same job is sent
      // again, however old it is: its id cannot start a second one.
      void submit(review);
    }
  }, [prepare, review, step, submit]);

  useEffect(() => {
    if (!review || review.problem || step !== "idle") return undefined;
    const remaining =
      review.run.privilegeAssertion.expires_unix * 1000 - Date.now();
    const timer = window.setTimeout(
      () => {
        setState((current) =>
          current.review === review
            ? { ...current, review: { ...review, problem: EXPIRED } }
            : current,
        );
      },
      Math.max(0, remaining),
    );
    return () => window.clearTimeout(timer);
  }, [review, step]);

  // Locking, or unlocking with another key, ends a review signed before it.
  const key = privilege.material?.superKeyHex ?? null;
  useLayoutEffect(() => {
    if (signedWith.current !== null && signedWith.current !== key) close();
  }, [close, key]);

  useEffect(
    () => () => {
      sending.current = false;
      invalidateReviewGeneration();
    },
    [invalidateReviewGeneration],
  );

  return {
    close,
    confirm,
    error: state.error,
    prepare,
    review,
    step,
  };
}

function isExpired(run: FrozenRun): boolean {
  return Date.now() >= run.privilegeAssertion.expires_unix * 1000;
}
