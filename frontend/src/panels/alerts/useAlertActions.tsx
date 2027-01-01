import { BellOff, CircleCheckBig, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useConsole } from "../../console/ConsoleContext";
import type { ConsoleDataGridAction } from "../../components/ConsoleDataGrid";
import type { FleetAlertRecord } from "../../types";
import { toast } from "../../ui/display";
import { ActionFailure, type Failure } from "./ActionFailure";
import {
  alertChangeRequest,
  alertsFor,
  canUndoChange,
  closeRequest,
  MAX_ALERTS_PER_CHANGE,
  stillAsChosen,
  undoRequest,
  type AlertAction,
} from "./alertActions";
import { alertErrorText } from "./alertErrors";
import { CloseAlertsDialog } from "./CloseAlertsDialog";
import { timeWords } from "./checkWords";
import { MuteDialog } from "./MuteDialog";
import { useLatestCallback } from "./useLatestCallback";

const DONE: Record<AlertAction, string> = {
  acknowledge: "acknowledged",
  clear: "reopened",
  escalate: "marked urgent",
  mute: "muted",
};
const FAILED: Record<AlertAction, string> = {
  acknowledge: "acknowledge",
  clear: "reopen",
  escalate: "mark as urgent",
  mute: "mute",
};

export function alertCount(count: number): string {
  return count === 1 ? "1 alert" : `${count.toLocaleString("en")} alerts`;
}

/**
 * Everything a person can do with alerts. Acknowledge, urgent and reopen
 * happen at once; muting asks for how long, closing asks for a reason.
 * Place `dialogs` once on the page and `failure` where the action was started.
 */
export function useAlertActions(
  /** The newest version of the alerts that can be chosen. */
  current: readonly FleetAlertRecord[],
  onDone?: () => void,
) {
  const { dashboard, permissions } = useConsole();
  const allowed = permissions.manageAlerts;
  const busyRef = useRef(false);
  const currentRef = useRef(current);
  currentRef.current = current;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<Failure | null>(null);
  const [asking, setAsking] = useState<{
    alerts: FleetAlertRecord[];
    kind: "close" | "mute";
  } | null>(null);

  // The form is about the alerts as they were; when one of them changed, what
  // the person decided no longer applies.
  useEffect(() => {
    if (
      asking &&
      !busyRef.current &&
      !stillAsChosen(
        asking.alerts,
        current,
        asking.kind === "close" ? "close" : "change",
      )
    ) {
      setAsking(null);
      toast({
        detail: "Check the list and choose again.",
        title: "An alert changed meanwhile",
        tone: "info",
      });
    }
  }, [asking, current]);

  async function once(work: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await work();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function send(
    action: AlertAction,
    alerts: FleetAlertRecord[],
    options: { mutedForSecs?: number; note?: string } = {},
  ) {
    const { states } = await dashboard.bulkUpdateFleetAlertStates(
      alertChangeRequest(action, alerts, options),
    );
    const title =
      action === "mute" && options.mutedForSecs
        ? `${alertCount(alerts.length)} muted for ${timeWords(options.mutedForSecs)}`
        : `${alertCount(alerts.length)} ${DONE[action]}`;
    toast({
      action: canUndoChange(alerts)
        ? { label: "Undo", onClick: () => void undo(states) }
        : undefined,
      title,
    });
    onDone?.();
  }

  async function undo(
    states: Awaited<
      ReturnType<typeof dashboard.bulkUpdateFleetAlertStates>
    >["states"],
  ) {
    try {
      await dashboard.bulkUpdateFleetAlertStates(undoRequest(states));
      toast({ title: `${alertCount(states.length)} reopened` });
    } catch (error) {
      toast({
        detail: alertErrorText(error),
        title: "Could not undo",
        tone: "bad",
      });
    }
  }

  function change(action: AlertAction, alerts: readonly FleetAlertRecord[]) {
    const targets = alertsFor(action, alerts);
    if (!allowed || targets.length === 0) return;
    if (targets.length > MAX_ALERTS_PER_CHANGE) {
      setFailed({
        action: null,
        text: `Choose at most ${MAX_ALERTS_PER_CHANGE.toLocaleString("en")} at a time.`,
        title: "Too many alerts",
      });
      return;
    }
    if (action === "mute") {
      setFailed(null);
      setAsking({ alerts: targets, kind: "mute" });
      return;
    }
    const ids = new Set(targets.map((alert) => alert.id));
    void once(async () => {
      setFailed(null);
      try {
        await send(action, targets);
      } catch (error) {
        setFailed({
          action: {
            label: "Try again",
            // A failed change reloads the alerts, so try with what they are now.
            onClick: () =>
              change(
                action,
                currentRef.current.filter((alert) => ids.has(alert.id)),
              ),
          },
          text: alertErrorText(error),
          title: `Could not ${FAILED[action]} ${alertCount(targets.length)}`,
        });
      }
    });
  }

  function close(alerts: readonly FleetAlertRecord[]) {
    const targets = alertsFor("close", alerts);
    if (
      !allowed ||
      targets.length === 0 ||
      targets.length > MAX_ALERTS_PER_CHANGE
    ) {
      return;
    }
    setFailed(null);
    setAsking({ alerts: targets, kind: "close" });
  }

  const dialogs: ReactNode = (
    <>
      <MuteDialog
        alerts={asking?.kind === "mute" ? asking.alerts : null}
        onClose={() => setAsking(null)}
        onMute={async (mutedForSecs, note) => {
          if (asking?.kind !== "mute") return;
          await once(() => send("mute", asking.alerts, { mutedForSecs, note }));
          setAsking(null);
        }}
      />
      <CloseAlertsDialog
        alerts={asking?.kind === "close" ? asking.alerts : null}
        onClose={() => setAsking(null)}
        onConfirm={async (reason) => {
          if (asking?.kind !== "close") return;
          await once(async () => {
            await dashboard.resolveFleetAlert(
              closeRequest(asking.alerts, reason),
            );
            toast({ title: `${alertCount(asking.alerts.length)} closed` });
            onDone?.();
          });
          setAsking(null);
        }}
      />
    </>
  );

  const failure: ReactNode = failed && (
    <ActionFailure failure={failed} onDismiss={() => setFailed(null)} />
  );

  return {
    allowed,
    busy,
    change: useLatestCallback(change),
    close: useLatestCallback(close),
    dialogs,
    failure,
  };
}

export type AlertActions = ReturnType<typeof useAlertActions>;

/** The same actions for a row, its right-click menu and the selection bar. */
export function alertGridActions(
  actions: AlertActions,
): ConsoleDataGridAction<FleetAlertRecord>[] {
  if (!actions.allowed) return [];
  const action = (
    kind: AlertAction | "close",
    label: string,
    quick?: LucideIcon,
  ): ConsoleDataGridAction<FleetAlertRecord> => ({
    description: (alerts) =>
      alertsFor(kind, alerts).length > MAX_ALERTS_PER_CHANGE
        ? `At most ${MAX_ALERTS_PER_CHANGE.toLocaleString("en")} at a time`
        : "",
    disabled: (alerts) => {
      const count = alertsFor(kind, alerts).length;
      return actions.busy || count === 0 || count > MAX_ALERTS_PER_CHANGE;
    },
    hidden: (alerts) => alertsFor(kind, alerts).length === 0,
    label,
    onSelect: (alerts) =>
      kind === "close" ? actions.close(alerts) : actions.change(kind, alerts),
    quick,
  });
  return [
    action("acknowledge", "Acknowledge"),
    action("mute", "Mute", BellOff),
    action("escalate", "Mark urgent"),
    action("clear", "Reopen"),
    action("close", "Close", CircleCheckBig),
  ];
}
