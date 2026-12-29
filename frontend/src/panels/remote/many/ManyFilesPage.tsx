import { ChevronDown } from "lucide-react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { RunReviewDialog } from "../../../components/RunReviewDialog";
import { ServerPicker, TargetSummary } from "../../../components/ServerPicker";
import { useConsole } from "../../../console/ConsoleContext";
import { useNavigation } from "../../../console/navigation";
import { useHistoryEntryState } from "../../../historyEntryState";
import { useBrowserFlag } from "../../../hooks/useBrowserFlag";
import { useRunReview } from "../../../hooks/useRunReview";
import { useServerResolution } from "../../../hooks/useServerResolution";
import { useByteCountFormatter } from "../../../panelDisplay";
import {
  DEFAULT_STAGES,
  stagesProblem,
  type FrozenRun,
  type Stages,
} from "../../../runRequest";
import { DeliveryOrder } from "../../run/RunOptions";
import { automaticJobTimeout, jobTimeoutProblem } from "../../../jobMaxTimeout";
import { planRun, serverCount } from "../../../runTargets";
import { useHandedServers } from "../../../serverHandover";
import type { CreateJobResponse } from "../../../types";
import {
  Button,
  DurationInput,
  Field,
  Menu,
  Segmented,
} from "../../../ui/controls";
import { Notice, Status } from "../../../ui/display";
import { Disclosure } from "../../../ui/page";
import { focusFirstMistake } from "../../../ui/firstMistake";
import "../../../ui/pages/jobs.css";
import { durationText } from "../../../jobLabels";
import { ManyFilesFields } from "./ManyFilesFields";
import {
  emptyManyFilesForm,
  goesInParts,
  manyFilesOperation,
  manyFilesProblems,
  withAction,
  type ManyFilesAction,
  type ManyFilesForm,
} from "./manyFilesForm";
import { ManyFilesResults } from "./ManyFilesResults";
import { MANY_FILES_PAGE, useManyFilesRequest } from "./manyFilesRequest";
import { ACTION_LABELS, manyFilesWords } from "./manyFilesWords";
import { rememberRun } from "./lastRun";
import { HeldCollectionNotice } from "./HeldCollectionNotice";
import { useCollect } from "./useCollect";
import { useSendInParts } from "./useSendInParts";

/** Files are read and written at once or not at all, so this is generous. */
const USUAL_TIME_LIMIT_SECS = 60;

const OTHER_ACTIONS: readonly { action: ManyFilesAction; detail: string }[] = [
  { action: "write", detail: "Type it here" },
  { action: "mkdir", detail: "With its permissions" },
  { action: "copy", detail: "From one place on a server to another" },
  { action: "move", detail: "Give it another name or folder" },
  { action: "chmod", detail: "Who may read, write and run it" },
  { action: "chown", detail: "User and group" },
  { action: "delete", detail: "Files, or folders with everything inside" },
];

type State = {
  form: ManyFilesForm;
  /** Selector expression; empty means nothing has been chosen. */
  servers: string;
  timeLimitSecs: number | null;
  staged: boolean;
  stages: Stages;
};

/** The same file action on any number of servers, or what became of one. */
export function ManyFilesPage() {
  const { route } = useNavigation();
  return route.tab ? (
    <ManyFilesResults jobId={route.tab} key={route.tab} />
  ) : (
    <ManyFilesTask />
  );
}

function ManyFilesTask() {
  const { permissions, scope } = useConsole();
  const { setTab, openJob } = useNavigation();
  const formatBytes = useByteCountFormatter();
  const request = useManyFilesRequest();
  const handed = useHandedServers(MANY_FILES_PAGE);
  const [state, setState] = useHistoryEntryState<State>("manyFiles", () => ({
    form: { ...emptyManyFilesForm(), ...request },
    servers: handed ?? (scope.active ? scope.fleetQuery.trim() : ""),
    timeLimitSecs: automaticJobTimeout(USUAL_TIME_LIMIT_SECS),
    staged: false,
    stages: DEFAULT_STAGES,
  }));
  const [leaveOutOffline, setLeaveOutOffline] = useBrowserFlag(
    "vpsman.run.leaveOutOffline",
    false,
  );
  const [tried, setTried] = useState(false);
  const page = useRef<HTMLFormElement>(null);
  const { form, servers: expression } = state;
  const resolution = useServerResolution(expression);
  const { error: resolveError, retry, servers, state: resolving } = resolution;
  const parted = goesInParts(form);
  const reading = form.action === "fetch";
  // Both need an answer now, so a server that is away cannot take part.
  const onlyReachable = parted || reading;
  const plan = useMemo(
    () =>
      planRun(servers, { leaveOutOffline: leaveOutOffline || onlyReachable }),
    [leaveOutOffline, onlyReachable, servers],
  );
  const stages =
    state.staged && !parted && !reading
      ? {
          ...state.stages,
          firstServer: state.stages.firstServer || plan.now[0]?.id || "",
        }
      : null;
  // A size or speed change can turn an explicitly staged push into a
  // multipart transfer. Never silently send that file to everyone.
  const incompatibleOrder = parted && state.staged;
  const orderProblem = stages && stagesProblem(stages, plan.submitted);
  const timeoutProblem = parted ? null : jobTimeoutProblem(state.timeLimitSecs);
  const problems = tried ? manyFilesProblems(form) : {};
  const count = plan.submitted.length;

  const onAccepted = useCallback(
    (job: CreateJobResponse, run: FrozenRun) => {
      rememberRun(job.job_id, { form, operation: run.operation });
      // Staged work needs the live Pause, Continue and Stop controls.
      if (run.rollout) openJob(job.job_id);
      else setTab(job.job_id);
    },
    [form, openJob, setTab],
  );
  const review = useRunReview(onAccepted);
  const { close, prepare } = review;
  const collection = useCollect(onAccepted);
  const { close: endCollection } = collection;
  // What was reviewed must be what is on the page, so any change ends it.
  useLayoutEffect(() => {
    close();
    endCollection();
  }, [close, endCollection, leaveOutOffline, state]);
  const parts = useSendInParts();

  function change(next: Partial<State>) {
    setState((current) => ({ ...current, ...next }));
  }

  function choose(action: ManyFilesAction) {
    setTried(false);
    if (action !== form.action) {
      change({
        form: withAction(form, action),
        staged: false,
        stages: DEFAULT_STAGES,
      });
    }
  }

  function submit() {
    if (incompatibleOrder) return;
    const wrong =
      Object.keys(manyFilesProblems(form)).length > 0 ||
      resolving === "none" ||
      resolving === "invalid" ||
      !!timeoutProblem ||
      (resolving === "ready" && !!orderProblem);
    setTried(wrong);
    if (wrong) {
      focusFirstMistake(page.current);
      return;
    }
    const maxTimeoutSecs =
      state.timeLimitSecs ?? automaticJobTimeout(USUAL_TIME_LIMIT_SECS);
    if (parted) {
      void parts.send(form, expression.trim());
      return;
    }
    if (reading) {
      void collection.collect(form, expression.trim(), maxTimeoutSecs);
      return;
    }
    prepare({
      buildOperation: () => manyFilesOperation(form),
      forceUnprivileged: false,
      leaveOutOffline,
      maxTimeoutSecs,
      selectorExpression: expression.trim(),
      stages,
      unlockReason: `to work with files on ${serverCount(count)}`,
    });
  }

  const error = review.error ?? parts.error ?? collection.error;
  const where = count > 0 ? ` on ${serverCount(count)}` : "";
  const other = OTHER_ACTIONS.some(({ action }) => action === form.action);
  return (
    <>
      <form
        aria-label="Files on many servers"
        className="runPage"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        ref={page}
      >
        <div className="runColumns">
          <section aria-label="What to do" className="runWhat">
            <div className="runKinds">
              <Segmented<ManyFilesAction>
                label="Action"
                onChange={choose}
                options={[
                  { label: ACTION_LABELS.fetch, value: "fetch" },
                  { label: ACTION_LABELS.send, value: "send" },
                  ...(other
                    ? [
                        {
                          label: ACTION_LABELS[form.action],
                          value: form.action,
                        },
                      ]
                    : []),
                ]}
                value={form.action}
              />
              <Menu
                align="start"
                items={OTHER_ACTIONS.map(({ action, detail }) => ({
                  description: detail,
                  key: action,
                  label: ACTION_LABELS[action],
                  onSelect: () => choose(action),
                  separatorBefore: ["copy", "chmod", "delete"].includes(action),
                }))}
                label="More actions"
                trigger={
                  <Button iconRight={ChevronDown} variant="quiet">
                    More
                  </Button>
                }
              />
            </div>
            <ManyFilesFields
              form={form}
              key={form.action}
              onChange={(next) => change({ form: next })}
              problems={problems}
            />
          </section>
          <section aria-label="Where" className="runWhere">
            <ServerPicker
              error={
                resolving === "invalid"
                  ? resolveError
                  : tried && resolving === "none"
                    ? "Choose servers"
                    : null
              }
              onChange={(next) => change({ servers: next })}
              resolution={resolution}
              value={expression}
            />
            {resolving === "failed" ? (
              <Notice
                action={
                  <Button onClick={retry} size="sm">
                    Try again
                  </Button>
                }
                tone="bad"
              >
                {resolveError}
              </Notice>
            ) : (
              resolving === "ready" &&
              servers.length === 0 && (
                <p className="runNote">No server matches this choice.</p>
              )
            )}
            {servers.length > 0 && (
              <TargetSummary
                leaveOutOffline={leaveOutOffline || onlyReachable}
                onLeaveOutOfflineChange={
                  onlyReachable ? undefined : setLeaveOutOffline
                }
                servers={servers}
                staged={!!stages}
                waitSecs={
                  state.timeLimitSecs ??
                  automaticJobTimeout(USUAL_TIME_LIMIT_SECS)
                }
              />
            )}
            {incompatibleOrder && (
              <Notice
                tone="warn"
                action={
                  <Button onClick={() => change({ staged: false })}>
                    Use all at once
                  </Button>
                }
              >
                A file sent in parts cannot run in stages. Choose a smaller file
                without a speed limit or switch to all at once.
              </Notice>
            )}
            {!parted && !reading && (
              <Disclosure
                label="Order"
                needed={state.staged}
                summary={state.staged ? "In stages" : "All at once"}
              >
                <DeliveryOrder
                  onStagedChange={(staged) => change({ staged })}
                  onStagesChange={(stages) => change({ stages })}
                  servers={plan.submitted}
                  staged={state.staged}
                  stages={stages ?? state.stages}
                  stagesProblem={tried ? orderProblem : null}
                />
              </Disclosure>
            )}
            {!parted && (
              <Disclosure
                label="Time limit"
                summary={durationText(
                  state.timeLimitSecs ??
                    automaticJobTimeout(USUAL_TIME_LIMIT_SECS),
                )}
              >
                <Field
                  error={timeoutProblem}
                  hint="For large folders. What is not done by then is stopped."
                  label="Stop after"
                >
                  <DurationInput
                    onChange={(timeLimitSecs) => change({ timeLimitSecs })}
                    value={state.timeLimitSecs}
                  />
                </Field>
              </Disclosure>
            )}
          </section>
        </div>
        <footer className="runBar">
          <div>
            {error && !review.review && <Notice tone="bad">{error}</Notice>}
            {collection.held && (
              <HeldCollectionNotice
                held={collection.held}
                onOthers={() =>
                  void collection.collectFromOthers(collection.held!)
                }
              />
            )}
            {collection.step === "counting" && (
              <Status pulse tone="info">
                Counting the files first
              </Status>
            )}
          </div>
          <Button
            busy={
              (review.step !== "idle" && !review.review) ||
              parts.preparing ||
              collection.step !== "idle"
            }
            disabledReason={
              incompatibleOrder
                ? "Choose how to send this file first"
                : !permissions.runJobs &&
                  "Your account can look at files, but not change anything"
            }
            type="submit"
            variant="primary"
          >
            {reading ? `Collect${from(count)}` : `Review change${where}`}
          </Button>
        </footer>
      </form>
      <RunReviewDialog
        confirmLabel={(run) =>
          manyFilesWords(run.operation, run.servers.length, formatBytes)
            .confirmLabel
        }
        detail={(run) => <Effects run={run} />}
        review={review}
        title={(run) =>
          manyFilesWords(run.operation, run.servers.length, formatBytes).title
        }
      />
    </>
  );
}

function from(count: number): string {
  return count > 0 ? ` from ${serverCount(count)}` : "";
}

function Effects({ run }: { run: FrozenRun }) {
  const formatBytes = useByteCountFormatter();
  const { effects } = manyFilesWords(
    run.operation,
    run.servers.length,
    formatBytes,
  );
  return (
    <div className="runDetail">
      {effects.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  );
}
