import { ArrowDown, ArrowUp } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { Sparkline } from "../../components/charts";
import type { ChartUnit } from "../../components/charts/units";
import { PendingValue } from "../../components/monitoring/VitalsCard";
import { fromClientMonitoring } from "../../monitoring/history";
import { useServerHistories } from "../../monitoring/useServerHistories";
import {
  useByteCountFormatter,
  useByteRateFormatter,
} from "../../panelDisplay";
import { followInApp } from "../../ui/controls";
import { Time } from "../../ui/display";
import { Section } from "../../ui/page";
import type { ServerRow } from "../serverRow";
import { capacityText, coresText } from "../serverWords";
import { lastHour, type LastHour } from "./lastHour";
import type { ServerTabs } from "./serverTabs";

const RANGE = { window: "1h" } as const;
/** One point a minute, as fine as the control plane keeps them. */
const POINTS = 60;
const HEIGHT = 34;

/** The four values that say how busy a server is, with their last hour. */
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
  const { alerts, metrics, network } = row;
  const hour = useLastHour(row.id);
  const online = row.state.key === "online";
  const observedAt = metrics.observedAt ?? network.observedAt;
  if (!observedAt && !pending) return null;
  const none = pending ? <PendingValue /> : NONE;
  const share = (value: number | null | undefined) =>
    value == null ? none : `${Math.round(value)}%`;
  return (
    <Section
      actions={
        <a
          className="srvMore"
          href={tabs.href("metrics")}
          onClick={(event) => followInApp(event, () => tabs.open("metrics"))}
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
          detail={[
            metrics.cores !== null && coresText(metrics.cores),
            metrics.load1 !== null && `load ${metrics.load1.toFixed(2)}`,
          ]}
          history={hour?.cpu}
          label="CPU"
          tone={alerts.tones.cpu ?? alerts.tones.load}
          value={share(metrics.cpuPercent)}
        />
        <Vital
          detail={[metrics.memory && capacityText(metrics.memory, bytes)]}
          history={hour?.memory}
          label="Memory"
          tone={alerts.tones.memory}
          value={share(metrics.memory?.percent)}
        />
        <Vital
          detail={[metrics.disk && capacityText(metrics.disk, bytes)]}
          history={hour?.disk}
          label="Disk"
          tone={alerts.tones.disk}
          value={share(metrics.disk?.percent)}
        />
        <Vital
          detail={[
            network.interfaces.length > 0
              ? `on ${network.interfaces.join(", ")}`
              : network.expected === false && "no interface is chosen",
          ]}
          label="Network"
          value={
            <>
              <Speed
                history={hour?.received}
                icon={ArrowDown}
                label="Received"
                none={none}
                text={network.rxBps === null ? null : rate(network.rxBps)}
              />
              <Speed
                history={hour?.sent}
                icon={ArrowUp}
                label="Sent"
                none={none}
                text={network.txBps === null ? null : rate(network.txBps)}
              />
            </>
          }
        />
      </div>
    </Section>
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

const NONE = <span className="muted">–</span>;

function Vital({
  detail,
  history,
  label,
  tone,
  value,
}: {
  detail: ReadonlyArray<string | false | null | undefined>;
  history?: ReadonlyArray<number | null>;
  label: string;
  /** Only while an alert is about this value. */
  tone?: "bad" | "warn";
  value: ReactNode;
}) {
  return (
    <div className="srvVital" data-tone={tone}>
      <span className="muted">{label}</span>
      <strong className="num">{value}</strong>
      {history && <History label={label} unit="percent" values={history} />}
      <small className="muted num">{detail.filter(Boolean).join(", ")}</small>
    </div>
  );
}

function Speed({
  history,
  icon: Icon,
  label,
  none,
  text,
}: {
  history?: ReadonlyArray<number | null>;
  icon: typeof ArrowDown;
  label: string;
  /** Stands for a missing speed. */
  none: ReactNode;
  text: string | null;
}) {
  return (
    <span className="srvSpeed">
      <span>
        <Icon aria-label={label} role="img" />
        {text ?? none}
      </span>
      {history && <History label={label} unit="byte_rate" values={history} />}
    </span>
  );
}

function History({
  label,
  unit,
  values,
}: {
  label: string;
  unit: ChartUnit;
  values: ReadonlyArray<number | null>;
}) {
  return (
    <Sparkline
      height={HEIGHT}
      label={`${label}, last hour`}
      max={unit === "percent" ? 1 : undefined}
      unit={unit}
      values={values}
      wide
    />
  );
}
