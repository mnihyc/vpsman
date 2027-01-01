import { useCallback, type ReactNode } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useTableMemory } from "../../listMemory";
import { Button, SearchInput, ToolbarSelect } from "../../ui/controls";
import { Empty, Status, useCopy } from "../../ui/display";
import { formatClock, formatFullTime, getPreferredTimeZone } from "../../utils";
import {
  calendarDay,
  dayLabel,
  PEOPLE_ONLY,
  peopleIn,
  type ActivityEntry,
  type ActivityFilters,
} from "./activityLog";
import "../../ui/pages/activity.css";

/** Lines of the activity log under their days, newest first. */
export function ActivityTable({
  empty,
  entries,
  href,
  loading,
  name,
  onLoadOlder,
  onOpen,
  question,
  storageKey,
  title,
  toolbar,
}: {
  empty: ReactNode;
  entries: ActivityEntry[];
  /** Address of one entry, where it has one. */
  href?: (id: string) => string;
  loading: boolean;
  /** Under which its ticked rows are kept. */
  name: string;
  /** Null when everything is loaded. */
  onLoadOlder: (() => void) | null;
  onOpen: (id: string) => void;
  /** Changes with every filter, and then starts at the first page again. */
  question: string;
  storageKey: string;
  title: string;
  toolbar: ReactNode;
}) {
  const [, copy] = useCopy();
  const { onSelectedIdsChange, selectedIds } = useTableMemory(name);
  const hashes = (rows: ActivityEntry[]) => [
    ...new Set(
      rows.flatMap((entry) =>
        entry.audits.flatMap((audit) =>
          audit.command_hash ? [audit.command_hash] : [],
        ),
      ),
    ),
  ];
  const timeZone = getPreferredTimeZone();
  const today = calendarDay(new Date().toISOString(), timeZone);
  const groupBy = useCallback(
    (entry: ActivityEntry) => {
      const day = calendarDay(entry.at, timeZone);
      return {
        id: day,
        label: dayLabel(day, timeZone),
        // Newest day first; the day changes the labels at midnight.
        order: today && -Number(day.replace(/-/g, "")),
      };
    },
    [timeZone, today],
  );
  return (
    <>
      <ConsoleDataGrid
        actions={[
          {
            label: "Copy event IDs",
            onSelect: (rows) =>
              void copy(
                rows
                  .flatMap((entry) => entry.audits.map((audit) => audit.id))
                  .join("\n"),
              ),
          },
          {
            label: "Copy command hashes",
            disabled: (rows) => !hashes(rows).length,
            description: () => "Distinct hashes from the selected entries",
            onSelect: (rows) => void copy(hashes(rows).join("\n")),
          },
        ]}
        columns={COLUMNS}
        empty={loading ? undefined : empty}
        fill
        getRowId={(entry) => entry.id}
        groupBy={groupBy}
        itemLabel="entries"
        loading={loading}
        onOpenRow={(entry) => onOpen(entry.id)}
        onSelectedIdsChange={onSelectedIdsChange}
        pageResetKey={question}
        rowHref={href && ((entry) => href(entry.id))}
        rows={entries}
        searchable={false}
        selectedIds={selectedIds}
        storageKey={storageKey}
        title={title}
        toolbarActions={toolbar}
      />
      {entries.length > 0 && onLoadOlder && (
        <div className="actMore">
          <Button busy={loading} onClick={onLoadOlder}>
            Load older entries
          </Button>
        </div>
      )}
    </>
  );
}

const COLUMNS: ConsoleDataGridColumn<ActivityEntry>[] = [
  {
    cell: (entry) => (
      <time dateTime={entry.at} title={formatFullTime(entry.at)}>
        {formatClock(entry.at)}
      </time>
    ),
    header: "Time",
    id: "time",
    sortValue: (entry) => entry.at,
    width: "fit",
  },
  {
    cell: (entry) => entry.person,
    header: "Who",
    id: "who",
    sortValue: (entry) => entry.person,
    width: "fit",
  },
  {
    cell: (entry) => (
      <>
        {entry.what}
        {entry.detail && <span className="muted">, {entry.detail}</span>}
        {entry.from && <span className="muted">, from {entry.from}</span>}
      </>
    ),
    header: "What",
    id: "what",
    mobilePrimary: true,
    sortValue: (entry) => entry.what,
    width: "grow",
  },
  {
    cell: (entry) =>
      entry.outcome && (
        <Status tone={entry.outcome.tone}>{entry.outcome.label}</Status>
      ),
    header: "Result",
    id: "result",
    mobileState: true,
    sortValue: (entry) => entry.outcome?.label ?? "",
    width: "fit",
  },
];

/** What is asked most: a text, a person, and only what went wrong. */
export function ActivityQuestion({
  entries,
  filters,
  onChange,
  onTextChange,
  text,
}: {
  entries: readonly ActivityEntry[];
  filters: ActivityFilters;
  onChange: (filters: ActivityFilters) => void;
  onTextChange: (text: string) => void;
  text: string;
}) {
  const people = peopleIn(entries);
  const known = people.some(([key]) => key === filters.person);
  return (
    <>
      <span className="actSearch" data-page-search data-grow="">
        <SearchInput
          label="Search the activity log"
          onChange={onTextChange}
          placeholder="Search by person, server, action or ID"
          value={text}
        />
      </span>
      <ToolbarSelect
        idle=""
        label="Who"
        onChange={(person) => onChange({ ...filters, person })}
        options={[
          { label: "Everyone", value: "" },
          { label: "People only", value: PEOPLE_ONLY },
          ...people.map(([key, person]) => ({ label: person, value: key })),
          ...(filters.person && filters.person !== PEOPLE_ONLY && !known
            ? [{ label: "This person", value: filters.person }]
            : []),
        ]}
        value={filters.person}
      />
      <ToolbarSelect<ActivityFilters["result"]>
        idle=""
        label="Result"
        onChange={(result) => onChange({ ...filters, result })}
        options={[
          { label: "Any", value: "" },
          { label: "Problems only", value: "problem" },
        ]}
        value={filters.result}
      />
    </>
  );
}

/** Why nothing matches, and what could still find it. */
export function NothingFound({
  hiddenSteps,
  onLoadOlder,
  onReset,
  onSearchEverywhere,
  onShowSteps,
}: {
  /** Background steps that would match. */
  hiddenSteps: number;
  onLoadOlder: (() => void) | null;
  onReset: (() => void) | null;
  onSearchEverywhere?: (() => void) | null;
  onShowSteps: () => void;
}) {
  return (
    <Empty
      actions={
        <>
          {hiddenSteps > 0 && (
            <Button onClick={onShowSteps} variant="primary">
              Show background steps
            </Button>
          )}
          {onSearchEverywhere && (
            <Button
              onClick={onSearchEverywhere}
              variant={hiddenSteps > 0 ? "default" : "primary"}
            >
              Search the whole log
            </Button>
          )}
          {!onSearchEverywhere && onLoadOlder && (
            <Button onClick={onLoadOlder}>Load older entries</Button>
          )}
          {onReset && <Button onClick={onReset}>Clear filters</Button>}
        </>
      }
      title={hiddenSteps > 0 ? "Only background steps found" : "Nothing found"}
    >
      {hiddenSteps > 0
        ? `${hiddenSteps} ${hiddenSteps === 1 ? "is" : "are"} hidden, such as parts of file transfers.`
        : onLoadOlder
          ? "Only the newest entries are loaded so far. Older ones may match."
          : "The whole log was searched."}
    </Empty>
  );
}
