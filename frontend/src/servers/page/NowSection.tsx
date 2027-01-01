import { ArrowDown, ArrowUp, type LucideIcon } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { Sparkline } from "../../components/charts";
import type { ChartUnit } from "../../components/charts/units";
import { PingBars, type PingCheck } from "../../components/monitoring/PingBars";
import { PendingValue } from "../../components/monitoring/VitalsCard";
import { fromClientMonitoring } from "../../monitoring/history";
import { useServerHistories } from "../../monitoring/useServerHistories";
import {
  useByteCountFormatter,
  useByteRateFormatter,
} from "../../panelDisplay";
import { followInApp } from "../../ui/controls";
import { Meter, Time } from "../../ui/display";
import { Section } from "../../ui/page";
import { earlierLoad } from "../cardFacts";
import { loadPerCore } from "../serverMetrics";
import type { ServerPing } from "../serverPing";
import type { ServerRow } from "../serverRow";
import { capacityText, coresText, pingHint, pingText } from "../serverWords";
import { lastChecks, lastHour, type LastHour } from "./lastHour";
import type { ServerTabs } from "./serverTabs";

const RANGE = { window: "1h" } as const;
/** One point a minute, as fine as the control plane keeps them. */
const POINTS = 60;
const HEIGHT = 28;

/** What this server is doing: each value with its last hour. */
export function NowSection({
  pending,
  row,
  tabs,
}: {
  /** The first values are still on their way: their place is kept free. */
  pending: boolean;
  row: ServerRow;
  tabs: ServerTabs;
}) {
  const bytes = useByteCountFormatter();
  const rate = useByteRateFormatter();
  const { metrics, network, ping, tones } = row;
  const hour = useLastHour(row.id);
  const online = row.state.key === "online";
  const observedAt = metrics.observedAt ?? network.observedAt;
  if (!observedAt && !pending) return null;
  const none = pending ? <PendingValue /> : <span className="muted">–</span>;
  const share = (value: number | null | undefined) =>
    value == null ? none : `${Math.round(value)}%`;
  const speed = (value: number | null) => (value === null ? none : rate(value));
  const { connections, cores, disk, load1, load5, load15, memory } = metrics;
  const perCore = loadPerCore(metrics);
  return (
    <Section
      actions={
        <a
          className="srvMore"
          href={tabs.href("metrics", { show: "performance" })}
          onClick={(event) =>
            followInApp(event, () =>
              tabs.open("metrics", { show: "performance" }),
            )
          }
        >
          All metrics
        </a>
      }
      description={
        !online &&
        observedAt && (
          <>
            Measured <Time value={observedAt} />
          </>
        )
      }
      title={online ? "Now" : "Last known"}
    >
      <div className="srvVitals" data-past={!online || undefined}>
        <Vital
          label="CPU"
          meter={metrics.cpuPercent}
          note={cores !== null && coresText(cores)}
          tone={tones.cpu}
          value={share(metrics.cpuPercent)}
        >
          <Curve label="CPU" max={1} unit="percent" values={hour?.cpu} />
        </Vital>
        <Vital
          label="Memory"
          meter={memory?.percent ?? null}
          note={memory && capacityText(memory, bytes)}
          tone={tones.memory}
          value={share(memory?.percent)}
        >
          <Curve label="Memory" max={1} unit="percent" values={hour?.memory} />
        </Vital>
        <Vital
          label="Disk"
          meter={disk?.percent ?? null}
          note={disk && capacityText(disk, bytes)}
          tone={tones.disk}
          value={share(disk?.percent)}
        >
          <Curve label="Disk" max={1} unit="percent" values={hour?.disk} />
        </Vital>
        <Vital
          label="Load"
          // A full bar is one waiting process per core.
          meter={perCore === null ? null : perCore * 100}
          note={load5 !== null && load15 !== null && earlierLoad(load5, load15)}
          tone={tones.load}
          value={load1?.toFixed(2) ?? none}
        >
          <Curve
            label="Load"
            max={cores ?? undefined}
            unit="load"
            values={hour?.load}
          />
        </Vital>
        <Vital
          color="--c7"
          icon={ArrowDown}
          label="Received"
          note={
            network.interfaces.length > 0
              ? `on ${network.interfaces.join(", ")}`
              : network.expected === false && "no interface is chosen"
          }
          value={speed(network.rxBps)}
        >
          <Curve
            color="--c7"
            label="Received"
            unit="byte_rate"
            values={hour?.received}
          />
        </Vital>
        <Vital
          color="--c3"
          icon={ArrowUp}
          label="Sent"
          value={speed(network.txBps)}
        >
          <Curve
            color="--c3"
            label="Sent"
            unit="byte_rate"
            values={hour?.sent}
          />
        </Vital>
        {ping && <PingVital id={row.id} ping={ping} tabs={tabs} />}
        <Vital
          label="Connections"
          note={
            connections &&
            `${connections.tcp.toLocaleString()} TCP, ${connections.udp.toLocaleString()} UDP`
          }
          value={
            connections
              ? (connections.tcp + connections.udp).toLocaleString()
              : none
          }
        >
          <Curve label="Connections" unit="count" values={hour?.connections} />
        </Vital>
      </div>
    </Section>
  );
}

/** How the server answers from outside: its main ping target. */
function PingVital({
  id,
  ping,
  tabs,
}: {
  id: string;
  ping: ServerPing;
  tabs: ServerTabs;
}) {
  const checks = useLastChecks(id);
  return (
    <Vital
      hint={pingHint(ping)}
      href={tabs.href("metrics", { show: "ping" })}
      label="Ping"
      note={ping.targetName}
      onOpen={() => tabs.open("metrics", { show: "ping" })}
      tone={ping.tone === "bad" || ping.tone === "warn" ? ping.tone : undefined}
      value={pingText(ping)}
    >
      {checks && checks.length > 0 ? (
        <PingBars checks={checks} />
      ) : (
        <span className="pingBars" />
      )}
    </Vital>
  );
}

function useLastHour(id: string): LastHour | null {
  const ids = useMemo(() => [id], [id]);
  const { view } = useServerHistories({
    ids,
    maxPoints: POINTS,
    projection: "resources",
    range: RANGE,
  }).entry(id);
  return useMemo(() => view && lastHour(fromClientMonitoring(view)), [view]);
}

function useLastChecks(id: string): PingCheck[] | null {
  const ids = useMemo(() => [id], [id]);
  const { view } = useServerHistories({
    ids,
    maxPoints: POINTS,
    projection: "ping",
    range: RANGE,
  }).entry(id);
  return useMemo(() => {
    if (!view) return null;
    const { ping, range } = fromClientMonitoring(view);
    const main = ping?.find(({ primary }) => primary);
    return main ? lastChecks(range, main.samples) : null;
  }, [view]);
}

function Vital({
  children,
  color,
  hint,
  href,
  icon: Icon,
  label,
  meter,
  note,
  onOpen,
  tone,
  value,
}: {
  /** The last hour of it. */
  children: ReactNode;
  color?: string;
  hint?: string;
  /** Where there is more of the same, together with `onOpen`. */
  href?: string;
  icon?: LucideIcon;
  label: string;
  /** Position of the bar, 0 to 100. Leave it out for what has no limit. */
  meter?: number | null;
  /** What the value is made of. */
  note?: string | false | null;
  onOpen?: () => void;
  tone?: "bad" | "warn";
  value: ReactNode;
}) {
  return (
    <div className="srvVital" data-tone={tone} title={hint}>
      <span className="srvVitalName">
        {Icon && <Icon aria-hidden style={{ color: `var(${color})` }} />}
        {href && onOpen ? (
          <a href={href} onClick={(event) => followInApp(event, onOpen)}>
            {label}
          </a>
        ) : (
          label
        )}
      </span>
      <span className="srvVitalNow num">
        <strong>{value}</strong>
        {note && <small>{note}</small>}
      </span>
      {meter !== undefined && <Meter label={label} tone={tone} value={meter} />}
      {children}
    </div>
  );
}

function Curve({
  color,
  label,
  max,
  unit,
  values,
}: {
  color?: string;
  label: string;
  /** Top of the scale. Pass 1 for shares, so that calm looks calm. */
  max?: number;
  unit: ChartUnit;
  /** Missing until the last hour was read. */
  values?: ReadonlyArray<number | null>;
}) {
  return (
    <Sparkline
      color={color}
      height={HEIGHT}
      label={`${label}, last hour`}
      max={max}
      unit={unit}
      values={values ?? []}
      wide
    />
  );
}
