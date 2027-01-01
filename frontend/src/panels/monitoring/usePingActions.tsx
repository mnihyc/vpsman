import { Pause, Pencil, Play } from "lucide-react";
import type { ReactNode } from "react";
import type { ConsoleDataGridAction } from "../../components/ConsoleDataGrid";
import { useConfirm } from "../../console/confirm";
import { useServers } from "../../console/navigation";
import {
  pingRefusal,
  serversChange,
  syncOutcome,
  uniqueSorted,
  type SyncOutcome,
} from "../../monitoring/pingTargets";
import type { PingTargetsData } from "../../monitoring/usePingTargets";
import { ServerNames } from "../../servers/ServerNames";
import type { PingTargetView } from "../../types";
import { toast } from "../../ui/display";
import { ServerChanges, serverCount } from "./ServerChanges";

/** Something that did not work everywhere and has to be read. */
export type PingReport = { detail: ReactNode; title: string };

export type PingActions = {
  forOne: ConsoleDataGridAction<PingTargetView>[];
  forRows: ConsoleDataGridAction<PingTargetView>[];
  pause: (targets: PingTargetView[]) => void;
  remove: (targets: PingTargetView[]) => void;
  resume: (targets: PingTargetView[]) => void;
  updateServers: (targets: PingTargetView[]) => void;
};

const CANNOT_CHECK =
  "The control plane cannot tell which servers match right now";

/** What can be done with ping targets, each with its question first. */
export function usePingActions({
  data,
  onDeleted,
  onEdit,
  onReport,
  reason,
}: {
  data: PingTargetsData;
  onDeleted: (ids: string[]) => void;
  onEdit: (id: string) => void;
  onReport: (report: PingReport | null) => void;
  /** Why this account may not change anything. */
  reason: string | null;
}): PingActions {
  const confirm = useConfirm();
  const { name } = useServers();
  const words = (error: unknown) => new Error(pingRefusal(error, name).message);

  function change(
    action: "delete" | "disable" | "enable",
    targets: PingTargetView[],
  ) {
    const what = targetsText(targets);
    const text = {
      delete: {
        detail:
          "Its settings and all its results are deleted. This cannot be undone.",
        done: `${what} deleted`,
        label: "Delete",
        many: "Their settings and all their results are deleted. This cannot be undone.",
      },
      disable: {
        detail:
          "Its servers stop checking it. When you resume it, its history starts again.",
        done: `${what} paused`,
        label: "Pause",
        many: "Their servers stop checking them. When you resume them, their history starts again.",
      },
      enable: {
        detail: "Its servers check it again. Its history starts anew.",
        done: `${what} resumed`,
        label: "Resume",
        many: "Their servers check them again. Their history starts anew.",
      },
    }[action];
    const servers = new Set(targets.flatMap((row) => row.target_client_ids));
    const cards = targets.reduce((sum, row) => sum + row.primary_count, 0);
    void confirm({
      confirmLabel: text.label,
      detail: targets.length === 1 ? text.detail : text.many,
      items: [
        ...(targets.length > 1
          ? [
              {
                label: "Ping targets",
                value: targets.map((target) => target.name).join(", "),
              },
            ]
          : []),
        { label: "Checked by", value: serverCount(servers.size) },
        ...(cards > 0 && action !== "enable"
          ? [
              {
                label: "Shown on",
                value: `the ${cards === 1 ? "card" : "cards"} of ${serverCount(cards)}`,
              },
            ]
          : []),
      ],
      run: async () => {
        onReport(null);
        const answer = await data
          .changeState(action, targets)
          .catch((error: unknown) => {
            throw words(error);
          });
        if (!answer) return;
        if (action === "delete") onDeleted(answer.affected_target_ids);
        report(text.done, syncOutcome(answer.runtime_sync), onReport);
      },
      title: `${text.label} ${what}?`,
      tone: action === "delete" ? "danger" : "normal",
      typedConfirmationText:
        action === "delete" ? `DELETE ${targets.length}` : undefined,
    });
  }

  async function updateServers(targets: PingTargetView[]) {
    const ids = uniqueSorted(targets.map((target) => target.id));
    onReport(null);
    let preview;
    try {
      preview = await data.previewServers(ids);
    } catch (error) {
      toast({
        detail: pingRefusal(error, name).message,
        title: "The changes could not be worked out",
        tone: "bad",
      });
      return;
    }
    if (!preview) return;
    if (!serversChange(preview.changes)) {
      toast({
        detail: "The saved choice matches the servers it already has.",
        title: "Nothing to update",
      });
      return;
    }
    const { changes, preview_hash: previewHash } = preview;
    const changed = changes.filter((change) => serversChange([change]));
    await confirm({
      children: (
        <ServerChanges
          changes={changed.map((change) => ({
            added: change.added_client_ids,
            name: changed.length > 1 ? change.target_name : undefined,
            removed: change.removed_client_ids,
            unchanged: change.unchanged_count,
          }))}
        />
      ),
      confirmLabel: "Update servers",
      detail: "Added servers start checking it, removed ones stop.",
      run: async () => {
        const answer = await data
          .applyServers(ids, previewHash)
          .catch((error: unknown) => {
            throw words(error);
          });
        if (!answer) return;
        report("Servers updated", syncOutcome(answer.runtime_sync), onReport);
      },
      title:
        changed.length === 1
          ? `Update the servers of ${changed[0].target_name}?`
          : `Update the servers of ${changed.length} ping targets?`,
    });
  }

  const blocked = reason !== null;
  const why = (text: string) => reason ?? text;
  const forRows: ConsoleDataGridAction<PingTargetView>[] = [
    {
      description: () => why("They are paused already"),
      disabled: (rows) => blocked || rows.every((row) => !row.enabled),
      label: "Pause",
      onSelect: (rows) =>
        change(
          "disable",
          rows.filter((row) => row.enabled),
        ),
    },
    {
      description: () => why("They are active already"),
      disabled: (rows) => blocked || rows.every((row) => row.enabled),
      label: "Resume",
      onSelect: (rows) =>
        change(
          "enable",
          rows.filter((row) => !row.enabled),
        ),
    },
    {
      description: (rows) =>
        why(
          rows.some((row) => !row.target_update_evidence_available)
            ? CANNOT_CHECK
            : "Their servers are up to date",
        ),
      disabled: (rows) => blocked || !updatable(rows),
      label: "Update servers",
      onSelect: (rows) => void updateServers(rows),
    },
    {
      description: () => why(""),
      disabled: () => blocked,
      label: "Delete",
      onSelect: (rows) => change("delete", rows),
      separatorBefore: true,
      tone: "danger",
    },
  ];
  const forOne: ConsoleDataGridAction<PingTargetView>[] = [
    {
      description: () => why(""),
      disabled: () => blocked,
      label: "Edit",
      onSelect: ([target]) => onEdit(target.id),
      quick: Pencil,
    },
    { ...forRows[0], hidden: ([target]) => !target.enabled, quick: Pause },
    { ...forRows[1], hidden: ([target]) => target.enabled, quick: Play },
    {
      ...forRows[2],
      hidden: ([target]) =>
        target.target_update_evidence_available &&
        !target.target_update_available,
    },
    forRows[3],
  ];

  return {
    forOne,
    forRows,
    pause: (targets) => change("disable", targets),
    remove: (targets) => change("delete", targets),
    resume: (targets) => change("enable", targets),
    updateServers: (targets) => void updateServers(targets),
  };
}

/** Every one can be checked, and at least one has something to update. */
function updatable(targets: readonly PingTargetView[]): boolean {
  return (
    targets.every((target) => target.target_update_evidence_available) &&
    targets.some((target) => target.target_update_available)
  );
}

function targetsText(targets: readonly PingTargetView[]): string {
  return targets.length === 1
    ? targets[0].name
    : `${targets.length.toLocaleString("en")} ping targets`;
}

/** Done everywhere: a toast. Not everywhere: a message that stays. */
export function report(
  title: string,
  outcome: SyncOutcome,
  onReport: (report: PingReport | null) => void,
): void {
  if (outcome.failed.length === 0) {
    toast({
      detail:
        outcome.sent > 0
          ? `On its way to ${serverCount(outcome.sent)}.`
          : undefined,
      title,
      tone: "ok",
    });
    return;
  }
  onReport({
    detail: <SyncFailures outcome={outcome} />,
    title: `${title}, but ${serverCount(outcome.failed.length)} did not get the change`,
  });
}

/** Servers by the reason they gave. */
function SyncFailures({ outcome }: { outcome: SyncOutcome }) {
  const byReason = new Map<string, string[]>();
  for (const { clientId, reason } of outcome.failed) {
    byReason.set(reason, [...(byReason.get(reason) ?? []), clientId]);
  }
  return (
    <>
      {[...byReason].map(([reason, ids]) => (
        <span className="monFailure" key={reason}>
          <ServerNames ids={ids} />: {reason}
        </span>
      ))}
    </>
  );
}
