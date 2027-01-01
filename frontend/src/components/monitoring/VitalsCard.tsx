import {
  ArrowDown,
  ArrowUp,
  Cpu,
  Gauge,
  HardDrive,
  MemoryStick,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Meter, type Tone } from "../../ui/display";
import { Sparkline } from "../charts";
import type { ChartUnitSpec } from "../charts/units";
import { PingBars, type PingCheck } from "./PingBars";
import "./vitalsCard.css";

/**
 * One server on a card, made for finding the odd one among a hundred: its
 * state colors the edge, every value has its fixed place, and a full bar
 * changes color. It only takes finished text and numbers, so the console and
 * the public page draw the same card from their own data. Every part can be
 * left out; there is nothing to click in it that was not passed in.
 */
export type VitalsCardProps = {
  /** Quick actions and menu, behind the name. */
  actions?: ReactNode;
  /** Adds amounts, the last minutes of each value and more facts. */
  detailed?: boolean;
  /** Values that are not current are drawn quietly. */
  dimmed?: boolean;
  /** Who runs it and what it is, beside the state. */
  facts?: ReadonlyArray<string | false | null | undefined>;
  flow?: { received: VitalFlow; sent: VitalFlow } | null;
  foot?: ReadonlyArray<VitalFact | false | null | undefined>;
  heading: ReactNode;
  measures?: readonly VitalMeasure[];
  /** The whole name, for a card that has no room for it. */
  name: string;
  /** Values are on their way, so a missing one is not a dash yet. */
  pending?: boolean;
  ping?: VitalPing | null;
  /** Selection box in front of the name. */
  select?: ReactNode;
  status?: ReactNode;
  /** Of the state as a whole. */
  tone?: Tone;
  traffic?: VitalTraffic | null;
};

export type VitalMeasure = {
  /** The amounts behind the percentage, "5.1 of 8.0 GB". */
  detail?: string | null;
  history?: VitalHistory | null;
  kind: "cpu" | "disk" | "load" | "memory";
  /** Position of the bar, 0 to 100. Null when it was not measured. */
  percent: number | null;
  /** Null shows a dash. */
  text: string | null;
  tone?: "bad" | "warn";
  /** How much there is in all, "8 cores" or "16 GB". */
  whole?: string | null;
};

export type VitalFlow = {
  history?: ReadonlyArray<number | null> | null;
  /** Null shows a dash. */
  text: string | null;
};

export type VitalHistory = {
  /** Top of the scale. Pass 1 for shares. */
  max?: number;
  unit: ChartUnitSpec;
  values: ReadonlyArray<number | null>;
};

export type VitalTraffic = {
  hint?: string;
  /** What the port can do, "1.5 Gbps". */
  port?: string | null;
  /** Share of the quota, 0 and up. Null when there is no quota. */
  percent: number | null;
  /** "resets in 8 days". */
  resets?: string | null;
  /** The share in words, "104%". */
  share?: string | null;
  tone?: "bad" | "warn";
  /** "2.1 of 2.0 TB out". Null while nothing is counted. */
  used: string | null;
  /** Why nothing is counted. */
  gap?: string;
  /** Both directions, "1.3 TB in, 1.9 TB out". */
  ways?: string | null;
};

export type VitalPing = {
  /** The last checks, oldest first. */
  checks?: readonly PingCheck[] | null;
  hint?: string;
  target?: string | null;
  tone?: Tone;
  value: ReactNode;
};

export type VitalFact = {
  hint?: string;
  icon: LucideIcon;
  label: string;
  /** Says its label on a compact card too. */
  named?: boolean;
  tone?: "bad" | "warn";
  value: string;
};

const NONE = <span className="muted">–</span>;

const MEASURES: Record<
  VitalMeasure["kind"],
  { icon: LucideIcon; label: string; short: string }
> = {
  cpu: { icon: Cpu, label: "CPU", short: "CPU" },
  disk: { icon: HardDrive, label: "Disk", short: "Disk" },
  load: { icon: Gauge, label: "Load", short: "Load" },
  memory: { icon: MemoryStick, label: "Memory", short: "RAM" },
};

/**
 * In the place of a value that has not arrived yet. It stands still, because
 * there can be hundreds of them.
 */
export function PendingValue() {
  return <span aria-hidden className="pendingValue" />;
}

export function VitalsCard({
  actions,
  detailed = false,
  dimmed = false,
  facts = [],
  flow,
  foot = [],
  heading,
  measures = [],
  name,
  pending = false,
  ping,
  select,
  status,
  tone,
  traffic,
}: VitalsCardProps) {
  const none = pending ? <PendingValue /> : NONE;
  const about = facts.filter(Boolean).join(" · ");
  const shownFoot = foot.filter((fact): fact is VitalFact => Boolean(fact));
  return (
    <div
      className="vitals"
      data-dimmed={dimmed || undefined}
      data-size={detailed ? "detailed" : "compact"}
      data-tone={tone}
    >
      <div className="vitalsHead">
        {select}
        <strong className="vitalsName" title={name}>
          {heading}
        </strong>
        {actions}
      </div>
      {(status || about) && (
        <div className="vitalsStatus">
          {status}
          {about && (
            <span className="vitalsAbout" title={about}>
              {about}
            </span>
          )}
        </div>
      )}
      {measures.length > 0 && (
        <div className="vitalsMeasures">
          {measures.map((measure) => (
            <Measure
              detailed={detailed}
              key={measure.kind}
              measure={measure}
              none={none}
            />
          ))}
        </div>
      )}
      {flow && (
        <div className="vitalsFlow">
          <Flow
            color="--c7"
            flow={flow.received}
            icon={ArrowDown}
            label="Received"
            none={none}
          />
          <Flow
            color="--c3"
            flow={flow.sent}
            icon={ArrowUp}
            label="Sent"
            none={none}
          />
        </div>
      )}
      {traffic && <Traffic detailed={detailed} traffic={traffic} />}
      {ping && <Ping ping={ping} />}
      {shownFoot.length > 0 && (
        <dl className="vitalsFoot">
          {shownFoot.map(({ hint, icon: Icon, label, named, ...fact }) => (
            <div data-tone={fact.tone} key={label} title={hint ?? label}>
              <dt>
                <Icon aria-hidden />
                <span className={detailed || named ? undefined : "srOnly"}>
                  {label}
                </span>
              </dt>
              <dd className="num">{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

function Measure({
  detailed,
  measure,
  none,
}: {
  detailed: boolean;
  measure: VitalMeasure;
  none: ReactNode;
}) {
  const { icon: Icon, label, short } = MEASURES[measure.kind];
  const { history } = measure;
  return (
    <div className="vitalsMeasure" data-tone={measure.tone}>
      <span className="vitalsLabel" title={measure.detail ?? undefined}>
        {detailed && <Icon aria-hidden />}
        <span>{detailed ? label : short}</span>
        {!detailed && measure.whole && <small>{measure.whole}</small>}
      </span>
      <strong className="num">{measure.text ?? none}</strong>
      <Meter label={label} tone={measure.tone} value={measure.percent} />
      {detailed && (
        <small className="vitalsDetail num">
          <span>{measure.detail ?? measure.whole ?? "\u00a0"}</span>
        </small>
      )}
      {detailed && history && (
        <span className="vitalsHistory">
          <Sparkline
            height={20}
            label={`${label}, last minutes`}
            max={history.max}
            unit={history.unit}
            values={history.values}
            wide
          />
        </span>
      )}
    </div>
  );
}

function Flow({
  color,
  flow,
  icon: Icon,
  label,
  none,
}: {
  color: string;
  flow: VitalFlow;
  icon: LucideIcon;
  label: string;
  /** Stands for a missing speed. */
  none: ReactNode;
}) {
  return (
    <div style={{ color: `var(${color})` }}>
      <span className="vitalsFlowNow num">
        <Icon aria-label={label} role="img" />
        <strong>{flow.text ?? none}</strong>
      </span>
      {flow.history && flow.history.length > 0 && (
        <Sparkline
          color={color}
          height={14}
          label={`${label}, last minutes`}
          unit="byte_rate"
          values={flow.history}
          wide
        />
      )}
    </div>
  );
}

function Traffic({
  detailed,
  traffic,
}: {
  detailed: boolean;
  traffic: VitalTraffic;
}) {
  const { gap, percent, port, resets, share, tone, used, ways } = traffic;
  return (
    <div className="vitalsLine" data-tone={tone} title={traffic.hint}>
      <span className="vitalsLabel">
        <span>Traffic</span>
        {(resets ?? (used === null && port)) && (
          <small>{resets ?? `port ${port}`}</small>
        )}
      </span>
      {share ? (
        <strong className="vitalsValue num">{share}</strong>
      ) : (
        used === null && <span className="vitalsValue muted">{gap ?? "–"}</span>
      )}
      {percent !== null && (
        <Meter label="Traffic used" tone={tone} value={percent} />
      )}
      {used !== null && (
        <small className="vitalsDetail num">
          <span>
            {used}
            {detailed && ways && ` (${ways})`}
          </span>
          {port && <span>port {port}</span>}
        </small>
      )}
    </div>
  );
}

function Ping({ ping }: { ping: VitalPing }) {
  return (
    <div
      className="vitalsLine"
      data-ping=""
      data-tone={ping.tone}
      title={ping.hint}
    >
      <span className="vitalsLabel">
        <span>Ping</span>
        {ping.target && <small>{ping.target}</small>}
      </span>
      {ping.checks && ping.checks.length > 0 && (
        <PingBars checks={ping.checks} />
      )}
      <strong className="vitalsValue num">{ping.value}</strong>
    </div>
  );
}
