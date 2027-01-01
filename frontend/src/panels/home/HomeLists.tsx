import { useMemo, useState, type ReactNode } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { RouteLink, useNavigation } from "../../console/navigation";
import { useRecentJobs } from "../../hooks/useRecentJobs";
import { jobIsFinal, jobStatusLook, jobTypeLabel } from "../../jobLabels";
import { stagesLook } from "../../jobStages";
import {
  useByteCountFormatter,
  useByteRateFormatter,
} from "../../panelDisplay";
import { serverCount } from "../../runTargets";
import { nextRunAt, scheduleState } from "../../schedules/scheduleState";
import { formatShare, trafficText } from "../../servers/serverWords";
import { networkTotal, type ServerRow } from "../../servers/serverRow";
import { timestampMillis, trafficQuotaState } from "../../utils";
import { Button, followInApp, Segmented } from "../../ui/controls";
import { Meter, Notice, Status, Time } from "../../ui/display";
import { hasPermission } from "../access/permissions";
import { isBackgroundStep, withoutBackgroundSteps } from "../jobs/jobQuery";
import { HomeBlock, HomeCalm } from "./HomeBlock";
import { daysUntil, nextRenewal, planCosts, renewalText } from "./renewals";

const LINES_SHOWN = 6;
const RENEWALS_WITHIN_DAYS = 30;

/** Says that a block is empty only once its data has been read. */
function EmptyBlock({
  children,
  known,
  what,
}: {
  children: ReactNode;
  known: boolean;
  what: string;
}) {
  const { initialHomeSnapshotPending } = useConsole().dashboard;
  return (
    <HomeCalm>
      {known
        ? children
        : initialHomeSnapshotPending
          ? "Loading…"
          : `${what} could not be loaded`}
    </HomeCalm>
  );
}

/** Among the most recently created jobs, show those still active first. */
export function JobsBlock() {
  const { dashboard, scope } = useConsole();
  const { jobHref, openJob } = useNavigation();
  // Home's fast snapshot has job totals only. Search the exact targets for
  // a filtered view, even if none of their jobs made the global first page.
  const readable = hasPermission(
    dashboard.operator?.scopes ?? [],
    "fleet:read",
  );
  const selected = useRecentJobs(
    scope.active && readable ? withoutBackgroundSteps() : null,
    LINES_SHOWN,
    scope.active ? scope.agents.map((agent) => agent.id) : undefined,
  );
  const source = scope.active
    ? selected.jobs
    : dashboard.jobsEvidenceAvailable
      ? dashboard.jobs
      : null;
  const jobs = useMemo(
    () =>
      (source ?? [])
        .filter((job) => !isBackgroundStep(job))
        .sort(
          (left, right) =>
            Number(jobIsFinal(left.status)) -
              Number(jobIsFinal(right.status)) ||
            timestampMillis(right.created_at) -
              timestampMillis(left.created_at),
        )
        .slice(0, LINES_SHOWN),
    [source],
  );
  // The newest jobs do not say whether their stages wait for somebody. That is
  // only asked while one of them runs in stages.
  const inStages = jobs.some(
    (job) => job.has_rollout && !jobIsFinal(job.status),
  );
  const waiting = useRecentJobs(
    inStages && !scope.active ? "rollout = paused" : null,
    LINES_SHOWN,
  );
  const stages = scope.active ? selected.stages : waiting.stages;
  const error = scope.active && selected.error;
  const loading = scope.active || dashboard.jobsLoading;
  return (
    <HomeBlock
      actions={
        <RouteLink subpage="history" view="Jobs">
          {scope.active ? "Matching jobs" : "All jobs"}
        </RouteLink>
      }
      title={scope.active ? "Jobs on selected servers" : "Jobs"}
    >
      {error && (
        <Notice
          action={
            <Button onClick={selected.reload} size="sm">
              Try again
            </Button>
          }
          title={
            source
              ? "Could not refresh these jobs"
              : "Could not load these jobs"
          }
          tone="bad"
        >
          {error}
        </Notice>
      )}
      {!source ? (
        !error && (
          <HomeCalm>
            {loading ? "Loading…" : "Jobs could not be loaded"}
          </HomeCalm>
        )
      ) : jobs.length === 0 ? (
        <HomeCalm>
          {scope.active
            ? "No jobs on these servers yet"
            : "Nothing has run yet"}
        </HomeCalm>
      ) : (
        <div className="listRows">
          {jobs.map((job) => {
            const staged = stages.get(job.id);
            const look = staged
              ? stagesLook(staged)
              : jobStatusLook(job.status);
            return (
              <a
                className="listRow"
                href={jobHref(job.id)}
                key={job.id}
                onClick={(event) => followInApp(event, () => openJob(job.id))}
              >
                <span className="listRowMain homeLine">
                  <strong>{jobTypeLabel(job.command_type)}</strong>
                  <span className="muted">
                    {serverCount(job.target_count)}
                    {scope.active && job.target_count > 1 && " total"}
                  </span>
                </span>
                <Status pulse={look.active} tone={look.tone}>
                  {look.label}
                </Status>
                <span className="listRowMeta">
                  <Time value={job.completed_at ?? job.created_at} />
                </span>
              </a>
            );
          })}
        </div>
      )}
    </HomeBlock>
  );
}

type Measure = "cpu" | "memory" | "network";

/** Where the load is right now. */
export function BusiestBlock({ rows }: { rows: ServerRow[] }) {
  const { fleetMetricsKnown } = useConsole().dashboard;
  const [measure, setMeasure] = useState<Measure>("cpu");
  const rate = useByteRateFormatter();
  const busiest = useMemo(() => {
    const list = rows
      .flatMap((row) => {
        if (row.state.key !== "online") return [];
        const value =
          measure === "cpu"
            ? row.metrics.cpuPercent
            : measure === "memory"
              ? (row.metrics.memory?.percent ?? null)
              : networkTotal(row);
        return value === null ? [] : [{ row, value }];
      })
      .sort((left, right) => right.value - left.value)
      .slice(0, LINES_SHOWN);
    const top = measure === "network" ? (list[0]?.value ?? 0) : 100;
    return list.map((entry) => ({
      ...entry,
      share: top > 0 ? (entry.value / top) * 100 : 0,
    }));
  }, [measure, rows]);
  return (
    <HomeBlock
      actions={
        <Segmented
          label="Rank servers by"
          onChange={setMeasure}
          options={[
            { label: "CPU", value: "cpu" },
            { label: "Memory", value: "memory" },
            { label: "Network", value: "network" },
          ]}
          size="sm"
          value={measure}
        />
      }
      title="Busiest servers"
    >
      {busiest.length === 0 ? (
        <EmptyBlock known={fleetMetricsKnown} what="Metrics">
          {rows.some((row) => row.state.key === "online")
            ? measure === "network"
              ? "No complete network rates yet"
              : "No metrics yet"
            : "No servers online"}
        </EmptyBlock>
      ) : (
        <div className="listRows">
          {busiest.map(({ row, share, value }) => (
            <ServerLine
              key={row.id}
              meter={share}
              meterHint={
                measure === "network"
                  ? "Received and sent, relative to the busiest server"
                  : undefined
              }
              detail={
                <Time
                  value={
                    measure === "network"
                      ? row.network.observedAt
                      : row.metrics.observedAt
                  }
                />
              }
              row={row}
              destination="metrics"
              tone={measure === "network" ? undefined : row.tones[measure]}
              value={
                measure === "network" ? rate(value) : `${Math.round(value)}%`
              }
            />
          ))}
        </div>
      )}
    </HomeBlock>
  );
}

/** Rank counted quotas by their most consumed limit. Keep gaps visible. */
export function TrafficBlock({
  known,
  rows,
}: {
  /** Quotas have been read, so none means none. */
  known: boolean;
  rows: ServerRow[];
}) {
  const bytes = useByteCountFormatter();
  const config = hasPermission(
    useConsole().dashboard.operator?.scopes ?? [],
    "config:read",
  );
  const closest = rows
    .flatMap((row) =>
      row.traffic.percent === null
        ? []
        : [{ percent: row.traffic.percent, row }],
    )
    .sort((left, right) => right.percent - left.percent)
    .slice(0, LINES_SHOWN);
  const missing = rows.filter(
    ({ traffic }) =>
      traffic.record &&
      trafficQuotaState(traffic.record) === "finite" &&
      traffic.percent === null,
  ).length;
  const empty =
    rows.length === 0
      ? "No servers in this selection"
      : rows.some(
            ({ state, traffic }) =>
              traffic.state === "unknown" && state.key !== "suspended",
          )
        ? "No quota readings available"
        : rows.some(
              ({ traffic }) =>
                traffic.record &&
                trafficQuotaState(traffic.record) === "unlimited",
            )
          ? "No finite traffic limits"
          : "No server has a traffic quota";
  return (
    <HomeBlock
      actions={
        config && (
          <RouteLink subpage="rules" view="Config">
            Quotas
          </RouteLink>
        )
      }
      title="Traffic near its limit"
    >
      {closest.length === 0 && !missing && (
        <EmptyBlock known={known} what="Quotas">
          {empty}
        </EmptyBlock>
      )}
      {closest.length > 0 && (
        <div className="listRows">
          {closest.map(({ percent, row }) => {
            const partial = row.traffic.state === "incomplete";
            const stale = row.traffic.state === "no_recent_data";
            const amount = trafficText(row.traffic, bytes);
            return (
              <ServerLine
                detail={[partial && "Partial", stale && "Last count", amount]
                  .filter(Boolean)
                  .join(" · ")}
                key={row.id}
                meter={percent}
                row={row}
                destination="billing"
                tone={
                  row.tones.traffic ?? (partial || stale ? "warn" : undefined)
                }
                value={formatShare(percent)}
              />
            );
          })}
        </div>
      )}
      {missing > 0 && (
        <HomeCalm>
          {serverCount(missing)} with a quota but no count yet
        </HomeCalm>
      )}
    </HomeBlock>
  );
}

/** What has to be paid soon. */
export function RenewalsBlock({
  known,
  rows,
}: {
  /** Prices and renewal days have been read, so none means none. */
  known: boolean;
  rows: ServerRow[];
}) {
  const due = rows
    .flatMap((row) => {
      const date = nextRenewal(row.billing);
      return date ? [{ date, days: daysUntil(date), row }] : [];
    })
    .filter((entry) => entry.days <= RENEWALS_WITHIN_DAYS)
    .sort((left, right) => left.days - right.days);
  const costs = planCosts(
    due.flatMap(({ row }) => (row.billing ? [row.billing] : [])),
  );
  return (
    <HomeBlock
      actions={
        due.length > 0 && (
          <span className="homeNote">
            {due.length} due
            {costs && `, ${costs}`}
          </span>
        )
      }
      title={`Renewals in the next ${RENEWALS_WITHIN_DAYS} days`}
    >
      {due.length === 0 ? (
        <EmptyBlock known={known} what="Renewals">
          {rows.some((row) => row.billing?.cycle)
            ? "Nothing to renew soon"
            : "Set a price and renewal day to see what is due"}
        </EmptyBlock>
      ) : (
        <div className="listRows">
          {due.slice(0, LINES_SHOWN).map(({ days, row }) => (
            <ServerLine
              key={row.id}
              detail={row.billing?.display}
              row={row}
              destination="billing"
              value={renewalText(days)}
            />
          ))}
        </div>
      )}
    </HomeBlock>
  );
}

/** The next runs of all active schedules. */
export function SchedulesBlock() {
  const { dashboard, scope } = useConsole();
  const { go, href } = useNavigation();
  const inScope = new Set(scope.agents.map((agent) => agent.id));
  const now = Date.now();
  const schedules = dashboard.schedules
    .filter(
      (schedule) =>
        !schedule.deleted_at &&
        (!scope.active ||
          schedule.target_client_ids.some((id) => inScope.has(id))),
    )
    .map((schedule) => ({ schedule, state: scheduleState(schedule, now) }));
  const next = schedules
    .flatMap(({ schedule, state }) => {
      if (schedule.trigger_kind !== "cron") return [];
      const at =
        state.code === "overdue"
          ? schedule.next_run_at
          : nextRunAt(schedule, now);
      return at ? [{ at, schedule, state }] : [];
    })
    .sort((left, right) => timestampMillis(left.at) - timestampMillis(right.at))
    .slice(0, LINES_SHOWN);
  const events = schedules.filter(
    ({ schedule }) => schedule.trigger_kind === "event" && schedule.enabled,
  ).length;
  const empty = events
    ? `No timed runs. ${events} alert-triggered ${events === 1 ? "schedule" : "schedules"}.`
    : schedules.length
      ? "No timed runs planned"
      : "Nothing is scheduled";
  return (
    <HomeBlock
      actions={
        <RouteLink subpage="schedules" view="Automation">
          All schedules
        </RouteLink>
      }
      title="Next scheduled runs"
    >
      {dashboard.schedulesTruncated && (
        <p className="muted">
          Preview of the first {dashboard.schedules.length.toLocaleString()}{" "}
          schedules. Open All schedules for the full list.
        </p>
      )}
      {next.length === 0 ? (
        <HomeCalm>
          {dashboard.schedulesEvidenceAvailable
            ? dashboard.schedulesTruncated
              ? "No timed runs in this preview"
              : empty
            : dashboard.schedulesLoading
              ? "Loading…"
              : "Schedules could not be loaded"}
        </HomeCalm>
      ) : (
        <div className="listRows">
          {next.map(({ at, schedule, state }) => (
            <a
              className="listRow"
              href={href("Automation", "schedules", { item: schedule.id })}
              key={schedule.id}
              onClick={(event) =>
                followInApp(event, () =>
                  go("Automation", "schedules", { item: schedule.id }),
                )
              }
            >
              <span className="listRowMain homeLine">
                <strong>{schedule.name}</strong>
                <span className="muted">
                  {serverCount(schedule.target_client_ids.length)}
                </span>
              </span>
              <span className="listRowMeta">
                {state.code === "overdue" ? (
                  <Status tone={state.tone}>{state.label}</Status>
                ) : (
                  <>
                    {state.code === "retrying" && "Retry "}
                    {state.code === "paused_until" && "After pause "}
                    {timestampMillis(at) <= now ? (
                      "Due now"
                    ) : (
                      <Time value={at} />
                    )}
                  </>
                )}
              </span>
            </a>
          ))}
        </div>
      )}
    </HomeBlock>
  );
}

function ServerLine({
  detail,
  meter,
  meterHint,
  row,
  destination,
  tone,
  value,
}: {
  detail?: ReactNode;
  meter?: number;
  meterHint?: string;
  row: ServerRow;
  destination: "metrics" | "billing";
  tone?: "bad" | "warn";
  value: string;
}) {
  const { go, href, openServer, serverHref } = useNavigation();
  const config = hasPermission(
    useConsole().dashboard.operator?.scopes ?? [],
    "config:read",
  );
  const billing = destination === "billing" && config;
  const tab = destination === "metrics" ? "metrics" : undefined;
  return (
    <a
      className="listRow"
      href={
        billing
          ? href("Config", "rules", { item: row.id })
          : serverHref(row.id, tab)
      }
      onClick={(event) =>
        followInApp(event, () =>
          billing
            ? go("Config", "rules", { item: row.id })
            : openServer(row.id, tab),
        )
      }
    >
      <span className="listRowMain homeLine">
        <strong>{row.name}</strong>
        {detail && <span className="muted">{detail}</span>}
      </span>
      {meter !== undefined && (
        <Meter
          label={`${row.name}: ${value}${meterHint ? ", " + meterHint : ""}`}
          tone={tone}
          value={meter}
        />
      )}
      <span className="homeValue num" data-tone={tone}>
        {value}
      </span>
    </a>
  );
}
