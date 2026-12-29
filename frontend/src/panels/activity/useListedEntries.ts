import { useMemo } from "react";
import type { AuditNames } from "../../auditSentence";
import { useBrowserFlag } from "../../hooks/useBrowserFlag";
import { getPreferredTimeZone } from "../../utils";
import { asksForBackground } from "../jobs/jobQuery";
import {
  matchesFilters,
  matchesText,
  matchesType,
  type ActivityEntry,
  type ActivityFilters,
  type ActivityType,
} from "./activityLog";

/**
 * The entries that match, and those of them that are listed. Background steps
 * stay out, as in the list of jobs, until somebody asks for them.
 */
export function useListedEntries(
  entries: readonly ActivityEntry[],
  {
    filters,
    text,
    type,
  }: { filters: ActivityFilters; text: string; type: ActivityType },
  names: AuditNames,
) {
  const timeZone = getPreferredTimeZone();
  const [stepsShown, showSteps] = useBrowserFlag(
    "vpsman.activity.showSteps",
    false,
  );
  const everything = stepsShown || asksForBackground(text);
  const matching = useMemo(
    () =>
      entries.filter(
        (entry) =>
          matchesType(entry, type) &&
          matchesFilters(entry, filters, timeZone) &&
          matchesText(entry, text, names),
      ),
    [entries, filters, names, text, timeZone, type],
  );
  const shown = useMemo(
    () =>
      everything ? matching : matching.filter((entry) => !entry.background),
    [everything, matching],
  );
  const steps = useMemo(
    () => entries.filter((entry) => entry.background).length,
    [entries],
  );
  return {
    /** Background steps that match but are not listed. */
    hidden: matching.length - shown.length,
    matching,
    shown,
    showSteps,
    /** Without any background step there is nothing to switch. */
    stepsLoaded: steps > 0,
    stepsShown,
    /** What would be listed without the filters. */
    total: everything ? entries.length : entries.length - steps,
  };
}
