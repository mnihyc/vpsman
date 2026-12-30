import { Bookmark, CalendarClock, ChevronDown, Play, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { scopeFromRecord, type BackupScopeDraft } from "../../backups/backupScope";
import { OperationDetail } from "../../components/OperationDetail";
import { RunReviewDialog } from "../../components/RunReviewDialog";
import { ServerPicker, TargetSummary } from "../../components/ServerPicker";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation } from "../../console/navigation";
import { useHistoryEntryState } from "../../historyEntryState";
import { useBrowserFlag } from "../../hooks/useBrowserFlag";
import { useRunReview, type RunDraft } from "../../hooks/useRunReview";
import { useServerResolution } from "../../hooks/useServerResolution";
import { PlanEditor } from "../backups/PlanEditor";
import { ScheduleEditor } from "../automation/ScheduleEditor";
import type { ScheduleDraft } from "../../schedules/scheduleDraft";
import { exactServerExpression } from "../../serverChoice";
import { automaticJobTimeout } from "../../jobMaxTimeout";
import type { FrozenRun } from "../../runRequest";
import { fixedTargets, planRun, serverCount } from "../../runTargets";
import type { CommandTemplateRecord } from "../../types";
import { Button, IconButton, Menu, Segmented } from "../../ui/controls";
import { Kbd, Notice } from "../../ui/display";
import { PageActions } from "../../ui/page";
import { focusFirstMistake } from "../../ui/firstMistake";
import "../../ui/pages/jobs.css";
import { buildOperation, runFormProblems, type RunKind } from "./runForm";
import { RunOptions } from "./RunOptions";
import {
  displayedTimeLimit,
  effectiveStages,
  lastServers,
  needOfForm,
  newRun,
  onlyReads,
  rememberServers,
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
  SavedCommandPicks,
  SavedCommands,
} from "./SavedCommands";
import { WhatFields } from "./WhatFields";

const MORE_KINDS: ReadonlyArray<{
  detail: string;
  kind: RunKind;
  label: string;
}> = [
  { detail: "Keep files and settings as a backup", kind: "backup", label: "Backup" },
  { detail: "What runs there right now", kind: "processes", label: "List processes" },
  { detail: "Who is logged in", kind: "users", label: "List users" },
  { detail: "Start, stop or read a supervised one", kind: "managed-process", label: "Managed process" },
  { detail: "Find, download and switch to a new build", kind: "agent-check", label: "Update agent" },
  { detail: "Keep one exact build ready to switch to", kind: "agent-install", label: "Download agent build" },
  { detail: "Use a build that is already there", kind: "agent-switch", label: "Switch agent build" },
  { detail: "Put the previous build back", kind: "agent-roll-back", label: "Roll back agent" },
  { detail: "Fill in older traffic", kind: "vnstat", label: "Import vnStat traffic" },
];

/** Files are collected on their own tab; this opens from what was saved or run before. */
const READ_FILE = { kind: "read-file", label: "Read a file" } as const;

const isMac = /mac|iphone|ipad/i.test(navigator.platform);

/**
 * Run something on any number of servers: what, where, and one button. Every
 * change to a server is reviewed once; what only reads starts at once.
 */
export function RunPage() {
  const { clearRunPreset, dashboard, permissions, runPreset, scope } =
    useConsole();
  const { go, openJob, route, setTab } = useNavigation();
  const { commandTemplates, commandTemplatesTruncated } = dashboard;
  const [startWithScript, setStartWithScript] = useBrowserFlag(
    "vpsman.run.script",
    false,
  );
  const [leaveOutOffline, setLeaveOutOffline] = useBrowserFlag(
    "vpsman.run.leaveOutOffline",
    false,
  );
  // Opening the saved commands is a step in the history, but not a new draft.
  const [state, setState] = useHistoryEntryState<RunState>(
    "run",
    (shown) =>
      shown ??
      newRun(
        startWithScript ? "script" : "command",
        scope.active ? scope.fleetQuery.trim() : lastServers(),
      ),
  );
  const [showProblems, setShowProblems] = useState(false);
  const [planning, setPlanning] = useState<BackupScopeDraft | null>(null);
  const [scheduled, setScheduled] = useState<Partial<ScheduleDraft> | null>(null);
  const [presetProblem, setPresetProblem] = useState<string | null>(null);
  const pageRef = useRef<HTMLFormElement>(null);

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
      openJob(job.job_id);
    },
    [form.kind, openJob, setStartWithScript, state.servers],
  );
  const review = useRunReview(onAccepted);
  const { close, prepare } = review;

  // What was reviewed must be what is on the page, so any change ends it.
  useLayoutEffect(close, [close, leaveOutOffline, state]);

  const applied = useRef<string | null>(null);
  const focusOrder = useRef(false);
  useEffect(() => {
    if (!runPreset || applied.current === runPreset.requestId) return;
    const result = withPreset(
      state,
      runPreset,
      commandTemplates,
      commandTemplatesTruncated ||
        (commandTemplates.length > 0 && !dashboard.jobsLoading),
    );
    if (!result) return;
    applied.current = runPreset.requestId;
    setPresetProblem(result.problem);
    if (result.state) {
      focusOrder.current = !!runPreset.focusOrder && result.state.staged;
      setState(result.state);
    }
    setShowProblems(false);
    clearRunPreset();
  }, [
    clearRunPreset,
    commandTemplates,
    commandTemplatesTruncated,
    dashboard.jobsLoading,
    runPreset,
    setState,
    state,
  ]);

  // The shortcut asks for the order, below the update source and targets on
  // a phone. Focus the selected option without opening a native picker. Do
  // this only for that visit, never on a later edit or history restoration.
  useLayoutEffect(() => {
    if (!focusOrder.current) return;
    focusOrder.current = false;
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
  }, [state]);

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

  function recurringServers() {
    return state.fixedClientIds
      ? exactServerExpression(state.fixedClientIds)
      : state.servers;
  }

  function loadSaved(command: CommandTemplateRecord) {
    const next = withSavedCommand(state, command);
    if (!next) return;
    setState(next);
    setShowProblems(false);
    setPresetProblem(null);
    setTab(null, { replace: true });
  }

  const empty =
    (form.kind === "command" && !form.command.text.trim()) ||
    (form.kind === "script" && !form.script.trim());
  const more = [...MORE_KINDS, READ_FILE].find(({ kind }) => kind === form.kind);
  const count = plan.submitted.length;
  const where = resolving === "none" || count === 0 ? "" : ` on ${serverCount(count)}`;
  return (
    <>
    <PageActions>
      {permissions.readTemplates && <Button icon={Bookmark} onClick={() => setTab("saved")}>
        Saved commands
      </Button>}
      {permissions.manageTemplates && <SaveCommandButton
        onProblems={() => setShowProblems(true)}
        onSaved={(command) => change({ saved: command })}
        saved={saved}
        state={state}
      />}
    </PageActions>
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
      <div className="runColumns">
        <section aria-label="What to run" className="runWhat">
          <div className="runKinds">
            <Segmented<RunKind>
              label="Kind of job"
              onChange={(kind) => setState((current) => withKind(current, kind))}
              options={[
                { label: "Command", value: "command" },
                { label: "Script", value: "script" },
                ...(more ? [{ label: more.label, value: more.kind }] : []),
              ]}
              value={form.kind}
            />
            <Menu
              align="start"
              items={[
                ...MORE_KINDS.map(({ detail, kind, label }, index) => ({
                  description: detail,
                  key: kind,
                  label,
                  onSelect: () => setState((current) => withKind(current, kind)),
                  separatorBefore: index === 4 || index === 8,
                })),
                {
                  description: "Collect, compare, send, change or delete them",
                  label: "Files on many servers",
                  onSelect: () => go("Remote Operations", "bulk_files"),
                  separatorBefore: true,
                },
                {
                  description: "Work on one server interactively",
                  label: "Terminal",
                  onSelect: () => go("Remote Operations", "terminal"),
                },
              ]}
              label="More kinds of jobs"
              trigger={
                <Button iconRight={ChevronDown} variant="quiet">
                  More
                </Button>
              }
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
          {presetProblem && <Notice tone="warn">{presetProblem}</Notice>}
          <WhatFields
            form={form}
            onChange={(next) => change({ form: next })}
            problems={problems}
          />
          {empty && !saved && permissions.readTemplates && (
            <SavedCommandPicks
              onShowAll={() => setTab("saved")}
              onUse={loadSaved}
            />
          )}
        </section>
        <section aria-label="Where to run it" className="runWhere">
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
            onTerminalChange={(terminal) =>
              change({
                form: { ...form, command: { ...form.command, terminal } },
              })
            }
            onTimeLimitChange={(timeLimitSecs) => change({ timeLimitSecs, suggestedLimit: false })}
            servers={plan.submitted}
            staged={state.staged}
            stages={stages ?? state.stages}
            stagesProblem={
              showProblems ? stagesError(stages, plan.submitted) : null
            }
            terminal={form.kind === "command" ? form.command.terminal : null}
            timeLimitProblem={timeLimitProblem(limit)}
            timeLimitSecs={limit}
          />
        </section>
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
                  servers: recurringServers(),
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
            onClick={() => {
              const operation = buildOperation(form);
              if (operation.type === "backup") setPlanning(scopeFromRecord(operation));
            }}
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
          {reads ? `Run${where}` : `Review run${where}`}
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
        servers={recurringServers()}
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
    <SavedCommands
      onClose={() => setTab(null)}
      onUse={loadSaved}
      open={route.tab === "saved"}
    />
    </>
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
