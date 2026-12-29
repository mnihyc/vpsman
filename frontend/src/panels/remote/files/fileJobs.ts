import type { AuthSession } from "../../../authSession";
import {
  parseFileListStatus,
  parseFileReadTextStatus,
  parseLatestFileStatus,
  type FileListStatus,
  type FileOperationStatus,
  type FileReadTextStatus,
} from "../../../fileBrowser";
import { sha256Hex } from "../../../fileTransfer";
import { DEFAULT_MAX_JOB_TIMEOUT_SECS } from "../../../jobMaxTimeout";
import type { PrivilegeMaterial } from "../../../privilege";
import type { JobOperation } from "../../../types";
import { createQuietJob, loadStatusOutputs } from "../remoteApi";
import { runServerJob, type ServerJobApi } from "../serverJob";
import { PlainError } from "../text";

/**
 * A folder, a file's details or a small text come back at once or not at all.
 * Changes and downloads may take as long as the control plane allows.
 */
const QUICK_READ_SECS = 60;

/** Everything needed to work on the files of one server. */
export type FileJobs = {
  clientId: string;
  dashboard: Pick<ServerJobApi, "loadJobTargets"> & {
    apiToken: AuthSession | null;
    downloadFileDownloadForClient: (
      jobId: string,
      clientId: string,
    ) => Promise<Blob>;
  };
  material: PrivilegeMaterial;
  signal?: AbortSignal;
};

async function run(jobs: FileJobs, operation: JobOperation) {
  const quick = ["file_list_dir", "file_read_text", "file_stat"].includes(
    operation.type,
  );
  const { apiToken, loadJobTargets } = jobs.dashboard;
  const { job } = await runServerJob(
    {
      // Opening one folder can take several jobs, and no list shows files.
      createJob: (request) => createQuietJob(apiToken, request),
      loadJobTargets,
    },
    {
      clientId: jobs.clientId,
      confirmed: true,
      maxTimeoutSecs: quick ? QUICK_READ_SECS : DEFAULT_MAX_JOB_TIMEOUT_SECS,
      operation,
      privilegeMaterial: jobs.material,
    },
    {
      signal: jobs.signal,
      // The control plane notices a lost answer only a while after its limit.
      waitLimitMs: quick ? QUICK_READ_SECS * 1_000 : undefined,
    },
  );
  const outputs = await loadStatusOutputs(
    apiToken,
    job.job_id,
    jobs.clientId,
  );
  return { jobId: job.job_id, outputs };
}

export async function readFolderPage(
  jobs: FileJobs,
  operation: JobOperation,
): Promise<FileListStatus> {
  const { outputs } = await run(jobs, operation);
  const status = parseFileListStatus(outputs);
  if (!status) throw new PlainError("The server answered without a list of files.");
  return status;
}

export async function readText(
  jobs: FileJobs,
  operation: JobOperation,
): Promise<FileReadTextStatus> {
  const { outputs } = await run(jobs, operation);
  const status = parseFileReadTextStatus(outputs);
  if (!status) throw new PlainError("The server answered without the file.");
  return status;
}

/** Changes something, or asks for details. Null when there are none. */
export async function runFileOperation(
  jobs: FileJobs,
  operation: JobOperation,
): Promise<FileOperationStatus | null> {
  const { outputs } = await run(jobs, operation);
  return parseLatestFileStatus(outputs, operation.type);
}

/** A whole file, checked against the size and hash the agent has reported. */
export async function readBytes(
  jobs: FileJobs,
  operation: JobOperation,
): Promise<{ bytes: Uint8Array; sha256Hex: string }> {
  const { jobId, outputs } = await run(jobs, operation);
  const status = parseLatestFileStatus(outputs, operation.type);
  if (!status?.sha256_hex || status.size_bytes === undefined) {
    throw new PlainError("The server answered without the size of the file.");
  }
  const blob = await jobs.dashboard.downloadFileDownloadForClient(
    jobId,
    jobs.clientId,
  );
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (
    bytes.length !== status.size_bytes ||
    (await sha256Hex(bytes)) !== status.sha256_hex.toLowerCase()
  ) {
    throw new PlainError("The file did not arrive complete. Try again.");
  }
  return { bytes, sha256Hex: status.sha256_hex.toLowerCase() };
}
