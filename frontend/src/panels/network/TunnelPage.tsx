import {
  Ellipsis,
  Pencil,
  Power,
  PowerOff,
  Waypoints,
} from "lucide-react";
import { useRef, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation } from "../../console/navigation";
import { useChartRange } from "../../monitoring/queryState";
import type { TunnelPlanRecord } from "../../types";
import { Button, IconButton, Menu, Tabs } from "../../ui/controls";
import { Empty, LoadingRows, Notice } from "../../ui/display";
import {
  PageActions,
  PageSummary,
  PageTabs,
  Section,
  usePageHeading,
} from "../../ui/page";
import { TunnelEditor } from "./editor/TunnelEditor";
import { LoadNotice } from "./LoadNotice";
import { MarkDialog } from "./MarkDialog";
import { hasReplaceableKeys } from "./networkText";
import { RoutingCard } from "./RoutingCard";
import { TestCard } from "./TestCard";
import {
  ReportNotice,
  useTunnelActions,
  type TunnelActions,
} from "./tunnelActions";
import { TunnelEnds } from "./TunnelEnds";
import { NewestResults, TunnelCharts, TunnelResults } from "./TunnelHistory";
import { TunnelNumbers } from "./TunnelNumbers";
import { TunnelState, tunnelType } from "./TunnelParts";
import {
  TunnelProblem,
  useInTheWay,
  useTunnelProblem,
} from "./TunnelProblem";
import { TunnelSettings } from "./TunnelSettings";
import { useTunnelTraffic } from "./tunnelTraffic";
import { useNetworkAccess } from "./useNetworkAccess";
import { useTunnelHistory } from "./useTunnelHistory";
import { useTunnelTest } from "./useTunnelTest";
import { useTunnelRows, type TunnelRow } from "./useTunnelRows";

/** Everything about one tunnel. */
export function TunnelPage({ id }: { id: string }) {
  const { dashboard } = useConsole();
  const { go, href, route } = useNavigation();
  const { error, loaded, loadedAt, rows } = useTunnelRows();
  const row = rows.find((candidate) => candidate.id === id);
  const edited = useEditedPlan(route.tab === "edit", row?.plan);
  const broken = dashboard.tunnelPlanCorruptions.find((plan) => plan.id === id);
  usePageHeading(
    edited
      ? null
      : {
          parent: { href: href("Network", "tunnel_plans"), label: "Tunnels" },
          title: row?.plan.name ?? broken?.name ?? "Tunnel",
        },
  );
  if (edited) return <TunnelEditor key={edited.id} plan={edited} />;
  if (row) {
    return (
      <>
        {error && (
          <div className="netNotices">
            <LoadNotice
              error={error}
              loadedAt={loadedAt}
              onRetry={() => void dashboard.loadTunnelNetwork()}
              what="The tunnel"
            />
          </div>
        )}
        <TunnelView key={id} row={row} />
      </>
    );
  }
  return (
    <Section>
      {broken ? (
        <Notice title="This tunnel is damaged and cannot be shown" tone="bad">
          {broken.configuration_error}
        </Notice>
      ) : loaded ? (
        <Empty
          actions={
            <Button onClick={() => go("Network", "tunnel_plans")}>
              All tunnels
            </Button>
          }
          icon={Waypoints}
          title="This tunnel no longer exists"
        />
      ) : error ? (
        <LoadNotice
          error={error}
          loadedAt={null}
          onRetry={() => void dashboard.loadTunnelNetwork()}
          what="The tunnel"
        />
      ) : (
        <LoadingRows label="Loading the tunnel" />
      )}
    </Section>
  );
}

/**
 * The tunnel as it was when editing began. A newer version on the server must
 * neither change the draft nor slip into what is saved.
 */
function useEditedPlan(
  editing: boolean,
  plan: TunnelPlanRecord | undefined,
): TunnelPlanRecord | null {
  const opened = useRef<TunnelPlanRecord | null>(null);
  if (!editing) opened.current = null;
  else opened.current ??= plan ?? null;
  return opened.current;
}

const TABS = [
  { id: "overview", label: "Overview", tab: null },
  { id: "results", label: "All test results", tab: "results" },
] as const;

function TunnelView({ row }: { row: TunnelRow }) {
  const { href, leave, route, setTab } = useNavigation();
  const { edge, plan } = row;
  const [range, setRange] = useChartRange();
  const history = useTunnelHistory(plan, edge, range);
  const test = useTunnelTest(plan, history.reload);
  const traffic = useTunnelTraffic()(plan);
  const actions = useTunnelActions({
    onDeleted: () => leave("Network", "tunnel_plans"),
  });
  const [marking, setMarking] = useState<TunnelPlanRecord | null>(null);
  const tab = TABS.find((candidate) => candidate.tab === route.tab) ?? TABS[0];
  const shared = { history, onRangeChange: setRange, plan, range };
  const problem = useTunnelProblem(row, history);
  const inTheWay = useInTheWay(row.ends);

  return (
    <>
      <PageSummary>
        <span className="netInline">
          {/* The overview says it once, with the reason, below. */}
          {!(problem && tab.id === "overview") && (
            <TunnelState status={row.status} />
          )}
          <span>{tunnelType(plan)}</span>
        </span>
      </PageSummary>
      <TunnelPageActions
        actions={actions}
        onMark={() => setMarking(plan)}
        plan={plan}
      />
      <PageTabs>
        <Tabs
          items={TABS.map((candidate) => ({
            href: href("Network", "tunnel_plans", {
              item: plan.id,
              tab: candidate.tab,
            }),
            id: candidate.id,
            label: candidate.label,
          }))}
          label={plan.name}
          onChange={(next) =>
            setTab(
              TABS.find((candidate) => candidate.id === next)?.tab ?? null,
            )
          }
          value={tab.id}
        />
      </PageTabs>
      {actions.report && (
        <div className="netNotices">
          <ReportNotice
            onDismiss={actions.clearReport}
            report={actions.report}
          />
        </div>
      )}
      {tab.id === "overview" && (
        <>
          {problem && (
            <TunnelProblem
              actions={actions}
              inTheWay={inTheWay}
              problem={problem}
              row={row}
            />
          )}
          <div className="netTunnel">
            {plan.enabled && (
              <div className="netNumbers">
                <TunnelNumbers row={row} traffic={traffic} />
              </div>
            )}
            <TunnelCharts {...shared} />
            <div className="netCards">
              <TunnelEnds
                explained={problem !== null}
                inTheWay={inTheWay}
                row={row}
                traffic={traffic}
              />
              <TestCard controls={test} plan={plan} />
              <RoutingCard row={row} />
            </div>
            <NewestResults {...shared} />
          </div>
          <TunnelSettings row={row} />
        </>
      )}
      {tab.id === "results" && <TunnelResults {...shared} />}
      {marking && (
        <MarkDialog onClose={() => setMarking(null)} plan={marking} />
      )}
    </>
  );
}

function TunnelPageActions({
  actions,
  onMark,
  plan,
}: {
  actions: TunnelActions;
  onMark: () => void;
  plan: TunnelPlanRecord;
}) {
  const { go } = useNavigation();
  const { writeReason } = useNetworkAccess();
  return (
    <PageActions>
      <Button
        disabledReason={writeReason}
        icon={Pencil}
        onClick={() =>
          go("Network", "tunnel_plans", { item: plan.id, tab: "edit" })
        }
      >
        Edit
      </Button>
      {plan.enabled ? (
        <Button
          disabledReason={writeReason}
          icon={PowerOff}
          onClick={() => void actions.turnOff([plan])}
        >
          Turn off
        </Button>
      ) : (
        <Button
          disabledReason={writeReason}
          icon={Power}
          onClick={() => void actions.turnOn([plan])}
          variant="primary"
        >
          Turn on
        </Button>
      )}
      <Menu
        items={[
          {
            disabledReason:
              writeReason ??
              (plan.enabled ? null : "Turn the tunnel on before you mark it"),
            label: "Mark by hand",
            onSelect: onMark,
          },
          hasReplaceableKeys(plan) && {
            disabledReason: writeReason,
            label: "Replace keys",
            onSelect: () => void actions.rotateKeys(plan),
          },
          {
            label: "Export as JSON",
            onSelect: () => void actions.exportJson(plan),
          },
          {
            disabledReason: writeReason,
            label: "Clear speed tests",
            onSelect: () => void actions.clearResults([plan], "speedtest"),
            separatorBefore: true,
            tone: "danger",
          },
          {
            disabledReason: writeReason,
            label: "Clear all results",
            onSelect: () => void actions.clearResults([plan], "all"),
            tone: "danger",
          },
          {
            disabledReason: writeReason,
            label: "Delete",
            onSelect: () => void actions.remove(plan),
            tone: "danger",
          },
        ]}
        label={`More actions for ${plan.name}`}
        trigger={
          <IconButton icon={Ellipsis} label="More actions" variant="default" />
        }
      />
    </PageActions>
  );
}
