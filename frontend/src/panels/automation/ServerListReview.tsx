import { useEffect, useRef, useState } from "react";
import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { errorText } from "../../errorText";
import { useReviewGenerationGuard } from "../../hooks/useReviewGenerationGuard";
import { serverCount } from "../../runTargets";
import {
  resolveServerLists,
  updateServerLists,
  serverListDelta,
  type ServerListUpdate,
} from "../../schedules/serverLists";
import type { ScheduleRecord } from "../../types";
import { toast } from "../../ui/display";
import { nameList } from "./ScheduleReview";
import type { ScheduleNoun } from "./useScheduleActions";

type Review = {
  /** Set after an attempt that some schedules did not take part in. */
  problem: string | null;
  updates: ServerListUpdate[];
};

/**
 * Brings saved server lists up to date with the filter they were saved with.
 * The control plane resolves every filter again; the dialog shows who joins
 * and who leaves before anything is signed. Schedules it refuses stay in the
 * dialog with the reason, ready to try again.
 */
export function ServerListReview({
  noun,
  onClose,
  schedules,
}: {
  noun: ScheduleNoun;
  onClose: () => void;
  /** Null while nothing is being reviewed. */
  schedules: readonly ScheduleRecord[] | null;
}) {
  const { dashboard, privilege } = useConsole();
  const { name } = useServers();
  const {
    captureReviewGeneration,
    invalidateReviewGeneration,
    isReviewGenerationCurrent,
  } = useReviewGenerationGuard();
  const [review, setReview] = useState<Review | null>(null);
  const [saving, setSaving] = useState(false);
  const { resolveManyJobTargets } = dashboard;
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!schedules) return undefined;
    const generation = captureReviewGeneration();
    setReview(null);
    resolveServerLists(schedules, resolveManyJobTargets).then(
      (updates) => {
        if (!isReviewGenerationCurrent(generation)) return;
        if (updates.length > 0) {
          setReview({ problem: null, updates });
          return;
        }
        toast({
          detail: "The saved servers are the ones that match now.",
          title: "Nothing to update",
          tone: "info",
        });
        close.current();
      },
      (error: unknown) => {
        if (!isReviewGenerationCurrent(generation)) return;
        toast({
          detail: errorText(error),
          title: "Could not check which servers match",
          tone: "bad",
        });
        close.current();
      },
    );
    return () => invalidateReviewGeneration();
  }, [
    captureReviewGeneration,
    invalidateReviewGeneration,
    isReviewGenerationCurrent,
    resolveManyJobTargets,
    schedules,
  ]);

  // The dialog keeps its words while it closes.
  const last = useRef<Review | null>(null);
  if (review) last.current = review;
  const shown = last.current;
  if (!shown) return null;
  const count = shown.updates.length;
  const things = count === 1 ? `1 ${noun}` : `${count} ${noun}s`;

  async function save({ updates }: Review) {
    setSaving(true);
    setReview({ problem: null, updates });
    try {
      const material = await privilege.ensure(`to update ${things}`);
      if (!material) return;
      const { remaining, problems, updated } = await updateServerLists(
        updates,
        material,
        dashboard.bulkUpdateScheduleTargets,
      );
      if (!remaining.length) {
        toast({ title: `Servers of ${things} updated` });
        onClose();
        return;
      }
      setReview({
        problem: `${updated} of ${updates.length} updated. ${problems.join(" ")}`,
        updates: remaining,
      });
    } catch (error) {
      setReview({ problem: errorText(error), updates });
    } finally {
      setSaving(false);
    }
  }

  return (
    <ConfirmationPrompt
      confirmLabel={shown.problem ? "Try again" : `Update ${things}`}
      detail={`From the next run on, ${count === 1 ? `this ${noun} uses` : `these ${noun}s use`} the servers their filter matches now. Nothing else changes.`}
      error={shown.problem}
      onCancel={onClose}
      onConfirm={() => void save(shown)}
      open={schedules !== null && review !== null}
      pending={saving}
      size="lg"
      title={
        count === 1
          ? `Update the servers of ${shown.updates[0].schedule.name}?`
          : `Update the servers of ${things}?`
      }
    >
      <ul className="autoChanges">
        {shown.updates.map(({ schedule, targetClientIds }) => {
          const { added, removed } = serverListDelta(
            schedule.target_client_ids,
            targetClientIds,
          );
          return (
            <li key={schedule.id}>
              <strong>{schedule.name}</strong>
              <span className="muted">
                {serverCount(schedule.target_client_ids.length)} now,{" "}
                {targetClientIds.length} after
              </span>
              {added.length > 0 && <p>Joins: {nameList(added.map(name))}</p>}
              {removed.length > 0 && (
                <p>Leaves: {nameList(removed.map(name))}</p>
              )}
              {targetClientIds.length === 0 && (
                <p className="fieldError">
                  Its filter matches no server any more, so it would run
                  nowhere.
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </ConfirmationPrompt>
  );
}
