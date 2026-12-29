import {
  parseLatestFileStatus,
  type FileBrowserEntry,
  type FileOperationStatus,
} from "../../../fileBrowser";
import { FILE_TRANSFER_CHUNK_BYTES } from "../../../fileTransfer";
import { DEFAULT_MAX_JOB_TIMEOUT_SECS } from "../../../jobMaxTimeout";
import type { PrivilegeMaterial } from "../../../privilege";
import {
  runBrowserResumableDownload,
  runBrowserResumableUpload,
  type PartialDownload,
} from "../../../resumableFileTransfer";
import type {
  CreateJobRequest,
  CreateJobResponse,
  JobHistoryRecord,
  JobOperation,
  JobOutputRecord,
  JobTargetRecord,
} from "../../../types";
import {
  changeOwner,
  downloadFile,
  downloadFolder,
  formatMode,
  uploadFile,
  wasSkipped,
  type UploadOptions,
} from "../files/fileActions";
import { pathName } from "../files/paths";
import { runServerJob } from "../serverJob";
import { PlainError } from "../text";
import { watchJob, type JobWatch } from "../waitingJobs";
import type { TransferPlan } from "./transferChoice";
import { describeTransferError } from "./transferErrors";

/** How one transfer runs, from its first job to its last. */

export type TransferApi = {
  cancelJob: (jobId: string, reason: string) => Promise<unknown>;
  createJob: (request: CreateJobRequest) => Promise<CreateJobResponse>;
  downloadOutputChunk: (
    jobId: string,
    clientId: string,
    seq: number,
  ) => Promise<Blob>;
  loadJob: (jobId: string) => Promise<JobHistoryRecord>;
  loadJobTargets: (jobId: string) => Promise<JobTargetRecord[]>;
  loadOutputs: (jobId: string) => Promise<JobOutputRecord[]>;
  loadStatusOutputs: (
    jobId: string,
    clientId: string,
  ) => Promise<JobOutputRecord[]>;
  /** Fetches the result of a job and saves it only if hash and size match. */
  saveResult: (result: {
    clientId: string;
    fileName: string;
    jobId: string;
    kind: "file" | "folder";
    sha256Hex: string;
    sizeBytes: number;
  }) => Promise<void>;
};

type TransferOptions = {
  chunkSizeBytes?: number;
  expectedSha256?: string | null;
};

export type UploadRequest = TransferOptions & {
  sharedOffset?: boolean;
  clientId: string;
  file: File;
  material: PrivilegeMaterial;
  options: UploadOptions & { rateLimitKbps: number };
  path: string;
  plan: Exclude<TransferPlan, { kind: "refused" }>;
};

export type DownloadRequest = TransferOptions & {
  fileName?: string;
  prefix?: File;
  clientId: string;
  item: Pick<FileBrowserEntry, "is_dir" | "is_symlink" | "path" | "size_bytes">;
  material: PrivilegeMaterial;
  plan: Exclude<TransferPlan, { kind: "refused" }>;
  rateLimitKbps: number;
};

export type TransferRequest =
  | ({ direction: "download" } & DownloadRequest)
  | ({ direction: "upload" } & UploadRequest & {
        /** All servers that get the file, `clientId` first. */
        clientIds: readonly string[];
      });

/** A server that did not get the file although others did, and why. */
export type FailedServer = { clientId: string; text: string };

export type TransferOutcome = {
  /** Set when only the server knows how much it was. */
  doneBytes?: number;
  failedOn?: FailedServer[];
  note?: string | null;
  sizeBytes?: number;
  state: "done" | "skipped";
};

export type TransferContext = {
  api: TransferApi;
  fileName: string;
  onJob: (jobId: string) => void;
  onProgress: (progress: {
    sourceSha256?:string;
    jobId: string | null;
    nextOffset: number;
    sizeBytes: number;
  }) => void;
  partial: PartialDownload | null;
  request: TransferRequest;
  resumeToken: string;
  sessionId: string;
  signal: AbortSignal;
};

export const PART_TIMEOUT_SECS = 300;

export function runTransfer(context: TransferContext): Promise<TransferOutcome> {
  const { request } = context;
  return request.direction === "upload"
    ? runUpload(context, request)
    : runDownload(context, request);
}

async function runUpload(
  context: TransferContext,
  request: Extract<TransferRequest, { direction: "upload" }>,
): Promise<TransferOutcome> {
  const { clientId, clientIds, file, material, options, path, plan } = request;
  if (plan.kind === "single") {
    const operation = await uploadFile(file, path, options);
    const { status } = await runSingle(context, clientId, operation);
    if (wasSkipped(status)) return { state: "skipped" };
    return {
      note:
        status?.ownership_status === "skipped"
          ? "The owner was not set, because this user or group does not exist on the server."
          : null,
      state: "done",
    };
  }
  const { api, onProgress, resumeToken, sessionId, signal } = context;
  const failed = new Map<string, string>();
  let skipped: string[] = [];
  const steps = watchSteps(context);
  await runBrowserResumableUpload({
    ...steps.callbacks,
    chunkSizeBytes: request.chunkSizeBytes ?? FILE_TRANSFER_CHUNK_BYTES,
    expectedSha256: request.expectedSha256,
    clientIds: [...clientIds],
    confirmed: true,
    createJob: api.createJob,
    existingPolicy: options.existingPolicy,
    sharedOffset: request.sharedOffset,
    file,
    loadJob: api.loadJob,
    loadOutputs: api.loadOutputs,
    maxTimeoutSecs: PART_TIMEOUT_SECS,
    modeText: formatMode(options.mode),
    onProgress: (progress) => {
      skipped = progress.skippedClientIds;
      if (skipped.length < clientIds.length) onProgress(progress);
    },
    onServersFailed:
      clientIds.length > 1 && !request.sharedOffset
        ? (reasons) =>
            reasons.forEach((reason, server) =>
              failed.set(server, describeTransferError(new Error(reason)).text),
            )
        : undefined,
    path,
    privilegeMaterial: material,
    rateLimitKbps: options.rateLimitKbps,
    resumeToken,
    sessionId,
    signal,
  }).finally(steps.end);
  const written = clientIds.filter(
    (server) => !skipped.includes(server) && !failed.has(server),
  );
  const outcome = {
    failedOn: [...failed].map(([server, text]) => ({ clientId: server, text })),
    note: keptText(skipped.length, clientIds.length),
  };
  if (written.length === 0) return { ...outcome, state: "skipped" };
  const ownerProblem = await setOwner(context, request, written);
  return { ...outcome, note: ownerProblem ?? outcome.note, state: "done" };
}

function keptText(skipped: number, servers: number): string | null {
  if (skipped === 0 || servers === 1) return null;
  return `${skipped} of ${servers} servers had such a file, which was left as it was.`;
}

/** A parted upload cannot set the owner, so it follows as a second step. */
async function setOwner(
  context: TransferContext,
  { options, path }: UploadRequest,
  clientIds: readonly string[],
): Promise<string | null> {
  if (!options.owner.trim() && !options.group.trim()) return null;
  const operation = changeOwner({
    group: options.group,
    owner: options.owner,
    path,
    recursive: false,
  });
  let problem: string | null = null;
  for (const clientId of clientIds) {
    try {
      await runSingle(context, clientId, operation);
    } catch (error) {
      problem ??= `The file is uploaded, but its owner could not be set${clientIds.length > 1 ? " everywhere" : ""}. ${describeTransferError(error).text}`;
    }
  }
  return problem;
}

async function runDownload(
  context: TransferContext,
  request: DownloadRequest,
): Promise<TransferOutcome> {
  const { api, onProgress, partial, resumeToken, sessionId, signal } = context;
  const { clientId, item, material, plan, rateLimitKbps } = request;
  if (plan.kind === "single") {
    const { jobId, status } = await runSingle(
      context,
      clientId,
      item.is_dir
        ? downloadFolder(item.path)
        : downloadFile(item.path, item.is_symlink),
    );
    if (!status?.sha256_hex || status.size_bytes === undefined) {
      throw new PlainError("The server did not report the size of the file.");
    }
    await api.saveResult({
      clientId,
      fileName: context.fileName,
      jobId,
      kind: item.is_dir ? "folder" : "file",
      sha256Hex: status.sha256_hex,
      sizeBytes: status.size_bytes,
    });
    return {
      doneBytes: status.size_bytes,
      sizeBytes: status.size_bytes,
      state: "done",
    };
  }
  const steps = watchSteps(context);
  await runBrowserResumableDownload({
    ...steps.callbacks,
    chunkSizeBytes: request.chunkSizeBytes ?? FILE_TRANSFER_CHUNK_BYTES,
    expectedSha256: request.expectedSha256,
    clientIds: [clientId],
    confirmed: true,
    createJob: api.createJob,
    downloadName: context.fileName,
    prefix: request.prefix,
    downloadOutputChunk: api.downloadOutputChunk,
    downloadSink: plan.save === "disk" ? "stream-to-file" : "browser-download",
    followSymlinks: item.is_symlink,
    loadJob: api.loadJob,
    loadOutputs: api.loadOutputs,
    maxTimeoutSecs: PART_TIMEOUT_SECS,
    onProgress: (progress) => {
      if (progress.event !== "ready") onProgress(progress);
    },
    partial: partial ?? undefined,
    path: item.path,
    privilegeMaterial: material,
    rateLimitKbps,
    resumeToken,
    sessionId,
    signal,
  }).finally(steps.end);
  return { state: "done" };
}

/** Every part is a job of its own, and any of them may have to wait. */
function watchSteps({ api, onJob }: TransferContext) {
  let step: { jobId: string; watch: JobWatch } | null = null;
  const end = () => {
    step?.watch.end();
    step = null;
  };
  return {
    callbacks: {
      cancelJob: (jobId: string) =>
        api.cancelJob(jobId, "transfer_step_given_up"),
      onStepPending: (jobId: string, clientIds: string[]) => {
        if (step?.jobId !== jobId) {
          end();
          step = { jobId, watch: watchJob(jobId) };
          onJob(jobId);
        }
        step.watch.notStarted(clientIds);
      },
    },
    end,
  };
}

/** One job on one server, and the message it ended with. */
async function runSingle(
  { api, onJob, request }: TransferContext,
  clientId: string,
  operation: JobOperation,
): Promise<{ jobId: string; status: FileOperationStatus | null }> {
  const { job } = await runServerJob(
    api,
    {
      clientId,
      confirmed: true,
      maxTimeoutSecs: DEFAULT_MAX_JOB_TIMEOUT_SECS,
      operation,
      privilegeMaterial: request.material,
    },
    { onStarted: (started) => onJob(started.job_id) },
  );
  return {
    jobId: job.job_id,
    status: parseLatestFileStatus(
      await api.loadStatusOutputs(job.job_id, clientId),
      operation.type,
    ),
  };
}
