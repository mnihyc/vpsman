import { ArrowDown, ArrowUp, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Meter, type Tone } from "../../ui/display";
import { Sparkline } from "../charts";
import type { ChartUnitSpec } from "../charts/units";
import "./vitalsCard.css";

/**
 * What a server is doing right now, on a card. It only takes finished text and
 * numbers, so the console and the public page draw the same card from their
 * own data. Every part can be left out; there is nothing to click in it that
 * was not passed in.
 */
export type VitalsCardProps = {
  /** Menu behind the name. */
  after?: ReactNode;
  /** Selection box in front of the name. */
  before?: ReactNode;
  /** Values that are not current are drawn quietly. */
  dimmed?: boolean;
  flow?: { received: VitalFlow; sent: VitalFlow } | null;
  heading: ReactNode;
  measures?: readonly VitalMeasure[];
  /** Values are on their way, so a missing one is not a dash yet. */
  pending?: boolean;
  rows?: ReadonlyArray<VitalRow | false | null | undefined>;
  status?: ReactNode;
};

export type VitalMeasure = {
  /** The amounts behind the percentage, "5.1 of 8.0 GB". */
  detail?: string | null;
  history?: VitalHistory | null;
  label: string;
  /** Position of the bar, 0 to 100. Null when it was not measured. */
  percent: number | null;
  /** Null shows a dash. */
  text: string | null;
  tone?: "bad" | "warn";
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

export type VitalRow = {
  /** A quiet second fact below the row. */
  detail?: ReactNode;
  history?: (VitalHistory & { color?: string }) | null;
  hint?: string;
  label: string;
  /** Draws a bar under the row. */
  meter?: { label: string; tone?: Tone; value: number } | null;
  value: ReactNode;
};

const NONE = <span className="muted">–</span>;

/**
 * In the place of a value that has not arrived yet. It stands still, because
 * there can be hundreds of them.
 */
export function PendingValue() {
  return <span aria-hidden className="pendingValue" />;
}

export function VitalsCard({
  after,
  before,
  dimmed = false,
  flow,
  heading,
  measures = [],
  pending = false,
  rows = [],
  status,
}: VitalsCardProps) {
  const none = pending ? <PendingValue /> : NONE;
  const shownRows = rows.filter((row): row is VitalRow => Boolean(row));
  return (
    <div className="vitals" data-dimmed={dimmed || undefined}>
      <div className="vitalsHead">
        {before}
        <strong className="vitalsName">{heading}</strong>
        {after}
      </div>
      {status && <div className="vitalsStatus">{status}</div>}
      {measures.length > 0 && (
        <div className="vitalsMeasures">
          {measures.map((measure) => (
            <div className="meterRow" key={measure.label}>
              <span className="muted">{measure.label}</span>
              <strong className="num">{measure.text ?? none}</strong>
              <Meter
                label={measure.label}
                tone={measure.tone}
                value={measure.percent}
              />
              {measure.detail && (
                <small className="vitalsDetail num">{measure.detail}</small>
              )}
              {measure.history && (
                <span className="vitalsHistory">
                  <Sparkline
                    height={22}
                    label={`${measure.label}, last minutes`}
                    max={measure.history.max}
                    unit={measure.history.unit}
                    values={measure.history.values}
                    wide
                  />
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      {flow && (
        <div className="vitalsFlow">
          <Flow
            flow={flow.received}
            icon={ArrowDown}
            label="Received"
            none={none}
          />
          <Flow flow={flow.sent} icon={ArrowUp} label="Sent" none={none} />
        </div>
      )}
      {shownRows.map((row) => (
        <div className="vitalsRow" key={row.label} title={row.hint}>
          <span className="muted" title={row.label}>
            {row.label}
          </span>
          <span className="vitalsValue num">{row.value}</span>
          {row.meter && (
            <Meter
              label={row.meter.label}
              tone={row.meter.tone}
              value={row.meter.value}
            />
          )}
          {row.history && (
            <span className="vitalsHistory">
              <Sparkline
                color={row.history.color}
                height={22}
                label={`${row.label}, last minutes`}
                max={row.history.max}
                unit={row.history.unit}
                values={row.history.values}
                wide
              />
            </span>
          )}
          {row.detail && <small className="vitalsDetail">{row.detail}</small>}
        </div>
      ))}
    </div>
  );
}

function Flow({
  flow,
  icon: Icon,
  label,
  none,
}: {
  flow: VitalFlow;
  icon: LucideIcon;
  label: string;
  /** Stands for a missing speed. */
  none: ReactNode;
}) {
  return (
    <div>
      <span className="vitalsFlowNow num">
        <Icon aria-label={label} role="img" />
        <strong>{flow.text ?? none}</strong>
      </span>
      {flow.history && (
        <Sparkline
          height={22}
          label={`${label}, last minutes`}
          unit="byte_rate"
          values={flow.history}
          wide
        />
      )}
    </div>
  );
}
