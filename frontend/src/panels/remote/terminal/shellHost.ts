import { ApiResponseError } from "../../../api";
import type { AuthSession } from "../../../authSession";
import { errorText } from "../../../errorText";
import { targetIsFinal, targetReason } from "../../../jobLabels";
import type { PrivilegeMaterial } from "../../../privilege";
import type {
  CreateJobRequest,
  CreateJobResponse,
  JobTargetRecord,
} from "../../../types";
import type {
  TerminalReplayRecord,
  TerminalSessionRecord,
} from "../../../typesTerminal";
import { startServerJob } from "../serverJob";
import { watchJob, type JobWatch } from "../waitingJobs";
import {
  openTerminalOperation,
  openTimeoutSecs,
  type TerminalOptions,
  type TerminalSize,
} from "./launchOptions";
import {
  isOpenTerminal,
  streamStart,
  terminalEndText,
  terminalErrorText,
  terminalKey,
} from "./sessionModel";
import { TerminalRecording } from "./terminalRecording";
import {
  TerminalStream,
  TerminalUnconfirmed,
  type TerminalSource,
} from "./terminalStream";
import type { TerminalView } from "./terminalView";

/**
 * The shells this browser is working with. They stay connected while other
 * pages are open; leaving a shell alone never ends it, because it runs on the
 * server and not here.
 */

export type Shell = {
  clientId: string;
  /** Why it could not be opened. */
  failure: { detail: string | null; text: string } | null;
  jobId: string | null;
  key: string;
  options: TerminalOptions | null;
  /** Null until the agent has opened it. */
  record: TerminalSessionRecord | null;
  /** Its kept output, for one that is only read here. */
  recording: TerminalRecording | null;
  sessionId: string;
  /** The live connection, for one that is typed into. */
  stream: TerminalStream | null;
  /** The title the shell has set for its window. */
  title: string | null;
};

export type StartRequest = {
  clientId: string;
  /** Null: where new terminals start anyway. */
  directory: string | null;
};

export type ShellApi = {
  cancelJob: (jobId: string, reason: string) => Promise<unknown>;
  createJob: (request: CreateJobRequest) => Promise<CreateJobResponse>;
  loadJobTargets: (jobId: string) => Promise<JobTargetRecord[]>;
  loadOutput: (
    clientId: string,
    sessionId: string,
    fromSeq: number,
  ) => Promise<TerminalReplayRecord>;
  loadTerminal: (
    clientId: string,
    sessionId: string,
  ) => Promise<TerminalSessionRecord | null>;
};

/** What a shell shows, wherever it comes from. Null while there is nothing. */
export function shellSource(shell: Shell): TerminalSource | null {
  return shell.stream ?? shell.recording;
}

const OPEN_LIMIT_MS = 90_000;
const BUSY_AFTER_MS = 10_000;
const CLOSE_CONNECT_LIMIT_MS = 10_000;
const CLOSE_REPORT_LIMIT_MS = 15_000;

export class ShellHost {
  private readonly listeners = new Set<() => void>();
  private readonly views = new Map<string, TerminalView>();
  private readonly unsubscribe = new Map<string, () => void>();
  /** The terminal that was last in front, by server. */
  private readonly inFront = new Map<string, string>();
  /** Disconnected on purpose, so they are not connected again by themselves. */
  private readonly left = new Set<string>();
  private startRequest: StartRequest | null = null;
  private shells: readonly Shell[] = [];
  private api: ShellApi | null = null;
  private session: AuthSession | null = null;

  connect(session: AuthSession, api: ShellApi): void {
    this.session = session;
    this.api = api;
  }

  getSnapshot = (): readonly Shell[] => this.shells;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get(key: string): Shell | null {
    return this.shells.find((shell) => shell.key === key) ?? null;
  }

  /** Shells whose end would lose something the person is doing. */
  liveCount(): number {
    return this.shells.filter(
      (shell) => shell.stream?.getSnapshot().connection === "ready",
    ).length;
  }

  /** Remembers which terminal of a server to show when it is opened again. */
  bringToFront(clientId: string, key: string | null): void {
    if (key) this.inFront.set(clientId, key);
    else this.inFront.delete(clientId);
  }

  lastInFront(clientId: string): string | null {
    return this.inFront.get(clientId) ?? null;
  }

  wasLeft(key: string): boolean {
    return this.left.has(key);
  }

  /** Has the terminal page of this server start a shell when it opens, once. */
  requestStart(request: StartRequest): void {
    this.startRequest = request;
  }

  takeStartRequest(clientId: string): StartRequest | null {
    const request = this.startRequest;
    if (request?.clientId !== clientId) return null;
    this.startRequest = null;
    return request;
  }

  /* Opening ----------------------------------------------------------------- */

  /** Adds a tab at once and connects it as soon as the agent has the shell. */
  open(
    clientId: string,
    options: TerminalOptions,
    size: TerminalSize,
    material: PrivilegeMaterial,
  ): string {
    const sessionId = crypto.randomUUID();
    const key = terminalKey({ client_id: clientId, session_id: sessionId });
    this.shells = [
      ...this.shells,
      {
        clientId,
        failure: null,
        jobId: null,
        key,
        options,
        record: null,
        recording: null,
        sessionId,
        stream: null,
        title: null,
      },
    ];
    this.bringToFront(clientId, key);
    this.notify();
    void this.launch(key, options, size, material);
    return key;
  }

  private async launch(
    key: string,
    options: TerminalOptions,
    size: TerminalSize,
    material: PrivilegeMaterial,
  ): Promise<void> {
    const { api } = this;
    const shell = this.get(key);
    if (!api || !shell) return;
    try {
      const job = await startServerJob(api, {
        clientId: shell.clientId,
        confirmed: true,
        maxTimeoutSecs: openTimeoutSecs(options),
        operation: openTerminalOperation(options, shell.sessionId, size),
        privilegeMaterial: material,
      });
      this.update(key, { jobId: job.job_id });
      const watch = watchJob(job.job_id);
      const record = await this.waitUntilOpen(
        api,
        key,
        job.job_id,
        watch,
      ).finally(watch.end);
      if (record && this.get(key)) {
        this.connectShell(key, record);
      } else if (this.api === api) {
        // The tab was closed. Nobody waits for the terminal any more.
        api.cancelJob(job.job_id, "terminal_tab_closed").catch(() => undefined);
      }
    } catch (error) {
      // The control plane names its reason; the message is already prose.
      const code = error instanceof ApiResponseError ? error.code : null;
      this.update(key, {
        failure:
          error instanceof OpenFailed
            ? { detail: error.detail, text: error.message }
            : { detail: code, text: terminalErrorText(code) ?? errorText(error) },
      });
    }
  }

  /**
   * The job stays "running" for as long as the shell lives, so only the
   * session itself tells when it is open. Null when the tab was closed.
   */
  private async waitUntilOpen(
    api: ShellApi,
    key: string,
    jobId: string,
    watch: JobWatch,
  ): Promise<TerminalSessionRecord | null> {
    let startedAt = Date.now();
    for (;;) {
      const shell = this.get(key);
      if (!shell) return null;
      const [record, targets] = await Promise.all([
        api.loadTerminal(shell.clientId, shell.sessionId).catch(() => null),
        api.loadJobTargets(jobId).catch(() => null),
      ]);
      if (!this.get(key)) return null;
      if (record?.state === "open") return record;
      if (record && !isOpenTerminal(record)) {
        throw new OpenFailed(
          terminalEndText(record) ?? "The server did not open the terminal.",
          record.close_reason,
        );
      }
      const target = targets?.find((item) => item.client_id === shell.clientId);
      if (target && targetIsFinal(target.status)) {
        const detail = target.message?.trim() || null;
        throw new OpenFailed(
          terminalErrorText(detail) ??
            `${targetReason(target) ?? "The server did not open the terminal"}.`,
          detail,
        );
      }
      const queued = target?.status === "queued";
      watch.notStarted(queued ? [shell.clientId] : []);
      const elapsed = Date.now() - startedAt;
      if (queued && elapsed > BUSY_AFTER_MS) {
        // Another job comes first. That can take long, and the page says so.
        startedAt = Date.now() - BUSY_AFTER_MS;
      } else if (elapsed > OPEN_LIMIT_MS) {
        throw new OpenFailed(
          "The server has not answered. If the terminal opens later, you find it here after a refresh.",
          null,
        );
      }
      await pause(
        elapsed < 5_000 ? 250 : elapsed < BUSY_AFTER_MS ? 1_000 : 2_000,
      );
    }
  }

  /* Connecting ---------------------------------------------------------------- */

  /** Connects a shell that is already open on the server. */
  attach(record: TerminalSessionRecord): void {
    const key = terminalKey(record);
    this.left.delete(key);
    this.hold(record, null);
    this.connectShell(key, record);
  }

  /** Shows the kept output of a terminal that cannot be typed into. */
  read(record: TerminalSessionRecord): void {
    const { api } = this;
    if (!api) return;
    const key = terminalKey(record);
    if (this.get(key)?.stream) {
      this.bringToFront(record.client_id, key);
      return;
    }
    this.hold(
      record,
      new TerminalRecording(record, (fromSeq) =>
        api.loadOutput(record.client_id, record.session_id, fromSeq),
      ),
    );
    this.bringToFront(record.client_id, key);
    void this.get(key)?.recording?.read(record);
  }

  private hold(
    record: TerminalSessionRecord,
    recording: TerminalRecording | null,
  ): void {
    const key = terminalKey(record);
    if (this.get(key)) return;
    this.shells = [
      ...this.shells,
      {
        clientId: record.client_id,
        failure: null,
        jobId: record.job_id,
        key,
        options: null,
        record,
        recording,
        sessionId: record.session_id,
        stream: null,
        title: null,
      },
    ];
    this.notify();
  }

  private connectShell(key: string, record: TerminalSessionRecord): void {
    const shell = this.get(key);
    if (!shell || !this.session) return;
    if (shell.stream) {
      shell.stream.attach();
      return;
    }
    const stream = new TerminalStream(
      this.session,
      record,
      streamStart(record),
    );
    this.unsubscribe.set(
      key,
      stream.subscribe(() => {
        const next = stream.getSnapshot().record;
        // Every key pressed changes the record; tabs only follow the state.
        if (this.get(key)?.record?.state !== next.state) {
          this.update(key, { record: next });
        }
      }),
    );
    this.update(key, { failure: null, record, stream });
    stream.attach();
  }

  /** Disconnects this browser; the shell keeps running on the server. */
  detach(key: string): void {
    this.left.add(key);
    this.forget(key);
  }

  /**
   * Ends the shell on the server. Rejects with the reason when the server
   * refuses, so that the question stays open. False: it had ended before.
   */
  async close(record: TerminalSessionRecord): Promise<boolean> {
    const key = terminalKey(record);
    const current = this.get(key)?.record;
    if (current && !isOpenTerminal(current)) return false;
    this.attach(record);
    const stream = this.get(key)?.stream;
    if (!stream) throw new Error("Not connected. Nothing was sent.");
    await whenReady(stream);
    if (!isOpenTerminal(stream.getSnapshot().record)) return false;
    try {
      await stream.close();
    } catch (error) {
      if (
        !(error instanceof TerminalUnconfirmed) ||
        !(await this.endsSoon(record))
      ) {
        throw error;
      }
    }
    // A list that is a moment old still calls it open.
    this.left.add(key);
    return true;
  }

  /**
   * After a lost answer. The shell has probably ended, and telling the server
   * again before the control plane knows that would make it record a failure.
   */
  private async endsSoon({
    client_id: clientId,
    session_id: sessionId,
  }: TerminalSessionRecord): Promise<boolean> {
    const until = Date.now() + CLOSE_REPORT_LIMIT_MS;
    while (this.api && Date.now() < until) {
      const record = await this.api
        .loadTerminal(clientId, sessionId)
        .catch(() => null);
      if (record && !isOpenTerminal(record)) return true;
      await pause(1_000);
    }
    return false;
  }

  /** Takes a tab away. An open shell is only disconnected. */
  forget(key: string): void {
    this.unsubscribe.get(key)?.();
    this.unsubscribe.delete(key);
    this.get(key)?.stream?.detach();
    this.views.get(key)?.dispose();
    this.views.delete(key);
    this.shells = this.shells.filter((shell) => shell.key !== key);
    this.notify();
  }

  /** Signed out: disconnects everything and forgets the output. */
  dispose(): void {
    for (const { key } of this.shells) this.forget(key);
    this.inFront.clear();
    this.left.clear();
    this.startRequest = null;
    this.api = null;
    this.session = null;
  }

  /* Views ---------------------------------------------------------------------- */

  /** The screen of a shell. It is kept, so that a tab looks as it was left. */
  view(key: string, create: (source: TerminalSource) => TerminalView) {
    const known = this.views.get(key);
    if (known) return known;
    const shell = this.get(key);
    const source = shell && shellSource(shell);
    if (!source) return null;
    const view = create(source);
    this.views.set(key, view);
    return view;
  }

  setTitle(key: string, title: string): void {
    if (this.get(key)?.title !== title) this.update(key, { title });
  }

  private update(key: string, change: Partial<Shell>): void {
    if (!this.get(key)) return;
    this.shells = this.shells.map((shell) =>
      shell.key === key ? { ...shell, ...change } : shell,
    );
    this.notify();
  }

  private notify(): void {
    this.listeners.forEach((listener) => listener());
  }
}

class OpenFailed extends Error {
  constructor(
    message: string,
    readonly detail: string | null,
  ) {
    super(message);
  }
}

function whenReady(stream: TerminalStream): Promise<void> {
  return new Promise((resolve, reject) => {
    let stop: () => void = () => undefined;
    const settle = (error?: Error) => {
      globalThis.clearTimeout(timer);
      stop();
      if (error) reject(error);
      else resolve();
    };
    const timer = globalThis.setTimeout(
      () =>
        settle(
          new Error(
            stream.getSnapshot().feedback ??
              "Could not connect to the terminal. Nothing was sent.",
          ),
        ),
      CLOSE_CONNECT_LIMIT_MS,
    );
    const check = () => {
      const { connection, feedback, record } = stream.getSnapshot();
      if (connection === "ready" || !isOpenTerminal(record)) settle();
      else if (connection === "closed") {
        settle(new Error(feedback ?? "Not connected. Nothing was sent."));
      }
    };
    stop = stream.subscribe(check);
    check();
  });
}

function pause(milliseconds: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, milliseconds));
}
