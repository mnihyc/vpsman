import { useMemo, useState, type ReactNode } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { RouteLink, useNavigation } from "../../console/navigation";
import { jobIsFinal, jobStatusLook, jobTypeLabel } from "../../jobLabels";
import { useByteCountFormatter, useByteRateFormatter } from "../../panelDisplay";
import type { ServerRow } from "../../servers/serverRow";
import { timestampMillis } from "../../utils";
import { followInApp, Segmented } from "../../ui/controls";
import { Meter, Status, Time } from "../../ui/display";
import { isBackgroundStep } from "../jobs/jobQuery";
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

/** Running jobs first, then what finished most recently. */
export function JobsBlock() {
  const { dashboard, scope } = useConsole();
  const { jobHref, openJob } = useNavigation();
  const jobs = useMemo(
    () =>
      dashboard.jobs
        .filter((job) => !isBackgroundStep(job))
        .sort(
          (left, right) =>
            Number(jobIsFinal(left.status)) - Number(jobIsFinal(right.status)) ||
            timestampMillis(right.created_at) - timestampMillis(left.created_at),
        )
        .slice(0, LINES_SHOWN),
    [dashboard.jobs],
  );
  return (
    <HomeBlock
      actions={
        <RouteLink subpage="history" view="Jobs">
          All jobs
        </RouteLink>
      }
      // The list of jobs does not say which servers each one ran on.
      title={scope.active ? "Jobs on all servers" : "Jobs"}
    >
      {!dashboard.jobsEvidenceAvailable ? (
        <HomeCalm>
          {dashboard.jobsLoading ? "Loading…" : "Jobs could not be loaded"}
        </HomeCalm>
      ) : jobs.length === 0 ? (
        <HomeCalm>Nothing has run yet</HomeCalm>
      ) : (
        <div className="listRows">
          {jobs.map((job) => {
            const look = jobStatusLook(job.status);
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
                    {job.target_count}{" "}
                    {job.target_count === 1 ? "server" : "servers"}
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
        const value =
          measure === "cpu"
            ? row.metrics.cpuPercent
            : measure === "memory"
              ? (row.metrics.memory?.percent ?? null)
              : row.network.rxBps === null && row.network.txBps === null
                ? null
                : (row.network.rxBps ?? 0) + (row.network.txBps ?? 0);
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
          No metrics yet
        </EmptyBlock>
      ) : (
        <div className="listRows">
          {busiest.map(({ row, share, value }) => (
            <ServerLine
              key={row.id}
              meter={share}
              row={row}
              tab="metrics"
              value={
                measure === "network"
                  ? rate(value)
                  : `${Math.round(value)}%`
              }
            />
          ))}
        </div>
      )}
    </HomeBlock>
  );
}

/** Servers whose monthly traffic is closest to its quota. */
export function TrafficBlock({
  known,
  rows,
}: {
  /** Quotas have been read, so none means none. */
  known: boolean;
  rows: ServerRow[];
}) {
  const bytes = useByteCountFormatter();
  const closest = rows
    .flatMap((row) =>
      row.traffic.percent === null
        ? []
        : [{ percent: row.traffic.percent, row }],
    )
    .sort((left, right) => right.percent - left.percent)
    .slice(0, LINES_SHOWN);
  return (
    <HomeBlock
      actions={
        <RouteLink subpage="rules" view="Config">
          Quotas
        </RouteLink>
      }
      title="Traffic near its limit"
    >
      {closest.length === 0 ? (
        <EmptyBlock known={known} what="Quotas">
          No server has a traffic quota
        </EmptyBlock>
      ) : (
        <div className="listRows">
          {closest.map(({ percent, row }) => (
            <ServerLine
              detail={`${bytes(row.traffic.usedBytes)} of ${bytes(row.traffic.quotaBytes)}`}
              key={row.id}
              meter={percent}
              row={row}
              tab="network"
              tone={row.traffic.over ? "bad" : undefined}
              value={`${Math.round(percent)}%`}
            />
          ))}
        </div>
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
  const next = dashboard.schedules
    .filter(
      (schedule) =>
        !scope.active ||
        schedule.target_client_ids.some((id) => inScope.has(id)),
    )
    .flatMap((schedule) =>
      schedule.enabled && schedule.next_run_at
        ? [{ at: schedule.next_run_at, schedule }]
        : [],
    )
    .sort((left, right) => timestampMillis(left.at) - timestampMillis(right.at))
    .slice(0, LINES_SHOWN);
  return (
    <HomeBlock
      actions={
        <RouteLink subpage="schedules" view="Automation">
          All schedules
        </RouteLink>
      }
      title="Next scheduled runs"
    >
      {next.length === 0 ? (
        <HomeCalm>
          {dashboard.schedulesEvidenceAvailable
            ? "Nothing is scheduled"
            : dashboard.schedulesLoading
              ? "Loading…"
              : "Schedules could not be loaded"}
        </HomeCalm>
      ) : (
        <div className="listRows">
          {next.map(({ at, schedule }) => (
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
                  {schedule.target_client_ids.length}{" "}
                  {schedule.target_client_ids.length === 1
                    ? "server"
                    : "servers"}
                </span>
              </span>
              <span className="listRowMeta">
                <Time value={at} />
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
  row,
  tab,
  tone,
  value,
}: {
  detail?: string;
  meter?: number;
  row: ServerRow;
  tab?: string;
  tone?: "bad" | "warn";
  value: string;
}) {
  const { openServer, serverHref } = useNavigation();
  return (
    <a
      className="listRow"
      href={serverHref(row.id, tab)}
      onClick={(event) => followInApp(event, () => openServer(row.id, tab))}
    >
      <span className="listRowMain homeLine">
        <strong>{row.name}</strong>
        {detail && <span className="muted">{detail}</span>}
      </span>
      {meter !== undefined && (
        <Meter label={`${row.name}: ${value}`} tone={tone} value={meter} />
      )}
      <span className="homeValue num" data-tone={tone}>
        {value}
      </span>
    </a>
  );
}
