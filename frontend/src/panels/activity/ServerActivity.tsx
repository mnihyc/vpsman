import { useEffect, useMemo, useState } from "react";
import { BackgroundSteps } from "../../components/BackgroundSteps";
import { LoadProblem, NotLoaded } from "../../components/LoadProblem";
import { useConsole } from "../../console/ConsoleContext";
import { useListMemory } from "../../listMemory";
import { ToolbarSelect } from "../../ui/controls";
import { Empty } from "../../ui/display";
import { getPreferredTimeZone } from "../../utils";
import { hasPermission } from "../access/permissions";
import {
  ACTIVITY_TYPES,
  matchesFilters,
  matchesType,
  NO_FILTERS,
  searchesFor,
  type ActivityFilters,
  type ActivityType,
} from "./activityLog";
import { ActivitySheet } from "./ActivitySheet";
import {
  ActivityQuestion,
  ActivityTable,
  NothingFound,
} from "./ActivityTable";
import { useActivityEntries } from "./useActivityEntries";
import { useListedEntries } from "./useListedEntries";

/** What was done to one server, by whom, and what it did itself. */
export function ServerActivity({ clientId }: { clientId: string }) {
  const { operator } = useConsole().dashboard;
  if (operator && !hasPermission(operator.scopes, "audit:read")) {
    return (
      <Empty title="Your account may not open the activity log">
        Ask an admin for the permission “Activity log: view”.
      </Empty>
    );
  }
  return <ServerLog clientId={clientId} key={clientId} />;
}

function ServerLog({ clientId }: { clientId: string }) {
  const { auditError, auditLoading, loadAuditLogs } = useConsole().dashboard;
  // The searches find what was recorded under this server. Entries that only
  // name it inside, such as a prepared restore, are among the newest ones.
  useEffect(() => {
    void loadAuditLogs();
  }, [loadAuditLogs]);
  const server = useMemo<ActivityFilters>(
    () => ({ ...NO_FILTERS, server: clientId }),
    [clientId],
  );
  const { entries, log, names } = useActivityEntries(
    useMemo(() => searchesFor("all", server), [server]),
    clientId,
  );
  // What is looked for on one server is mostly what is wanted on the next.
  const [kept, setFilters] = useListMemory<ActivityFilters>(
    "server-activity:filters",
    NO_FILTERS,
  );
  const filters = useMemo(
    () => ({ ...kept, server: clientId }),
    [clientId, kept],
  );
  const [type, setType] = useListMemory<ActivityType>(
    "server-activity:kind",
    "all",
  );
  const [text, setText] = useListMemory("server-activity:search", "");
  const [opened, setOpened] = useState<string | null>(null);
  const timeZone = getPreferredTimeZone();
  const all = useMemo(
    () => entries.filter((entry) => matchesFilters(entry, server, timeZone)),
    [entries, server, timeZone],
  );
  const { hidden, shown, showSteps, stepsLoaded, stepsShown } =
    useListedEntries(all, { filters, text, type }, names);
  // Sign-ins and the team are never about one server.
  const types = ACTIVITY_TYPES.filter(
    ({ value }) =>
      value === type ||
      value === "all" ||
      all.some((entry) => matchesType(entry, value)),
  );
  const filtered =
    type !== "all" ||
    text.trim() !== "" ||
    filters.person !== "" ||
    filters.result !== "";

  const error = auditError ?? log.error;
  const loading = auditLoading || log.loading;
  return (
    <>
      <LoadProblem
        error={error}
        busy={loading}
        onRetry={() => {
          void loadAuditLogs();
          log.retry();
        }}
      />
      <ActivityTable
        empty={
          error && all.length === 0 ? (
            <NotLoaded />
          ) : filtered || hidden > 0 ? (
            <NothingFound
              hiddenSteps={hidden}
              onLoadOlder={log.loadOlder}
              onReset={
                filtered
                  ? () => {
                      setFilters(NO_FILTERS);
                      setType("all");
                      setText("");
                    }
                  : null
              }
              onShowSteps={() => showSteps(true)}
            />
          ) : (
            <Empty title="Nothing has happened here yet">
              Jobs, terminals and changes to this server are listed here.
            </Empty>
          )
        }
        entries={shown}
        loading={loading}
        name="server-activity"
        onLoadOlder={log.loadOlder}
        onOpen={setOpened}
        question={`${type}:${JSON.stringify(filters)}:${text}`}
        storageKey="vpsman.grid.server.activity"
        title="Activity of this server"
        toolbar={
          <>
            <ActivityQuestion
              entries={all}
              filters={filters}
              onChange={setFilters}
              onTextChange={setText}
              text={text}
            />
            <ToolbarSelect
              idle="all"
              label="Kind"
              onChange={setType}
              options={types.map(({ label, value }) => ({
                label: value === "all" ? "Any" : label,
                value,
              }))}
              value={type}
            />
            {stepsLoaded && (
              <BackgroundSteps onChange={showSteps} shown={stepsShown} />
            )}
          </>
        }
      />
      {opened && (
        <ActivitySheet
          clientId={clientId}
          entries={entries}
          id={opened}
          key={opened}
          names={names}
          onClose={() => setOpened(null)}
          rows={log.rows}
        />
      )}
    </>
  );
}
