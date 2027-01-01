import { Check } from "lucide-react";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import {
  alertOperatorStateLabel,
  alertState,
  presentFleetAlert,
} from "../../alertPresentation";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import {
  RouteButton,
  useNavigation,
  useServers,
} from "../../console/navigation";
import { useListMemory, useTableMemory } from "../../listMemory";
import type { FleetAlertRecord } from "../../types";
import { Button, Segmented } from "../../ui/controls";
import { Empty, Notice } from "../../ui/display";
import { PageSummary } from "../../ui/page";
import {
  alertColumn,
  categoryColumn,
  noteColumn,
  ruleColumn,
  serverColumn,
  severityColumn,
  startedColumn,
  stateColumn,
} from "./alertColumns";
import {
  ALERT_VIEWS,
  alertsInView,
  byImportance,
  countAlertViews,
  matchesNarrow,
  narrowFromTab,
  type AlertView,
} from "./alertList";
import {
  AlertFilters,
  OnlyChip,
  useAlertFilters,
  type AlertFilterState,
} from "./AlertFilters";
import { AlertSheet } from "./AlertSheet";
import { alertSummary } from "./alertSummary";
import { alertGrouping } from "./grouping";
import { useAlertCoverage } from "./useCurrentAlerts";
import {
  alertCount,
  alertGridActions,
  useAlertActions,
} from "./useAlertActions";
import { useMayReadWebhooks } from "./useMayReadWebhooks";
import { useOlderAlertSearch } from "./useOlderAlerts";

/** Everything that is wrong right now, what needs a person first. */
export function CurrentAlertsPage() {
  const { dashboard, scope } = useConsole();
  const { go, href, leave, route, setTab } = useNavigation();
  const { name } = useServers();
  const { alerts: all, complete, eventsPaged: hasOlder } = useAlertCoverage();
  const filters = useAlertFilters();
  const { category, grouping, severity } = filters;
  const table = useTableMemory("alerts");
  const actions = useAlertActions(all, () => table.onSelectedIdsChange([]));
  const narrow = useNarrow(filters);
  const [narrowView, setNarrowView] = useListMemory<AlertView>(
    "alerts:narrow-view",
    "all",
  );
  const view = narrow ? narrowView : viewFromTab(route.tab);
  const narrowName =
    narrow &&
    (narrow.kind === "server"
      ? name(narrow.id)
      : (dashboard.fleetAlertPolicies.find(({ id }) => id === narrow.id)
          ?.name ?? "a deleted rule"));

  const inScope = useMemo(() => {
    if (!scope.active) return all;
    const servers = new Set(scope.agents.map((agent) => agent.id));
    return all.filter(
      (alert) => alert.client_id !== null && servers.has(alert.client_id),
    );
  }, [all, scope.active, scope.agents]);
  const filtered = useMemo(
    () =>
      inScope.filter(
        (alert) =>
          (!severity || alert.severity === severity) &&
          (!category || alert.category === category) &&
          (!narrow || matchesNarrow(alert, narrow)),
      ),
    [category, inScope, narrow, severity],
  );
  const counts = useMemo(() => countAlertViews(filtered), [filtered]);
  /** What severity and kind choose from: the rest of the filters applied. */
  const choices = useMemo(
    () =>
      alertsInView(
        narrow
          ? inScope.filter((alert) => matchesNarrow(alert, narrow))
          : inScope,
        view,
      ),
    [inScope, narrow, view],
  );
  const rows = useMemo(
    () => alertsInView(filtered, view).sort(byImportance),
    [filtered, view],
  );
  const groupBy = useMemo(
    () => alertGrouping(grouping, rows, name),
    [grouping, name, rows],
  );

  const { allowed, busy, change } = actions;
  const columns = useMemo<ConsoleDataGridColumn<FleetAlertRecord>[]>(
    () => [
      alertColumn,
      severityColumn,
      serverColumn(name),
      noteColumn,
      ruleColumn,
      categoryColumn,
      stateColumn((alert) =>
        allowed ? (
          <Button
            aria-label={`Acknowledge: ${alertSummary(alert).title}`}
            disabled={busy}
            onClick={(event) => {
              event.stopPropagation();
              change("acknowledge", [alert]);
            }}
            className="alertQuickAction"
            icon={Check}
            size="sm"
            variant="quiet"
          >
            Acknowledge
          </Button>
        ) : (
          <span className="muted">{alertOperatorStateLabel("open")}</span>
        ),
      ),
      startedColumn,
    ],
    [allowed, busy, change, name],
  );
  const older = useOlderAlertSearch(columns, hasOlder);
  const gridActions = alertGridActions(actions);

  const capped = !complete;
  const unreadable = inScope.filter(
    (alert) => alertState(alert).key === "unreadable",
  ).length;
  const outOfScope = all.length - inScope.length;
  const withoutServer = scope.active
    ? all.filter(
        (alert) =>
          alert.client_id === null && presentFleetAlert(alert).actionable,
      ).length
    : 0;
  const attention = countAlertViews(inScope).attention;
  const critical = alertsInView(inScope, "attention").filter(
    (alert) => alert.severity === "critical",
  ).length;
  const known = dashboard.fleetAlertsEvidenceAvailable;
  const narrowed = Boolean(severity || category || narrow);
  // A cut-off list without such an alert does not prove that there is none.
  const counted = known && (attention > 0 || !capped);

  return (
    <>
      {counted && (
        <PageSummary>
          {attention === 0
            ? "Nothing needs attention"
            : `${attention}${capped ? "+" : ""} ${attention === 1 ? "needs" : "need"} attention${critical > 0 ? `, ${critical} critical` : ""}`}
        </PageSummary>
      )}
      <Notices
        failure={actions.failure}
        unreadable={view === "all" ? 0 : unreadable}
        withoutServer={withoutServer}
      />
      <ConsoleDataGrid
        {...table}
        actions={gridActions}
        columns={columns}
        empty={
          <NothingHere
            narrowed={narrowed || outOfScope > 0}
            onShowAll={() => setTab("all", { fresh: true })}
            view={view}
          />
        }
        fill
        getRowId={(alert) => alert.id}
        groupBy={groupBy}
        itemLabel="alerts"
        loading={!known && !dashboard.apiError}
        onOpenRow={(alert) =>
          go("Fleet", "alerts", { item: alert.id, tab: route.tab })
        }
        onSearchStateChange={older.onSearchStateChange}
        pageResetKey={`${route.tab}:${view}:${severity}:${category}:${grouping}`}
        rowActions={[
          ...gridActions,
          {
            hidden: ([alert]) => !alert.client_id,
            label: "Open server",
            onSelect: ([alert]) =>
              alert.client_id &&
              go("Fleet", "instance_detail", { item: alert.client_id }),
            separatorBefore: true,
          },
        ]}
        rowHref={(alert) =>
          href("Fleet", "alerts", { item: alert.id, tab: route.tab })
        }
        rows={rows}
        rowsTruncated={capped || hasOlder || older.searching}
        storageKey="vpsman.grid.alerts.current"
        title="Current alerts"
        toolbarActions={
          <>
            <Segmented
              label="Show"
              onChange={(next) => {
                if (narrow) setNarrowView(next);
                else
                  setTab(next === "attention" ? null : next, { replace: true });
              }}
              options={ALERT_VIEWS.map((option) => ({
                ...option,
                // A zero is a claim, so there is none before the alerts are here.
                count: complete ? counts[option.value] : undefined,
              }))}
              value={view}
            />
            <AlertFilters
              counted={complete ? choices : undefined}
              filters={filters}
            />
            {narrow && (
              <OnlyChip
                name={narrowName ?? ""}
                onClear={() => {
                  filters.setNarrow(null);
                  setTab("all");
                }}
              />
            )}
            {hasOlder && !older.query && (
              <Button
                busy={dashboard.fleetAlertEventReviewLoading}
                onClick={() => void dashboard.loadOlderFleetAlertEvents()}
                variant="quiet"
              >
                Load older
              </Button>
            )}
          </>
        }
        truncatedStatus={
          older.searching
            ? `Searching older alerts, ${older.scanned.toLocaleString("en")} checked`
            : capped && rows.length > 0
              ? `${alertCount(rows.length)} loaded`
              : alertCount(rows.length)
        }
      />
      <AlertSheet
        id={route.item}
        onClose={() => leave("Fleet", "alerts", { tab: route.tab })}
      />
      {actions.dialogs}
    </>
  );
}

/**
 * Alerts of one rule or server. The address names it, and it stays while the
 * person looks at the past alerts of the same rule and comes back.
 */
function useNarrow({ narrow, setNarrow }: AlertFilterState) {
  const { route } = useNavigation();
  const asked = useMemo(() => narrowFromTab(route.tab), [route.tab]);
  const before = useRef(asked);
  useEffect(() => {
    if (asked) setNarrow(asked);
    // Another address on this page, such as the entry in the sidebar.
    else if (before.current) setNarrow(null);
    before.current = asked;
  }, [asked, setNarrow]);
  return asked ?? narrow;
}

function viewFromTab(tab: string | null): AlertView {
  return ALERT_VIEWS.some((option) => option.value === tab)
    ? (tab as AlertView)
    : "attention";
}

/** Only what makes the list incomplete, or needs a decision. */
function Notices({
  failure,
  unreadable,
  withoutServer,
}: {
  failure: ReactNode;
  unreadable: number;
  withoutServer: number;
}) {
  const { dashboard, scope } = useConsole();
  const { setTab } = useNavigation();
  const {
    apiError,
    fleetAlertEventReviewError,
    fleetAlertEventReviewLimitNotice,
    fleetAlertEventReviewLoading,
    fleetAlertsEvidenceAvailable,
  } = dashboard;
  const notices = [
    failure,
    !fleetAlertsEvidenceAvailable && apiError && (
      <Notice
        action={
          <Button onClick={() => void dashboard.loadFleet(true)} size="sm">
            Try again
          </Button>
        }
        key="ongoing"
        title="Ongoing alerts could not be loaded"
        tone="bad"
      >
        They are missing from this list. {apiError}
      </Notice>
    ),
    fleetAlertEventReviewError && (
      <Notice
        action={
          <Button
            busy={fleetAlertEventReviewLoading}
            onClick={() => void dashboard.syncFleetAlertEvents()}
            size="sm"
          >
            Try again
          </Button>
        }
        key="one-time"
        title="One-time alerts could not be checked"
        tone="bad"
      >
        Failed jobs and backups are hidden until they can be.{" "}
        {fleetAlertEventReviewError}
      </Notice>
    ),
    fleetAlertEventReviewLimitNotice && (
      <Notice key="limit" tone="info">
        {fleetAlertEventReviewLimitNotice}
      </Notice>
    ),
    unreadable > 0 && (
      <Notice
        action={
          <Button onClick={() => setTab("all", { fresh: true })} size="sm">
            Show
          </Button>
        }
        key="unreadable"
        tone="warn"
      >
        {alertCount(unreadable)} cannot be read, so{" "}
        {unreadable === 1 ? "it is" : "they are"} only listed under All.
      </Notice>
    ),
    withoutServer > 0 && (
      <Notice
        action={
          <Button onClick={scope.clearFleetView} size="sm">
            Show all servers
          </Button>
        }
        key="scope"
        tone="info"
      >
        {alertCount(withoutServer)} without a server{" "}
        {withoutServer === 1 ? "is" : "are"} hidden while you look at some
        servers only.
      </Notice>
    ),
  ].filter(Boolean);
  return notices.length > 0 ? (
    <div className="pageNotice alertNotices">{notices}</div>
  ) : null;
}

function NothingHere({
  narrowed,
  onShowAll,
  view,
}: {
  narrowed: boolean;
  onShowAll: () => void;
  view: AlertView;
}) {
  const { agents, dashboard } = useConsole();
  const { fleetAlertPolicies, fleetAlertsEvidenceAvailable, webhookRules } =
    dashboard;
  const { complete, pending } = useAlertCoverage();
  const webhooksKnown =
    useMayReadWebhooks() &&
    dashboard.fleetListReads["webhook rules"]?.error === null;
  const fleetAlertsTruncated = !complete;
  if (!fleetAlertsEvidenceAvailable) {
    return <Empty title="Alerts are not available right now" />;
  }
  if (view === "all" && !narrowed && !fleetAlertsTruncated) {
    return (
      <Empty
        actions={
          <RouteButton subpage="alert_history" view="Fleet">
            Open history
          </RouteButton>
        }
        title="No alerts right now"
      />
    );
  }
  const showAll = (view !== "attention" || narrowed) && (
    <Button onClick={onShowAll}>Show all alerts</Button>
  );
  if (fleetAlertsTruncated) {
    return (
      <Empty actions={showAll} title="None among the loaded alerts">
        {pending
          ? "Checking the remaining open alerts."
          : "The list is incomplete, so some may be missing here."}
      </Empty>
    );
  }
  if (showAll) return <Empty actions={showAll} title={EMPTY_TITLES[view]} />;
  if (dashboard.fleetListReads["fleet alert policies"]?.error !== null)
    return (
      <Empty title="Nothing needs attention">
        Rule coverage could not be verified.
      </Empty>
    );
  const checks = fleetAlertPolicies
    .filter((rule) => rule.enabled)
    .reduce((sum, rule) => sum + rule.enabled_rule_count, 0);
  if (checks === 0) {
    return (
      <Empty
        actions={
          <RouteButton subpage="alerts" variant="primary" view="Observability">
            Open rules
          </RouteButton>
        }
        title="No rule is on"
      >
        Nothing is being watched, so no alert can be raised.
      </Empty>
    );
  }
  const told = webhookRules.some((webhook) => webhook.enabled);
  return (
    <Empty
      actions={
        webhooksKnown &&
        !told && (
          <RouteButton subpage="webhooks" tab="new" view="Observability">
            Add webhook
          </RouteButton>
        )
      }
      title="Nothing needs attention"
    >
      {checks} {checks === 1 ? "check watches" : "checks watch"} {agents.length}{" "}
      {agents.length === 1 ? "server" : "servers"}.
      {webhooksKnown &&
        !told &&
        " Nobody is told when that changes. Add a webhook to get messages."}
    </Empty>
  );
}

const EMPTY_TITLES: Record<AlertView, string> = {
  acknowledged: "No acknowledged alerts",
  all: "No alerts",
  attention: "Nothing needs attention here",
  muted: "No muted alerts",
  no_data: "No alerts without data",
};
