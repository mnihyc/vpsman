import { Bookmark, CalendarClock, Play, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { BackupScopeDraft } from "../../backups/backupScope";
import { useMediaQuery } from "../../components/dataGrid/gridState";
import { OperationDetail } from "../../components/OperationDetail";
import { RunReviewDialog } from "../../components/RunReviewDialog";
import { ServerPicker, TargetSummary } from "../../components/ServerPicker";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation } from "../../console/navigation";
import {
  ensureHistoryEntryId,
  pushHistoryEntry,
  useHistoryEntryState,
} from "../../historyEntryState";
import { useBrowserFlag } from "../../hooks/useBrowserFlag";
import { useRunReview, type RunDraft } from "../../hooks/useRunReview";
import { useServerResolution } from "../../hooks/useServerResolution";
import { PlanEditor } from "../backups/PlanEditor";
import { ScheduleEditor } from "../automation/ScheduleEditor";
import { useRemoteBackground } from "../remote/background";
import type { ScheduleDraft } from "../../schedules/scheduleDraft";
import { automaticJobTimeout } from "../../jobMaxTimeout";
import type { FrozenRun } from "../../runRequest";
import { fixedTargets, planRun, serverCount } from "../../runTargets";
import type { CommandTemplateRecord } from "../../types";
import { Button, IconButton } from "../../ui/controls";
import { Empty, Kbd, Notice } from "../../ui/display";
import { PageActions } from "../../ui/page";
import { focusFirstMistake } from "../../ui/firstMistake";
import "../../ui/pages/jobs.css";
import { KindChoice } from "./KindChoice";
import { OwnRecentRuns } from "./OwnRecentRuns";
import {
  buildOperation,
  RUN_JOB_TYPES,
  runFormProblems,
  type RunForm,
} from "./runForm";
import { RunOptions } from "./RunOptions";
import {
  displayedTimeLimit,
  effectiveStages,
  forServers,
  lastServers,
  needOfForm,
  newRun,
  onlyReads,
  rememberServers,
  serversOf,
  stagesError,
  timeLimitProblem,
  withKind,
  withPreset,
  withSavedCommand,
  type RunState,
} from "./runState";
import { runWords } from "./runWords";
import {
  SaveCommandButton,
  SavedCommandList,
  SavedCommandPicks,
  SavedCommandTask,
  type SavedTask,
} from "./SavedCommands";
import { WhatFields } from "./WhatFields";

const isMac = /mac|iphone|ipad/i.test(navigator.platform);
const RUN_JOBS = `type in [${[...RUN_JOB_TYPES].join(", ")}]`;

/**
 * Run something on any number of servers: what, where, and one button. Every
 * change to a server is reviewed once; what only reads starts at once.
 */
export function RunPage() {
  const { clearRunPreset, dashboard, permissions, runPreset, scope } =
    useConsole();
  const { openJob, route, setTab } = useNavigation();
  const { operator } = dashboard;
  const wide = useMediaQuery("(min-width: 961px)");
  const [startWithScript, setStartWithScript] = useBrowserFlag(
    "vpsman.run.script",
    false,
  );
  const [leaveOutOffline, setLeaveOutOffline] = useBrowserFlag(
    "vpsman.run.leaveOutOffline",
    false,
  );
  const { drafts } = useRemoteBackground();
  const freshRun = () =>
    newRun(
      startWithScript ? "script" : "command",
      scope.active ? scope.fleetQuery.trim() : lastServers(),
    );
  // Another page is a step in the history, but not a new draft. Whoever asks
  // for something to run gets that, and nothing of an older draft.
  const untouched = useRef<RunState | null>(null);
  const [state, setState] = useHistoryEntryState<RunState>("run", (shown) => {
    const { run, servers } = drafts.current;
    if (!runPreset) {
      if (shown) return shown;
      if (run || servers !== null) {
        return forServers(run ?? freshRun(), servers);
      }
    }
    untouched.current = freshRun();
    return untouched.current;
  });
  useEffect(() => {
    // Until something is entered, the servers shown or used last are offered.
    if (state === untouched.current) return;
    drafts.current = {
      ...drafts.current,
      run: state,
      servers: serversOf(state),
    };
  }, [drafts, state]);
  const [showProblems, setShowProblems] = useState(false);
  const [planning, setPlanning] = useState<BackupScopeDraft | null>(null);
  const [scheduled, setScheduled] = useState<Partial<ScheduleDraft> | null>(null);
  const [savedTask, setSavedTask] = useState<SavedTask | null>(null);
  const [presetProblem, setPresetProblem] = useState<string | null>(null);
  const pageRef = useRef<HTMLFormElement>(null);
  const savedRef = useRef<HTMLElement>(null);

  // The page of the saved commands has the form beside the list. A narrow
  // screen shows the list alone; the form waits with everything in it.
  const onSaved = route.tab === "saved";
  const listOnly = onSaved && !wide;

  const { form } = state;
  const resolved = useServerResolution(state.servers);
  const resolution = {
    ...resolved,
    servers: fixedTargets(resolved.servers, state.fixedClientIds),
  };
  const { error: resolveError, retry, servers, state: resolving } = resolution;
  const need = needOfForm(form);
  const plan = useMemo(
    () => planRun(servers, { force: state.force, leaveOutOffline, need }),
    [leaveOutOffline, need, servers, state.force],
  );
  const stages = effectiveStages(state, plan);
  const missingRollback = dashboard.registeredUpdatesRequired &&
    form.kind === "agent-roll-back" && !form.agentRollBack.sha256.trim();
  const problems = missingRollback
    ? { sha256: "Enter the SHA-256 of a registered rollback file" }
    : showProblems ? runFormProblems(form) : {};
  const serversProblem =
    resolving === "invalid"
      ? resolveError
      : showProblems && resolving === "none"
        ? "Choose servers"
        : null;
  // Hold the version the operator actually loaded. A background refresh or
  // a command leaving the first page must not change the edit's destination.
  const saved = state.saved;
  const reads = onlyReads(form) && !state.staged;
  const limit = displayedTimeLimit(state);

  const onAccepted = useCallback(
    (job: { job_id: string }, _run: FrozenRun) => {
      rememberServers(state.servers);
      if (form.kind === "command" || form.kind === "script") {
        setStartWithScript(form.kind === "script");
      }
      // That is done. Back still finds it.
      drafts.current = { ...drafts.current, run: null, servers: null };
      openJob(job.job_id);
    },
    [drafts, form.kind, openJob, setStartWithScript, state.servers],
  );
  const review = useRunReview(onAccepted);
  const { close, prepare } = review;

  // What was reviewed must be what is on the page, so any change ends it.
  useLayoutEffect(close, [close, leaveOutOffline, state]);

  // Something else for the form. What somebody has entered stays in the step
  // before it, where Back finds it.
  const loaded = useRef<RunState | null>(null);
  const [loading, setLoading] = useState<RunState | null>(null);
  function load(next: RunState) {
    if (!isBlank(form) && state !== loaded.current) {
      pushHistoryEntry(window.location.href);
    }
    setLoading(next);
  }
  useEffect(() => {
    // After the draft has moved on to the new step, so it stays in the old one.
    if (!loading) return;
    loaded.current = loading;
    setState(loading);
    setLoading(null);
  }, [loading, setState]);

  const applied = useRef<string | null>(null);
  /** The step in the history that the form was last shown for. */
  const step = useRef<string | null>(null);
  const [focusOrder, setFocusOrder] = useState(false);
  useEffect(() => {
    if (!runPreset || applied.current === runPreset.requestId) return;
    applied.current = runPreset.requestId;
    const { problem, state: wanted } = withPreset(freshRun(), runPreset);
    if (wanted) {
      // Asked for on this very page, it has no step of its own yet.
      if (step.current === ensureHistoryEntryId()) load(wanted);
      else setState(wanted);
    }
    setPresetProblem(problem);
    setFocusOrder(!!runPreset.focusOrder && !!wanted?.staged);
    setShowProblems(false);
    clearRunPreset();
    // Once per request.
  }, [clearRunPreset, runPreset]);
  useEffect(() => {
    step.current = ensureHistoryEntryId();
  });

  // The shortcut asks for the order, below the update source and targets on
  // a phone. Focus the selected option without opening a native picker. Do
  // this only for that visit, never on a later edit or history restoration.
  useLayoutEffect(() => {
    if (!focusOrder) return;
    setFocusOrder(false);
    const form = pageRef.current;
    const order = form?.querySelector<HTMLElement>(".runOrder");
    const first = form?.querySelector(".runFirstServer");
    const footer = form?.querySelector(".runBar");
    if (!order || !first || !footer) return;
    order
      .querySelector<HTMLElement>('[aria-pressed="true"]')
      ?.focus({ preventScroll: true });
    if (
      first.getBoundingClientRect().bottom > footer.getBoundingClientRect().top
    ) {
      order.scrollIntoView({ block: "start" });
    }
  }, [focusOrder]);

  function change(part: Partial<RunState>) {
    setState((current) => ({ ...current, ...part }));
    setPresetProblem(null);
  }

  function submit() {
    if (!permissions.runJobs) return;
    const wrong =
      !!missingRollback ||
      Object.keys(runFormProblems(form)).length > 0 ||
      resolving === "none" ||
      resolving === "invalid" ||
      timeLimitProblem(limit) !== null ||
      (resolving === "ready" && stagesError(stages, plan.submitted) !== null);
    setShowProblems(wrong);
    if (wrong) {
      focusFirstMistake(pageRef.current);
      return;
    }
    const draft: RunDraft = {
      buildOperation: () => buildOperation(form),
      forceUnprivileged: state.force && need !== "any",
      leaveOutOffline,
      maxTimeoutSecs: state.timeLimitSecs,
      suggestedLimit: state.suggestedLimit,
      selectorExpression: state.servers.trim(),
      fixedClientIds: state.fixedClientIds,
      stages,
      unlockReason: `to run this on ${serverCount(plan.submitted.length)}`,
    };
    prepare(draft);
  }

  function loadSaved(command: CommandTemplateRecord) {
    const { fixedClientIds, servers } = state;
    const typed = !isBlank(form) && form !== loaded.current?.form;
    const next = withSavedCommand(
      // Of what somebody typed only the servers stay, where the command names
      // none. Without it, they and the order were chosen for what comes now.
      typed ? { ...freshRun(), fixedClientIds, servers } : state,
      command,
    );
    if (!next) return;
    if (listOnly) {
      // Without room beside the list, the form is a page of its own.
      setTab(null);
      setLoading(next);
    } else load(next);
    setShowProblems(false);
    setPresetProblem(null);
  }

  // On their own page the list comes first, and its search is where one starts.
  const findSaved =
    wide && onSaved && dashboard.commandTemplates.length > 0;
  useEffect(() => {
    if (!findSaved) return;
    // Whoever was faster than the list goes on where they are.
    const { activeElement } = document;
    if (
      pageRef.current?.contains(activeElement) ||
      activeElement?.closest("[data-overlay-part]")
    ) {
      return;
    }
    savedRef.current?.querySelector("input")?.focus({ preventScroll: true });
  }, [findSaved]);

  const count = plan.submitted.length;
  const onServers =
    resolving === "none" || count === 0 ? "" : ` on ${serverCount(count)}`;
  // Their own page says why there are none; beside a command nobody asked.
  const library = (permissions.readTemplates || (onSaved && operator)) && (
    <section
      aria-label="Saved commands"
      className="runLibrary"
      key="library"
      ref={savedRef}
    >
      {permissions.readTemplates ? (
        <SavedCommandList
          heading={onSaved ? undefined : "Saved commands"}
          onPage={onSaved}
          onTask={setSavedTask}
          onUse={loadSaved}
          used={saved}
        />
      ) : (
        <Empty title="Your account may not read saved commands" />
      )}
    </section>
  );
  const savedTasks = (
    <SavedCommandTask onClose={() => setSavedTask(null)} task={savedTask} />
  );
  if (listOnly) {
    return (
      <div className="runPage">
        {library}
        {savedTasks}
      </div>
    );
  }
  const what = (
    <section aria-label="What to run" className="runWhat" key="what">
      {presetProblem && <Notice tone="warn">{presetProblem}</Notice>}
      <WhatFields
        form={form}
        onChange={(next) => change({ form: next })}
        problems={problems}
        startsHere={!onSaved}
      />
      {!wide && isBlank(form) && !saved && permissions.readTemplates && (
        <SavedCommandPicks
          onShowAll={() => setTab("saved")}
          onUse={loadSaved}
        />
      )}
    </section>
  );
  const where = (
    <section aria-label="Where to run it" className="runWhere" key="where">
      <ServerPicker
        error={serversProblem}
        onChange={(value) => change({ servers: value, fixedClientIds: undefined })}
        resolution={resolution}
        value={state.servers}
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
          force={state.force}
          leaveOutOffline={leaveOutOffline}
          need={need}
          onForceChange={(force) => change({ force })}
          onLeaveOutOfflineChange={setLeaveOutOffline}
          servers={servers}
          staged={state.staged}
          waitSecs={limit ?? automaticJobTimeout()}
        />
      )}
      <RunOptions
        onStagedChange={(staged) => change({ staged })}
        onStagesChange={(next) => change({ stages: next })}
        onTimeLimitChange={(timeLimitSecs) => change({ timeLimitSecs, suggestedLimit: false })}
        servers={plan.submitted}
        staged={state.staged}
        stages={stages ?? state.stages}
        stagesProblem={
          showProblems ? stagesError(stages, plan.submitted) : null
        }
        timeLimitProblem={timeLimitProblem(limit)}
        timeLimitSecs={limit}
      />
      <OwnRecentRuns condition={RUN_JOBS} />
    </section>
  );
  return (
    <>
    {permissions.manageTemplates && (
      <PageActions>
        <SaveCommandButton
          onProblems={() => setShowProblems(true)}
          onSaved={(command) => change({ saved: command })}
          saved={saved}
          state={state}
        />
      </PageActions>
    )}
    <form
      aria-label="Run"
      className="runPage"
      noValidate
      onKeyDown={(event) => {
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          submit();
        }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      ref={pageRef}
    >
      <div className="runKinds">
        <KindChoice
          kind={form.kind}
          onChange={(kind) => {
            setState((current) => withKind(current, kind));
            setPresetProblem(null);
          }}
        />
        {saved && (
          <span className="runSaved">
            <Bookmark aria-hidden />
            {saved.name}
            <IconButton
              icon={X}
              label="Stop using the saved command"
              onClick={() => change({ saved: null })}
              size="sm"
            />
          </span>
        )}
      </div>
      <div className="runColumns" data-saved={onSaved || undefined}>
        {onSaved ? [library, what, where] : [what, where, wide && library]}
      </div>
      <footer className="runBar">
        <div>
          {review.error && !review.review && (
            <Notice tone="bad">{review.error}</Notice>
          )}
        </div>
        {permissions.manageSchedules &&
          (form.kind === "command" || form.kind === "script") && (
            <Button
              className="runSchedule"
              icon={CalendarClock}
              disabled={review.step !== "idle"}
              onClick={() =>
                setScheduled({
                  what: form.kind === "script" ? "script" : "command",
                  command: form.kind === "command" ? form.command.text : "",
                  terminal: form.kind === "command" && form.command.terminal,
                  script: form.kind === "script" ? form.script : "",
                  servers: serversOf(state),
                  name: saved?.name ?? "",
                  timeLimitSecs: limit,
                })
              }
            >
              Schedule
            </Button>
          )}
        {permissions.manageBackupPlans && form.kind === "backup" && (
          <Button
            className="runSchedule"
            icon={CalendarClock}
            disabled={review.step !== "idle"}
            onClick={() =>
              setPlanning({
                followSymlinks: form.backup.followLinks,
                includeAgentSettings: form.backup.agentSettings,
                paths: form.backup.paths,
                skipMissing: form.backup.skipMissing,
              })
            }
          >
            Create backup plan
          </Button>
        )}
        <span aria-hidden className="runKeys">
          <Kbd>{isMac ? "⌘" : "Ctrl"}</Kbd> <Kbd>Enter</Kbd>
        </span>
        <Button
          busy={review.step !== "idle" && !review.review}
          disabledReason={
            !permissions.runJobs &&
            "Your account can look at jobs, but not run anything"
          }
          icon={Play}
          type="submit"
          variant="primary"
        >
          {reads ? `Run${onServers}` : `Review run${onServers}`}
        </Button>
      </footer>
    </form>
    <RunReviewDialog
      confirmLabel={(run) =>
        runWords(run.operation, run.servers.length).confirmLabel
      }
      detail={(run) => <ReviewDetail run={run} />}
      review={review}
      title={(run) => runWords(run.operation, run.servers.length).title}
    />
    {planning && (
      <PlanEditor
        initial={{name: saved?.name ?? "", scope: planning}}
        servers={serversOf(state)}
        onClose={() => setPlanning(null)}
      />
    )}
    {scheduled && (
      <ScheduleEditor
        initial={scheduled}
        oneOffOptions={state.staged || leaveOutOffline}
        onClose={() => setScheduled(null)}
      />
    )}
    {savedTasks}
    </>
  );
}

/** Nobody has entered a command or a script yet. */
function isBlank(form: RunForm): boolean {
  return (
    (form.kind === "command" && !form.command.text.trim()) ||
    (form.kind === "script" && !form.script.trim())
  );
}

function ReviewDetail({ run }: { run: FrozenRun }) {
  const { effect } = runWords(run.operation, run.servers.length);
  return (
    <div className="runDetail">
      {effect && <p>{effect}</p>}
      <OperationDetail operation={run.operation} />
    </div>
  );
}
