import { ArrowDown, ArrowUp, LayoutDashboard, Play, Plus } from "lucide-react";
import { useState } from "react";
import { hasPermission } from "../../panels/access/permissions";
import { AttentionBlock } from "../../panels/home/AttentionBlock";
import { FleetBoard } from "../../panels/home/FleetBoard";
import {
  changeHomeLayout,
  HOME_BLOCKS,
  isDefaultHomeLayout,
  resetHomeLayout,
  useHomeLayout,
  type HomeBlockId,
} from "../../panels/home/homeLayout";
import {
  BusiestBlock,
  JobsBlock,
  RenewalsBlock,
  SchedulesBlock,
  TrafficBlock,
} from "../../panels/home/HomeLists";
import { useServerRows } from "../../servers/useServerRows";
import { Button, Field, Select, IconButton, Popover } from "../../ui/controls";
import { Empty, LoadingRows, Notice } from "../../ui/display";
import { PageActions, PageSummary } from "../../ui/page";
import { useConsole } from "../ConsoleContext";
import { NoServers } from "../NoServers";
import "../../ui/pages/home.css";

export default function HomePage() {
  const { addServer, dashboard, openRun, permissions, scope } = useConsole();
  const layout = useHomeLayout();
  const [refresh, setRefresh] = useState(homeRefresh);
  const [highlight, setHighlight] = useState<string | null>(null);
  const { attention, complete, counts, limitsKnown, rows } = useServerRows({
    refreshMs: refresh * 1000,
    seed: dashboard.initialHomeMonitoringCards,
    seedPending: dashboard.initialHomeSnapshotPending,
  });
  const known = dashboard.fleetCoreEvidenceAvailable;
  const visible = layout.order.filter(
    (id) =>
      !layout.hidden.includes(id) &&
      (!dashboard.operator || canShow(id, dashboard.operator.scopes)),
  );

  const blocks: Record<HomeBlockId, () => React.ReactNode> = {
    attention: () => (
      <AttentionBlock
        highlight={highlight}
        onHighlight={setHighlight}
        rows={attention}
      />
    ),
    board: () => (
      <FleetBoard
        complete={complete}
        highlight={highlight}
        onHighlight={setHighlight}
        rows={rows}
      />
    ),
    busiest: () => <BusiestBlock rows={rows} />,
    jobs: () => <JobsBlock />,
    renewals: () => <RenewalsBlock known={limitsKnown} rows={rows} />,
    schedules: () => <SchedulesBlock />,
    traffic: () => <TrafficBlock known={limitsKnown} rows={rows} />,
  };

  return (
    <>
      {known && scope.agents.length > 0 && (
        <PageSummary>
          {counts.total} {counts.total === 1 ? "server" : "servers"}
          {counts.attention > 0
            ? `, ${counts.attention} ${counts.attention === 1 ? "needs" : "need"} attention`
            : complete && ", all fine"}
        </PageSummary>
      )}
      <PageActions>
        <CustomizeHome
          refresh={refresh}
          onChange={(value) => {
            setRefresh(value);
            try {
              localStorage.setItem("vpsman.home.refresh", String(value));
            } catch {
              /* Browser storage is optional. */
            }
          }}
        />
        {permissions.admin && (
          <Button icon={Plus} onClick={addServer}>
            Add server
          </Button>
        )}
        <Button icon={Play} onClick={() => openRun()} variant="primary">
          Run command
        </Button>
      </PageActions>
      {!known && dashboard.apiError && (
        <div className="pageNotice">
          <Notice title="Your servers could not be loaded" tone="bad">
            {dashboard.apiError}
          </Notice>
        </div>
      )}
      {!known && !dashboard.apiError && (
        <LoadingRows label="Loading your servers" />
      )}
      {known && scope.agents.length === 0 && <NoServers />}
      {known &&
        scope.agents.length > 0 &&
        (visible.length ? (
          <div className="home">
            {visible.map((id) => (
              <Block key={id} render={blocks[id]} />
            ))}
          </div>
        ) : (
          <Empty
            title="No sections shown"
            actions={
              <Button onClick={() => changeHomeLayout({ hidden: [] })}>
                Show available sections
              </Button>
            }
          >
            Choose what to see in Customize Home.
          </Empty>
        ))}
    </>
  );
}

function canShow(id: HomeBlockId, scopes: readonly string[]): boolean {
  return hasPermission(
    scopes,
    id === "schedules" ? "schedules:read" : "fleet:read",
  );
}

function Block({ render }: { render: () => React.ReactNode }) {
  return <>{render()}</>;
}

/** Which blocks Home shows and in which order. */
const INTERVALS = [5, 15, 30, 60];
function homeRefresh(): number {
  try {
    const seconds = Number(
      localStorage.getItem("vpsman.home.refresh") ??
        JSON.parse(localStorage.getItem("vpsman.dashboardPreferences") ?? "{}")
          .refreshIntervalSecs,
    );
    if (INTERVALS.includes(seconds)) return seconds;
  } catch {
    /* An unreadable preference falls back to the standard interval. */
  }
  return 15;
}

function CustomizeHome({
  refresh,
  onChange,
}: {
  refresh: number;
  onChange: (seconds: number) => void;
}) {
  const layout = useHomeLayout();
  const { dashboard } = useConsole();
  function move(id: HomeBlockId, step: -1 | 1) {
    const order = [...layout.order];
    const from = order.indexOf(id);
    order.splice(from, 1);
    order.splice(from + step, 0, id);
    changeHomeLayout({ order });
  }
  return (
    <Popover
      align="end"
      label="Customize Home"
      trigger={
        <IconButton
          icon={LayoutDashboard}
          label="Customize Home"
          variant="default"
        />
      }
    >
      <div className="columnChooser">
        <Field label="Refresh server metrics">
          <Select
            value={String(refresh)}
            onChange={(event) => onChange(Number(event.target.value))}
            options={INTERVALS.map((value) => ({
              label: value === 60 ? "Every minute" : `Every ${value} seconds`,
              value: String(value),
            }))}
          />
        </Field>
        <strong>Show on Home</strong>
        <ul>
          {layout.order.map((id, index) => {
            const label =
              HOME_BLOCKS.find((block) => block.id === id)?.label ?? id;
            const permitted =
              !dashboard.operator || canShow(id, dashboard.operator.scopes);
            const shown = !layout.hidden.includes(id);
            return (
              <li key={id}>
                <label className="check">
                  <input
                    checked={permitted && shown}
                    disabled={!permitted}
                    onChange={() =>
                      changeHomeLayout({
                        hidden: shown
                          ? [...layout.hidden, id]
                          : layout.hidden.filter((entry) => entry !== id),
                      })
                    }
                    type="checkbox"
                  />
                  <span>
                    {label}
                    {!permitted && " (no access)"}
                  </span>
                </label>
                <IconButton
                  disabled={index === 0}
                  icon={ArrowUp}
                  label={`Move ${label} up`}
                  onClick={() => move(id, -1)}
                  size="sm"
                />
                <IconButton
                  disabled={index === layout.order.length - 1}
                  icon={ArrowDown}
                  label={`Move ${label} down`}
                  onClick={() => move(id, 1)}
                  size="sm"
                />
              </li>
            );
          })}
        </ul>
        <Button
          disabled={isDefaultHomeLayout(layout) && refresh === 15}
          onClick={() => {
            resetHomeLayout();
            onChange(15);
          }}
          size="sm"
          variant="quiet"
        >
          Reset to default
        </Button>
      </div>
    </Popover>
  );
}
