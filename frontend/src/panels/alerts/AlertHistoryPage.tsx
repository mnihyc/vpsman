import { useMemo } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation, useServers } from "../../console/navigation";
import type { FleetAlertRecord } from "../../types";
import { Button, Select } from "../../ui/controls";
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
import { AlertFilterButton } from "./AlertFilterButton";
import { AlertSheet } from "./AlertSheet";
import {
  alertGrouping,
  GROUP_OPTIONS,
  useGrouping,
  type AlertGrouping,
} from "./grouping";
import { RANGE_OPTIONS, type HistoryRange } from "./historyPages";
import { alertCount } from "./useAlertActions";
import { useAlertHistory } from "./useAlertHistory";
import { useListState } from "./useListState";

const HIDDEN_AT_FIRST = { category: false, ended: false, rule: false };

/** What happened, how long it lasted and how it ended. */
export function AlertHistoryPage() {
  const { dashboard, scope } = useConsole();
  const { go, href, route } = useNavigation();
  const { name } = useServers();
  const [range, setRange] = useListState<HistoryRange>(
    "alerts:range",
    "newest",
  );
  const [severity, setSeverity] = useListState("alerts:severity", "");
  const [category, setCategory] = useListState("alerts:category", "");
  const [grouping, setGrouping] = useGrouping("history");
  const history = useAlertHistory({ category, clientId: null, range, severity });
  const rows = useMemo(() => {
    if (!scope.active) return history.alerts;
    const servers = new Set(scope.agents.map((agent) => agent.id));
    return history.alerts.filter(
      (alert) => alert.client_id !== null && servers.has(alert.client_id),
    );
  }, [history.alerts, scope.active, scope.agents]);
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
      howColumn,
      endedColumn,
      categoryColumn,
      ruleColumn,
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
        defaultColumnVisibility={HIDDEN_AT_FIRST}
        empty={
          <Empty
            title={
              failed ? "Nothing to show" : "No alerts in this period"
            }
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
        pageResetKey={`${range}:${severity}:${category}`}
        rowHref={(alert) => href("Fleet", "alert_history", { tab: alert.id })}
        rows={rows}
        rowsTruncated={history.capped}
        storageKey="vpsman.grid.alerts.history"
        title="Alert history"
        toolbarActions={
          <>
            <Select
              aria-label="Period"
              onChange={(event) => setRange(event.target.value as HistoryRange)}
              options={RANGE_OPTIONS}
              value={range}
            />
            <AlertFilterButton
              category={category}
              onCategoryChange={setCategory}
              onSeverityChange={setSeverity}
              severity={severity}
            />
            <Select
              aria-label="Group by"
              onChange={(event) =>
                setGrouping(event.target.value as AlertGrouping)
              }
              options={GROUP_OPTIONS}
              value={grouping}
            />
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
        onClose={() => go("Fleet", "alert_history")}
      />
    </>
  );
}
