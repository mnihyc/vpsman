import { errorText } from "../../../errorText";
import { base64ToBytes } from "../../../fileTransfer";
import type {
  TerminalReplayRecord,
  TerminalSessionRecord,
} from "../../../typesTerminal";
import { streamStart } from "./sessionModel";
import type {
  TerminalOutput,
  TerminalSnapshot,
  TerminalSource,
} from "./terminalStream";

export type LoadTerminalOutput = (
  fromSeq: number,
) => Promise<TerminalReplayRecord>;

/**
 * The kept output of a terminal nobody can type into from here: one that has
 * ended, or one that another operator opened.
 */
export class TerminalRecording implements TerminalSource {
  private readonly listeners = new Set<() => void>();
  private readonly outputListeners = new Set<(part: TerminalOutput) => void>();
  private waiting: TerminalOutput[] = [];
  private decoder = new TextDecoder();
  private nextSeq: number;
  private reading: Promise<void> | null = null;
  private snapshot: TerminalSnapshot;

  constructor(
    record: TerminalSessionRecord,
    private readonly load: LoadTerminalOutput,
  ) {
    this.nextSeq = streamStart(record);
    this.snapshot = {
      connection: "idle",
      errorCode: null,
      feedback: null,
      olderOutputDropped: droppedOutput(record),
      record,
    };
  }

  getSnapshot = (): TerminalSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  follow(listener: (part: TerminalOutput) => void): () => void {
    this.waiting.splice(0).forEach(listener);
    this.outputListeners.add(listener);
    return () => this.outputListeners.delete(listener);
  }

  /** Reads everything that has been kept since the last time. */
  read(record: TerminalSessionRecord = this.snapshot.record): Promise<void> {
    this.reading ??= this.readPages(record).finally(() => {
      this.reading = null;
    });
    return this.reading;
  }

  private async readPages(record: TerminalSessionRecord): Promise<void> {
    this.publish({
      connection: "connecting",
      errorCode: null,
      feedback: null,
      olderOutputDropped:
        this.snapshot.olderOutputDropped || droppedOutput(record),
      record,
    });
    try {
      for (;;) {
        const page = await this.load(this.nextSeq);
        this.append(page);
        if (!page.truncated || page.chunks.length === 0) break;
      }
      this.publish({ connection: "closed" });
    } catch (error) {
      this.publish({
        connection: "closed",
        errorCode: "output_not_loaded",
        feedback: `Could not read the output. ${errorText(error)}`,
      });
    }
  }

  private append(page: TerminalReplayRecord): void {
    let text = "";
    for (const chunk of page.chunks) {
      if (chunk.terminal_seq < this.nextSeq) continue;
      if (chunk.terminal_seq > this.nextSeq) {
        // What is missing may end in the middle of a character.
        this.decoder = new TextDecoder();
        this.publish({ olderOutputDropped: true });
      }
      text += this.decoder.decode(base64ToBytes(chunk.data_base64 ?? ""), {
        stream: true,
      });
      this.nextSeq = chunk.terminal_seq + 1;
    }
    if (!text) return;
    const part = { historical: true, text };
    if (this.outputListeners.size === 0) this.waiting.push(part);
    this.outputListeners.forEach((listener) => listener(part));
  }

  /** Nothing typed here can reach the shell. */
  resize(): void {}
  sendInput(): void {}

  private publish(change: Partial<TerminalSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...change };
    this.listeners.forEach((listener) => listener());
  }
}

function droppedOutput(record: TerminalSessionRecord): boolean {
  return (
    record.output_replay_truncated || (record.output_dropped_bytes ?? 0) > 0
  );
}
