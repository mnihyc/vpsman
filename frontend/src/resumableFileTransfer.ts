import {
  browserSavesToDisk,
  chooseDiskFile,
  diskSink,
  joinChunks,
  memorySink,
  type DownloadSink,
} from "./downloadSink";
import {
  base64ToBytes,
  bytesToBase64,
  parseFileMode,
  readFileSlice,
  sha256FileHex,
  sha256Hex,
  FILE_TRANSFER_CHUNK_BYTES,
} from "./fileTransfer";
import { selectorNote } from "./runRequest";
import { automaticJobTimeout } from "./jobMaxTimeout";
import { JOB_TERMINAL_STATUSES } from "./generated/protocolContracts";
import { LONG_PATIENCE_MS, sendPatiently } from "./patientRequest";
import { buildPrivilegeForJobOperation, type PrivilegeMaterial } from "./privilege";
import { selectorExpressionForClientIds } from "./searchExpression";
import type { CreateJobRequest, CreateJobResponse, FileExistingPolicy, FileTransferOwnership, JobHistoryRecord, JobOutputRecord, JobOperation } from "./types";

const TRANSFER_EVIDENCE_OUTAGE_LIMIT_MS = 30_000;
/**
 * With the lowest speed limit a part takes about five seconds. A server that
 * needs a minute more than the others is not slow but does something else.
 */
const LEAVE_BEHIND_AFTER_MS = 60_000;

export const MAX_BROWSER_RESUMABLE_DOWNLOAD_BYTES = 128 * 1024 * 1024;
export const MAX_RESUMABLE_FILE_PUSH_BYTES = 1024 * 1024 * 1024;
export const MAX_RESUMABLE_FILE_DOWNLOAD_BYTES = 1024 * 1024 * 1024;
export const MAX_BROWSER_RESUMABLE_UPLOAD_BYTES = MAX_RESUMABLE_FILE_PUSH_BYTES;
export const MAX_BROWSER_STREAMING_RESUMABLE_DOWNLOAD_BYTES = MAX_RESUMABLE_FILE_DOWNLOAD_BYTES;
export const MAX_FILE_TRANSFER_RATE_LIMIT_KBPS = 1_000_000;

export type BrowserDownloadSinkMode = "browser-download" | "stream-to-file";

/** Stopped on request, between two parts. Everything sent so far is kept. */
export class TransferStopped extends Error {
  constructor() {
    super("Stopped. It can be continued.");
    this.name = "TransferStopped";
  }
}

export type ResumableUploadProgress = {
  sourceSha256?: string;
  event: "ready" | "started" | "chunk" | "committed";
  jobId: string | null;
  /** Servers that kept the file they already had. */
  skippedClientIds: string[];
  /** Committed without the missing account when explicitly allowed. */
  skippedOwnershipIds?: string[];
  nextOffset: number;
  targetOffsets: Record<string, number>;
  sizeBytes: number;
  sessionId: string;
  resumeToken: string;
};

export type ResumableUploadRequest = {
  clientIds: string[];
  confirmed: boolean;
  createJob: (request: CreateJobRequest) => Promise<CreateJobResponse>;
  file: File | null;
  loadJob: (jobId: string) => Promise<JobHistoryRecord>;
  loadOutputs: (jobId: string) => Promise<JobOutputRecord[]>;
  modeText: string;
  existingPolicy?: FileExistingPolicy;
  ownership?: FileTransferOwnership;
  /** Require matching positions on every active server before sending more. */
  sharedOffset?: boolean;
  expectedSha256?: string | null;
  path: string;
  privilegeMaterial: PrivilegeMaterial;
  rateLimitKbps: number;
  chunkSizeBytes: number;
  resumeToken?: string;
  sessionId?: string;
  /** Stops the transfer after the part that is on its way. */
  signal?: AbortSignal;
  maxTimeoutSecs: number;
  /** Takes a step back that a server has not started or does not finish. */
  cancelJob?: (jobId: string) => Promise<unknown>;
  onJobAccepted?: (job: CreateJobResponse) => void;
  /** Told after every look at a step who has not confirmed it yet. */
  onStepPending?: (jobId: string, clientIds: string[]) => void;
  onProgress: (progress: ResumableUploadProgress) => void;
  /**
   * Told which servers could not take part any more, and why. The others go
   * on without them. Not given: one such server ends the transfer.
   */
  onServersFailed?: (reasons: ReadonlyMap<string, string>) => void;
};

export type ResumableDownloadProgress = {
  sourceSha256?: string;
  event: "ready" | "started" | "chunk" | "downloaded";
  downloadSink: BrowserDownloadSinkMode;
  jobId: string | null;
  nextOffset: number;
  sizeBytes: number;
  sessionId: string;
  resumeToken: string;
};

export type ResumableDownloadRequest = {
  clientIds: string[];
  confirmed: boolean;
  createJob: (request: CreateJobRequest) => Promise<CreateJobResponse>;
  downloadName: string;
  /** An existing local prefix can be supplied again after a reload. */
  prefix?: File;
  expectedSha256?: string | null;
  downloadSink?: BrowserDownloadSinkMode;
  downloadOutputChunk: (jobId: string, clientId: string, seq: number) => Promise<Blob>;
  followSymlinks: boolean;
  loadJob: (jobId: string) => Promise<JobHistoryRecord>;
  loadOutputs: (jobId: string) => Promise<JobOutputRecord[]>;
  path: string;
  privilegeMaterial: PrivilegeMaterial;
  rateLimitKbps: number;
  chunkSizeBytes: number;
  /**
   * What has arrived so far. Kept by the caller across a stop or an outage, and
   * passed again with the same session to continue there: the agent refuses
   * when the file has changed in between.
   */
  partial?: PartialDownload;
  resumeToken?: string;
  sessionId?: string;
  /** Stops the transfer after the part that is on its way. */
  signal?: AbortSignal;
  maxTimeoutSecs: number;
  /** Takes a step back that a server has not started or does not finish. */
  cancelJob?: (jobId: string) => Promise<unknown>;
  onJobAccepted?: (job: CreateJobResponse) => void;
  /** Told after every look at a step who has not confirmed it yet. */
  onStepPending?: (jobId: string, clientIds: string[]) => void;
  onProgress: (progress: ResumableDownloadProgress) => void;
};

export type PartialDownload = { nextOffset: number; sink: DownloadSink };

type TransferStatusPayload = {
  type: string;
  session_id: string;
  next_offset: number;
  size_bytes?: number | null;
  extra?: Record<string, unknown>;
};

type TransferClientStatus = {
  clientId: string;
  payload: TransferStatusPayload;
};

// A File is an immutable snapshot. The recovery form can reject a wrong
// source without closing, then hand the very same File to the queue without
// a second pass over a potentially gigabyte-sized upload. Never key by name.
const verifiedSources = new WeakMap<File, string>();

export async function uploadSourceHash(file: File, expected?: string | null): Promise<string> {
  const digest = verifiedSources.get(file) ?? await sha256FileHex(file);
  if (expected && digest !== expected.toLowerCase()) {
    throw new Error("Choose the original file. Its SHA-256 differs from the recorded upload.");
  }
  verifiedSources.set(file, digest);
  return digest;
}

export async function runBrowserResumableUpload(request: ResumableUploadRequest): Promise<CreateJobResponse> {
  if (!request.confirmed) {
    throw new Error("Resumable upload requires confirmation");
  }
  if (!request.file) {
    throw new Error("Resumable upload source is required");
  }
  const remotePath = normalizeTransferAbsolutePath(request.path, "Resumable upload path");
  if (request.file.size > MAX_RESUMABLE_FILE_PUSH_BYTES) {
    throw new Error(`Resumable upload exceeds ${MAX_RESUMABLE_FILE_PUSH_BYTES} bytes`);
  }
  const chunkSizeBytes = clampInteger(request.chunkSizeBytes, 1, FILE_TRANSFER_CHUNK_BYTES);
  const rateLimitKbps = clampInteger(request.rateLimitKbps, 0, MAX_FILE_TRANSFER_RATE_LIMIT_KBPS);
  const existingPolicy = request.existingPolicy ?? "skip";
  const sessionId = request.sessionId?.trim() || crypto.randomUUID();
  const resumeToken = request.resumeToken?.trim() || randomHex(32);
  const mode = parseFileMode(request.modeText);
  const sha256HexValue = await uploadSourceHash(request.file, request.expectedSha256);
  const resumeTokenHash = await sha256Hex(new TextEncoder().encode(resumeToken));
  const sizeBytes = request.file.size;
  const initialTargetOffsets = Object.fromEntries(request.clientIds.map((clientId) => [clientId, 0]));
  const submitStep = firstAcceptedTransferStep(request);
  let skippedClientIds: string[] = [];

  request.onProgress({
    event: "ready",
    sourceSha256: sha256HexValue,
    jobId: null,
    skippedClientIds,
    nextOffset: 0,
    resumeToken,
    sessionId,
    sizeBytes,
    targetOffsets: initialTargetOffsets,
  });
  const start = await submitStep("file_transfer_start", {
    type: "file_transfer_start",
    session_id: sessionId,
    path: remotePath,
    mode,
    size_bytes: sizeBytes,
    sha256_hex: sha256HexValue,
    chunk_size_bytes: chunkSizeBytes,
    rate_limit_kbps: rateLimitKbps,
    existing_policy: existingPolicy,
    ...(request.ownership && { ownership: request.ownership }),
    resume_token_hash: resumeTokenHash,
  });
  const startStatuses = await waitForServers(
    request,
    start.job_id,
    sessionId,
    "file_transfer_start",
    start.target_count,
    request.clientIds,
  );
  // Without `onServersFailed` this is everybody, or the step has thrown.
  const startedClientIds = startStatuses.map((status) => status.clientId);
  if (request.sharedOffset) {
    const active = startStatuses.filter(status => !transferStatusSkipped(status.payload));
    if (active.length > 1) uniformNextOffset(active, sizeBytes);
  }
  let targetOffsets = targetOffsetsFromStatuses(startStatuses, sizeBytes);
  let activeClientIds = activeClientIdsFromStatuses(startStatuses);
  skippedClientIds = startedClientIds.filter((clientId) => !activeClientIds.includes(clientId));
  if (activeClientIds.length === 0) {
    ensureAllTargetsAtOffset(targetOffsets, sizeBytes, "upload start");
    request.onProgress({
      event: "committed",
      jobId: start.job_id,
      skippedClientIds,
      nextOffset: sizeBytes,
      resumeToken,
      sessionId,
      sizeBytes,
      targetOffsets,
    });
    return start;
  }

  request.onProgress({
    event: "started",
    jobId: start.job_id,
    skippedClientIds,
    nextOffset: minimumTargetOffset(targetOffsets),
    resumeToken,
    sessionId,
    sizeBytes,
    targetOffsets,
  });

  const leaveOut = (clientId: string) => {
    delete targetOffsets[clientId];
    activeClientIds = activeClientIds.filter((id) => id !== clientId);
  };
  while (minimumTargetOffset(targetOffsets) < sizeBytes) {
    for (const [offset, targetClientIds] of targetsGroupedByOffset(targetOffsets, sizeBytes)) {
      const chunk = await readUploadChunk(request.file, offset, chunkSizeBytes);
      const operation: JobOperation = {
        type: "file_transfer_chunk",
        session_id: sessionId,
        offset,
        chunk: {
          offset,
          size_bytes: chunk.length,
          sha256_hex: await sha256Hex(chunk),
          data_base64: bytesToBase64(chunk),
        },
        resume_token_hash: resumeTokenHash,
      };
      const chunkJob = await submitStep("file_transfer_chunk", operation, targetClientIds);
      const chunkStatuses = await waitForServers(
        request,
        chunkJob.job_id,
        sessionId,
        "file_transfer_chunk_ack",
        chunkJob.target_count,
        targetClientIds,
      );
      if (request.sharedOffset) uniformNextOffset(chunkStatuses, sizeBytes);
      const chunkTargetOffsets = targetOffsetsFromStatuses(chunkStatuses, sizeBytes);
      for (const clientId of targetClientIds) {
        const acknowledgedOffset = chunkTargetOffsets[clientId];
        if (acknowledgedOffset === undefined) {
          leaveOut(clientId);
          continue;
        }
        if (acknowledgedOffset <= offset) {
          throw new Error(`Resumable upload made no progress for ${clientId} at offset ${offset}`);
        }
        targetOffsets[clientId] = acknowledgedOffset;
      }
      request.onProgress({
        event: "chunk",
        jobId: chunkJob.job_id,
        skippedClientIds,
        nextOffset: minimumTargetOffset(targetOffsets),
        resumeToken,
        sessionId,
        sizeBytes,
        targetOffsets: { ...targetOffsets },
      });
    }
  }

  const commit = await submitStep("file_transfer_commit", {
    type: "file_transfer_commit",
    session_id: sessionId,
    ...(request.ownership && { ownership: request.ownership }),
    resume_token_hash: resumeTokenHash,
  }, activeClientIds);
  const commitStatuses = await waitForServers(
    request,
    commit.job_id,
    sessionId,
    "file_transfer_commit",
    commit.target_count,
    activeClientIds,
  );
  const committedOffsets = targetOffsetsFromStatuses(commitStatuses, sizeBytes);
  activeClientIds
    .filter((clientId) => committedOffsets[clientId] === undefined)
    .forEach(leaveOut);
  targetOffsets = { ...targetOffsets, ...committedOffsets };
  ensureAllTargetsAtOffset(targetOffsets, sizeBytes, "upload commit");
  request.onProgress({
    event: "committed",
    jobId: commit.job_id,
    skippedClientIds,
    skippedOwnershipIds: commitStatuses
      .filter(({ payload }) => payload.extra?.ownership_status === "skipped")
      .map(({ clientId }) => clientId),
    nextOffset: sizeBytes,
    resumeToken,
    sessionId,
    sizeBytes,
    targetOffsets,
  });
  return commit;
}

async function readUploadChunk(file: File, offset: number, chunkSizeBytes: number): Promise<Uint8Array> {
  return readFileSlice(file, offset, Math.min(offset + chunkSizeBytes, file.size));
}

export async function runBrowserResumableDownload(request: ResumableDownloadRequest): Promise<CreateJobResponse> {
  if (!request.confirmed) {
    throw new Error("Resumable download requires confirmation");
  }
  const remotePath = normalizeTransferAbsolutePath(request.path, "Resumable download path");
  if (request.clientIds.length !== 1) {
    throw new Error(`Resumable download requires exactly one resolved target; got ${request.clientIds.length}`);
  }
  const chunkSizeBytes = clampInteger(request.chunkSizeBytes, 1, FILE_TRANSFER_CHUNK_BYTES);
  const rateLimitKbps = clampInteger(request.rateLimitKbps, 0, MAX_FILE_TRANSFER_RATE_LIMIT_KBPS);
  const sessionId = request.sessionId?.trim() || crypto.randomUUID();
  const resumeToken = request.resumeToken?.trim() || randomHex(32);
  const resumeTokenHash = await sha256Hex(new TextEncoder().encode(resumeToken));
  const clientId = request.clientIds[0];
  const downloadSinkMode = request.downloadSink ?? "browser-download";
  const submitStep = firstAcceptedTransferStep(request);

  request.onProgress({ event: "ready", downloadSink: downloadSinkMode, jobId: null, nextOffset: 0, resumeToken, sessionId, sizeBytes: 0 });
  const start = await submitStep("file_transfer_download_start", {
    type: "file_transfer_download_start",
    session_id: sessionId,
    path: remotePath,
    chunk_size_bytes: chunkSizeBytes,
    rate_limit_kbps: rateLimitKbps,
    follow_symlinks: request.followSymlinks,
    resume_token_hash: resumeTokenHash,
  });
  const startStatuses = await waitForTransferStatus(request, start.job_id, sessionId, "file_transfer_download_start", start.target_count);
  const sizeBytes = startStatuses[0].payload.size_bytes ?? null;
  if (sizeBytes == null) {
    throw new Error("Resumable download start did not report size");
  }
  if (downloadSinkMode === "browser-download" && sizeBytes > MAX_BROWSER_RESUMABLE_DOWNLOAD_BYTES) {
    throw new Error(
      `Browser download mode is capped at ${MAX_BROWSER_RESUMABLE_DOWNLOAD_BYTES} bytes; select stream-to-file for larger downloads`,
    );
  }
  if (downloadSinkMode === "stream-to-file" && sizeBytes > MAX_BROWSER_STREAMING_RESUMABLE_DOWNLOAD_BYTES) {
    throw new Error(`Stream-to-file download exceeds ${MAX_BROWSER_STREAMING_RESUMABLE_DOWNLOAD_BYTES} bytes`);
  }
  const fileSha256Hex = statusStringExtra(startStatuses[0].payload, "sha256_hex");
  if (request.expectedSha256 && fileSha256Hex !== request.expectedSha256.toLowerCase()) {
    throw new Error("The file changed since the original download.");
  }
  const partial = request.partial;
  const sink =
    partial?.sink ??
    (await openDownloadSink(downloadSinkMode, downloadFileName(request.downloadName, remotePath), sizeBytes));
  // The agent always reports 0 here; only the caller knows what has arrived.
  let nextOffset = partial?.nextOffset ?? uniformNextOffset(startStatuses, sizeBytes);
  if (nextOffset > sizeBytes) {
    throw new Error(`Resumable download continues at ${nextOffset}, beyond the ${sizeBytes} bytes of the file`);
  }
  request.onProgress({
    event: "started",
    sourceSha256: fileSha256Hex,
    downloadSink: downloadSinkMode,
    jobId: start.job_id,
    nextOffset,
    resumeToken,
    sessionId,
    sizeBytes,
  });

  try {
    // Never trust the server's progress counter as evidence of local data.
    // Feed the prefix through the same sink, including whole-file verification.
    const prefix = request.prefix;
    if (prefix) {
      if (prefix.size > sizeBytes) throw new Error("The partial file is larger than the original.");
      while (nextOffset < prefix.size) {
        if (request.signal?.aborted) throw new TransferStopped();
        const end = Math.min(nextOffset + FILE_TRANSFER_CHUNK_BYTES, prefix.size);
        await sink.append(await readFileSlice(prefix, nextOffset, end));
        nextOffset = end;
        if (partial) partial.nextOffset = end;
      }
    }
    while (nextOffset < sizeBytes) {
      const chunkJob = await submitStep("file_transfer_download_chunk", {
        type: "file_transfer_download_chunk",
        session_id: sessionId,
        offset: nextOffset,
        max_bytes: chunkSizeBytes,
        resume_token_hash: resumeTokenHash,
      });
      const chunkStatuses = await waitForTransferStatus(request, chunkJob.job_id, sessionId, "file_transfer_download_chunk", 1);
      const status = chunkStatuses[0];
      if (status.clientId !== clientId) {
        throw new Error(`Resumable download returned ${status.clientId}, expected ${clientId}`);
      }
      const acknowledgedOffset = uniformNextOffset(chunkStatuses, sizeBytes);
      if (acknowledgedOffset <= nextOffset) {
        throw new Error(`Resumable download made no progress at offset ${nextOffset}`);
      }
      const expectedLength = acknowledgedOffset - nextOffset;
      const chunk = await loadDownloadChunkBytes(request, chunkJob.job_id, clientId, expectedLength);
      const expectedChunkHash = statusStringExtra(status.payload, "chunk_sha256_hex");
      const actualChunkHash = await sha256Hex(chunk);
      if (actualChunkHash !== expectedChunkHash) {
        throw new Error(`Resumable download chunk hash mismatch at offset ${nextOffset}`);
      }
      await sink.append(chunk);
      nextOffset = acknowledgedOffset;
      if (partial) partial.nextOffset = nextOffset;
      request.onProgress({
        event: "chunk",
        downloadSink: downloadSinkMode,
        jobId: chunkJob.job_id,
        nextOffset,
        resumeToken,
        sessionId,
        sizeBytes,
      });
    }
  } catch (error) {
    // A caller that keeps the parts decides itself whether to continue.
    if (!partial) await sink.abort(error);
    throw error;
  }
  try {
    await sink.complete(fileSha256Hex, sizeBytes);
  } catch (error) {
    await sink.abort(error);
    throw error;
  }

  request.onProgress({
    event: "downloaded",
    downloadSink: downloadSinkMode,
    jobId: start.job_id,
    nextOffset: sizeBytes,
    resumeToken,
    sessionId,
    sizeBytes,
  });
  return start;
}

async function submitTransferStep(
  request: ResumableUploadRequest | ResumableDownloadRequest,
  command: string,
  operation: JobOperation,
  targetClientIds: string[] = request.clientIds,
): Promise<CreateJobResponse> {
  const selectorExpression = selectorNote(
    selectorExpressionForClientIds(targetClientIds),
    targetClientIds.map((id) => ({ id })),
  );
  const maxTimeoutSecs = automaticJobTimeout(request.maxTimeoutSecs);
  const jobId = crypto.randomUUID();
  return sendPatiently(async () => {
    if (request.signal?.aborted) throw new TransferStopped();
    const built = await buildPrivilegeForJobOperation({
      clientIds: targetClientIds,
      commandType: command,
      operation,
      privilegeMaterial: request.privilegeMaterial,
      selectorExpression,
      maxTimeoutSecs,
    });
    return request.createJob({
      argv: [],
      selector_expression: selectorExpression,
      target_client_ids: targetClientIds,
      destructive: false,
      confirmed: request.confirmed,
      command,
      job_id: jobId,
      operation,
      max_timeout_secs: maxTimeoutSecs,
      force_unprivileged: false,
      privileged: true,
      privilege_assertion: built.privilegeAssertion,
    });
  }, LONG_PATIENCE_MS);
}

function firstAcceptedTransferStep(
  request: ResumableUploadRequest | ResumableDownloadRequest,
): (
  command: string,
  operation: JobOperation,
  targetClientIds?: string[],
) => Promise<CreateJobResponse> {
  let acceptanceReported = false;
  return async (command, operation, targetClientIds) => {
    if (request.signal?.aborted) throw new TransferStopped();
    const job = await submitTransferStep(
      request,
      command,
      operation,
      targetClientIds,
    );
    if (!acceptanceReported) {
      acceptanceReported = true;
      request.onJobAccepted?.(job);
    }
    return job;
  };
}

/** Some servers did not confirm a step. Those that did are listed. */
class TransferStepIncomplete extends Error {
  constructor(
    message: string,
    readonly confirmed: TransferClientStatus[],
    readonly reasons: ReadonlyMap<string, string>,
  ) {
    super(message);
    this.name = "TransferStepIncomplete";
  }
}

/** Waits for a step, and goes on with whoever confirmed it when allowed to. */
async function waitForServers(
  request: ResumableUploadRequest,
  jobId: string,
  sessionId: string,
  expectedType: string,
  expectedTargets: number,
  clientIds: string[],
): Promise<TransferClientStatus[]> {
  try {
    return await waitForTransferStatus(
      request,
      jobId,
      sessionId,
      expectedType,
      expectedTargets,
      clientIds,
    );
  } catch (error) {
    if (
      !(error instanceof TransferStepIncomplete) ||
      error.confirmed.length === 0 ||
      !request.onServersFailed
    ) {
      throw error;
    }
    request.onServersFailed(error.reasons);
    return error.confirmed;
  }
}

async function waitForTransferStatus(
  request: ResumableUploadRequest | ResumableDownloadRequest,
  jobId: string,
  sessionId: string,
  expectedType: string,
  expectedTargets: number,
  expectedClientIds?: string[],
): Promise<TransferClientStatus[]> {
  const statuses = new Map<string, TransferClientStatus>();
  const failureReasons = new Map<string, string>();
  const expectedClientSet = expectedClientIds ? new Set(expectedClientIds) : null;
  const expectedStatusCount = expectedClientIds?.length ?? expectedTargets;
  const startedAt = Date.now();
  let lastOutputReadAt = startedAt;
  let lastJobReadAt = startedAt;
  let outputReadError: string | null = null;
  let jobReadError: string | null = null;
  let endSeen = false;
  let answers = 0;
  let lastAnswerAt = startedAt;
  for (;;) {
    let outputs: JobOutputRecord[] | null = null;
    try {
      outputs = await request.loadOutputs(jobId);
      lastOutputReadAt = Date.now();
      outputReadError = null;
    } catch (error) {
      outputReadError =
        error instanceof Error
          ? error.message
          : "the browser returned no output-read failure detail";
    }
    if (outputs !== null) {
      for (const output of outputs) {
        try {
          const payload = parseTransferStatus(output, sessionId, expectedType);
          if (payload && (!expectedClientSet || expectedClientSet.has(output.client_id))) {
            statuses.set(output.client_id, { clientId: output.client_id, payload });
          }
        } catch (error) {
          failureReasons.set(
            output.client_id,
            error instanceof Error ? error.message : "agent returned unusable transfer status",
          );
        }
      }
    }
    let job: JobHistoryRecord | null = null;
    try {
      job = await request.loadJob(jobId);
      lastJobReadAt = Date.now();
      jobReadError = null;
    } catch (error) {
      jobReadError =
        error instanceof Error
          ? error.message
          : "the browser returned no job-read failure detail";
    }
    if (job && isTerminalJobStatus(job.status)) {
      // The answers were read just before the end of the job was seen. One may
      // have arrived in between, so nothing is called missing without another
      // look.
      if (!endSeen && statuses.size !== expectedStatusCount) {
        endSeen = true;
        continue;
      }
      const unconfirmed = new Map(
        (expectedClientIds ?? [...failureReasons.keys()])
          .filter((clientId) => !statuses.has(clientId))
          .map((clientId) => [
            clientId,
            failureReasons.get(clientId) ?? "The server did not answer in time.",
          ]),
      );
      if (job.status !== "completed") {
        const reasons = [...failureReasons.entries()]
          .map(([clientId, reason]) => `${clientId}: ${reason}`)
          .join("; ");
        throw new TransferStepIncomplete(
          `${expectedType} job ${jobId} ended ${job.status}${reasons ? `; ${reasons}` : "; inspect job targets and retained status output for the agent reason"}`,
          [...statuses.values()],
          unconfirmed,
        );
      }
      if (statuses.size !== expectedStatusCount) {
        const missing = expectedClientIds?.filter((clientId) => !statuses.has(clientId)) ?? [];
        const missingText = missing.length > 0 ? `; missing ${missing.join(", ")}` : "";
        const outputErrorText = outputReadError
          ? `; output evidence read failed: ${outputReadError}`
          : "";
        throw new TransferStepIncomplete(
          `${expectedType} job returned ${statuses.size} of ${expectedStatusCount} ACKs${missingText}${outputErrorText}`,
          [...statuses.values()],
          unconfirmed,
        );
      }
      return [...statuses.values()];
    }
    request.onStepPending?.(
      jobId,
      (expectedClientIds ?? request.clientIds).filter((clientId) => !statuses.has(clientId)),
    );
    if (request.signal?.aborted && job?.status === "queued" && request.cancelJob) {
      // No server has begun, so there is nothing to wait for before stopping.
      await request.cancelJob(jobId);
      throw new TransferStopped();
    }
    const now = Date.now();
    if (statuses.size > answers) {
      answers = statuses.size;
      lastAnswerAt = now;
    } else if (
      answers > 0 &&
      now - lastAnswerAt >= LEAVE_BEHIND_AFTER_MS &&
      "onServersFailed" in request &&
      request.onServersFailed
    ) {
      // One server that is busy with something else must not hold up the rest.
      lastAnswerAt = now;
      await request.cancelJob?.(jobId).catch(() => undefined);
    }
    if (now - lastOutputReadAt >= TRANSFER_EVIDENCE_OUTAGE_LIMIT_MS) {
      throw new Error(
        `${expectedType} output evidence for job ${jobId} was unavailable for 30 seconds: ${outputReadError ?? "no response detail"}. The agent job may still be running; inspect Jobs before retrying to avoid a duplicate transfer.`,
      );
    }
    if (now - lastJobReadAt >= TRANSFER_EVIDENCE_OUTAGE_LIMIT_MS) {
      throw new Error(
        `${expectedType} status for job ${jobId} was unavailable for 30 seconds: ${jobReadError ?? "no response detail"}. The agent job may still be running; inspect Jobs before retrying to avoid a duplicate transfer.`,
      );
    }
    const elapsedMs = now - startedAt;
    const pollIntervalMs =
      outputReadError || jobReadError || elapsedMs >= 30_000 ? 1_000 : 250;
    await sleep(pollIntervalMs);
  }
}

function parseTransferStatus(output: JobOutputRecord, sessionId: string, expectedType: string): TransferStatusPayload | null {
  if (output.stream !== "status") {
    return null;
  }
  const text = atob(output.data_base64);
  let value: Partial<TransferStatusPayload> & Record<string, unknown>;
  try {
    value = JSON.parse(text) as Partial<TransferStatusPayload> &
      Record<string, unknown>;
  } catch {
    const reason = text.trim();
    throw new Error(reason || "agent returned an empty transfer status");
  }
  if (value.session_id && value.session_id !== sessionId) {
    return null;
  }
  if (value.type !== expectedType) {
    const reason = [
      value.error,
      value.message,
      value.reason,
      value.status_reason,
    ].find((candidate): candidate is string =>
      typeof candidate === "string" && candidate.trim().length > 0,
    );
    if (reason) {
      throw new Error(reason.trim());
    }
    return null;
  }
  if (value.session_id !== sessionId) {
    return null;
  }
  const nextOffset = value.next_offset;
  if (typeof nextOffset !== "number" || !Number.isFinite(nextOffset)) {
    throw new Error("Transfer status missing next offset");
  }
  return {
    type: value.type,
    session_id: value.session_id,
    next_offset: nextOffset,
    size_bytes: value.size_bytes,
    extra: value.extra as Record<string, unknown> | undefined,
  };
}

function uniformNextOffset(statuses: TransferClientStatus[], sizeBytes: number): number {
  if (statuses.length === 0) {
    throw new Error("Transfer step returned no ACKs");
  }
  const nextOffset = statuses[0].payload.next_offset;
  if (nextOffset < 0 || nextOffset > sizeBytes) {
    throw new Error(`Transfer ACK offset ${nextOffset} exceeds ${sizeBytes}`);
  }
  for (const status of statuses) {
    if (status.payload.next_offset !== nextOffset) {
      throw new Error(`Transfer targets diverged at ${status.clientId}`);
    }
    if (status.payload.size_bytes != null && status.payload.size_bytes !== sizeBytes) {
      throw new Error(`Transfer target ${status.clientId} reported mismatched size`);
    }
  }
  return nextOffset;
}

function targetOffsetsFromStatuses(statuses: TransferClientStatus[], sizeBytes: number): Record<string, number> {
  const targetOffsets: Record<string, number> = {};
  for (const status of statuses) {
    const nextOffset = status.payload.next_offset;
    if (nextOffset < 0 || nextOffset > sizeBytes) {
      throw new Error(`Transfer target ${status.clientId} ACK offset ${nextOffset} exceeds ${sizeBytes}`);
    }
    if (status.payload.size_bytes != null && status.payload.size_bytes !== sizeBytes) {
      throw new Error(`Transfer target ${status.clientId} reported mismatched size`);
    }
    targetOffsets[status.clientId] = nextOffset;
  }
  return targetOffsets;
}

function activeClientIdsFromStatuses(statuses: TransferClientStatus[]): string[] {
  return statuses.filter((status) => !transferStatusSkipped(status.payload)).map((status) => status.clientId);
}

function transferStatusSkipped(status: TransferStatusPayload): boolean {
  return status.extra?.skipped === true;
}

function ensureAllTargetsAtOffset(targetOffsets: Record<string, number>, expectedOffset: number, label: string) {
  const mismatches = Object.entries(targetOffsets).filter(([, offset]) => offset !== expectedOffset);
  if (mismatches.length > 0) {
    const details = mismatches.map(([clientId, offset]) => `${clientId}:${offset}`).join(", ");
    throw new Error(`${label} expected all targets at ${expectedOffset}; got ${details}`);
  }
}

function minimumTargetOffset(targetOffsets: Record<string, number>): number {
  const offsets = Object.values(targetOffsets);
  if (offsets.length === 0) {
    throw new Error("Transfer has no target offsets");
  }
  return Math.min(...offsets);
}

function targetsGroupedByOffset(targetOffsets: Record<string, number>, sizeBytes: number): Array<[number, string[]]> {
  const groups = new Map<number, string[]>();
  for (const [clientId, offset] of Object.entries(targetOffsets)) {
    if (offset >= sizeBytes) {
      continue;
    }
    const group = groups.get(offset);
    if (group) {
      group.push(clientId);
    } else {
      groups.set(offset, [clientId]);
    }
  }
  return [...groups.entries()].sort(([leftOffset], [rightOffset]) => leftOffset - rightOffset);
}

function clampInteger(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.trunc(Math.min(Math.max(value, min), max));
}

function normalizeTransferAbsolutePath(path: string, label: string): string {
  const trimmed = path.trim();
  if (!trimmed.startsWith("/")) {
    throw new Error(`${label} must be absolute`);
  }
  const parts: string[] = [];
  for (const part of trimmed.split("/")) {
    if (!part) {
      continue;
    }
    if (part === "." || part === "..") {
      throw new Error(`${label} must not contain . or .. segments`);
    }
    parts.push(part);
  }
  return `/${parts.join("/")}`;
}

function isTerminalJobStatus(status: string): boolean {
  return (JOB_TERMINAL_STATUSES as readonly string[]).includes(status);
}

function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function loadDownloadChunkBytes(
  request: ResumableDownloadRequest,
  jobId: string,
  clientId: string,
  expectedLength: number,
): Promise<Uint8Array> {
  const outputs = (await request.loadOutputs(jobId))
    .filter((output) => output.client_id === clientId && output.stream === "stdout")
    .sort((left, right) => left.seq - right.seq);
  if (outputs.length === 0) {
    throw new Error(`Resumable download chunk job ${jobId} returned no stdout`);
  }
  const chunks: Uint8Array[] = [];
  for (const output of outputs) {
    if (output.storage === "object_store") {
      const blob = await request.downloadOutputChunk(jobId, clientId, output.seq);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (output.artifact_sha256_hex && (await sha256Hex(bytes)) !== output.artifact_sha256_hex) {
        throw new Error(`Resumable download artifact hash mismatch for output ${output.seq}`);
      }
      if (output.artifact_size_bytes != null && bytes.length !== output.artifact_size_bytes) {
        throw new Error(`Resumable download artifact size mismatch for output ${output.seq}`);
      }
      chunks.push(bytes);
    } else if (output.storage === "artifact_deleted") {
      throw new Error(`Resumable download artifact was deleted for output ${output.seq}`);
    } else {
      chunks.push(base64ToBytes(output.data_base64));
    }
  }
  const bytes = joinChunks(chunks, expectedLength);
  if (bytes.length !== expectedLength) {
    throw new Error(`Resumable download chunk length mismatch: got ${bytes.length}, expected ${expectedLength}`);
  }
  return bytes;
}

async function openDownloadSink(mode: BrowserDownloadSinkMode, fileName: string, sizeBytes: number): Promise<DownloadSink> {
  if (mode === "stream-to-file") {
    if (browserSavesToDisk()) {
      return diskSink(await chooseDiskFile(fileName));
    }
    if (sizeBytes > MAX_BROWSER_RESUMABLE_DOWNLOAD_BYTES) {
      throw new Error("Stream-to-file download requires a browser with showSaveFilePicker support");
    }
  }
  return memorySink(fileName);
}

function statusStringExtra(payload: TransferStatusPayload, key: string): string {
  const value = payload.extra?.[key];
  if (typeof value !== "string" || !/^[0-9a-fA-F]{64}$/.test(value)) {
    throw new Error(`Transfer status missing ${key}`);
  }
  return value.toLowerCase();
}

/** A name every file system accepts. */
export function downloadFileName(input: string, remotePath: string): string {
  const parts = remotePath.split("/").filter(Boolean);
  const name = input.trim() || parts[parts.length - 1] || "vpsman-download.bin";
  return name.replace(/[\\/\u0000-\u001f\u007f]+/g, "_").slice(0, 160) || "vpsman-download.bin";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, ms));
}
