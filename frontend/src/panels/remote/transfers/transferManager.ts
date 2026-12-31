import {
  chooseDiskFile,
  diskSink,
  isSaveCanceled,
  memorySink,
  type DownloadSink,
} from "../../../downloadSink";
import { sha256Hex } from "../../../fileTransfer";
import type { PrivilegeMaterial } from "../../../privilege";
import {
  downloadFileName,
  TransferStopped,
  type PartialDownload,
} from "../../../resumableFileTransfer";
import type { JobOperation } from "../../../types";
import { pathName } from "../files/paths";
import { runServerJob } from "../serverJob";
import { currentSpeed, withSpeedSample, type SpeedSample } from "./transferChoice";
import { recoverySettings, type TransferSettings } from "./recoverySettings";
import { describeTransferError } from "./transferErrors";
import {
  PART_TIMEOUT_SECS,
  runTransfer,
  type DownloadRequest,
  type FailedServer,
  type TransferApi,
  type TransferRequest,
  type UploadRequest,
} from "./transferRun";

/**
 * All uploads and downloads this browser has started. They run outside the
 * pages, so opening another page does not end them. Tokens and file handles
 * exist only in memory. Advanced recovery after a reload requires the user
 * to supply the matching session, token and local file again.
 */

export type TransferIdentity = { sessionId: string; resumeToken: string };

export type TransferState =
  | "done"
  | "failed"
  /** Finished without writing, because the name was taken. */
  | "skipped"
  | "stopped"
  | "stopping"
  | "running"
  | "waiting";

export type LocalTransfer = {
  clientId: string;
  /** All servers of an upload, `clientId` first. */
  clientIds: readonly string[];
  direction: "download" | "upload";
  doneBytes: number;
  error: { detail: string | null; text: string } | null;
  /** Servers that did not get the file although others did. */
  failedOn: readonly FailedServer[];
  fileName: string;
  finishedAt: number | null;
  id: string;
  /** The latest job of this transfer. */
  jobId: string | null;
  /** What was left out although the transfer itself has worked. */
  note: string | null;
  /** Sent in parts: has progress, can be stopped and continued. */
  parted: boolean;
  path: string;
  /** Can go on from where it is, as long as this page stays open. */
  resumable: boolean;
  /** Null while the size of a packed folder is not known. */
  sizeBytes: number | null;
  /** Bytes per second. */
  speed: number | null;
  startedAt: number;
  state: TransferState;
  /** Servers where the owner could not be set. Only told for several servers. */
  unownedOn: readonly string[];
};

type Task = {
  controller: AbortController;
  /** Set while the parts of a download are kept in this browser. */
  partial: PartialDownload | null;
  request: TransferRequest;
  resumeToken: string;
  samples: SpeedSample[];
  sessionId: string;
};

/**
 * Reading, hashing and encoding files happens on the page's own thread, so
 * more at once would make the console stutter without being faster.
 */
const MAX_RUNNING = 3;
/** Jobs that are started side by side to tidy up after an upload. */
const SERVERS_AT_ONCE = 10;

export class TransferManager {
  private readonly listeners = new Set<() => void>();
  private readonly tasks = new Map<string, Task>();
  private transfers: readonly LocalTransfer[] = [];
  private api: TransferApi | null = null;
  private onFinished: ((transfer: LocalTransfer) => void) | null = null;

  /** Called by the provider with the signed-in session's functions. */
  connect(
    api: TransferApi | null,
    onFinished: ((transfer: LocalTransfer) => void) | null,
  ): void {
    this.api = api;
    this.onFinished = onFinished;
  }

  getSnapshot = (): readonly LocalTransfer[] => this.transfers;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get(id: string): LocalTransfer | null {
    return this.transfers.find((transfer) => transfer.id === id) ?? null;
  }

  /** Only a transfer started here can export its settings. Keep the token
   * separate from public transfer rows and the downloaded document. */
  settingsFor(id: string, origin: string): TransferSettings | null {
    const current = this.get(id);
    const task = this.tasks.get(id);
    if (
      !current?.parted ||
      current.sizeBytes === null ||
      !task?.request.expectedSha256 ||
      current.state === "done" ||
      current.state === "skipped"
    )
      return null;
    return recoverySettings(
      origin,
      id,
      current.fileName,
      current.sizeBytes,
      task.request.expectedSha256,
      task.request,
    );
  }

  async copyResumeToken(id: string): Promise<void> {
    const task = this.tasks.get(id);
    const transfer = this.get(id);
    if (
      !task ||
      !transfer?.parted ||
      transfer.state === "done" ||
      transfer.state === "skipped"
    )
      throw new Error("This transfer has ended.");
    await navigator.clipboard.writeText(task.resumeToken);
  }

  /* Starting ---------------------------------------------------------------- */

  /**
   * `alsoTo` names more servers that get the same file at the same time. Only
   * a file that goes in parts can have them; a small one is a single job.
   */
  upload(
    request: UploadRequest,
    {
      alsoTo = [],
      identity,
    }: { alsoTo?: readonly string[]; identity?: TransferIdentity } = {},
  ): string {
    const clientIds = [request.clientId, ...alsoTo];
    return this.add(
      { direction: "upload", ...request, clientIds },
      {
        clientId: request.clientId,
        clientIds,
        direction: "upload",
        fileName: request.file.name,
        parted: request.plan.kind === "parts",
        path: request.path,
        sizeBytes: request.file.size,
      },
      null,
      identity,
    );
  }

  /**
   * Call it straight from the click: a file above 128 MiB is written to disk
   * while it arrives, and the browser asks for the place only after a click.
   * Resolves to null when the person closed that dialog.
   */
  async download(
    request: DownloadRequest,
    identity?: TransferIdentity,
  ): Promise<string | null> {
    const { item, plan } = request;
    const name = downloadFileName(
      request.fileName || pathName(item.path),
      item.path,
    );
    let sink: DownloadSink | null = null;
    if (plan.kind === "parts") {
      sink = await this.openSink(plan.save, name);
      if (!sink) return null;
    }
    return this.add(
      { direction: "download", ...request },
      {
        clientId: request.clientId,
        clientIds: [request.clientId],
        direction: "download",
        fileName: item.is_dir ? `${name === "/" ? "root" : name}.tar` : name,
        parted: plan.kind === "parts",
        path: item.path,
        sizeBytes: item.is_dir ? null : item.size_bytes,
      },
      sink,
      identity,
    );
  }

  private async openSink(
    save: "browser" | "disk",
    fileName: string,
  ): Promise<DownloadSink | null> {
    if (save === "browser") return memorySink(fileName);
    try {
      return await diskSink(await chooseDiskFile(fileName));
    } catch (error) {
      if (isSaveCanceled(error)) return null;
      throw error;
    }
  }

  /** A rejected recovery can be corrected without losing any downloaded data.
   * Keep live tasks and the only copy of a partial download intact. */
  canRetrySettings(id: string): boolean {
    const previous = this.get(id);
    return (
      previous?.state === "failed" &&
      previous.parted &&
      (previous.direction === "upload" ||
        !previous.resumable ||
        this.tasks.get(id)?.partial?.nextOffset === 0)
    );
  }

  private add(
    request: Task["request"],
    about: Pick<
      LocalTransfer,
      | "clientId"
      | "clientIds"
      | "direction"
      | "fileName"
      | "parted"
      | "path"
      | "sizeBytes"
    >,
    sink: DownloadSink | null = null,
    identity?: TransferIdentity,
  ): string {
    const sessionId = identity?.sessionId ?? crypto.randomUUID();
    if (identity && this.canRetrySettings(sessionId)) this.remove(sessionId);
    if (this.get(sessionId)) {
      if (sink) void sink.abort();
      throw new Error(
        "This transfer is already in this browser. Use Continue on its row.",
      );
    }
    this.tasks.set(sessionId, {
      controller: new AbortController(),
      partial: sink ? { nextOffset: 0, sink } : null,
      request,
      resumeToken: identity?.resumeToken || randomToken(),
      samples: [],
      sessionId,
    });
    this.transfers = [
      {
        ...about,
        doneBytes: 0,
        error: null,
        failedOn: [],
        finishedAt: null,
        id: sessionId,
        jobId: null,
        note: null,
        resumable: false,
        speed: null,
        startedAt: Date.now(),
        state: "waiting",
        unownedOn: [],
      },
      ...this.transfers,
    ];
    this.notify();
    this.startWaiting();
    return sessionId;
  }

  /* Steering ---------------------------------------------------------------- */

  /** Ends after the part that is on its way. What has arrived is kept. */
  stop(id: string): void {
    const transfer = this.get(id);
    const task = this.tasks.get(id);
    if (!transfer || !task) return;
    if (transfer.state === "waiting") {
      this.finish(id, { state: "stopped" });
    } else if (transfer.state === "running" && transfer.parted) {
      task.controller.abort();
      this.update(id, { speed: null, state: "stopping" });
    }
  }

  /** The unlock has ended: nothing may be signed any more. */
  stopAll(): void {
    for (const { id } of this.transfers) this.stop(id);
  }

  /** Continues where it stopped, with the key of the current unlock. */
  resume(id: string, material: PrivilegeMaterial): void {
    const transfer = this.get(id);
    const task = this.tasks.get(id);
    if (!transfer?.resumable || !task) return;
    task.request.material = material;
    task.controller = new AbortController();
    task.samples = [];
    this.update(id, {
      error: null,
      failedOn: [],
      finishedAt: null,
      resumable: false,
      state: "waiting",
      unownedOn: [],
    });
    this.startWaiting();
  }

  /** Forgets what has arrived and begins again as a new transfer. */
  async startOver(
    id: string,
    material: PrivilegeMaterial,
  ): Promise<string | null> {
    const task = this.tasks.get(id);
    if (!task) return null;
    const { request } = task;
    const next =
      request.direction === "upload"
        ? this.upload(
            { ...request, material },
            { alsoTo: request.clientIds.slice(1) },
          )
        : await this.download({
            ...request,
            prefix: undefined,
            expectedSha256: undefined,
            material,
          });
    if (next) this.remove(id);
    return next;
  }

  /**
   * Gives an upload up and deletes the unfinished file on the server. The
   * agent keeps it otherwise, so that the upload could be continued.
   */
  async discardUpload(id: string, material: PrivilegeMaterial): Promise<void> {
    const task = this.tasks.get(id);
    if (!task || !this.api) return;
    const operation: JobOperation = {
      type: "file_transfer_abort",
      session_id: task.sessionId,
      resume_token_hash: await tokenHash(task.resumeToken),
    };
    const { api } = this;
    const clientIds =
      task.request.direction === "upload"
        ? task.request.clientIds
        : [task.request.clientId];
    let problem: unknown = null;
    let reached = 0;
    for (let next = 0; next < clientIds.length; next += SERVERS_AT_ONCE) {
      const answers = await Promise.allSettled(
        clientIds.slice(next, next + SERVERS_AT_ONCE).map((clientId) =>
          runServerJob(api, {
            clientId,
            confirmed: true,
            maxTimeoutSecs: PART_TIMEOUT_SECS,
            operation,
            privilegeMaterial: material,
          }),
        ),
      );
      for (const answer of answers) {
        if (answer.status === "fulfilled") reached += 1;
        else problem ??= answer.reason;
      }
    }
    // One server that is gone for good must not keep the upload in the list.
    if (reached === 0) throw problem;
    this.remove(id);
  }

  /** Takes a finished transfer off the list. */
  remove(id: string): void {
    const transfer = this.get(id);
    if (!transfer || isMoving(transfer)) return;
    const task = this.tasks.get(id);
    if (transfer.state !== "done") void task?.partial?.sink.abort();
    this.tasks.delete(id);
    this.transfers = this.transfers.filter((item) => item.id !== id);
    this.notify();
  }

  removeFinished(): void {
    for (const transfer of this.transfers) {
      if (transfer.state === "done" || transfer.state === "skipped") {
        this.remove(transfer.id);
      }
    }
  }

  /** Signed out: ends everything and forgets it. */
  dispose(): void {
    for (const task of this.tasks.values()) {
      task.controller.abort();
      void task.partial?.sink.abort();
    }
    this.tasks.clear();
    this.transfers = [];
    this.api = null;
    this.onFinished = null;
    this.notify();
  }

  /* Running ------------------------------------------------------------------ */

  private startWaiting(): void {
    let running = this.transfers.filter(
      (transfer) =>
        transfer.state === "running" || transfer.state === "stopping",
    ).length;
    // The list has the newest first; the oldest one has waited the longest.
    for (const transfer of [...this.transfers].reverse()) {
      if (running >= MAX_RUNNING) return;
      if (transfer.state !== "waiting") continue;
      running += 1;
      void this.run(transfer.id);
    }
  }

  private async run(id: string): Promise<void> {
    const task = this.tasks.get(id);
    const api = this.api;
    if (!task || !api) return;
    this.update(id, { state: "running" });
    try {
      const outcome = await runTransfer({
        api,
        fileName: this.get(id)?.fileName ?? "download",
        onJob: (jobId) => this.update(id, { jobId }),
        onProgress: (progress) => this.progress(id, task, progress),
        partial: task.partial,
        request: task.request,
        resumeToken: task.resumeToken,
        sessionId: task.sessionId,
        signal: task.controller.signal,
      });
      this.finish(id, {
        doneBytes: this.get(id)?.sizeBytes ?? 0,
        ...outcome,
      });
    } catch (error) {
      this.finish(
        id,
        error instanceof TransferStopped
          ? { state: "stopped" }
          : { error: describeTransferError(error), state: "failed" },
      );
    } finally {
      this.startWaiting();
    }
  }

  private progress(
    id: string,
    task: Task,
    progress: {
      jobId: string | null;
      nextOffset: number;
      sizeBytes: number;
      sourceSha256?: string;
    },
  ): void {
    if (progress.sourceSha256)
      task.request.expectedSha256 = progress.sourceSha256;
    task.samples = withSpeedSample(task.samples, {
      atMs: Date.now(),
      bytes: progress.nextOffset,
    });
    this.update(id, {
      doneBytes: progress.nextOffset,
      jobId: progress.jobId ?? this.get(id)?.jobId ?? null,
      sizeBytes: progress.sizeBytes,
      speed: currentSpeed(task.samples),
    });
  }

  private finish(
    id: string,
    change: Partial<LocalTransfer> & { state: TransferState },
  ): void {
    const unfinished = change.state === "stopped" || change.state === "failed";
    this.update(id, {
      finishedAt: Date.now(),
      resumable: unfinished && this.canContinue(id),
      speed: null,
      ...change,
    });
    const transfer = this.get(id);
    if (transfer) this.onFinished?.(transfer);
  }

  /**
   * A single job begins again from scratch, and a download that arrived in
   * full but did not match cannot get better by continuing.
   */
  private canContinue(id: string): boolean {
    const transfer = this.get(id);
    const partial = this.tasks.get(id)?.partial;
    if (!transfer?.parted) return false;
    return !(
      partial &&
      transfer.sizeBytes !== null &&
      transfer.sizeBytes > 0 &&
      partial.nextOffset >= transfer.sizeBytes
    );
  }

  private update(id: string, change: Partial<LocalTransfer>): void {
    if (!this.tasks.has(id)) return;
    this.transfers = this.transfers.map((transfer) =>
      transfer.id === id ? { ...transfer, ...change } : transfer,
    );
    this.notify();
  }

  private notify(): void {
    this.listeners.forEach((listener) => listener());
  }
}

/** Still on its way or waiting for its turn. */
export function isMoving(transfer: LocalTransfer): boolean {
  return ["running", "stopping", "waiting"].includes(transfer.state);
}

function randomToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function tokenHash(token: string): Promise<string> {
  return sha256Hex(new TextEncoder().encode(token));
}
