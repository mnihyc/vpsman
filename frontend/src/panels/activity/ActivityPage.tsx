import { ChevronDown, Download, ListFilter } from "lucide-react";
import { useMemo, useState } from "react";
import { BackgroundSteps } from "../../components/BackgroundSteps";
import { LoadProblem, NotLoaded } from "../../components/LoadProblem";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation } from "../../console/navigation";
import { useHistoryEntryState } from "../../historyEntryState";
import { Button, Menu, Tabs } from "../../ui/controls";
import { Empty, toast } from "../../ui/display";
import { PageActions, PageSummary, PageTabs } from "../../ui/page";
import { formatFullTime } from "../../utils";
import { hasPermission } from "../access/permissions";
import { useRouteItem } from "../access/useRouteItem";
import { ActivityFilterMenu, FilterChips } from "./ActivityFilterMenu";
import {
  ACTIVITY_TYPES,
  filtersFromTab,
  isActivityType,
  NO_FILTERS,
  searchesFor,
  type ActivityEntry,
  type ActivityFilters,
} from "./activityLog";
import { SessionEvidence } from "./SessionEvidence";
import { ActivitySheet } from "./ActivitySheet";
import {
  ActivityQuestion,
  ActivityTable,
  NothingFound,
} from "./ActivityTable";
import { saveActivity } from "./exportActivity";
import { useActivityEntries } from "./useActivityEntries";
import { useListedEntries } from "./useListedEntries";

/** Who did what, newest first. */
export function ActivityPage() {
  const { operator } = useConsole().dashboard;
  const {route} = useNavigation();
  if (operator && !hasPermission(operator.scopes, "audit:read")) {
    return (
      <Empty title="Your account may not open the activity log">
        Ask an admin for the permission “Activity log: view”.
      </Empty>
    );
  }
  return route.tab === "sessions" ? <SessionEvidence /> : <ActivityLog />;
}

function ActivityLog() {
  const { dashboard } = useConsole();
  const { href, route, setTab } = useNavigation();
  const type = isActivityType(route.tab) ? route.tab : "all";
  const item = useRouteItem("Audit", "events", type === "all" ? null : type);
  // Kept with the browser history: Back brings the old question back, and an
  // opened entry keeps the list behind it as it was.
  const [filters, setFilters] = useHistoryEntryState<ActivityFilters>(
    "activity:filters",
    (shown) => filtersFromTab(route.tab) ?? shown ?? NO_FILTERS,
  );
  const changeFilters = (next: ActivityFilters) => {
    setFilters(next);
    // The address named one of them; it no longer says what is shown.
    if (filtersFromTab(route.tab)) setTab(null, { replace: true });
  };
  const [text, setText] = useHistoryEntryState<string>(
    "activity:text",
    (shown = "") => shown,
  );
  /** The text that was also looked up in the whole log, on request. */
  const [everywhere, setEverywhere] = useState<string | null>(null);
  const searches = useMemo(
    () => [
      ...searchesFor(type, filters),
      ...(everywhere === null ? [] : [everywhere]),
    ],
    [everywhere, filters, type],
  );
  const { entries, log, names } = useActivityEntries(
    searches,
    filters.server || null,
  );
  const { hidden, matching, shown, showSteps, stepsLoaded, stepsShown, total } =
    useListedEntries(entries, { filters, text, type }, names);

  const filtered =
    text.trim() !== "" ||
    Object.values(filters).some((value) => value !== "");
  const reset = () => {
    changeFilters(NO_FILTERS);
    setText("");
    setEverywhere(null);
  };
  const refresh = () => void dashboard.loadAuditLogs();
  const error = dashboard.auditError ?? log.error;
  const nothingFound =
    matching.length === 0 ? "There is nothing to export." : null;
  return (
    <>
      <PageTabs>
        <Tabs
          items={ACTIVITY_TYPES.map((option) => ({
            href: href("Audit", "events", {
              tab: option.value === "all" ? null : option.value,
            }),
            id: option.value,
            label: option.label,
          }))}
          label="Kind of activity"
          onChange={(next) => setTab(next === "all" ? null : next)}
          value={type}
        />
      </PageTabs>
      <PageSummary>
        {total > 0 &&
          `${
            shown.length === total ? total : `${shown.length} of ${total}`
          } ${total === 1 ? "entry" : "entries"}${
            log.completeSince
              ? `, back to ${formatFullTime(log.completeSince)}`
              : ""
          }`}
      </PageSummary>
      <PageActions>
        {hasPermission(dashboard.operator?.scopes ?? [], "terminal:read") && (
          <Button onClick={() => setTab("sessions")}>Sessions</Button>
        )}
        <Menu
          header={
            hidden > 0 &&
            `With ${hidden} hidden background ${hidden === 1 ? "step" : "steps"}`
          }
          items={[
            ...(["csv", "json"] as const).map((format) => ({
              disabledReason: nothingFound,
              key: format,
              label:
                format === "csv"
                  ? "Shown entries as CSV"
                  : "Shown entries as JSON",
              onSelect: () =>
                saveActivity(
                  format,
                  matching.flatMap((entry) => entry.audits),
                  names,
                ),
            })),
            {
              disabledReason: nothingFound,
              label: "Copy event IDs",
              onSelect: () => copyEventIds(matching),
            },
          ]}
          label="Export"
          trigger={
            <Button icon={Download} iconRight={ChevronDown}>
              Export
            </Button>
          }
        />
      </PageActions>
      <LoadProblem
        error={error}
        busy={dashboard.auditLoading || log.loading}
        onRetry={() => {
          refresh();
          log.retry();
        }}
      />
      <ActivityTable
        empty={
          error && entries.length === 0 ? (
            <NotLoaded />
          ) : filtered || type !== "all" || hidden > 0 ? (
            <NothingFound
              hiddenSteps={hidden}
              onLoadOlder={log.loadOlder}
              onReset={filtered ? reset : null}
              onSearchEverywhere={
                text.trim() && everywhere !== text.trim() && log.loadOlder
                  ? () => setEverywhere(text.trim())
                  : null
              }
              onShowSteps={() => showSteps(true)}
            />
          ) : (
            <Empty title="Nothing has happened yet">
              Sign-ins, jobs and changes are listed here.
            </Empty>
          )
        }
        entries={shown}
        href={item.href}
        loading={log.loading || dashboard.auditLoading}
        onLoadOlder={log.loadOlder}
        onOpen={item.open}
        question={`${type}:${JSON.stringify(filters)}:${text}`}
        storageKey="vpsman.grid.audit.events"
        title="Activity"
        toolbar={
          <>
            <ActivityQuestion
              entries={entries}
              filters={filters}
              onChange={changeFilters}
              onTextChange={(next) => {
                setText(next);
                setEverywhere(null);
              }}
              text={text}
            />
            <ActivityFilterMenu
              filters={filters}
              icon={ListFilter}
              onChange={changeFilters}
            />
            {stepsLoaded && (
              <BackgroundSteps onChange={showSteps} shown={stepsShown} />
            )}
            <FilterChips filters={filters} onChange={changeFilters} />
          </>
        }
      />
      {item.id && (
        <ActivitySheet
          clientId={filters.server || undefined}
          entries={entries}
          id={item.id}
          key={item.id}
          names={names}
          onClose={item.close}
          rows={log.rows}
        />
      )}
    </>
  );
}

/** For looking entries up elsewhere, for example with vpsctl. */
function copyEventIds(entries: readonly ActivityEntry[]) {
  const ids = entries.flatMap((entry) => entry.audits.map((audit) => audit.id));
  navigator.clipboard.writeText(ids.join("\n")).then(
    () =>
      toast({
        title: `${ids.length} ${ids.length === 1 ? "ID" : "IDs"} copied`,
      }),
    () =>
      toast({
        detail: "Your browser blocked clipboard access.",
        title: "Could not copy the IDs",
        tone: "bad",
      }),
  );
}
