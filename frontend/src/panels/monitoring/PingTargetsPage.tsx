import { Palette, Plus, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { ScopeEmpty } from "../../console/ScopeEmpty";
import { useScopedAssignments } from "../../console/useScopedServers";
import { formatChartValue } from "../../components/charts/units";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import {
  pingAddress,
  pingKind,
  pingNow,
  pingTargetState,
  type PingNow,
  type SyncOutcome,
} from "../../monitoring/pingTargets";
import { useListRoute } from "../../monitoring/useListRoute";
import { useMonitoringAccess } from "../../monitoring/useMonitoringAccess";
import { usePingTargets } from "../../monitoring/usePingTargets";
import { pingTargetColor } from "../../pingTargetDisplay";
import { useServerRows } from "../../servers/useServerRows";
import type { PingTargetView } from "../../types";
import { Button, IconButton } from "../../ui/controls";
import { Empty, Notice, Status, Time } from "../../ui/display";
import { PageActions, PageSummary } from "../../ui/page";
import { LoadNotice } from "../network/LoadNotice";
import { ArrangePingTargets } from "./ArrangePingTargets";
import { PingTargetForm } from "./PingTargetForm";
import { PingTargetSheet } from "./PingTargetSheet";
import { usePingActions, type PingReport } from "./usePingActions";

const HIDDEN_AT_FIRST = { updated: false };

/** Addresses the servers check every minute, and who checks what. */
export function PingTargetsPage() {
  const list = useListRoute("ping_targets");
  const { pingReason } = useMonitoringAccess();
  const data = usePingTargets(list.openId);
  const {
    rows: targets,
    empty: outsideScope,
    mixed,
  } = useScopedAssignments(data.targets);
  const [report, setReport] = useState<PingReport | null>(null);
  const [arranging, setArranging] = useState(false);
  const actions = usePingActions({
    data,
    onDeleted: (ids) => {
      if (list.openId && ids.includes(list.openId)) list.close(true);
    },
    onEdit: list.edit,
    onReport: setReport,
    reason: pingReason,
  });
  const { cards } = useServerRows().cards;
  const now = useMemo(
    () =>
      new Map(
        data.targets.map((target) => [
          target.id,
          pingNow(cards.values(), target.id),
        ]),
      ),
    [cards, data.targets],
  );
  const columns = usePingColumns(data.outcomes, now);
  const paused = targets.filter((target) => !target.enabled).length;
  const shownId = list.editing ? null : list.openId;
  // An open sheet covers the page, so the message moves into it.
  const unreached = report && (
    <Notice onDismiss={() => setReport(null)} title={report.title} tone="bad">
      {report.detail}
    </Notice>
  );

  const create = (
    <Button
      disabledReason={pingReason}
      icon={Plus}
      onClick={list.create}
      variant="primary"
    >
      New ping target
    </Button>
  );

  return (
    <>
      <PageSummary>
        {targets.length > 0 &&
          `${targets.length} ${targets.length === 1 ? "target" : "targets"}${paused > 0 ? `, ${paused} paused` : ""}`}
        {mixed && " · Includes servers outside the filter"}
      </PageSummary>
      <PageActions>
        <IconButton
          busy={data.loading}
          icon={RefreshCw}
          label="Refresh"
          onClick={() => void data.refresh()}
        />
        {data.targets.length > 0 && (
          <Button
            disabledReason={pingReason}
            icon={Palette}
            onClick={() => setArranging(true)}
          >
            {outsideScope || targets.length !== data.targets.length
              ? "Order and colors for all targets"
              : "Order and colors"}
          </Button>
        )}
        {create}
      </PageActions>
      {((unreached && !shownId) || data.error) && (
        <div className="pageNotice monNotices">
          {!shownId && unreached}
          <LoadNotice
            error={data.error}
            loadedAt={data.loadedAt}
            onRetry={() => void data.refresh()}
            what="The ping targets"
          />
        </div>
      )}
      <ConsoleDataGrid
        actions={actions.forRows}
        columns={columns}
        defaultColumnVisibility={HIDDEN_AT_FIRST}
        defaultPageSize={100}
        empty={
          outsideScope && !data.error ? (
            <ScopeEmpty title="No ping targets on these servers" />
          ) : (
            <Empty
              actions={data.error ? undefined : create}
              title={
                data.error
                  ? "Ping targets are not available"
                  : "No ping targets yet"
              }
            >
              {!data.error &&
                "A ping target is an address that your servers check every minute. It shows latency and packet loss over time."}
            </Empty>
          )
        }
        fill
        getRowId={(target) => target.id}
        itemLabel="ping targets"
        loading={data.loadedAt === null && !data.error}
        onOpenRow={(target) => list.open(target.id)}
        rowActions={actions.forOne}
        rowHref={(target) => list.href(target.id)}
        rows={targets}
        searchPlaceholder="Filter by name, address or server choice"
        storageKey="vpsman.observability.pingTargets"
        title="Ping targets"
      />
      <PingTargetSheet
        actions={actions}
        data={data}
        id={shownId}
        notice={unreached}
        onClose={() => list.close()}
        onEdit={list.edit}
        reason={pingReason}
      />
      {(list.creating || list.editing) && !pingReason && (
        <PingTargetForm
          data={data}
          id={list.openId}
          key={list.openId ?? "new"}
          onClose={() =>
            list.openId ? list.open(list.openId, true) : list.close(true)
          }
          onReport={setReport}
        />
      )}
      {arranging && (
        <ArrangePingTargets
          onClose={() => setArranging(false)}
          onSave={data.saveArrangement}
          targets={data.targets}
        />
      )}
    </>
  );
}

function usePingColumns(
  outcomes: Readonly<Record<string, SyncOutcome>>,
  now: ReadonlyMap<string, PingNow | null>,
): ConsoleDataGridColumn<PingTargetView>[] {
  return useMemo(
    () => [
      {
        cell: (target) => <PingName target={target} />,
        header: "Ping target",
        id: "target",
        minSize: 180,
        mobilePrimary: true,
        searchValue: (target) =>
          `${target.name} ${pingAddress(target)} ${pingKind(target)}`,
        sortValue: (target) => target.name,
        width: "fit",
      },
      {
        cell: (target) => {
          const state = pingTargetState(target, outcomes[target.id]);
          return (
            <Status
              detail={state.detail}
              pulse={state.label === "Applying"}
              tone={state.tone}
            >
              {state.label}
            </Status>
          );
        },
        header: "State",
        id: "state",
        mobileState: true,
        searchValue: (target) =>
          pingTargetState(target, outcomes[target.id]).label,
        sortValue: (target) =>
          pingTargetState(target, outcomes[target.id]).rank,
        tooltip: () => null,
        width: "fit",
      },
      {
        cell: (target) => (
          <>
            {pingAddress(target)}
            <span className="monAside">{pingKind(target)}</span>
          </>
        ),
        header: "Address",
        id: "address",
        minSize: 160,
        size: 240,
        sortValue: pingAddress,
        width: "grow",
      },
      {
        cell: (target) => <PingResult now={now.get(target.id) ?? null} />,
        header: "Now",
        headerTitle:
          "From the servers that show this target on their card: usual latency, and how many get no answer",
        id: "now",
        sortValue: (target) => now.get(target.id)?.latencyMs ?? -1,
        width: "fit",
      },
      {
        cell: (target) => (
          <>
            {target.assigned_count.toLocaleString("en")}
            {target.target_update_evidence_available &&
              target.target_update_available && (
                <span className="monAside">
                  <Status
                    detail="The saved choice matches other servers than this list has. Update the servers to take them over."
                    tone="warn"
                  >
                    others match now
                  </Status>
                </span>
              )}
          </>
        ),
        header: "Servers",
        id: "assigned",
        searchValue: (target) =>
          `${target.selector_expression} ${target.target_client_ids.join(" ")} ${target.target_update_available ? "others match now" : ""}`,
        sortValue: (target) => target.assigned_count,
        tooltip: () => null,
        width: "fit",
      },
      {
        align: "end",
        cell: (target) =>
          target.primary_count > 0 ? (
            target.primary_count.toLocaleString("en")
          ) : (
            <span className="muted">–</span>
          ),
        header: "On cards",
        headerTitle: "Servers that show this target on their card",
        id: "primary",
        sortValue: (target) => target.primary_count,
        width: "fit",
      },
      {
        cell: (target) => <Time value={target.updated_at} />,
        header: "Changed",
        id: "updated",
        sortValue: (target) => target.updated_at,
        tooltip: () => null,
        width: "fit",
      },
    ],
    [now, outcomes],
  );
}

/** Name with the color the target has in every chart. */
export function PingName({ target }: { target: PingTargetView }) {
  return (
    <span className="monPingName">
      <i
        aria-hidden
        className="monPingDot"
        style={{ background: pingTargetColor(target.id, target) }}
      />
      {target.name}
    </span>
  );
}

export function PingResult({ now }: { now: PingNow | null }) {
  if (!now) return <span className="muted">–</span>;
  return (
    <>
      {now.latencyMs !== null && formatChartValue(now.latencyMs, "ms")}
      {now.silent > 0 && (
        <span className={now.latencyMs !== null ? "monAside" : undefined}>
          <Status tone="bad">
            {now.answered === 0
              ? "No answer"
              : `no answer on ${now.silent.toLocaleString("en")}`}
          </Status>
        </span>
      )}
    </>
  );
}
