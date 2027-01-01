import { X } from "lucide-react";
import { useMemo } from "react";
import {
  alertCategoryLabel,
  alertSeverityLabel,
} from "../../alertPresentation";
import {
  ALERT_EVENT_CATEGORIES,
  ALERT_EVENT_SEVERITIES,
} from "../../generated/protocolContracts";
import { useListMemory } from "../../listMemory";
import type { FleetAlertRecord } from "../../types";
import { Button, ToolbarSelect } from "../../ui/controls";
import type { AlertNarrow } from "./alertList";
import { GROUP_OPTIONS, useGrouping, type AlertGrouping } from "./grouping";

/** What narrows the lists of current and of past alerts, the same for both. */
export function useAlertFilters() {
  const [category, setCategory] = useListMemory("alerts:category", "");
  const [grouping, setGrouping] = useGrouping();
  const [narrow, setNarrow] = useListMemory<AlertNarrow | null>(
    "alerts:narrow",
    null,
  );
  const [severity, setSeverity] = useListMemory("alerts:severity", "");
  return {
    category,
    grouping,
    narrow,
    setCategory,
    setGrouping,
    setNarrow,
    setSeverity,
    severity,
  };
}

export type AlertFilterState = ReturnType<typeof useAlertFilters>;

/** Severity, kind and grouping, side by side in the toolbar of a list. */
export function AlertFilters({
  counted,
  filters,
}: {
  /** All alerts the filters apply to, where that number is known. */
  counted?: readonly FleetAlertRecord[];
  filters: AlertFilterState;
}) {
  const { category, grouping, severity } = filters;
  const counts = useMemo(() => {
    if (!counted) return null;
    const byCategory = new Map<string, number>();
    const bySeverity = new Map<string, number>();
    for (const alert of counted) {
      if (!severity || alert.severity === severity)
        add(byCategory, alert.category);
      if (!category || alert.category === category)
        add(bySeverity, alert.severity);
    }
    return { byCategory, bySeverity };
  }, [category, counted, severity]);
  return (
    <>
      <ToolbarSelect
        idle=""
        label="Severity"
        onChange={filters.setSeverity}
        options={[
          { label: "Any", value: "" },
          ...[...ALERT_EVENT_SEVERITIES].reverse().map((value) => ({
            count: counts ? (counts.bySeverity.get(value) ?? 0) : undefined,
            label: alertSeverityLabel(value),
            value: value as string,
          })),
        ]}
        value={severity}
      />
      <ToolbarSelect
        idle=""
        label="Kind"
        onChange={filters.setCategory}
        options={[
          { label: "Any", value: "" },
          ...ALERT_EVENT_CATEGORIES.map((value) => ({
            count: counts ? (counts.byCategory.get(value) ?? 0) : undefined,
            label: alertCategoryLabel(value),
            value: value as string,
          })),
        ]}
        value={category}
      />
      <ToolbarSelect<AlertGrouping>
        label="Group"
        onChange={filters.setGrouping}
        options={GROUP_OPTIONS}
        value={grouping}
      />
    </>
  );
}

/** Says that the list is about one rule or one server, and ends that. */
export function OnlyChip({
  name,
  onClear,
}: {
  name: string;
  onClear: () => void;
}) {
  return (
    <Button
      aria-label={`Only ${name}. Show all alerts`}
      className="alertNarrow"
      iconRight={X}
      onClick={onClear}
      pressed
    >
      Only {name}
    </Button>
  );
}

function add(counts: Map<string, number>, key: string) {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}
