import { LoadProblem } from "../../components/LoadProblem";
import { useConsole } from "../../console/ConsoleContext";
import {
  useByteCountFormatter,
  type ByteCountFormatter,
} from "../../panelDisplay";
import { countedBytes } from "../../servers/page/interfaces";
import { useTrafficTime } from "../../servers/useTrafficTime";
import {
  serverTraffic,
  hasTrafficReading,
  trafficProblem,
} from "../../servers/serverTraffic";
import { formatShare, usedOf } from "../../servers/serverWords";
import type {
  TrafficAccountingRecord,
  TrafficAccountingSelectorBreakdown,
} from "../../types";
import { Facts, Meter, quotaTone, Status } from "../../ui/display";
import { Disclosure } from "../../ui/page";
import { formatFullTime } from "../../utils";
import { resetDayText, trafficLook } from "./trafficLook";

function period(record: TrafficAccountingRecord, ended: boolean) {
  if (record.reset_day === -1) return "No reset · all retained samples";
  if (!record.cycle_start || !record.cycle_end) {
    return record.reset_day === null
      ? "No reset configured"
      : resetDayText(record.reset_day, record.reset_hour);
  }
  const from = new Date(record.cycle_start);
  const end = new Date(record.cycle_end);
  if (
    !Number.isFinite(from.getTime()) ||
    !Number.isFinite(end.getTime()) ||
    end <= from
  )
    return "Period unavailable";
  const utc = (date: Date) => date.toISOString().slice(0, 16).replace("T", " ");
  return (
    <>
      <span className="cfgUtc">{utc(from)}</span> –{" "}
      <span className="cfgUtc">{utc(end)} UTC</span>
      {ended && <strong> · Ended</strong>}
    </>
  );
}

function share(used: number, quota: number | null, bytes: ByteCountFormatter) {
  if (quota === -1) return bytes(used) + " · Unlimited";
  if (!quota || quota < 0) return bytes(used);
  return usedOf(used, quota, bytes) + " · " + formatShare((100 * used) / quota);
}

/** Directional limits use the selected RX or TX sum. The accounted total
 * may differ from both their sum and the physical interface counters. */
function Breakdown({
  record,
  bytes,
  counted,
}: {
  record: TrafficAccountingRecord;
  bytes: ByteCountFormatter;
  counted: boolean;
}) {
  const directions = [
    ["Counted", record.total_bytes, record.quota_total_bytes],
    ["Received", record.rx_bytes, record.quota_rx_bytes],
    ["Sent", record.tx_bytes, record.quota_tx_bytes],
  ] as const;
  const entries = record.selector_breakdown ?? [];
  return (
    <div className="cfgAccounting">
      {counted && (
        <Facts
          items={directions.map(([label, used, quota]) => ({
            label,
            value: share(used, quota, bytes),
          }))}
        />
      )}
      {counted &&
        directions.filter(([, , limit]) => limit !== null && limit > 0).length >
          1 && (
          <p className="muted">
            The highest share of any limit determines the meter.
          </p>
        )}
      {entries.length > 0 && (
        <ul className="cfgStreams" aria-label="Counted by interface">
          {entries.map((entry) => (
            <li
              key={[entry.source, entry.interface, entry.direction].join(":")}
            >
              <strong>
                {entry.source === "tunnel" ? "Tunnel" : "Host"} ·{" "}
                {entry.interface}
              </strong>
              <span className="num">
                {entry.state === "incomplete" || !counted
                  ? "No sample"
                  : bytes(countedBytes(entry))}
              </span>
              <span className="muted">{explain(entry, bytes, counted)}</span>
            </li>
          ))}
        </ul>
      )}
      {counted && record.diagnostic_total_bytes !== record.total_bytes && (
        <p>
          These interfaces carried {bytes(record.diagnostic_total_bytes)} in
          both directions. Only the chosen directions count towards the total.
        </p>
      )}
      {record.last_sample_at && (
        <p className="muted">
          All reporting interfaces have data through{" "}
          {formatFullTime(record.last_sample_at)}
        </p>
      )}
      {record.incomplete_reasons.length > 0 && (
        <ul>
          {record.incomplete_reasons.map((reason) => (
            <li key={reason}>{trafficProblem(reason)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function explain(
  entry: TrafficAccountingSelectorBreakdown,
  bytes: ByteCountFormatter,
  counted: boolean,
) {
  const values = entry.state !== "incomplete" && counted;
  const rx = values ? "Received " + bytes(entry.cycle_rx_bytes) : "Received";
  const tx = values ? "sent " + bytes(entry.cycle_tx_bytes) : "sent";
  const rule =
    entry.direction === "tx"
      ? "Sent only"
      : entry.direction === "rx"
        ? "Received only"
        : entry.direction === "tx/rx"
          ? "Larger direction"
          : "Both directions";
  const formula =
    entry.direction === "tx/rx" || entry.direction === "total"
      ? " · " + rx + ", " + tx
      : "";
  return rule + formula + (entry.state === "stale" ? " · Last known" : "");
}

/** The detailed form can remain open during an accounting outage, covering
 * the warning in the list. Keep the retry beside the amounts in both views. */
export function TrafficReadProblem() {
  const { dashboard } = useConsole();
  const readings = dashboard.fleetListReads["traffic accounting"];
  return (
    <LoadProblem
      what="traffic readings"
      available={!!readings?.known}
      error={readings?.error ?? null}
      onRetry={() => dashboard.loadFleet(true)}
    />
  );
}

/** These are measured results for the saved rules. Editing fields below
 * does not simulate new totals over samples the browser does not have. */
export function TrafficCalculation({
  clientId,
  changed,
}: {
  clientId: string;
  changed: boolean;
}) {
  const { dashboard } = useConsole();
  const bytes = useByteCountFormatter();
  const reading = dashboard.trafficAccounting.find(
    (row) => row.client_id === clientId,
  );
  const now = useTrafficTime({ record: reading });
  const traffic = serverTraffic(reading, now);
  const ended = traffic.state === "period_ended";
  const look = trafficLook(traffic);
  const { record, usedBytes, quotaBytes, percent, direction } = traffic;
  const limit =
    direction === "RX"
      ? "received"
      : direction === "TX"
        ? "sent"
        : direction === "Max"
          ? "larger direction"
          : null;
  return (
    <div className="stack" data-gap="sm">
      <TrafficReadProblem />
      <Facts
        items={[
          {
            label: "Traffic",
            value: (
              <Status tone={look.tone}>
                {look.label}
                {traffic.problem && " · " + traffic.problem}
              </Status>
            ),
          },
          usedBytes !== null && {
            label: traffic.state === "incomplete" ? "Partial use" : "Used",
            value: (
              <span className="cfgUsed num">
                {quotaBytes === null
                  ? bytes(usedBytes)
                  : usedOf(usedBytes, quotaBytes, bytes)}
                {limit && " " + limit}
                {traffic.unlimited && " · Unlimited"}
                {percent !== null && " · " + formatShare(percent)}
                {percent !== null && (
                  <Meter
                    label="Share of the quota"
                    tone={quotaTone(percent)}
                    value={percent}
                  />
                )}
              </span>
            ),
          },
          record !== null &&
            record.reset_day !== null && {
              label: ended ? "Previous period" : "Period",
              value: period(record, ended),
            },
        ]}
      />
      {record && traffic.state !== "not_set_up" && (
        <Disclosure daily="config.traffic" label="How traffic is counted">
          {ended && (
            <p>These are the last readings from the previous period.</p>
          )}
          <Breakdown
            record={record}
            bytes={bytes}
            counted={
              ended
                ? hasTrafficReading(record.state, record.last_sample_at)
                : usedBytes !== null
            }
          />
        </Disclosure>
      )}
      {changed && (
        <p className="muted" role="status">
          Usage above follows the saved rules. Saving recalculates it from
          retained samples.
        </p>
      )}
    </div>
  );
}
