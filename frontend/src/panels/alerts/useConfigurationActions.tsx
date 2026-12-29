import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ConsoleDataGridAction } from "../../components/ConsoleDataGrid";
import { useConfirm } from "../../console/confirm";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation } from "../../console/navigation";
import type { AlertConfigurationBulkRequest } from "../../types";
import { toast } from "../../ui/display";
import { ActionFailure, type Failure } from "./ActionFailure";
import { alertErrorText } from "./alertErrors";
import { configurationRequest } from "./configurationRequest";
import { useLatestCallback } from "./useLatestCallback";

type Configured = {
  enabled: boolean;
  id: string;
  name: string;
  updated_at: string;
};

/**
 * Turning rules, webhooks or destinations on or off and deleting them. Harmless
 * changes happen at once; the rest asks first and says what it sets off.
 */
export function useConfigurationActions<T extends Configured>({
  deleteDetail,
  items,
  mutate,
  noun,
  switchDetail,
  wayOut,
}: {
  deleteDetail: (chosen: readonly T[]) => ReactNode;
  /** The live list, so that a retry carries the current versions. */
  items: readonly T[];
  mutate: (request: AlertConfigurationBulkRequest) => Promise<unknown>;
  /** "rule": used in buttons, questions and messages. */
  noun: string;
  /** What to say before switching, or null when nobody has to be asked. */
  switchDetail: (enabled: boolean, chosen: readonly T[]) => ReactNode | null;
  /** Another way to do what was refused, where trying again cannot help. */
  wayOut?: (
    error: unknown,
    enabled: boolean,
    chosen: readonly T[],
  ) => Failure | null;
}) {
  const { permissions } = useConsole();
  const { route } = useNavigation();
  const confirm = useConfirm();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<Failure | null>(null);
  const allowed = permissions.manageAlerts;
  // Each page and sheet shows only what went wrong while it was open.
  useEffect(() => setFailed(null), [route.item, route.tab]);
  const named = (chosen: readonly T[]) =>
    chosen.length === 1 ? `"${chosen[0].name}"` : `${chosen.length} ${noun}s`;
  const button = (verb: string, chosen: readonly T[]) =>
    chosen.length === 1
      ? `${verb} ${noun}`
      : `${verb} ${chosen.length} ${noun}s`;

  async function run(
    action: AlertConfigurationBulkRequest["action"],
    chosen: readonly T[],
  ) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await mutate(configurationRequest(action, chosen));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function switchNow(enabled: boolean, chosen: readonly T[]) {
    const word = enabled ? "on" : "off";
    const ids = new Set(chosen.map(({ id }) => id));
    setFailed(null);
    try {
      await run(enabled ? "enable" : "disable", chosen);
      toast({ title: `${named(chosen)} turned ${word}` });
    } catch (error) {
      setFailed(
        wayOut?.(error, enabled, chosen) ?? {
          action: {
            label: "Try again",
            onClick: () =>
              void switchNow(
                enabled,
                items.filter(({ id }) => ids.has(id)),
              ),
          },
          text: alertErrorText(error),
          title: `Could not turn ${word} ${named(chosen)}`,
        },
      );
    }
  }

  function setEnabled(enabled: boolean, picked: readonly T[]) {
    const chosen = picked.filter((item) => item.enabled !== enabled);
    if (!allowed || running.current || chosen.length === 0) return;
    const detail = switchDetail(enabled, chosen);
    if (detail === null) {
      void switchNow(enabled, chosen);
      return;
    }
    const word = enabled ? "on" : "off";
    void confirm({
      confirmLabel: button(`Turn ${word}`, chosen),
      detail,
      run: async () => {
        setFailed(null);
        try {
          await run(enabled ? "enable" : "disable", chosen);
        } catch (error) {
          const other = wayOut?.(error, enabled, chosen);
          if (!other) return readable(error);
          // Asking again would not help, so the question makes way for it.
          setFailed(other);
          return;
        }
        toast({ title: `${named(chosen)} turned ${word}` });
      },
      title: `Turn ${word} ${named(chosen)}?`,
      tone: "warning",
    });
  }

  function remove(chosen: readonly T[], onDone?: () => void) {
    if (!allowed || running.current || chosen.length === 0) return;
    void confirm({
      confirmLabel: button("Delete", chosen),
      detail: (
        <>
          {chosen.length > 1 && (
            <p>{chosen.map(({ name }) => name).join(", ")}</p>
          )}
          <p>{deleteDetail(chosen)}</p>
        </>
      ),
      run: async () => {
        await run("delete", chosen).catch(readable);
        toast({ title: `${named(chosen)} deleted` });
        onDone?.();
      },
      title: `Delete ${named(chosen)}?`,
      tone: "danger",
    });
  }

  const failure: ReactNode = failed && (
    <ActionFailure failure={failed} onDismiss={() => setFailed(null)} />
  );
  return {
    allowed,
    busy,
    failure,
    remove: useLatestCallback(remove),
    setEnabled: useLatestCallback(setEnabled),
  };
}

export type ConfigurationActions<T extends Configured> = ReturnType<
  typeof useConfigurationActions<T>
>;

/** The same three actions for the bulk bar and the menu of a row. */
export function configurationGridActions<T extends Configured>(
  actions: ConfigurationActions<T>,
): ConsoleDataGridAction<T>[] {
  if (!actions.allowed) return [];
  return [
    {
      disabled: () => actions.busy,
      hidden: (chosen) => chosen.every(({ enabled }) => enabled),
      label: "Turn on",
      onSelect: (chosen) => actions.setEnabled(true, chosen),
    },
    {
      disabled: () => actions.busy,
      hidden: (chosen) => chosen.every(({ enabled }) => !enabled),
      label: "Turn off",
      onSelect: (chosen) => actions.setEnabled(false, chosen),
    },
    {
      disabled: () => actions.busy,
      label: "Delete…",
      onSelect: (chosen) => actions.remove(chosen),
      separatorBefore: true,
      tone: "danger",
    },
  ];
}

/** The dialog shows the message of the error, so make it a plain sentence. */
export function readable(error: unknown): never {
  throw new Error(alertErrorText(error));
}
