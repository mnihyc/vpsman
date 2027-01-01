import { CirclePlay, Pause, Play } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { isBackupPlan } from "../../backups/planSchedule";
import type { ConsoleDataGridAction } from "../../components/ConsoleDataGrid";
import { useConfirm } from "../../console/confirm";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation } from "../../console/navigation";
import { errorText } from "../../errorText";
import type { PrivilegeMaterial } from "../../privilege";
import { wasUnanswered } from "../../runRequest";
import { serverCount } from "../../runTargets";
import {
  changeBlocked,
  END_PAUSE_MS,
  runsOnResume,
  signScheduleChange,
  type ScheduleChange,
} from "../../schedules/scheduleChanges";
import { scheduleState } from "../../schedules/scheduleState";
import type { CreateJobResponse, ScheduleRecord } from "../../types";
import { Button } from "../../ui/controls";
import { Notice, relativeTime, toast } from "../../ui/display";
import { formatMoment } from "../../utils";
import { PauseUntilDialog } from "./PauseUntilDialog";
import { ServerListReview } from "./ServerListReview";

const STILL_LOCKED = "Nothing was changed, because the console is still locked.";
const BUSY = "Another change is still being saved";
const MAY_HAVE_STARTED =
  "No answer from the control plane, so it may have started. Look at the recent runs before you try again.";

/** Backup plans are schedules; only the words differ. */
export type ScheduleNoun = "plan" | "schedule";

/**
 * Everything that can be done with a saved schedule except editing it. Used by
 * the lists and sheets of schedules and of backup plans. Render `dialogs` once
 * and `problem` where the person is looking.
 */
export function useScheduleActions(noun: ScheduleNoun = "schedule") {
  const { dashboard, permissions, privilege } = useConsole();
  const { openJob } = useNavigation();
  const confirm = useConfirm();
  const [pausing, setPausing] = useState<ScheduleRecord | null>(null);
  const [updating, setUpdating] = useState<ScheduleRecord[] | null>(null);
  const [failed, setFailed] = useState<{
    retry: () => void;
    text: string;
    title: string;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [runsStarted, setRunsStarted] = useState(0);
  const pendingRef = useRef(false);
  const latest = useRef(dashboard.schedules);
  latest.current = dashboard.schedules;

  /** Why the signed-in operator may not change these at all, or null. */
  const denied = permissions.manageSchedules
    ? null
    : `Your account may not change ${noun === "plan" ? "backup plans" : "schedules"}`;

  /** Why this change is not possible, in words, or null when it is. */
  function blocked(
    schedule: ScheduleRecord,
    type: ScheduleChange["type"],
  ): string | null {
    if (type === "run" && !permissions.runJobs) {
      return "Your account may not run jobs";
    }
    return denied ?? (pending ? BUSY : changeBlocked(schedule, type));
  }

  async function send(
    schedule: ScheduleRecord,
    change: ScheduleChange,
    material: PrivilegeMaterial,
  ): Promise<{ job?: CreateJobResponse; paused?: ScheduleRecord }> {
    // A refresh may replace the list while a review or unlock is open.
    // The operator authorized the displayed revision only.
    const live = latest.current.find((item) => item.id === schedule.id);
    if (live && live.definition_revision !== schedule.definition_revision) {
      throw new Error(`The ${noun} changed. Close this and review the current command and servers.`);
    }
    const request = {
      expected_definition_revision: schedule.definition_revision,
      confirmed: true,
      privilege_assertion: await signScheduleChange(schedule, change, material),
    };
    switch (change.type) {
      case "delete":
        await dashboard.deleteSchedule(schedule.id, request);
        break;
      case "pause":
        return { paused: await dashboard.disableSchedule(schedule.id, request) };
      case "pause_until":
        await dashboard.deferSchedule(schedule.id, {
          deferred_until: change.until,
          reason: change.reason.trim() || null,
          ...request,
        });
        break;
      case "resume":
        await dashboard.enableSchedule(schedule.id, request);
        break;
      case "run":
        return { job: await dashboard.applyScheduleNow(schedule.id, request) };
    }
    return {};
  }

  /** One change at a time; another one has to wait until it is saved. */
  async function exclusively<T>(work: () => Promise<T>): Promise<T> {
    if (pendingRef.current) throw new Error(`${BUSY}. Try again in a moment.`);
    pendingRef.current = true;
    setPending(true);
    try {
      return await work();
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  /** Small and reversible: done at once, with a way back. */
  async function act(
    schedule: ScheduleRecord,
    change: ScheduleChange,
    { failedTitle, onDone, reason }: {
      failedTitle: string;
      onDone: (updated?: ScheduleRecord) => void;
      reason: string;
    },
  ) {
    setFailed(null);
    const material = await privilege.ensure(reason);
    if (!material) return;
    try {
      const saved = await exclusively(() => send(schedule, change, material));
      onDone(saved.paused);
    } catch (error) {
      setFailed({
        retry: () =>
          void act(schedule, change, { failedTitle, onDone, reason }),
        text: errorText(error),
        title: failedTitle,
      });
    }
  }

  function pause(schedule: ScheduleRecord) {
    void act(schedule, { type: "pause" }, {
      failedTitle: `${schedule.name} could not be paused`,
      onDone: (paused) =>
        toast({
          action: paused ? { label: "Undo", onClick: () => resume(paused) } : undefined,
          detail:
            schedule.trigger_kind === "event"
              ? "Alerts are ignored until you resume it."
              : undefined,
          title: `${schedule.name} paused`,
        }),
      reason: `to pause ${schedule.name}`,
    });
  }

  /** Ends a pause of either kind. Asks first when that starts a run at once. */
  function resume(record: ScheduleRecord) {
    const until = scheduleState(record).code === "paused_until";
    const change = (): ScheduleChange =>
      until
        ? {
            reason: "",
            type: "pause_until",
            until: new Date(Date.now() + END_PAUSE_MS).toISOString(),
          }
        : { type: "resume" };
    const done = () =>
      toast({
        detail: until ? "It is on again in a few seconds." : undefined,
        title: `${record.name} resumed`,
      });
    const reason = `to resume ${record.name}`;
    const again =
      record.max_failures >= 0 && record.failure_count > record.max_failures;
    if (!runsOnResume(record) && !again) {
      void act(record, change(), {
        failedTitle: `${record.name} could not be resumed`,
        onDone: done,
        reason,
      });
      return;
    }
    const servers = serverCount(record.target_client_ids.length);
    void confirm({
      confirmLabel: runsOnResume(record) ? "Resume and run" : "Resume",
      detail: [
        runsOnResume(record) &&
          `A run was due ${relativeTime(record.next_run_at ?? "")} and has not happened, so it starts on ${servers} right away. To skip it, edit the ${noun} and turn it on there.`,
        again &&
          "Failed runs are still being counted: it pauses again at the next failure.",
      ]
        .filter(Boolean)
        .join(" "),
      run: async () => {
        const material = await privilege.ensure(reason);
        if (!material) throw new Error(STILL_LOCKED);
        await exclusively(() => send(record, change(), material));
        done();
      },
      title: `Resume ${record.name}?`,
    });
  }

  function runNow(schedule: ScheduleRecord) {
    const servers = serverCount(schedule.target_client_ids.length);
    void confirm({
      confirmLabel: `Run on ${servers}`,
      detail: `Starts on ${servers} right away. Its usual times stay as they are.`,
      run: async () => {
        const material = await privilege.ensure(`to run ${schedule.name}`);
        if (!material) throw new Error(STILL_LOCKED);
        const { job } = await exclusively(() =>
          send(schedule, { type: "run" }, material),
        ).catch((error: unknown) => {
          // The control plane gives this job its id, so asking twice runs twice.
          throw wasUnanswered(error) ? new Error(MAY_HAVE_STARTED) : error;
        });
        if (!job) return;
        setRunsStarted((count) => count + 1);
        toast({
          action: { label: "Open job", onClick: () => openJob(job.job_id) },
          title: `${schedule.name} started on ${serverCount(job.target_count)}`,
          tone: "info",
        });
      },
      title: `Run ${schedule.name} now?`,
    });
  }

  function remove(schedule: ScheduleRecord, onDeleted?: () => void) {
    const servers = serverCount(schedule.target_client_ids.length);
    void confirm({
      confirmLabel: `Delete ${noun}`,
      detail:
        noun === "plan"
          ? `No more backups are made of ${servers}. Backups it already made stay, but are no longer cleaned up.`
          : `It no longer runs on ${servers}. Its past jobs stay in the history.`,
      run: async () => {
        const material = await privilege.ensure(`to delete ${schedule.name}`);
        if (!material) throw new Error(STILL_LOCKED);
        await exclusively(() =>
          send(schedule, { type: "delete" }, material),
        );
        toast({ title: noun === "plan" ? "Plan deleted" : "Schedule deleted" });
        onDeleted?.();
      },
      title: `Delete ${schedule.name}?`,
      tone: "danger",
    });
  }

  async function pauseUntil(
    schedule: ScheduleRecord,
    until: string,
    reason: string,
  ): Promise<boolean> {
    const material = await privilege.ensure(`to pause ${schedule.name}`);
    if (!material) return false;
    await exclusively(() =>
      send(
        schedule,
        { reason, type: "pause_until", until },
        material,
      ),
    );
    toast({ title: `${schedule.name} paused until ${formatMoment(until)}` });
    return true;
  }

  /** One change as an entry of a list row's menu. */
  function rowAction(
    type: ScheduleChange["type"],
    action: Omit<ConsoleDataGridAction<ScheduleRecord>, "onSelect"> & {
      onSelect: (schedule: ScheduleRecord) => void;
    },
  ): ConsoleDataGridAction<ScheduleRecord> {
    return {
      ...action,
      description: ([schedule]) => (schedule && blocked(schedule, type)) || "",
      disabled: ([schedule]) => !schedule || blocked(schedule, type) !== null,
      onSelect: ([schedule]) => action.onSelect(schedule),
    };
  }

  /** What can be done from a list row; the sheet offers the same. */
  function rowActions(): ConsoleDataGridAction<ScheduleRecord>[] {
    const paused = (schedule: ScheduleRecord) =>
      !schedule.enabled || scheduleState(schedule).code === "paused_until";
    return [
      rowAction("run", {
        hidden: ([schedule]) => schedule.trigger_kind === "event",
        label: "Run now",
        onSelect: runNow,
        quick: Play,
      }),
      rowAction("resume", {
        hidden: ([schedule]) => !paused(schedule),
        label: "Resume",
        onSelect: resume,
        quick: CirclePlay,
      }),
      rowAction("pause", {
        hidden: ([schedule]) => !schedule.enabled,
        label: "Pause",
        onSelect: pause,
        quick: Pause,
      }),
      rowAction("pause_until", {
        hidden: ([schedule]) => !schedule.enabled,
        label: "Pause until",
        onSelect: setPausing,
      }),
    ];
  }

  const dialogs: ReactNode = (
    <>
      <PauseUntilDialog
        onClose={() => setPausing(null)}
        onPause={pauseUntil}
        schedule={pausing}
      />
      <ServerListReview
        noun={noun}
        onClose={() => setUpdating(null)}
        schedules={updating}
      />
    </>
  );

  const problem: ReactNode = failed && (
    <Notice
      action={
        <Button onClick={failed.retry} size="sm">
          Try again
        </Button>
      }
      onDismiss={() => setFailed(null)}
      title={failed.title}
      tone="bad"
    >
      {failed.text}
    </Notice>
  );

  return {
    askPauseUntil: setPausing,
    blocked,
    /** Comes last in a menu, after everything that can be taken back. */
    deleteAction: () =>
      rowAction("delete", {
        label: "Delete",
        onSelect: (schedule) => remove(schedule),
        separatorBefore: true,
        tone: "danger",
      }),
    denied,
    editDenied: (record: ScheduleRecord | undefined) =>
      record && isBackupPlan(record) && !permissions.manageBackupPlans
        ? "Your account may not edit backup plans"
        : denied,
    dialogs,
    pause,
    pending,
    problem,
    remove,
    resume,
    rowActions,
    runNow,
    runsStarted,
    /** Reviews what would change in the saved server lists. */
    updateServers: setUpdating,
  };
}

export type ScheduleActions = ReturnType<typeof useScheduleActions>;
