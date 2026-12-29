import type { JobOutputRecord } from "../../types";
import { pingReason } from "../../tunnelReasons";
import { decodeOutputPreview } from "../../utils";

/** What a test found, read from the status output of its jobs. */

export type PingResult = {
  averageMs: number | null;
  clientId: string;
  jobId: string;
  kind: "ping";
  loss: number | null;
  maximumMs: number | null;
  minimumMs: number | null;
  ok: boolean;
  peerId: string | null;
  reason: string | null;
  received: number | null;
  sent: number | null;
  target: string | null;
};

export type SpeedInterval = { atMs: number; mbps: number };

export type SpeedResult = {
  averageMbps: number | null;
  bytes: number | null;
  elapsedMs: number | null;
  intervals: SpeedInterval[];
  jobId: string;
  kind: "speed";
  maximumMbps: number | null;
  /** The receiver saw what really arrived, so its numbers are preferred. */
  measuredBy: "receiver" | "sender";
  messages: string[];
  minimumMbps: number | null;
  rateLimitKbps: number | null;
  receiverId: string | null;
  /** The servers that sent a report about it. */
  reporters: string[];
  senderId: string | null;
  senderMbps: number | null;
  state: "failed" | "ok" | "partial";
};

export type StatusResult = {
  clientId: string;
  jobId: string;
  kind: "status";
  ok: boolean;
  reasons: string[];
};

export type OtherResult = {
  clientId: string;
  jobId: string;
  kind: "other";
  message: string;
  ok: boolean;
};

export type TestResult = OtherResult | PingResult | SpeedResult | StatusResult;

export function readTestResults(outputs: JobOutputRecord[]): TestResult[] {
  const reports = outputs.flatMap((output) => {
    const report = statusReport(output);
    return report ? [{ output, report }] : [];
  });
  const direct = reports.flatMap(({ output, report }): TestResult[] => {
    const type = text(report.type);
    const clientId = text(report.client_id) ?? output.client_id;
    const jobId = output.job_id;
    if (type === "network_speed_test") return [];
    if (type === "tunnel_reachability") {
      const ping = record(report.parsed);
      return [
        {
          averageMs: number(ping.latency_avg_ms),
          clientId,
          jobId,
          kind: "ping",
          loss: number(ping.packet_loss_ratio),
          maximumMs: number(ping.latency_max_ms),
          minimumMs: number(ping.latency_min_ms),
          ok: ping.healthy === true || report.success === true,
          peerId: text(report.peer_client_id),
          reason: pingReason(text(report.reason)),
          received: number(ping.received),
          sent: number(ping.transmitted),
          target: text(report.target),
        },
      ];
    }
    if (type === "network_status") {
      const summary = record(record(report.runtime).summary);
      return [
        {
          clientId,
          jobId,
          kind: "status",
          ok: summary.healthy === true,
          reasons: texts(summary.reasons).map(statusReason),
        },
      ];
    }
    return [
      {
        clientId,
        jobId,
        kind: "other",
        message: text(report.message) ?? "The job finished without a result.",
        ok: output.exit_code === 0,
      },
    ];
  });
  return [...direct, ...speedResults(reports)];
}

type Report = { output: JobOutputRecord; report: Record<string, unknown> };

/** Both servers report the same transfer; it is shown once per direction. */
function speedResults(reports: Report[]): SpeedResult[] {
  return (["left_to_right", "right_to_left"] as const).flatMap((direction) => {
    const entries = reports.filter(
      ({ report }) =>
        text(report.type) === "network_speed_test" &&
        speedDirection(report) === direction,
    );
    if (entries.length === 0) return [];
    const receiver = entries.find(({ report }) => report.role === "server");
    const sender = entries.find(({ report }) => report.role === "client");
    const main = receiver ?? sender ?? entries[0];
    const succeeded = entries.filter(
      ({ report }) => report.success === true,
    ).length;
    const complete =
      Boolean(receiver) && Boolean(sender) && succeeded === entries.length;
    return [
      {
        averageMbps: number(main.report.throughput_mbps),
        bytes: number(main.report.bytes),
        elapsedMs: number(main.report.elapsed_ms),
        intervals: speedIntervals(main.report.throughput_intervals),
        jobId: main.output.job_id,
        kind: "speed",
        maximumMbps: number(main.report.throughput_max_mbps),
        measuredBy: receiver ? "receiver" : "sender",
        messages: [
          ...new Set(
            entries.flatMap(({ report }) => {
              const reason = speedReason(report);
              return reason ? [reason] : [];
            }),
          ),
        ],
        minimumMbps: number(main.report.throughput_min_mbps),
        rateLimitKbps: number(main.report.rate_limit_kbps),
        receiverId:
          text(main.report.receiver_client_id) ??
          (receiver
            ? (text(receiver.report.client_id) ?? receiver.output.client_id)
            : text(sender?.report.peer_client_id)),
        reporters: entries.map(({ output }) => output.client_id),
        senderId:
          text(main.report.sender_client_id) ??
          (sender
            ? (text(sender.report.client_id) ?? sender.output.client_id)
            : text(receiver?.report.peer_client_id)),
        senderMbps:
          sender && receiver ? number(sender.report.throughput_mbps) : null,
        state: complete ? "ok" : succeeded > 0 ? "partial" : "failed",
      } satisfies SpeedResult,
    ];
  });
}

function speedDirection(
  report: Record<string, unknown>,
): "left_to_right" | "right_to_left" | null {
  const direction = text(report.direction);
  if (direction === "left_to_right" || direction === "right_to_left") {
    return direction;
  }
  const receiver = text(report.server_side);
  if (receiver === "right") return "left_to_right";
  return receiver === "left" ? "right_to_left" : null;
}

function speedIntervals(value: unknown): SpeedInterval[] {
  if (!Array.isArray(value)) return [];
  // A test lasts at most 30 seconds, measured once a second.
  return value.slice(0, 30).flatMap((candidate) => {
    const interval = record(candidate);
    const startMs = number(interval.start_ms);
    const endMs = number(interval.end_ms);
    const bytes = number(interval.bytes);
    const mbps = number(interval.throughput_mbps);
    return startMs !== null &&
      endMs !== null &&
      endMs > startMs &&
      bytes !== null &&
      bytes >= 0 &&
      mbps !== null &&
      mbps >= 0
      ? [{ atMs: endMs, mbps }]
      : [];
  });
}

/* Reasons in words ---------------------------------------------------------- */

const STATUS_REASONS: Record<string, string> = {
  adapter_status_failed: "The status command of your script failed.",
  adapter_status_unconfigured: "Your script has no status command.",
  desired_interface_missing: "An interface that should exist is missing.",
  runtime_interface_down: "The interface exists but is down.",
  runtime_interface_missing: "The interface does not exist on the server.",
  runtime_interface_mtu_mismatch:
    "The interface has another MTU than the tunnel asks for.",
  runtime_interface_mtu_unavailable:
    "The MTU of the interface could not be read.",
  runtime_plan_mtu_unconfigured: "No MTU is set for this end.",
  stale_interface_present: "An interface that should be gone still exists.",
};

export function statusReason(code: string): string {
  return STATUS_REASONS[code] ?? readable(code);
}

const SPEED_REASONS: Record<string, string> = {
  no_payload_transferred: "Connected, but no data arrived.",
  peer_address_mismatch: "Something with another address connected first.",
  peer_handshake_failed: "The two servers could not agree to start.",
  peer_nonce_mismatch: "Another speed test was already using this port.",
  peer_verification_ack_failed: "The receiving server did not answer.",
  peer_verification_rejected: "The receiving server refused the connection.",
  peer_verification_timeout:
    "No connection in time. A firewall may block the test port.",
  transfer_duration_unavailable: "The transfer was too short to measure.",
  transfer_incomplete: "The transfer stopped early.",
};

function speedReason(report: Record<string, unknown>): string | null {
  const code = text(report.reason);
  return (code && SPEED_REASONS[code]) ?? text(report.message);
}

function readable(code: string): string {
  const words = code.replace(/_/g, " ").trim();
  return words ? `${words[0].toUpperCase()}${words.slice(1)}.` : "Unknown.";
}

/* Reading untrusted JSON ---------------------------------------------------- */

function statusReport(output: JobOutputRecord): Record<string, unknown> | null {
  if (output.stream !== "status") return null;
  try {
    const value: unknown = JSON.parse(decodeOutputPreview(output.data_base64));
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function texts(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => Boolean(text(item)))
    : [];
}

function number(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
