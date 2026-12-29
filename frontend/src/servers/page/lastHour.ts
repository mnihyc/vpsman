import type { ServerHistoryData } from "../../monitoring/history";

/** The last hour of one server as evenly spaced series; null is a gap. */
export type LastHour = Record<
  "cpu" | "disk" | "memory" | "received" | "sent",
  Array<number | null>
>;

export function lastHour({
  network,
  range,
  resources,
}: Pick<ServerHistoryData, "network" | "range" | "resources">): LastHour {
  const measured = new Map(resources?.map((sample) => [sample.at, sample]));
  const speeds = new Map(network?.map((sample) => [sample.at, sample]));
  const first = Math.floor(range.startUnix / range.stepSecs) * range.stepSecs;
  const times: number[] = [];
  for (let at = first; at < range.endUnix; at += range.stepSecs) times.push(at);
  // The newest bucket has only just begun, so nothing in it is not a gap yet.
  const last = times[times.length - 1];
  if (!measured.has(last) && !speeds.has(last)) times.pop();
  return {
    cpu: times.map((at) => measured.get(at)?.cpu ?? null),
    disk: times.map((at) => measured.get(at)?.disk ?? null),
    memory: times.map((at) => measured.get(at)?.memory ?? null),
    received: times.map((at) => speeds.get(at)?.received ?? null),
    sent: times.map((at) => speeds.get(at)?.sent ?? null),
  };
}
