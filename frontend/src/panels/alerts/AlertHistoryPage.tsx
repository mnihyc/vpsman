import { useMemo } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation, useServers } from "../../console/navigation";
import { useListMemory, useTableMemory } from "../../listMemory";
import type { FleetAlertRecord } from "../../types";
import { Button, ToolbarSelect } from "../../ui/controls";
import { Empty, Notice } from "../../ui/display";
import {
  alertColumn,
  categoryColumn,
  endedColumn,
  howColumn,
  lastedColumn,
  ruleColumn,
  serverColumn,
  severityColumn,
  startedColumn,
} from "./alertColumns";
import { AlertFilters, OnlyChip, useAlertFilters } from "./AlertFilters";
import { matchesNarrow } from "./alertList";
import { AlertSheet } from "./AlertSheet";
import { alertGrouping } from "./grouping";
import { RANGE_OPTIONS, type HistoryRange } from "./historyPages";
import { alertCount } from "./useAlertActions";
import { useAlertHistory } from "./useAlertHistory";

/** What happened, how long it lasted and how it ended. */
export function AlertHistoryPage() {
  const { dashboard } = useConsole();
  const { go, href, leave, route } = useNavigation();
  const { name } = useServers();
  const [range, setRange] = useListMemory<HistoryRange>(
    "alerts:range",
    "newest",
  );
  const filters = useAlertFilters();
  const { category, grouping, narrow, severity } = filters;
  // The same search as in the list of current alerts.
  const { onSearchChange, search } = useTableMemory("alerts");
  const history = useAlertHistory({
    category,
    clientId: narrow?.kind === "server" ? narrow.id : null,
    range,
    severity,
  });
  const rows = useMemo(
    () =>
      narrow
        ? history.alerts.filter((alert) => matchesNarrow(alert, narrow))
        : history.alerts,
    [history.alerts, narrow],
  );
  const narrowName =
    narrow &&
    (narrow.kind === "server"
      ? name(narrow.id)
      : (dashboard.fleetAlertPolicies.find(({ id }) => id === narrow.id)
          ?.name ?? "a deleted rule"));
  const groupBy = useMemo(
    () => alertGrouping(grouping, rows, name),
    [grouping, name, rows],
  );
  const columns = useMemo<ConsoleDataGridColumn<FleetAlertRecord>[]>(
    () => [
      alertColumn,
      severityColumn,
      serverColumn(name),
      startedColumn,
      lastedColumn,
      endedColumn,
      howColumn,
      ruleColumn,
      categoryColumn,
    ],
    [name],
  );
  const failed =
    history.error ??
    (history.stale && dashboard.apiError
      ? "The newest alerts may be missing."
      : null);

  return (
    <>
      {failed && (
        <div className="pageNotice alertNotices">
          <Notice
            action={
              <Button
                onClick={() =>
                  history.error
                    ? history.retry()
                    : void dashboard.loadFleet(true)
                }
                size="sm"
              >
                Try again
              </Button>
            }
            title={
              rows.length > 0
                ? "History could not be refreshed"
                : "History could not be loaded"
            }
            tone="bad"
          >
            {failed}
          </Notice>
        </div>
      )}
      <ConsoleDataGrid
        columns={columns}
        empty={
          <Empty
            title={failed ? "Nothing to show" : "No alerts in this period"}
          >
            {!failed &&
              "Alerts stay here for as long as the retention settings keep them."}
          </Empty>
        }
        fill
        getRowId={(alert) => alert.id}
        groupBy={groupBy}
        itemLabel="alerts"
        loading={history.firstLoad || (history.stale && !dashboard.apiError)}
        onOpenRow={(alert) => go("Fleet", "alert_history", { tab: alert.id })}
        onSearchChange={onSearchChange}
        pageResetKey={`${range}:${severity}:${category}:${narrow?.id}:${grouping}`}
        rowHref={(alert) => href("Fleet", "alert_history", { tab: alert.id })}
        rows={rows}
        rowsTruncated={history.capped}
        search={search}
        storageKey="vpsman.grid.alerts.history"
        title="Alert history"
        toolbarActions={
          <>
            <ToolbarSelect
              label="Period"
              onChange={setRange}
              options={RANGE_OPTIONS}
              value={range}
            />
            <AlertFilters filters={filters} />
            {narrow && (
              <OnlyChip
                name={narrowName ?? ""}
                onClear={() => filters.setNarrow(null)}
              />
            )}
            {history.capped && (
              <Button
                busy={history.loading}
                onClick={history.loadOlder}
                variant="quiet"
              >
                Load older
              </Button>
            )}
          </>
        }
        truncatedSearchEmpty={
          <Empty
            actions={
              <Button busy={history.loading} onClick={history.loadOlder}>
                Load older alerts
              </Button>
            }
            title="No match in the loaded alerts"
          />
        }
        truncatedStatus={`Newest ${alertCount(rows.length)}`}
      />
      <AlertSheet
        id={route.tab}
        known={history.alerts}
        onClose={() => leave("Fleet", "alert_history")}
      />
    </>
  );
}
