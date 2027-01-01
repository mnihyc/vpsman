import { CreditCard } from "lucide-react";
import type { VitalFact } from "../components/monitoring/VitalsCard";
import { daysUntil, nextRenewal, renewalText } from "../panels/home/renewals";
import { formatUptime } from "../telemetryMetrics";

/** Facts that the console's cards and those of a shared page word alike. */

/** A plan that renews this soon is worth a look. */
const RENEWS_SOON_DAYS = 7;

export function trafficReset(cycleEnd: string): string {
  const days = daysUntil(new Date(cycleEnd));
  return days < 0 ? "resets soon" : `resets ${renewalText(days)}`;
}

/** After ten days the hours do not matter any more. */
export function uptimeText(seconds: number): string {
  return seconds >= 10 * 86_400
    ? `${Math.floor(seconds / 86_400).toLocaleString()} days`
    : formatUptime(seconds);
}

/** The load of the last 5 and 15 minutes, beside the current one. */
export function earlierLoad(load5: number, load15: number): string {
  return `5m ${load5.toFixed(2)} · 15m ${load15.toFixed(2)}`;
}

/** "Hetzner CX22", also when the product names its provider itself. */
export function productText(
  provider: string | null | undefined,
  product: string | null | undefined,
): string {
  if (!provider || !product) return provider || product || "";
  return product.toLocaleLowerCase().startsWith(provider.toLocaleLowerCase())
    ? product
    : `${provider} ${product}`;
}

export function priceFact(
  billing: {
    cycle?: string | null;
    disabled: boolean;
    display: string;
    period_code?: string | null;
  } | null,
  detailed: boolean,
): VitalFact | null {
  if (!billing || billing.disabled) return null;
  const renewal = nextRenewal({
    cycle: billing.cycle ?? null,
    disabled: billing.disabled,
    period_code: billing.period_code ?? null,
  });
  const days = renewal && daysUntil(renewal);
  return {
    hint:
      days === null
        ? `Price: ${billing.display}`
        : `Price: ${billing.display}, renews ${renewalText(days)}`,
    icon: CreditCard,
    label: "Price",
    tone: days !== null && days <= RENEWS_SOON_DAYS ? "warn" : undefined,
    value:
      days === null
        ? billing.display
        : detailed
          ? `${billing.display}, renews ${renewalText(days)}`
          : `${billing.display}, ${days} d`,
  };
}
