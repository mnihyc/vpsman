import { useConsole } from "../../console/ConsoleContext";
import type { ScheduleRecord, WebhookRuleRecord } from "../../types";
import { list } from "./checkWords";

const NAMED = 3;

/** What else happens when alerts end: messages that go out, jobs that start. */
export function ReactionWords({
  schedules,
  webhooks,
  what,
}: {
  schedules: readonly ScheduleRecord[];
  webhooks: readonly WebhookRuleRecord[];
  /** Starts the sentence: "Closing", "Saving", "Turning it off". */
  what: string;
}) {
  const { dashboard } = useConsole();
  const parts = [
    webhooks.length > 0 && `sends "cleared" to ${names(webhooks)}`,
    schedules.length > 0 &&
      `may start ${schedules.length === 1 ? "the schedule" : "the schedules"} ${names(schedules)}`,
  ].filter((part): part is string => Boolean(part));
  return (
    <>
      {parts.length > 0 && `${what} ${parts.join(" and ")}. `}
      {dashboard.fleetListReads["webhook rules"]?.error !== null &&
        "Webhooks may react to these alerts. The complete list is unavailable. "}
      {(!dashboard.schedulesEvidenceAvailable ||
        dashboard.schedulesTruncated) &&
        (dashboard.schedulesLoading
          ? "Checking which schedules can react to these alerts…"
          : "Schedules may react to these alerts. The complete list is unavailable.")}
    </>
  );
}

function names(items: ReadonlyArray<{ name: string }>): string {
  const shown = items.slice(0, NAMED).map(({ name }) => name);
  const more = items.length - shown.length;
  return list(more > 0 ? [...shown, `${more} more`] : shown, "and");
}
