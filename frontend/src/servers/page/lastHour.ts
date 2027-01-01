import type { PingCheck } from "../../components/monitoring/PingBars";
import type {
  HistoryRange,
  PingSample,
  ServerHistoryData,
} from "../../monitoring/history";

/** The last hour of one server as evenly spaced series; null is a gap. */
export type LastHour = Record<
  "connections" | "cpu" | "disk" | "load" | "memory" | "received" | "sent",
  Array<number | null>
>;

export function lastHour({
  network,
  range,
  resources,
}: Pick<ServerHistoryData, "network" | "range" | "resources">): LastHour {
  const measured = new Map(resources?.map((sample) => [sample.at, sample]));
  const speeds = new Map(network?.map((sample) => [sample.at, sample]));
  const times = timesOf(range, (at) => measured.has(at) || speeds.has(at));
  return {
    connections: times.map((at) => {
      const { tcp = null, udp = null } = measured.get(at) ?? {};
      return tcp === null || udp === null ? null : tcp + udp;
    }),
    cpu: times.map((at) => measured.get(at)?.cpu ?? null),
    disk: times.map((at) => measured.get(at)?.disk ?? null),
    load: times.map((at) => measured.get(at)?.load1 ?? null),
    memory: times.map((at) => measured.get(at)?.memory ?? null),
    received: times.map((at) => speeds.get(at)?.received ?? null),
    sent: times.map((at) => speeds.get(at)?.sent ?? null),
  };
}

/** The checks of one ping target in the last hour, one for every step. */
export function lastChecks(
  range: HistoryRange,
  samples: readonly PingSample[],
): PingCheck[] {
  const checked = new Map(samples.map((sample) => [sample.at, sample]));
  return timesOf(range, (at) => checked.has(at)).map((at) => {
    const sample = checked.get(at);
    return {
      latencyMs: sample?.latency_avg_ms ?? null,
      lossRatio: sample && sample.sample_count > 0 ? sample.loss_ratio : null,
    };
  });
}

function timesOf(
  range: HistoryRange,
  measured: (at: number) => boolean,
): number[] {
  const first = Math.floor(range.startUnix / range.stepSecs) * range.stepSecs;
  const times: number[] = [];
  for (let at = first; at < range.endUnix; at += range.stepSecs) times.push(at);
  // The newest bucket has only just begun, so nothing in it is not a gap yet.
  if (!measured(times[times.length - 1])) times.pop();
  return times;
}
