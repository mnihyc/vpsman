import { SlidersHorizontal } from "lucide-react";
import { useEffect, useMemo, type ReactNode } from "react";
import {
  ChartCard,
  RANGE_OPTIONS,
  SERIES_COLORS,
  TimeSeriesChart,
  type ChartThreshold,
  type PresetWindow,
} from "../../components/charts";
import { spokenStep } from "../../components/charts/timeLabels";
import { useConsole } from "../../console/ConsoleContext";
import { RouteLink, useNavigation } from "../../console/navigation";
import { useSteadyRefresh } from "../../hooks/useSteadyRefresh";
import type { SystemDashboardPointDensity } from "../../hooks/useSystemData";
import { serverCount } from "../../runTargets";
import type { SystemDashboardRecord } from "../../types";
import {
  Button,
  IconButton,
  Popover,
  Segmented,
  Select,
} from "../../ui/controls";
import {
  Facts,
  LoadingRows,
  Notice,
  Status,
  type Fact,
} from "../../ui/display";
import { Disclosure, PageActions, PageSummary, Section } from "../../ui/page";
import { formatTime } from "../../utils";
import { formatDuration } from "../config/units";
import { GatewayDelivery } from "./GatewayDelivery";
import { systemChart, systemRange, type SystemLine } from "./healthCharts";
import {
  controlPlaneHealth,
  databaseLimits,
  healthRuleTexts,
  queueLimits,
  type HealthArea,
  type HealthAreaId,
} from "./healthRules";

const REFRESH_MS = 60_000;

/** Whether the control plane keeps up, area by area, and where its limits are. */
export function HealthPage() {
  const { dashboard } = useConsole();
  const { route } = useNavigation();
  const {
    loadSystemDashboard,
    systemDashboard: record,
    systemDashboardError: error,
    systemDashboardLoading: loading,
  } = dashboard;
  useSteadyRefresh(() => void loadSystemDashboard(), REFRESH_MS);
  const areas = useMemo(
    () => (record ? controlPlaneHealth(record) : []),
    [record],
  );
  const marked = areas.filter((area) => area.problem);

  // Home and the summary above lead to one area of this page.
  const shown = record !== null;
  useEffect(() => {
    if (shown && route.tab) {
      document
        .getElementById(sectionId(route.tab))
        ?.scrollIntoView({ block: "start" });
    }
  }, [route.tab, shown]);

  const retry = (
    <Button
      busy={loading}
      onClick={() => void loadSystemDashboard()}
      size="sm"
    >
      Try again
    </Button>
  );
  return (
    <>
      <PageSummary>
        {record &&
          (marked.length === 0 ? (
            "Everything keeps up"
          ) : (
            <>
              Needs attention:{" "}
              {marked.map((area, index) => (
                <span key={area.id}>
                  {index > 0 && ", "}
                  <RouteLink subpage="overview" tab={area.id} view="System">
                    {area.label}
                  </RouteLink>
                </span>
              ))}
            </>
          ))}
      </PageSummary>
      <PageActions>
        <Select
          className="setRange"
          aria-label="Time range"
          onChange={(event) =>
            dashboard.setSystemDashboardWindow(
              event.target.value as PresetWindow,
            )
          }
          options={RANGE_OPTIONS.map((option) => ({
            label: option.name,
            value: option.value,
          }))}
          value={dashboard.systemDashboardWindow}
        />
        <ChartDetail
          detail={dashboard.systemDashboardPointDensity}
          onChange={dashboard.setSystemDashboardPointDensity}
        />
      </PageActions>
      {error && record && (
        <div className="pageNotice">
          <Notice
            action={retry}
            title={`Could not refresh. You see the state of ${formatTime(record.generated_at)}.`}
            tone="warn"
          >
            {error}
          </Notice>
        </div>
      )}
      {!record &&
        (error ? (
          <div className="pageNotice">
            <Notice
              action={retry}
              title="The state of the control plane cannot be read"
              tone="bad"
            >
              {error}
            </Notice>
          </div>
        ) : (
          <LoadingRows label="Loading the state of the control plane" rows={8} />
        ))}
      {record && (
        <>
          {record.effective_resolution_secs > record.requested_step_secs && (
            <div className="pageNotice">
              <Notice tone="info">
                Older data is kept in steps of{" "}
                {spokenStep(record.effective_resolution_secs)}, so these charts
                show less detail than usual.
              </Notice>
            </div>
          )}
          {areas.map((area) => (
            <Area area={area} key={area.id} loading={loading} record={record} />
          ))}
          <Section>
            <Disclosure label="When something is marked">
              <ul className="setRules">
                {healthRuleTexts(record.capacity).map((rule) => (
                  <li key={rule}>{rule}</li>
                ))}
              </ul>
            </Disclosure>
          </Section>
        </>
      )}
    </>
  );
}

const sectionId = (area: string) => `health-${area}`;

function ChartDetail({
  detail,
  onChange,
}: {
  detail: SystemDashboardPointDensity;
  onChange: (detail: SystemDashboardPointDensity) => void;
}) {
  return (
    <Popover
      align="end"
      label="Chart settings"
      trigger={
        <IconButton
          icon={SlidersHorizontal}
          label="Chart settings"
          variant="default"
        />
      }
    >
      <div className="field setDetail">
        <span className="fieldLabel">Detail</span>
        <Segmented
          label="Detail"
          onChange={onChange}
          options={[
            { label: "Low", value: "compact" },
            { label: "Normal", value: "balanced" },
            { label: "High", value: "dense" },
          ]}
          value={detail}
        />
        <span className="fieldHint">
          High shows shorter peaks and loads slower.
        </span>
      </div>
    </Popover>
  );
}

/* One area ------------------------------------------------------------------------- */

type AreaContent = {
  chart: {
    info: string;
    lines: readonly SystemLine[];
    thresholds?: readonly ChartThreshold[];
    title: string;
  };
  facts: Array<Fact | false>;
  more?: { facts: Fact[]; label: string; summary: string };
};

function Area({
  area,
  loading,
  record,
}: {
  area: HealthArea;
  loading: boolean;
  record: SystemDashboardRecord;
}) {
  const content = CONTENT[area.id](record);
  const { chart, facts, more } = content;
  const plotted = useMemo(
    () => systemChart(record, CONTENT[area.id](record).chart.lines),
    [area.id, record],
  );
  const range = useMemo(() => systemRange(record), [record]);
  return (
    <Section
      actions={<Status tone={area.tone}>{area.state}</Status>}
      id={sectionId(area.id)}
      title={area.label}
    >
      {area.problem && (
        <div className="setProblem">
          <Notice
            title={area.problem.title}
            tone={area.tone === "bad" ? "bad" : "warn"}
          >
            {area.problem.note}
          </Notice>
        </div>
      )}
      <div className="setArea">
        <ChartCard info={chart.info} title={chart.title}>
          <TimeSeriesChart
            busy={loading}
            empty={
              loading ? "Loading" : "Nothing was recorded in this time range"
            }
            exportName={`control-plane-${area.id}`}
            label={chart.title}
            range={range}
            series={plotted.series}
            size="sm"
            syncGroup="control-plane"
            thresholds={chart.thresholds}
            times={plotted.times}
            unit="count"
          />
        </ChartCard>
        <div>
          <Facts items={facts} />
          {more && (
            <Disclosure label={more.label} summary={more.summary}>
              <Facts items={more.facts} />
            </Disclosure>
          )}
          {area.id === "gateway" && (
            <GatewayDelivery events={record.current.gateway_events} />
          )}
          {area.id === "gateway" && record.notes.length > 0 && (
            <Disclosure label="Technical details">
              <p className="code cfgWrap">{record.notes.join("\n")}</p>
            </Disclosure>
          )}
        </div>
      </div>
    </Section>
  );
}

const CONTENT: Record<
  HealthAreaId,
  (record: SystemDashboardRecord) => AreaContent
> = {
  database: ({ capacity, current }) => {
    const { db_pool: pool } = current;
    const limits = databaseLimits(pool.max_connections);
    return {
      chart: {
        info: "The highest number of connections in use in every step. Others are open and kept ready; they do not count against the limit.",
        lines: [
          {
            color: SERIES_COLORS[0],
            label: "In use",
            metric: "db_pool.in_use_connections",
            read: "peak",
          },
        ],
        thresholds: thresholdsOf(limits),
        title: "Database connections of the API in use",
      },
      facts: [
        {
          label: "In use",
          value: (
            <Limit
              of={`${pool.in_use_connections} of ${pool.max_connections}`}
              setting="capacity.api_db_pool"
              what="connections of the API"
            />
          ),
        },
        { label: "Kept ready", value: pool.idle_connections },
        {
          label: "For the worker",
          value: (
            <Limit
              of={reported(capacity.worker_db_pool)}
              setting="capacity.worker_db_pool"
              what="connections of the worker"
            />
          ),
        },
      ],
    };
  },
  gateway: ({ capacity, current }) => {
    const { gateway_events: events } = current;
    // Without an answer the reasons are sent as zero, which nobody counted.
    const reasons =
      events.status === "unavailable" ? null : events.dropped_by_reason;
    const limit = events.telemetry_admission_limit ?? capacity.gateway_telemetry_in_flight;
    const waiting = events.telemetry_admission_waiting ?? 0;
    return {
      chart: {
        info: "Results, states and metrics that the gateway has received and not yet handed over, at the highest point of every step. Dropped counts metric reports, too; the next report replaces those.",
        lines: [
          {
            color: SERIES_COLORS[0],
            label: "Waiting",
            metric: "gateway_events.current_queue_depth",
            read: "peak",
          },
          {
            color: "--bad",
            label: "Dropped",
            metric: "gateway_events.dropped_events",
            read: "added",
          },
        ],
        title: "Events on their way to the API",
      },
      facts: [
        { label: "Waiting now", value: reported(events.current_queue_depth) },
        {
          label: "Oldest one",
          value:
            events.oldest_event_age_secs === null
              ? events.current_queue_depth === null
                ? "Not reported"
                : "None"
              : formatDuration(events.oldest_event_age_secs),
        },
        {
          label: "Metric reports at once",
          value: (
            <Limit
              of={
                events.telemetry_admission_active === null
                  ? `At most ${reported(limit)}`
                  : `${events.telemetry_admission_active} of ${reported(limit)}${waiting > 0 ? `, ${waiting} waiting` : ""}`
              }
              setting="capacity.gateway_telemetry_in_flight"
              what="metric reports at once"
            />
          ),
        },
      ],
      more: {
        facts: [
          { label: "Delivered", value: reported(events.delivered_events) },
          { label: "Retry attempts", value: reported(events.retry_attempts) },
          { label: "Output events refused", value: reported(events.refused_outputs) },
          {
            label: "Lost, queue full",
            value: reported(
              reasons && reasons.global_queue_full + reasons.target_queue_full,
            ),
          },
          { label: "Lost, too old", value: reported(events.expired_events) },
          {
            label: "Metric reports dropped",
            value: reported(events.telemetry_dropped_events),
          },
          {
            label: "Job outputs cut",
            value: reported(events.retained_output_truncated_events),
          },
          {
            label: "Connections refused",
            value: reported(events.rejected_agent_connections),
          },
        ],
        label: "Since the gateway started",
        summary:
          events.delivered_events === null
            ? "Not reported"
            : `${reported(events.delivered_events)} events delivered`,
      },
    };
  },
  jobs: ({ capacity, current }) => {
    const limits = queueLimits(capacity);
    return {
      chart: {
        info: "Every server of a job counts once. The highest number of every step.",
        lines: [
          {
            color: SERIES_COLORS[0],
            label: "Waiting",
            metric: "dispatch.queue_depth",
            read: "peak",
          },
          {
            color: SERIES_COLORS[1],
            label: "Running",
            metric: "targets.running",
            read: "peak",
          },
        ],
        thresholds: thresholdsOf(limits),
        title: "Servers waiting for a job to start",
      },
      facts: [
        {
          label: "Running",
          value: current.targets.running + current.targets.dispatching,
        },
        { label: "Waiting", value: current.dispatch.queue_depth },
        {
          label: "Worked on at once",
          value: (
            <Limit
              of={reported(capacity.dispatcher_in_flight)}
              setting="capacity.dispatcher_in_flight"
              what="worked on at once"
            />
          ),
        },
        {
          label: "Picked up at once",
          value: (
            <Limit
              of={reported(capacity.dispatcher_batch)}
              setting="capacity.dispatcher_batch"
              what="picked up at once"
            />
          ),
        },
        { label: "Sent again", value: current.dispatch.retried_targets },
      ],
    };
  },
  worker: ({ current }) => {
    const { targets } = current;
    return {
      chart: {
        info: "Counted over the 24 hours before every point. Jobs for offline servers run out of time every day, so this alone is no problem.",
        lines: [
          {
            color: SERIES_COLORS[0],
            label: "No result before the time limit",
            metric: "targets.control_timeout_last_24h",
            read: "peak",
          },
          {
            color: SERIES_COLORS[1],
            label: "Stopped at the time limit",
            metric: "targets.agent_timeout_last_24h",
            read: "peak",
          },
          {
            color: SERIES_COLORS[2],
            label: "Agent restarted",
            metric: "targets.agent_lost_last_24h",
            read: "peak",
          },
        ],
        title: "Out of time within 24 hours",
      },
      facts: [
        {
          label: "Open past the time limit",
          value:
            targets.deadline_expired_active === 0
              ? "None"
              : serverCount(targets.deadline_expired_active),
        },
        { label: "Canceled in 24 hours", value: targets.canceled_last_24h },
      ],
      more: {
        facts: [
          {
            label: "No result before the time limit",
            value: targets.control_timeout_last_24h,
          },
          {
            label: "Stopped at the time limit",
            value: targets.agent_timeout_last_24h,
          },
          {
            label: "Agent restarted before it reported",
            value: targets.agent_lost_last_24h,
          },
        ],
        label: "Out of time in 24 hours",
        summary: String(
          targets.control_timeout_last_24h +
            targets.agent_timeout_last_24h +
            targets.agent_lost_last_24h,
        ),
      },
    };
  },
};

/** A number with its limit, and for admins the way to change the limit. */
function Limit({
  of,
  setting,
  what,
}: {
  of: ReactNode;
  setting: string;
  /** Tells the links apart when they are read out one after the other. */
  what: string;
}) {
  const { permissions } = useConsole();
  return (
    <>
      {of}
      {permissions.admin && (
        <RouteLink
          aria-label={`Change limit: ${what}`}
          className="setLimit"
          subpage="suite_config"
          tab={setting}
          view="System"
        >
          Change limit
        </RouteLink>
      )}
    </>
  );
}

function reported(value: number | null | undefined): string {
  return value === null || value === undefined
    ? "Not reported"
    : value.toLocaleString("en");
}

/** Only the first limit: both would squeeze the lines to the ground. */
function thresholdsOf(
  limits: { warn: number } | null,
): ChartThreshold[] | undefined {
  return limits
    ? [{ label: "Warning", tone: "warn", value: limits.warn }]
    : undefined;
}
