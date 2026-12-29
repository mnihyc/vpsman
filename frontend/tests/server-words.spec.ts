import { expect, test } from "@playwright/test";
import type { ServerAlerts } from "../src/servers/serverAlerts";
import { serverPing } from "../src/servers/serverPing";
import { serverTraffic } from "../src/servers/serverTraffic";
import {
  alertsText,
  coresText,
  formatShare,
  networkHint,
  pingText,
  trafficGap,
  trafficHint,
  trafficText,
  usedOf,
} from "../src/servers/serverWords";
import { formatByteCount } from "../src/telemetryMetrics";
import type { CurrentPingView, TrafficAccountingRecord } from "../src/types";

/** The values of a server as text, as the table, the cards and its page say it. */

const decimal = (value: number | null | undefined) =>
  formatByteCount(value, "decimal");
const binary = (value: number | null | undefined) =>
  formatByteCount(value, "binary");
const TB = 1e12;

function counted(part: Partial<TrafficAccountingRecord>) {
  return serverTraffic({
    client_id: "v-1",
    counter_epochs_seen: 1,
    cycle_end: null,
    cycle_percent: null,
    cycle_start: null,
    diagnostic_rx_bytes: 0,
    diagnostic_total_bytes: 0,
    diagnostic_tx_bytes: 0,
    incomplete_reasons: [],
    last_sample_at: "2026-06-01T12:00:00Z",
    latest_rx_bytes: 0,
    latest_total_bytes: 0,
    latest_tx_bytes: 0,
    quota_rx_bytes: null,
    quota_total_bytes: null,
    quota_tx_bytes: null,
    reset_day: 1,
    reset_hour: 0,
    rx_bytes: 0.5 * TB,
    selector_breakdown: [],
    selector_hash: "hash",
    selectors: ["eth0"],
    state: "ok",
    total_bytes: 2.4 * TB,
    tx_bytes: 1.9 * TB,
    updated_at: "2026-06-01T12:00:00Z",
    ...part,
  });
}

test("used and total share one unit where they can", () => {
  expect(usedOf(8.4e9, 24.7e9, decimal)).toBe("8.4 of 25 GB");
  expect(usedOf(412e9, 1.02e12, decimal)).toBe("412 GB of 1.0 TB");
  expect(usedOf(0, 1e9, decimal)).toBe("0 B of 1.0 GB");
  // The preference decides, never the place where it is shown.
  expect(usedOf(8.4 * 2 ** 30, 23 * 2 ** 30, binary)).toBe("8.4 of 23 GiB");
  expect(coresText(1)).toBe("1 core");
  expect(coresText(8)).toBe("8 cores");
});

test("the quota that counts is named with its direction", () => {
  // No limit in total, but one for what is sent.
  const sent = counted({
    cycle_percent: 76,
    quota_total_bytes: -1,
    quota_tx_bytes: 2.5 * TB,
  });
  expect(trafficText(sent, decimal)).toBe("1.9 of 2.5 TB out");
  expect(trafficText(sent, binary)).toBe("1.7 of 2.3 TiB out");
  expect(trafficHint(sent, decimal)).toBe("1.9 of 2.5 TB out, 76.0%");

  const both = counted({ cycle_percent: 80.33, quota_total_bytes: 3 * TB });
  expect(trafficText(both, decimal)).toBe("2.4 of 3.0 TB");
});

test("a directional limit takes priority over a larger-direction selector", () => {
  const record = counted({
    cycle_percent: 125,
    quota_rx_bytes: 0.4 * TB,
    quota_total_bytes: 3 * TB,
    selector_breakdown: [
      { direction: "tx/rx" },
    ] as TrafficAccountingRecord["selector_breakdown"],
  });
  expect(trafficText(record, decimal)).toBe("500 of 400 GB in");
  expect(record).toMatchObject({ over: true, direction: "RX" });
  expect(formatShare(100.01)).toBe(">100%");
  expect(formatShare(99.999)).toBe("<100%");
  expect(formatShare(100)).toBe("100%");
});
test("no selected stream has reported yet", () => {
  for (const state of ["incomplete", "unknown"]) {
    const traffic = counted({
      state,
      last_sample_at: null,
      rx_bytes: 0,
      tx_bytes: 0,
      total_bytes: 0,
      cycle_percent: 0,
      quota_total_bytes: 3 * TB,
    });
    expect(traffic.usedBytes).toBeNull();
    expect(traffic.percent).toBeNull();
  }
});
test("traffic without a limit or a reset is only an amount", () => {
  const unlimited = counted({ quota_total_bytes: -1 });
  expect(trafficText(unlimited, decimal)).toBe("2.4 TB");
  expect(trafficHint(unlimited, decimal)).toBe("2.4 TB of an unlimited quota");

  const forever = counted({ reset_day: -1 });
  expect(trafficText(forever, decimal)).toBe("2.4 TB");
  expect(trafficHint(forever, decimal)).toBe("2.4 TB. Never resets");
});

test("where a number is missing, the reason is there", () => {
  const nobodyAsked = counted({
    reset_day: null,
    selectors: [],
    state: "incomplete",
  });
  expect(trafficText(nobodyAsked, decimal)).toBeNull();
  expect(trafficGap(nobodyAsked)).toContain("no interface and reset day");

  const halfSetUp = counted({
    incomplete_reasons: ["traffic.reset_day missing"],
    reset_day: null,
    state: "incomplete",
  });
  expect(trafficGap(halfSetUp)).toBe("No reset day is set");
  expect(trafficGap(serverTraffic(null))).toBe("Traffic could not be loaded");

  const withoutSpeed = (expected: boolean | null) =>
    networkHint({
      expected,
      interfaces: [],
      observedAt: null,
      rxBps: null,
      txBps: null,
    });
  expect(withoutSpeed(true)).toBe("No speed reported yet");
  expect(withoutSpeed(false)).toBe("No interface is chosen for the speed");
  // Neither the rules nor the card could be read.
  expect(withoutSpeed(null)).toBe("Not known");
});

test("a ping is its latency, and its loss when there is any", () => {
  const text = (part: Partial<CurrentPingView>) => {
    const ping = serverPing({
      checked_at: "2026-06-01T12:00:00Z",
      enabled: true,
      generation: 1,
      latency_avg_ms: 42.4,
      loss_ratio: 0,
      reason: null,
      state: "ok",
      status: null,
      target_id: "ping-1",
      target_name: "hkg-1",
      ...part,
    });
    return ping && pingText(ping);
  };
  expect(text({})).toBe("42 ms");
  expect(text({ latency_avg_ms: 3.21 })).toBe("3.2 ms");
  expect(text({ loss_ratio: 0.12, state: "degraded" })).toBe("42 ms, 12% loss");
  expect(text({ loss_ratio: 1, state: "down" })).toBe("No answer");
  expect(text({ enabled: false })).toBe("Paused");
});

test("alerts are counted by weight, and a capped list says so", () => {
  const alerts = (part: Partial<ServerAlerts>) =>
    alertsText({
      atLeast: false,
      critical: 0,
      urgent: 0,
      warning: 0,
      ...part,
    } as ServerAlerts);
  expect(alerts({})).toBeNull();
  expect(alerts({ critical: 1, warning: 2 })).toBe("1 critical, 2 warnings");
  expect(alerts({ warning: 1 })).toBe("1 warning");
  expect(alerts({ atLeast: true, urgent: 3, warning: 1 })).toBe(
    "3+ urgent, 1+ warnings",
  );
});
