import { ArrowDown, ArrowUp } from "lucide-react";
import {
  useByteCountFormatter,
  useByteRateFormatter,
} from "../../panelDisplay";
import { serverCount } from "../../runTargets";
import { followInApp } from "../../ui/controls";
import type { Tone } from "../../ui/display";
import { CountryFlag } from "../CountryFlag";
import "./fleetStrip.css";

/** Flags beside the number of locations; the rest is in the tooltip. */
const FLAGS_SHOWN = 10;

export type FleetState<T extends string> = {
  /** Null while it is not known yet. */
  count: number | null;
  label: string;
  tone?: Tone;
  value: T;
};

export type FleetTotals = {
  /** Country code and number of servers, the largest first. */
  countries: ReadonlyArray<readonly [string, number]>;
  /**
   * `servers` tells how many of them a sum is about. Before the first of them
   * has reported, the place is kept. Null leaves it out.
   */
  speed: { received: number; sent: number; servers: number } | null;
  /** What counts against the quotas. Both ways where they are known. */
  traffic: {
    servers: number;
    total: number;
    ways?: { received: number; sent: number };
  };
};

/**
 * All servers at a glance, above the list of them: their states in large
 * numbers, which are also the filter for it, where they are, and what goes
 * through them.
 */
export function FleetStrip<T extends string>({
  all,
  hrefOf,
  onState,
  state,
  states,
  totals: { countries, speed, traffic },
}: {
  /** The state that filters nothing. */
  all: T;
  /** Where each state is listed, when that is on another page. */
  hrefOf?: (state: T) => string;
  onState: (state: T) => void;
  state?: T;
  states: ReadonlyArray<FleetState<T>>;
  totals: FleetTotals;
}) {
  const bytes = useByteCountFormatter();
  const rate = useByteRateFormatter();
  return (
    <section aria-label="Overview" className="fleetStrip">
      <div aria-label="Show servers" className="fleetStates" role="group">
        {states.map(({ count, label, tone, value }) => {
          const content = (
            <>
              <strong className="num">{count?.toLocaleString() ?? "–"}</strong>
              <span>{label}</span>
            </>
          );
          const look = {
            className: "fleetState",
            "data-tone": count ? tone : undefined,
          };
          return hrefOf ? (
            <a
              {...look}
              href={hrefOf(value)}
              key={value}
              onClick={(event) => followInApp(event, () => onState(value))}
            >
              {content}
            </a>
          ) : (
            <button
              {...look}
              aria-pressed={state === value}
              key={value}
              onClick={() => onState(state === value ? all : value)}
              type="button"
            >
              {content}
            </button>
          );
        })}
      </div>
      <dl className="fleetTotals">
        {countries.length > 0 && (
          <div
            title={countries
              .map(([country, count]) => `${country}: ${serverCount(count)}`)
              .join("\n")}
          >
            <dt>{countries.length === 1 ? "Location" : "Locations"}</dt>
            <dd>
              <strong className="num">{countries.length}</strong>
              <span className="fleetFlags">
                {countries.slice(0, FLAGS_SHOWN).map(([country]) => (
                  <CountryFlag country={country} key={country} />
                ))}
                {countries.length > FLAGS_SHOWN &&
                  ` +${countries.length - FLAGS_SHOWN}`}
              </span>
            </dd>
          </div>
        )}
        {speed && (
          <div
            title={
              speed.servers > 0
                ? `Speed right now, added up over ${serverCount(speed.servers)}`
                : undefined
            }
          >
            <dt>Speed now</dt>
            <TwoWays
              received={speed.servers > 0 ? rate(speed.received) : "–"}
              sent={speed.servers > 0 ? rate(speed.sent) : "–"}
            />
          </div>
        )}
        {traffic.servers > 0 && (
          <div
            title={`Counted since each server's last reset, on ${serverCount(traffic.servers)}`}
          >
            <dt>
              Traffic<span> this period</span>
            </dt>
            {traffic.ways ? (
              <TwoWays
                received={bytes(traffic.ways.received)}
                sent={bytes(traffic.ways.sent)}
              />
            ) : (
              <dd>
                <strong className="num">{bytes(traffic.total)}</strong>
              </dd>
            )}
          </div>
        )}
      </dl>
    </section>
  );
}

function TwoWays({ received, sent }: { received: string; sent: string }) {
  return (
    <dd className="fleetWays num">
      <strong data-way="received">
        <ArrowDown aria-label="Received" role="img" />
        {received}
      </strong>
      <strong data-way="sent">
        <ArrowUp aria-label="Sent" role="img" />
        {sent}
      </strong>
    </dd>
  );
}

export function countCountries(
  countries: Iterable<string | null>,
): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const country of countries) {
    if (country) counts.set(country, (counts.get(country) ?? 0) + 1);
  }
  return [...counts].sort(
    (left, right) => right[1] - left[1] || left[0].localeCompare(right[0]),
  );
}
