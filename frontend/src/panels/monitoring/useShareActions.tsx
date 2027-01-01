import { CalendarPlus, Pencil, RotateCcw } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { ConsoleDataGridAction } from "../../components/ConsoleDataGrid";
import { useConfirm } from "../../console/confirm";
import { serversChange } from "../../monitoring/pingTargets";
import {
  DAY,
  extendedUntil,
  isSharePeriod,
  PERIOD_PROBLEM,
  SHARE_PERIODS,
  shareRefusal,
  shareStatus,
} from "../../monitoring/shares";
import type { SharedPagesData } from "../../monitoring/useSharedPages";
import type { MonitoringShareView } from "../../types";
import { toast } from "../../ui/display";
import { formatTime } from "../../utils";
import { PeriodChoice } from "./PeriodChoice";
import { ServerChanges } from "./ServerChanges";

export type ShareActions = {
  extend: (shares: MonitoringShareView[]) => void;
  forOne: ConsoleDataGridAction<MonitoringShareView>[];
  forRows: ConsoleDataGridAction<MonitoringShareView>[];
  revoke: (shares: MonitoringShareView[]) => void;
  updateServers: (shares: MonitoringShareView[]) => void;
};

/** What can be done with shared pages, each with its question first. */
export function useShareActions({
  data,
  onCopyLink,
  onEdit,
  onOpenPage,
  onShareAgain,
  reason,
}: {
  data: SharedPagesData;
  onCopyLink: (share: MonitoringShareView) => void;
  onEdit: (share: MonitoringShareView) => void;
  /** Opens it like a visitor, which counts as a visit. */
  onOpenPage: (share: MonitoringShareView) => void;
  onShareAgain: (share: MonitoringShareView) => void;
  /** Why nothing may be changed. */
  reason: string | null;
}): ShareActions {
  const confirm = useConfirm();
  const words = (error: unknown) => new Error(shareRefusal(error).message);

  function extend(shares: MonitoringShareView[]) {
    // The question stays open while the period is chosen inside it.
    let period: number | null = DAY;
    void confirm({
      children: (
        <ExtendChoice
          onChange={(secs) => {
            period = secs;
          }}
          shares={shares}
        />
      ),
      confirmLabel: "Extend",
      run: async () => {
        if (!isSharePeriod(period)) throw new Error(PERIOD_PROBLEM);
        const answer = await data
          .extend(
            shares.map((share) => share.id),
            period,
          )
          .catch((error: unknown) => {
            throw words(error);
          });
        if (!answer) return;
        toast({
          detail:
            answer.length === 1
              ? `It works until ${formatTime(answer[0].expires_at)}.`
              : undefined,
          title: `${sharesText(answer)} extended`,
          tone: "ok",
        });
      },
      size: "md",
      title: `Extend ${sharesText(shares)}?`,
    });
  }

  function revoke(shares: MonitoringShareView[]) {
    void confirm({
      confirmLabel: shares.length === 1 ? "Revoke link" : "Revoke links",
      detail:
        shares.length === 1
          ? "The link stops working at once, for everybody who has it. It cannot be turned on again."
          : "The links stop working at once, for everybody who has them. They cannot be turned on again.",
      items:
        shares.length > 1
          ? [
              {
                label: "Shared pages",
                value: shares.map((share) => share.name).join(", "),
              },
            ]
          : [],
      run: async () => {
        const answer = await data
          .revoke(shares.map((share) => share.id))
          .catch((error: unknown) => {
            throw words(error);
          });
        if (answer) toast({ title: `${sharesText(answer)} revoked` });
      },
      title: `Revoke ${sharesText(shares)}?`,
      tone: "danger",
    });
  }

  async function updateServers(shares: MonitoringShareView[]) {
    const ids = shares.map((share) => share.id);
    let preview;
    try {
      preview = await data.previewServers(ids);
    } catch (error) {
      toast({
        detail: shareRefusal(error).message,
        title: "The changes could not be worked out",
        tone: "bad",
      });
      return;
    }
    if (!preview) return;
    if (!serversChange(preview.changes)) {
      toast({
        detail: "The saved choice matches the servers it already shows.",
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
            name: changed.length > 1 ? change.share_name : undefined,
            removed: change.removed_client_ids,
            unchanged: change.unchanged_count,
          }))}
        />
      ),
      confirmLabel: "Update servers",
      detail:
        "Visitors see the new list at once. The link and what it shows stay the same.",
      run: async () => {
        const applied = await data
          .applyServers(ids, previewHash)
          .catch((error: unknown) => {
            throw words(error);
          });
        // A list that could not be read again is reported by the page.
        if (applied) toast({ title: "Servers updated", tone: "ok" });
      },
      title:
        changed.length === 1
          ? `Update the servers of ${changed[0].share_name}?`
          : `Update the servers of ${changed.length} shared pages?`,
    });
  }

  const blocked = reason !== null;
  const usable = (shares: MonitoringShareView[]) =>
    !blocked && shares.every((share) => shareStatus(share) === "active");
  const why = (text: string) => reason ?? text;
  const ENDED = "Only pages that still work can be changed";
  const update: ConsoleDataGridAction<MonitoringShareView> = {
    description: (shares) =>
      why(
        !usable(shares)
          ? ENDED
          : shares.some((share) => !share.target_update_evidence_available)
            ? "The control plane cannot tell which servers match right now"
            : "Their servers are up to date",
      ),
    disabled: (shares) =>
      !usable(shares) ||
      shares.some((share) => !share.target_update_evidence_available) ||
      !shares.some((share) => share.target_update_available),
    label: "Update servers",
    onSelect: (shares) => void updateServers(shares),
  };
  const longer: ConsoleDataGridAction<MonitoringShareView> = {
    description: () => why(ENDED),
    disabled: (shares) => !usable(shares),
    label: "Extend",
    onSelect: extend,
  };
  const stop: ConsoleDataGridAction<MonitoringShareView> = {
    description: () => why(ENDED),
    disabled: (shares) => !usable(shares),
    label: "Revoke",
    onSelect: revoke,
    separatorBefore: true,
    tone: "danger",
  };
  const active = ([share]: MonitoringShareView[]) =>
    shareStatus(share) === "active";

  return {
    extend,
    forOne: [
      {
        description: () => why(""),
        disabled: () => blocked,
        hidden: (shares) => !active(shares),
        label: "Copy link",
        onSelect: ([share]) => onCopyLink(share),
      },
      {
        description: () => why(""),
        disabled: () => blocked,
        hidden: (shares) => !active(shares),
        label: "Open page",
        onSelect: ([share]) => onOpenPage(share),
      },
      {
        description: () => why(""),
        disabled: () => blocked,
        hidden: (shares) => !active(shares),
        label: "Edit",
        onSelect: ([share]) => onEdit(share),
        quick: Pencil,
      },
      {
        ...update,
        hidden: ([share]) =>
          !active([share]) ||
          (share.target_update_evidence_available &&
            !share.target_update_available),
      },
      { ...longer, hidden: (shares) => !active(shares), quick: CalendarPlus },
      { ...stop, hidden: (shares) => !active(shares) },
      {
        description: () => why(""),
        disabled: () => blocked,
        hidden: active,
        label: "Share again",
        onSelect: ([share]) => onShareAgain(share),
        quick: RotateCcw,
      },
    ],
    forRows: [update, longer, stop],
    revoke,
    updateServers: (shares) => void updateServers(shares),
  };
}

function sharesText(shares: readonly MonitoringShareView[]): string {
  return shares.length === 1
    ? shares[0].name
    : `${shares.length.toLocaleString("en")} shared pages`;
}

function ExtendChoice({
  onChange,
  shares,
}: {
  onChange: (secs: number | null) => void;
  shares: MonitoringShareView[];
}) {
  const [secs, setSecs] = useState<number | null>(DAY);
  let until: ReactNode = PERIOD_PROBLEM;
  if (isSharePeriod(secs)) {
    until =
      shares.length === 1
        ? `It then works until ${formatTime(new Date(extendedUntil(shares[0], secs)).toISOString())}.`
        : "Each page gets this much more time.";
  }
  return (
    <>
      <PeriodChoice
        label="More time"
        onChange={(next) => {
          setSecs(next);
          onChange(next);
        }}
        periods={SHARE_PERIODS.slice(1)}
        value={secs}
      />
      <p className="muted">
        {until} No page works for more than 365 days from now.
      </p>
    </>
  );
}
