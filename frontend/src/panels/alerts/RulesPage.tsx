import { Pencil, Plus } from "lucide-react";
import { useMemo } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { ScopeEmpty } from "../../console/ScopeEmpty";
import { useVpsRuleSearchContext } from "../../vpsRuleSearchContext";
import { matchingServerIds } from "../../schedules/serverLists";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation } from "../../console/navigation";
import type { ConsoleRoute } from "../../console/routes";
import { useListMemory, useTableMemory } from "../../listMemory";
import type { FleetAlertPolicyRecord } from "../../types";
import { Button, Segmented } from "../../ui/controls";
import { Empty, Notice, Time } from "../../ui/display";
import { PageActions, PageSummary } from "../../ui/page";
import { severityCounts } from "./alertList";
import { Nothing } from "./Nothing";
import { OpenAlertCounts } from "./OpenAlertCounts";
import { RuleEditor, type RuleEditorMode } from "./RuleEditor";
import { listenersOf } from "./ruleImpact";
import { RuleSheet } from "./RuleSheet";
import { RowSwitch } from "./RowSwitch";
import {
  openAlertsByRule,
  ruleSearchText,
  ruleServers,
  ruleWatches,
} from "./ruleWords";
import { configurationGridActions } from "./useConfigurationActions";
import { useAlertCoverage } from "./useCurrentAlerts";
import { useMayReadWebhooks } from "./useMayReadWebhooks";
import { useRuleActions } from "./useRuleActions";

type RuleView = "all" | "off" | "on";
/** Webhooks named in a row before the rest becomes a number. */
const TOLD_NAMED = 3;

/** What is watched on which servers, and who hears about it. */
export function RulesPage() {
  const { dashboard, scope } = useConsole();
  const { go, href, leave, route } = useNavigation();
  const { alerts, complete } = useAlertCoverage();
  const mayReadWebhooks =
    useMayReadWebhooks() &&
    dashboard.fleetListReads["webhook rules"]?.error === null;
  const actions = useRuleActions();
  const [view, setView] = useListMemory<RuleView>("rules:view", "all");
  const table = useTableMemory("rules");
  const { fleetAlertPolicies: allRules, webhookRules } = dashboard;
  const context = useVpsRuleSearchContext();
  // Unlike a schedule, a rule follows its selector. Count all effects of
  // a displayed rule, including those outside the sidebar filter.
  const { rules, unknown } = useMemo(() => {
    if (!scope.active) return { rules: allRules, unknown: 0 };
    let missing = 0;
    const relevant = allRules.filter((rule) => {
      const matches = matchingServerIds(rule, scope.agents, context);
      if (matches === null) missing++;
      return !!matches?.length;
    });
    return { rules: relevant, unknown: missing };
  }, [allRules, context, scope.active, scope.agents]);
  const open = useMemo(() => openAlertsByRule(alerts), [alerts]);
  const on = rules.filter((rule) => rule.enabled).length;
  const rows = useMemo(
    () =>
      view === "all"
        ? rules
        : rules.filter((rule) => rule.enabled === (view === "on")),
    [rules, view],
  );
  const { allowed, busy, setEnabled } = actions;
  const alertsKnown = complete;

  const columns = useMemo<ConsoleDataGridColumn<FleetAlertPolicyRecord>[]>(
    () => [
      {
        cell: (rule) => rule.name,
        header: "Rule",
        id: "name",
        searchValue: ruleSearchText,
        sortValue: (rule) => rule.name,
        width: "fit",
      },
      {
        cell: (rule) => (
          <RowSwitch
            checked={rule.enabled}
            disabled={!allowed || busy}
            name={rule.name}
            onChange={(enabled) => setEnabled(enabled, [rule])}
          />
        ),
        header: "On",
        id: "enabled",
        mobileState: true,
        searchValue: (rule) => (rule.enabled ? "on" : "off"),
        sortValue: (rule) => (rule.enabled ? 0 : 1),
        tooltip: () => null,
        width: "fit",
      },
      {
        cell: (rule) => (
          <span className={rule.enabled ? undefined : "muted"}>
            {ruleWatches(rule)}
          </span>
        ),
        header: "Watches",
        id: "watches",
        minSize: 200,
        size: 420,
        sortValue: ruleWatches,
        width: "grow",
      },
      {
        cell: (rule) => (
          <>
            {ruleServers(rule)}
            {rule.enabled && rule.incomplete_vps_count > 0 && (
              <span className="muted">
                {" "}
                {rule.incomplete_vps_count} without data
              </span>
            )}
          </>
        ),
        header: "Servers",
        hideBelow: 737,
        id: "servers",
        mobileValue: true,
        searchValue: (rule) => rule.selector_expression,
        sortValue: (rule) => rule.matched_vps_count,
        tooltip: (rule) => rule.selector_expression,
        width: "fit",
      },
      {
        cell: (rule) =>
          alertsKnown ? (
            <OpenAlertCounts alerts={open.get(rule.id) ?? []} rule={rule} />
          ) : (
            <span className="muted">Unknown</span>
          ),
        header: "Open alerts",
        id: "open",
        sortValue: (rule) => open.get(rule.id)?.length ?? 0,
        tooltip: (rule) => severityCounts(open.get(rule.id) ?? []),
        width: "fit",
      },
      ...(mayReadWebhooks
        ? [
            {
              cell: (rule: FleetAlertPolicyRecord) => (
                <Told rule={rule} webhooks={webhookRules} />
              ),
              header: "Tells",
              hideBelow: 1000,
              id: "tells",
              minSize: 130,
              size: 170,
              searchValue: (rule: FleetAlertPolicyRecord) =>
                told(rule, webhookRules).join(" "),
              width: "grow" as const,
            },
          ]
        : []),
      {
        cell: (rule) => rule.notes || <Nothing />,
        header: "Notes",
        hideBelow: 1500,
        id: "notes",
        size: 200,
        sortValue: (rule) => rule.notes,
        width: "grow",
      },
      {
        cell: (rule) => <Time value={rule.updated_at} />,
        header: "Changed",
        hideBelow: 1200,
        id: "updated",
        sortValue: (rule) => rule.updated_at,
        tooltip: () => null,
        width: "fit",
      },
    ],
    [
      alertsKnown,
      allowed,
      busy,
      mayReadWebhooks,
      open,
      setEnabled,
      webhookRules,
    ],
  );

  // Without the permission the address of the editor shows the rule itself.
  const editor = allowed ? editorOf(route) : null;
  const closeEditor = () =>
    leave("Observability", "alerts", {
      item: allRules.find(({ id }) => id === route.item)?.id,
    });
  return (
    <>
      {rules.length > 0 && (
        <PageSummary>
          {on} of {rules.length} {rules.length === 1 ? "rule" : "rules"} on
          {scope.active && " · Counts cover each entire rule"}
        </PageSummary>
      )}
      <PageActions>
        {allowed && (
          <Button
            icon={Plus}
            iconOnPhone
            onClick={() => go("Observability", "alerts", { tab: "new" })}
            variant="primary"
          >
            New rule
          </Button>
        )}
      </PageActions>
      {unknown > 0 && (
        <div className="pageNotice">
          <Notice
            tone="warn"
            action={
              <Button onClick={scope.clearFleetView}>Show all servers</Button>
            }
          >
            Could not check coverage for {unknown}{" "}
            {unknown === 1 ? "rule" : "rules"}. These are hidden while
            filtering.
          </Notice>
        </div>
      )}
      {!route.item && actions.failure && (
        <div className="pageNotice alertNotices">{actions.failure}</div>
      )}
      <ConsoleDataGrid
        {...table}
        actions={configurationGridActions(actions)}
        columns={columns}
        empty={
          rules.length === 0 && allRules.length > 0 ? (
            <ScopeEmpty title="No matching rules for these servers" />
          ) : (
            <Empty
              actions={
                allowed &&
                rules.length === 0 && (
                  <Button
                    onClick={() =>
                      go("Observability", "alerts", { tab: "new" })
                    }
                    variant="primary"
                  >
                    New rule
                  </Button>
                )
              }
              title={rules.length === 0 ? "No rules yet" : `No rule is ${view}`}
            >
              {rules.length === 0 &&
                "A rule says what to watch, on which servers, and when that is a problem."}
            </Empty>
          )
        }
        fill
        getRowId={(rule) => rule.id}
        itemLabel="rules"
        onOpenRow={(rule) => go("Observability", "alerts", { item: rule.id })}
        pageResetKey={view}
        rowActions={[
          {
            hidden: () => !allowed,
            label: "Edit",
            onSelect: ([rule]) =>
              go("Observability", "alerts", { item: rule.id, tab: "edit" }),
            quick: Pencil,
          },
          {
            hidden: () => !allowed,
            label: "Duplicate",
            onSelect: ([rule]) =>
              go("Observability", "alerts", { item: rule.id, tab: "copy" }),
          },
          {
            label: "Show its alerts",
            onSelect: ([rule]) =>
              go("Fleet", "alerts", { fresh: true, tab: `rule-${rule.id}` }),
          },
          ...configurationGridActions(actions),
        ]}
        rowHref={(rule) => href("Observability", "alerts", { item: rule.id })}
        rows={rows}
        storageKey="vpsman.grid.alerts.rules"
        title="Alert rules"
        toolbarActions={
          <Segmented
            label="Show"
            onChange={setView}
            options={[
              { count: rules.length, label: "All", value: "all" },
              { count: on, label: "On", value: "on" },
              { count: rules.length - on, label: "Off", value: "off" },
            ]}
            value={view}
          />
        }
      />
      <RuleSheet
        actions={actions}
        id={editor ? null : route.item}
        onClose={() => leave("Observability", "alerts")}
      />
      {editor && (
        <RuleEditor
          key={`${route.item}:${route.tab}`}
          mode={editor}
          onClose={closeEditor}
          onSaved={(rule) =>
            editor === "edit"
              ? closeEditor()
              : go("Observability", "alerts", {
                  force: true,
                  item: rule.id,
                  replace: true,
                })
          }
          ruleId={route.item}
        />
      )}
    </>
  );
}

/** The form an address asks for. */
function editorOf({ item, tab }: ConsoleRoute): RuleEditorMode | null {
  if (!item) return tab === "new" ? "new" : null;
  return tab === "copy" || tab === "edit" ? tab : null;
}

function told(
  rule: FleetAlertPolicyRecord,
  webhooks: Parameters<typeof listenersOf>[2],
): string[] {
  return listenersOf(
    rule,
    rule.rules.filter((check) => check.enabled),
    webhooks.filter((webhook) => webhook.enabled),
  ).map(({ webhook }) => webhook.name);
}

function Told({
  rule,
  webhooks,
}: {
  rule: FleetAlertPolicyRecord;
  webhooks: Parameters<typeof listenersOf>[2];
}) {
  const names = told(rule, webhooks);
  if (names.length === 0) return <span className="muted">Nobody</span>;
  return (
    <>
      {names.slice(0, TOLD_NAMED).join(", ")}
      {names.length > TOLD_NAMED && ` and ${names.length - TOLD_NAMED} more`}
    </>
  );
}
