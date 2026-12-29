import { hostPort } from "../../../portForwardStatus";
import type {
  PortForwardMode,
  PortForwardPool,
  PortForwardUpstream,
  PortForwardUpstreamObservation,
} from "../../../types";
import { Status, type Tone } from "../../../ui/display";
import { formatClock } from "../../../utils";
import { exclusionText, groupedByName } from "./describeForward";

/** The targets of a rule, with what a script last said about each. */
export function PoolDetails({
  mode,
  observations,
  pool,
}: {
  mode: PortForwardMode;
  observations: readonly PortForwardUpstreamObservation[];
  pool: PortForwardPool;
}) {
  return (
    <div aria-label="Addresses" className="netTargets" role="group">
      <h3>Goes to</h3>
      {groupedByName(pool.upstreams, (row) => row.target_hostname).map(
        (group) => (
          <div key={group.key}>
            {group.hostname && <strong>{group.hostname}</strong>}
            <ul data-named={group.hostname !== null || undefined}>
              {group.rows.map((row) => (
                <li key={row.id}>
                  <span className="netTargetAddress">
                    {hostPort(row.target_ip, [row.ports])}
                  </span>
                  <span className="muted">
                    {[
                      `weight ${row.weight}`,
                      row.role === "backup" && "backup",
                      exclusionText(row),
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </span>
                  <TargetState
                    mode={mode}
                    observations={observations}
                    row={row}
                  />
                </li>
              ))}
            </ul>
          </div>
        ),
      )}
    </div>
  );
}

function TargetState({
  mode,
  observations,
  row,
}: {
  mode: PortForwardMode;
  observations: readonly PortForwardUpstreamObservation[];
  row: PortForwardUpstream;
}) {
  if (!row.enabled) return <Status tone="off">Off</Status>;
  // Only a script can tell; the kernel does not watch its targets.
  if (mode !== "custom_adapter") return null;
  const { detail, label, tone } = targetState(row, observations);
  return (
    <Status detail={detail} tone={tone}>
      {label}
    </Status>
  );
}

function targetState(
  row: PortForwardUpstream,
  observations: readonly PortForwardUpstreamObservation[],
): { detail: string | null; label: string; tone: Tone } {
  const latest = new Map(
    observations
      .filter(
        (item) =>
          item.upstream_id === row.id &&
          item.port >= row.ports.start &&
          item.port <= row.ports.end,
      )
      .map((item) => [item.port, item]),
  );
  const states = [...latest.values()];
  const ports = row.ports.end - row.ports.start + 1;
  const excluded = states.filter((item) => item.state === "excluded");
  const eligible = states.filter((item) => item.state === "eligible").length;
  const detail =
    excluded
      .map((item) =>
        [
          ports > 1 && `Port ${item.port}`,
          item.reason ?? "left out by the script",
          item.retry_after_unix &&
            `next try ${formatClock(new Date(item.retry_after_unix * 1_000).toISOString())}`,
        ]
          .filter(Boolean)
          .join(", "),
      )
      .join(". ") || null;
  if (excluded.length > 0) {
    return {
      detail,
      label:
        ports > 1 ? `${excluded.length} of ${ports} ports left out` : "Left out",
      tone: "warn",
    };
  }
  if (eligible === ports) return { detail: null, label: "In use", tone: "ok" };
  return eligible > 0
    ? { detail: null, label: `${eligible} of ${ports} ports in use`, tone: "ok" }
    : { detail: null, label: "Not reported", tone: "off" };
}
