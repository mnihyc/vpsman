import type { AuthSession } from "../../../authSession";
import { base64ToBytes, bytesToBase64 } from "../../../fileTransfer";
import { MAX_TERMINAL_INPUT_BYTES } from "../../../generated/protocolContracts";
import type {
  TerminalControlAck,
  TerminalControlAction,
  TerminalSessionRecord,
} from "../../../typesTerminal";
import {
  isOpenTerminal,
  terminalErrorText,
  terminalKey,
} from "./sessionModel";
import {
  browserEnvironment,
  SOCKET_CONNECTING,
  SOCKET_OPEN,
  type SocketLike,
  type TerminalStreamEnvironment,
} from "./terminalEnvironment";
import {
  applyAcceptedControl,
  parseServerFrame,
  type TerminalServerFrame,
} from "./terminalFrames";

/**
 * The live connection to one shell. It lives outside React, so a shell keeps
 * running and keeps its output while other pages are open.
 *
 * What must hold, whatever the network does:
 * - Output is shown complete and in order. A gap reconnects from the last
 *   complete part instead of being papered over.
 * - Nothing the person typed is ever sent twice. Whatever was not confirmed
 *   when the connection broke is given up, and the person is told.
 */

/** The API refuses more than this from one connection. */
const MAX_PENDING_INPUT_BYTES = 64 * 1024;
/**
 * The API hands the controls of a connection on one after the other. More than
 * a few on their way would only wait there, and it drops what exceeds its
 * queue. Keys typed meanwhile go out together with the next confirmation.
 */
const MAX_INPUT_FRAMES_ON_THE_WAY = 4;
const MAX_RECONNECT_DELAY_MS = 15_000;

export type TerminalConnection =
  | "closed"
  | "connecting"
  | "idle"
  | "ready"
  | "reconnecting";

export type TerminalSnapshot = {
  connection: TerminalConnection;
  /** Code of the last error, to tell apart why typing is not possible. */
  errorCode: string | null;
  /** What the person should know right now, or null. */
  feedback: string | null;
  /** Output before this is no longer kept by the control plane. */
  olderOutputDropped: boolean;
  record: TerminalSessionRecord;
};

/** One piece of output. Historical output must not trigger answers. */
export type TerminalOutput = { historical: boolean; text: string };

/** What a screen needs to know from a terminal, live or recorded. */
export type TerminalSource = {
  /** Hands over what has arrived so far, then every new part. */
  follow: (listener: (part: TerminalOutput) => void) => () => void;
  getSnapshot: () => TerminalSnapshot;
  resize: (cols: number, rows: number) => void;
  sendInput: (data: string) => void;
  subscribe: (listener: () => void) => () => void;
};

/** Nobody knows whether the server has done it: the answer got lost. */
export class TerminalUnconfirmed extends Error {}

/** The control plane could not say what became of a control. */
const UNCONFIRMED_CODES = new Set([
  "terminal_control_delivery_failed",
  "terminal_control_timeout",
]);

type PendingControl = {
  action: TerminalControlAction;
  inputBytes: number;
  reject?: (reason: Error) => void;
  resolve?: (ack: TerminalControlAck) => void;
};

export class TerminalStream implements TerminalSource {
  readonly key: string;

  private readonly listeners = new Set<() => void>();
  private readonly outputListeners = new Set<(part: TerminalOutput) => void>();
  private readonly pendingControls = new Map<string, PendingControl>();

  private snapshot: TerminalSnapshot;
  private closeQueued = false;
  private decoder = new TextDecoder();
  private inputBuffer = new Uint8Array();
  private inputFrame: number | null = null;
  private lastResize: string | null = null;
  private nextSeq: number;
  private pendingInputBytes = 0;
  private pendingInputFrames = 0;
  private ready = false;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private replayUntilSeq: number;
  private socket: SocketLike | null = null;
  private stopCredentials: (() => void) | null = null;
  /** Output that no screen has taken over yet. */
  private waiting: TerminalOutput[] = [];

  constructor(
    private readonly authSession: AuthSession,
    record: TerminalSessionRecord,
    fromSeq: number,
    private readonly environment: TerminalStreamEnvironment = browserEnvironment,
  ) {
    this.key = terminalKey(record);
    this.nextSeq = Math.max(1, Math.trunc(fromSeq));
    this.replayUntilSeq = this.nextSeq;
    this.snapshot = {
      connection: "idle",
      errorCode: null,
      feedback: null,
      olderOutputDropped: false,
      record,
    };
  }

  /* Reading --------------------------------------------------------------- */

  getSnapshot = (): TerminalSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /**
   * The screen keeps the output from here on. Keeping it here as well would
   * fill the memory while a shell prints for hours.
   */
  follow(listener: (part: TerminalOutput) => void): () => void {
    this.waiting.splice(0).forEach(listener);
    this.outputListeners.add(listener);
    return () => this.outputListeners.delete(listener);
  }

  get attached(): boolean {
    return this.stopCredentials !== null;
  }

  /* Connecting ------------------------------------------------------------ */

  /** Connects and stays connected. Continues where an earlier one stopped. */
  attach(): void {
    if (this.stopCredentials) return;
    this.closeQueued = false;
    this.lastResize = null;
    this.reconnectAttempt = 0;
    this.publish({ errorCode: null, feedback: null });
    // A renewed sign-in changes the transport, not the shell or how far its
    // output was read. Controls without an answer are given up, not repeated.
    this.stopCredentials = this.environment.credentials.subscribe(
      this.authSession,
      () => {
        const previous = this.socket;
        this.socket = null;
        this.ready = false;
        this.clearReconnect();
        this.rejectPending(
          "The sign-in was renewed before the server confirmed. It was not sent again.",
        );
        previous?.close();
        if (!this.environment.credentials.known(this.authSession)) {
          this.publish({ connection: "closed" });
          return;
        }
        if (!this.closeQueued) this.connect();
      },
    );
    this.connect();
  }

  /** Leaves the shell running on the server and disconnects this browser. */
  detach(): void {
    if (!this.stopCredentials) return;
    this.stopCredentials();
    this.stopCredentials = null;
    const socket = this.socket;
    this.socket = null;
    this.ready = false;
    this.clearReconnect();
    this.rejectPending(
      "The terminal was disconnected before the server confirmed. It was not sent again.",
    );
    if (
      socket &&
      (socket.readyState === SOCKET_CONNECTING ||
        socket.readyState === SOCKET_OPEN)
    ) {
      socket.close();
    }
    this.publish({ connection: "idle", feedback: null });
  }

  private connect(): void {
    if (
      !this.stopCredentials ||
      !this.environment.credentials.known(this.authSession)
    ) {
      return;
    }
    this.clearReconnect();
    this.ready = false;
    this.publish({
      connection: this.reconnectAttempt === 0 ? "connecting" : "reconnecting",
    });
    const { client_id: clientId, session_id: sessionId } = this.snapshot.record;
    const socket = this.environment.openSocket(
      `/ws/terminal/${encodeURIComponent(clientId)}/${encodeURIComponent(sessionId)}`,
    );
    this.socket = socket;
    const current = () => this.socket === socket;
    socket.addEventListener("open", async () => {
      try {
        const credentials = await this.environment.credentials.current(
          this.authSession,
        );
        if (!current() || !credentials) {
          socket.close();
          return;
        }
        socket.send(
          JSON.stringify({
            access_token: credentials.accessToken,
            from_seq: this.nextSeq,
            type: "auth",
          }),
        );
      } catch {
        if (!current()) return;
        this.publish({
          feedback: "Could not sign in to the terminal. Trying again.",
        });
        socket.close();
      }
    });
    socket.addEventListener("message", (event) => {
      if (!current()) return;
      const frame = parseServerFrame((event as MessageEvent<unknown>).data);
      if (!frame) {
        this.reconnectFor("An answer could not be read. Reconnecting.");
        return;
      }
      this.handleFrame(frame);
    });
    socket.addEventListener("error", () => {
      if (current()) {
        this.publish({ feedback: "The connection failed. Trying again." });
      }
    });
    socket.addEventListener("close", () => {
      if (!current()) return;
      this.ready = false;
      this.socket = null;
      this.rejectPending(
        "The connection broke off before the server confirmed. It was not sent again.",
      );
      if (this.closeQueued) {
        this.publish({ connection: "closed" });
        return;
      }
      this.scheduleReconnect();
    });
  }

  private scheduleReconnect(): void {
    if (
      !this.stopCredentials ||
      this.closeQueued ||
      !this.environment.credentials.known(this.authSession)
    ) {
      return;
    }
    const delay = Math.min(
      1_000 * 2 ** this.reconnectAttempt,
      MAX_RECONNECT_DELAY_MS,
    );
    this.reconnectAttempt += 1;
    this.publish({ connection: "reconnecting" });
    this.reconnectTimer = this.environment.setTimer(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  /** Tries at once instead of waiting for the next attempt. */
  reconnectNow(): void {
    if (this.reconnectTimer === null) return;
    this.reconnectAttempt = 0;
    this.connect();
  }

  private clearReconnect(): void {
    if (this.reconnectTimer === null) return;
    this.environment.clearTimer(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private reconnectFor(feedback: string): void {
    this.publish({ feedback });
    this.ready = false;
    this.socket?.close();
  }

  /* Answers from the server ------------------------------------------------ */

  private handleFrame(frame: TerminalServerFrame): void {
    switch (frame.type) {
      case "ready":
        this.handleReady(frame);
        return;
      case "output":
        this.handleOutput(frame);
        return;
      case "control_ack":
        this.handleAck(frame.ack);
        return;
      case "session_state":
        this.publish({ record: frame.session });
        if (!isOpenTerminal(frame.session)) this.end();
        return;
      case "error":
        this.handleError(frame);
        return;
    }
  }

  private handleReady(
    frame: Extract<TerminalServerFrame, { type: "ready" }>,
  ): void {
    this.replayUntilSeq = frame.next_seq;
    const available = frame.available_first_seq ?? null;
    let dropped =
      this.snapshot.olderOutputDropped || Boolean(frame.replay_truncated);
    if (available !== null && available > this.nextSeq) {
      this.nextSeq = available;
      this.decoder = new TextDecoder();
      dropped = true;
    }
    this.reconnectAttempt = 0;
    this.ready = true;
    this.publish({
      connection: "ready",
      errorCode: null,
      feedback: null,
      olderOutputDropped: dropped,
      record: frame.session,
    });
  }

  private handleOutput(
    frame: Extract<TerminalServerFrame, { type: "output" }>,
  ): void {
    if (frame.terminal_seq < this.nextSeq) return;
    if (frame.terminal_seq > this.nextSeq) {
      this.reconnectFor("Some output is missing. Reading it again.");
      return;
    }
    let bytes: Uint8Array;
    try {
      bytes = base64ToBytes(frame.data_base64);
    } catch {
      this.reconnectFor("Some output could not be read. Reading it again.");
      return;
    }
    const part: TerminalOutput = {
      historical: frame.terminal_seq < this.replayUntilSeq,
      text: this.decoder.decode(bytes, { stream: true }),
    };
    this.nextSeq = frame.terminal_seq + 1;
    if (!part.text) return;
    if (this.outputListeners.size === 0) this.waiting.push(part);
    this.outputListeners.forEach((listener) => listener(part));
  }

  private handleAck(ack: TerminalControlAck): void {
    const pending = this.settle(ack.request_id);
    if (!pending) return;
    if (!ack.accepted) {
      const error = new Error(
        terminalErrorText(ack.message) ??
          (ack.message || "The server refused this."),
      );
      if (pending.action.type === "close") this.closeQueued = false;
      pending.reject?.(error);
      this.publish({ feedback: error.message });
      return;
    }
    const record = applyAcceptedControl(
      this.snapshot.record,
      pending.action,
      ack,
    );
    pending.resolve?.(ack);
    this.publish(
      pending.action.type === "close"
        ? { connection: "closed", record }
        : { record },
    );
  }

  private handleError(
    frame: Extract<TerminalServerFrame, { type: "error" }>,
  ): void {
    const code = frame.code ?? null;
    const feedback =
      terminalErrorText(code) ??
      (frame.message || "The server reported a problem.");
    this.publish({ errorCode: code, feedback });
    if (frame.request_id) {
      const pending = this.settle(frame.request_id);
      if (pending?.action.type === "close") this.closeQueued = false;
      pending?.reject?.(
        code !== null && UNCONFIRMED_CODES.has(code)
          ? new TerminalUnconfirmed(feedback)
          : new Error(feedback),
      );
      return;
    }
    // The shell survives when its server is offline for a while, so keep
    // trying. Every other final answer will not change by asking again.
    if (frame.recoverable === false && code !== "terminal_agent_not_online") {
      this.end();
    }
  }

  /** Takes a control off the list of those waiting for an answer. */
  private settle(requestId: string): PendingControl | null {
    const pending = this.pendingControls.get(requestId);
    if (!pending) return null;
    this.pendingControls.delete(requestId);
    if (pending.action.type === "input") {
      this.releaseInput(pending.inputBytes);
      this.pendingInputFrames = Math.max(0, this.pendingInputFrames - 1);
      this.flushInput();
    }
    return pending;
  }

  private end(): void {
    this.closeQueued = true;
    this.ready = false;
    this.publish({ connection: "closed" });
    this.socket?.close();
  }

  /* Controls --------------------------------------------------------------- */

  /** Keys and pasted text, collected per frame. Too much is refused whole. */
  sendInput(data: string): void {
    if (!data) return;
    if (this.closeQueued) {
      this.publish({ feedback: "This terminal is closing. Nothing was sent." });
      return;
    }
    if (!this.ready) {
      this.publish({ feedback: "Not connected yet. Nothing was sent." });
      return;
    }
    const bytes = new TextEncoder().encode(data);
    const nextByteCount = this.pendingInputBytes + bytes.length;
    if (nextByteCount > MAX_PENDING_INPUT_BYTES) {
      this.publish({
        feedback:
          bytes.length > MAX_PENDING_INPUT_BYTES
            ? "This is too much to paste, so nothing was sent. Upload it as a file instead."
            : "The server is still busy with earlier text. The last part was not sent.",
      });
      return;
    }
    const combined = new Uint8Array(this.inputBuffer.length + bytes.length);
    combined.set(this.inputBuffer);
    combined.set(bytes, this.inputBuffer.length);
    this.inputBuffer = combined;
    this.pendingInputBytes = nextByteCount;
    if (this.snapshot.feedback !== null) this.publish({ feedback: null });
    this.inputFrame ??= this.environment.requestFrame(() => this.flushInput());
  }

  resize(cols: number, rows: number): void {
    if (!this.ready || this.closeQueued) return;
    const size = `${cols}:${rows}`;
    if (this.lastResize === size) return;
    this.lastResize = size;
    if (!this.sendControl({ cols, rows, type: "resize" })) {
      this.lastResize = null;
    }
  }

  /**
   * Ends the shell on the server. Rejects with the reason it was refused, or
   * with TerminalUnconfirmed when it may have ended all the same.
   */
  close(reason = "operator_closed"): Promise<TerminalControlAck> {
    return new Promise((resolve, reject) => {
      if (this.closeQueued) {
        reject(new Error("This terminal is already closing."));
        return;
      }
      this.flushInput({ everything: true });
      this.closeQueued = true;
      const sent = this.sendControl(
        { reason, type: "close" },
        resolve,
        (error) => {
          this.closeQueued = false;
          reject(error);
        },
      );
      if (!sent) this.closeQueued = false;
    });
  }

  private flushInput({ everything = false } = {}): void {
    if (this.inputFrame !== null) {
      this.environment.cancelFrame(this.inputFrame);
      this.inputFrame = null;
    }
    while (
      this.inputBuffer.length > 0 &&
      (everything || this.pendingInputFrames < MAX_INPUT_FRAMES_ON_THE_WAY)
    ) {
      const part = this.inputBuffer.slice(0, MAX_TERMINAL_INPUT_BYTES);
      // It leaves the buffer first: its confirmation asks for the next part.
      this.inputBuffer = this.inputBuffer.slice(part.length);
      const sent = this.sendControl({
        data_base64: bytesToBase64(part),
        type: "input",
      });
      if (!sent) {
        this.releaseInput(part.length + this.inputBuffer.length);
        this.inputBuffer = new Uint8Array();
        this.publish({
          feedback: "The connection broke off. The last keys were not sent.",
        });
        return;
      }
    }
  }

  private sendControl(
    action: TerminalControlAction,
    resolve?: (ack: TerminalControlAck) => void,
    reject?: (reason: Error) => void,
  ): boolean {
    const notSent = new Error("Not connected. Nothing was sent.");
    if (!this.ready || this.socket?.readyState !== SOCKET_OPEN) {
      reject?.(notSent);
      return false;
    }
    const requestId = crypto.randomUUID();
    this.pendingControls.set(requestId, {
      action,
      inputBytes:
        action.type === "input" ? decodedLength(action.data_base64) : 0,
      reject,
      resolve,
    });
    if (action.type === "input") this.pendingInputFrames += 1;
    try {
      this.socket.send(JSON.stringify({ request_id: requestId, ...action }));
      return true;
    } catch {
      this.pendingControls.delete(requestId);
      if (action.type === "input") {
        this.pendingInputFrames = Math.max(0, this.pendingInputFrames - 1);
      }
      this.publish({ feedback: notSent.message });
      reject?.(notSent);
      return false;
    }
  }

  private rejectPending(message: string): void {
    const waiting = [...this.pendingControls.values()];
    this.pendingControls.clear();
    this.pendingInputBytes = 0;
    this.pendingInputFrames = 0;
    this.inputBuffer = new Uint8Array();
    if (this.inputFrame !== null) {
      this.environment.cancelFrame(this.inputFrame);
      this.inputFrame = null;
    }
    const error = new TerminalUnconfirmed(message);
    for (const pending of waiting) pending.reject?.(error);
  }

  private releaseInput(bytes: number): void {
    this.pendingInputBytes = Math.max(0, this.pendingInputBytes - bytes);
  }

  private publish(change: Partial<TerminalSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...change };
    this.listeners.forEach((listener) => listener());
  }
}

function decodedLength(base64: string): number {
  if (!base64) return 0;
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}
