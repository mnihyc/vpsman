import type {
  TerminalControlAck,
  TerminalControlAction,
  TerminalSessionRecord,
} from "../../../typesTerminal";

/** What the control plane sends over the socket of one shell. */
export type TerminalServerFrame =
  | {
      available_first_seq?: number | null;
      next_seq: number;
      replay_truncated?: boolean;
      session: TerminalSessionRecord;
      type: "ready";
    }
  | { ack: TerminalControlAck; type: "control_ack" }
  | { data_base64: string; terminal_seq: number; type: "output" }
  | { session: TerminalSessionRecord; type: "session_state" }
  | {
      code?: string;
      message: string;
      recoverable?: boolean;
      request_id?: string;
      type: "error";
    };

/** Null for anything that is not a complete, well-formed frame. */
export function parseServerFrame(value: unknown): TerminalServerFrame | null {
  if (typeof value !== "string") return null;
  let frame: Record<string, unknown>;
  try {
    frame = JSON.parse(value) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!frame || typeof frame.type !== "string") return null;
  const session = frame.session as Record<string, unknown> | undefined;
  const ack = frame.ack as Record<string, unknown> | undefined;
  switch (frame.type) {
    case "ready":
      return isSequence(frame.next_seq) &&
        (frame.available_first_seq == null ||
          isSequence(frame.available_first_seq)) &&
        typeof session?.state === "string"
        ? (frame as TerminalServerFrame)
        : null;
    case "output":
      return typeof frame.data_base64 === "string" &&
        isSequence(frame.terminal_seq)
        ? (frame as TerminalServerFrame)
        : null;
    case "control_ack":
      return typeof ack?.request_id === "string" &&
        typeof ack.action === "string" &&
        typeof ack.accepted === "boolean"
        ? (frame as TerminalServerFrame)
        : null;
    case "session_state":
      return typeof session?.state === "string"
        ? (frame as TerminalServerFrame)
        : null;
    case "error":
      return typeof frame.message === "string" &&
        (frame.request_id == null || typeof frame.request_id === "string")
        ? (frame as TerminalServerFrame)
        : null;
    default:
      return null;
  }
}

/** The session record after a control the server has accepted. */
export function applyAcceptedControl(
  session: TerminalSessionRecord,
  action: TerminalControlAction,
  ack: TerminalControlAck,
): TerminalSessionRecord {
  switch (action.type) {
    case "input":
      return {
        ...session,
        last_event: "terminal_input",
        last_input_seq: isCount(ack.input_seq)
          ? Math.max(session.last_input_seq, ack.input_seq)
          : session.last_input_seq,
        last_status: "accepted",
      };
    case "resize":
      return {
        ...session,
        cols: isSequence(ack.cols) ? ack.cols : action.cols,
        last_event: "terminal_resize",
        last_status: "resized",
        rows: isSequence(ack.rows) ? ack.rows : action.rows,
      };
    case "close":
      return {
        ...session,
        close_reason: action.reason ?? session.close_reason,
        last_event: "terminal_close",
        last_status: "closed",
        state: "closed",
      };
  }
}

function isSequence(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
