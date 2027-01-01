import { durationText } from "../../jobLabels";
import type { JobTargetRecord } from "../../types";

/** "exit 1, 3 s": what tells results apart at a glance, or null before the end. */
export function targetFacts(target: JobTargetRecord): string | null {
  const took = secondsTaken(target);
  const facts = [
    target.exit_code !== null && `exit ${target.exit_code}`,
    took !== null && durationText(took),
  ].filter(Boolean);
  return facts.length > 0 ? facts.join(", ") : null;
}

/** From the start on the server to its end, without waiting for its turn. */
export function secondsTaken({
  completed_at,
  started_at,
}: JobTargetRecord): number | null {
  if (!started_at || !completed_at) return null;
  const seconds = (Date.parse(completed_at) - Date.parse(started_at)) / 1000;
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}
