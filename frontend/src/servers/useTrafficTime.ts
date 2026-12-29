import { useEffect, useMemo, useState } from "react";
import { trafficPeriodEnd, type TrafficPeriod } from "./serverTraffic";

type Card = { traffic?: TrafficPeriod | null };

/** A bill can expire between polls or while disconnected. Reconsider all
 * displayed totals together at the earliest boundary supplied by the API.
 * The next read, even if delayed, supplies the new period and its amounts. */
export function useTrafficTime({
  record,
  records,
  cards,
}: {
  record?: TrafficPeriod | null;
  records?: readonly TrafficPeriod[];
  cards?: readonly Card[] | ReadonlyMap<string, Card>;
}): number {
  const [reset, setReset] = useState(0);
  const now = useMemo(() => Date.now(), [record, records, cards, reset]);
  useEffect(() => {
    let next = Infinity;
    function consider(value?: TrafficPeriod | null) {
      const end = trafficPeriodEnd(value);
      if (end !== null && end > now) next = Math.min(end, next);
    }
    consider(record);
    records?.forEach(consider);
    cards?.forEach((card) => consider(card.traffic));
    if (!Number.isFinite(next)) return;
    // The browser timeout has a signed 32-bit limit, shorter than a month.
    const delay = Math.min(0x7fffffff, Math.max(0, next - Date.now()));
    const timer = window.setTimeout(() => setReset((tick) => tick + 1), delay);
    return () => window.clearTimeout(timer);
  }, [now, record, records, cards]);
  return now;
}
