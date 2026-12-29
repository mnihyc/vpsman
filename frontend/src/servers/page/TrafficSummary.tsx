import { useByteCountFormatter } from "../../panelDisplay";
import {
  daysUntil,
  nextRenewal,
  renewalText,
} from "../../panels/home/renewals";
import { followInApp } from "../../ui/controls";
import { Meter, Status } from "../../ui/display";
import { Section } from "../../ui/page";
import { formatMoment } from "../../utils";
import type { ServerRow } from "../serverRow";
import { formatShare, trafficGap, trafficText } from "../serverWords";
import type { ServerTabs } from "./serverTabs";

/** How much of the plan is used up, what it costs, and when it renews. */
export function TrafficSummary({
  row,
  tabs,
}: {
  row: ServerRow;
  tabs: ServerTabs;
}) {
  const bytes = useByteCountFormatter();
  const { alerts, billing, traffic } = row;
  const { record } = traffic;
  const used = trafficText(traffic, bytes);
  const priced = billing && !billing.disabled ? billing : null;
  const renewal = nextRenewal(billing);
  const nothing = used === null && traffic.state !== "incomplete" && !priced;
  return (
    <Section
      actions={
        <a
          className="srvMore"
          href={tabs.href("config", { view: "traffic" })}
          onClick={(event) =>
            followInApp(event, () => tabs.open("config", { view: "traffic" }))
          }
        >
          {nothing ? "Set up" : "Edit"}
        </a>
      }
      title="Traffic and billing"
    >
      <div className="srvTraffic">
        {used === null ? (
          traffic.state === "incomplete" ? (
            <Status tone="warn">{trafficGap(traffic)}</Status>
          ) : (
            <span className="muted">{trafficGap(traffic)}.</span>
          )
        ) : (
          <>
            <div className="srvTrafficUsed">
              <strong className="num">{used}</strong>
              <span className="muted num">
                {traffic.percent !== null
                  ? `${formatShare(traffic.percent)} of the quota`
                  : traffic.unlimited
                    ? "unlimited"
                    : "no quota"}
              </span>
            </div>
            {traffic.percent !== null && (
              <Meter
                label="Share of the traffic quota"
                tone={traffic.over ? "bad" : alerts.tones.traffic}
                value={traffic.percent}
              />
            )}
            {record && (
              <p className="muted num">
                {bytes(record.rx_bytes)} in, {bytes(record.tx_bytes)} out
                {record.reset_day === -1
                  ? ". It never resets."
                  : record.cycle_end
                    ? `. Resets ${formatMoment(record.cycle_end)}.`
                    : "."}
              </p>
            )}
            {traffic.problem && <Status tone="warn">{traffic.problem}</Status>}
          </>
        )}
        {priced && (
          <p>
            {priced.display}
            {renewal && (
              <span className="muted">
                , renews {renewalText(daysUntil(renewal))}
              </span>
            )}
          </p>
        )}
      </div>
    </Section>
  );
}
