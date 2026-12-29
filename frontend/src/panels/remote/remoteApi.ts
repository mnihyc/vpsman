import { apiGet, apiPost } from "../../api";
import type { AuthSession } from "../../authSession";
import { sendPatiently, SHORT_PATIENCE_MS } from "../../patientRequest";
import type {
  TerminalReplayRecord,
  TerminalSessionRecord,
} from "../../typesTerminal";
import type {
  CreateJobRequest,
  CreateJobResponse,
  JobOutputListPageRecord,
  JobOutputRecord,
} from "../../types";

/** Requests that only the Remote tools make. */

/** One bad moment must not hide what a server has done already. */
function readPatiently<Answer>(
  path: string,
  session: AuthSession | null,
): Promise<Answer> {
  return sendPatiently(() => apiGet<Answer>(path, session), SHORT_PATIENCE_MS);
}

/**
 * The messages a job ended with, without whatever else it wrote: a download
 * can have 16 MiB of output next to a few hundred bytes of status.
 */
export async function loadStatusOutputs(
  session: AuthSession | null,
  jobId: string,
  clientId: string,
): Promise<JobOutputRecord[]> {
  const query = new URLSearchParams({
    client_id: clientId,
    include_data: "true",
    limit: "50",
    stream: "status",
  });
  const page = await readPatiently<JobOutputListPageRecord>(
    `/api/v1/jobs/${encodeURIComponent(jobId)}/outputs?${query}`,
    session,
  );
  return page.items.filter(
    (output) => output.client_id === clientId && output.stream === "status",
  );
}

/** The last message of every server of a job, for comparing them. */
export async function loadAllOutputs(
  session: AuthSession | null,
  jobId: string,
  stream: "status" | "stdout",
): Promise<JobOutputRecord[]> {
  const outputs: JobOutputRecord[] = [];
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({
      include_data: "true",
      limit: "200",
      stream,
    });
    if (cursor) query.set("cursor", cursor);
    const page: JobOutputListPageRecord = await readPatiently(
      `/api/v1/jobs/${encodeURIComponent(jobId)}/outputs?${query}`,
      session,
    );
    outputs.push(...page.items.filter((output) => output.stream === stream));
    cursor = page.has_more ? page.next_cursor : null;
  } while (cursor);
  return outputs;
}

/**
 * The file a job has read. The control plane puts it together from all parts
 * and refuses when size or SHA-256 are not what the agent reported. The output
 * list must not be used for that: it cuts every larger part to 32 KiB.
 */
export function readFilePath(jobId: string, clientId: string): string {
  return `/api/v1/jobs/${encodeURIComponent(jobId)}/outputs/${encodeURIComponent(clientId)}/file-download`;
}

/** Everything a job wrote to one stream, complete. */
export function outputStreamPath(
  jobId: string,
  clientId: string,
  stream: "stderr" | "stdout",
): string {
  return `/api/v1/jobs/${encodeURIComponent(jobId)}/outputs/${encodeURIComponent(clientId)}/download?stream=${stream}`;
}

/**
 * Starts a job without loading servers, jobs and history again, which other
 * jobs may have changed. A transfer is hundreds of small jobs and a folder a
 * few; that would cost more than the job itself.
 */
export function createQuietJob(
  session: AuthSession | null,
  request: CreateJobRequest,
): Promise<CreateJobResponse> {
  return apiPost<CreateJobResponse>("/api/v1/jobs", session, request);
}

/** Takes such a job back when nobody waits for it any more. */
export function cancelQuietly(
  session: AuthSession | null,
  jobId: string,
  reason: string,
): Promise<unknown> {
  return apiPost(`/api/v1/jobs/${encodeURIComponent(jobId)}/cancel`, session, {
    confirmed: true,
    reason,
  });
}

export async function loadTerminal(
  session: AuthSession | null,
  clientId: string,
  sessionId: string,
): Promise<TerminalSessionRecord | null> {
  const query = new URLSearchParams({
    client_id: clientId,
    limit: "1",
    session_id: sessionId,
  });
  const records = await apiGet<TerminalSessionRecord[]>(
    `/api/v1/terminal-sessions?${query}`,
    session,
  );
  return (
    records.find(
      (record) =>
        record.client_id === clientId && record.session_id === sessionId,
    ) ?? null
  );
}

/** Every terminal the control plane remembers of one server. */
export function loadServerTerminals(
  session: AuthSession | null,
  clientId: string,
): Promise<TerminalSessionRecord[]> {
  const query = new URLSearchParams({
    client_id: clientId,
    limit: String(SERVER_TERMINALS_LIMIT),
  });
  return apiGet<TerminalSessionRecord[]>(
    `/api/v1/terminal-sessions?${query}`,
    session,
  );
}

const SERVER_TERMINALS_LIMIT = 200;

/**
 * One page of kept output. `truncated` says that there is more: every key
 * that was echoed is a piece of its own, so even short sessions have many.
 */
export function loadTerminalOutput(
  session: AuthSession | null,
  clientId: string,
  sessionId: string,
  fromSeq: number,
): Promise<TerminalReplayRecord> {
  const query = new URLSearchParams({
    from_seq: String(fromSeq),
    include_data: "true",
    limit: String(OUTPUT_PAGE_PIECES),
    max_bytes: String(OUTPUT_PAGE_BYTES),
  });
  return apiGet<TerminalReplayRecord>(
    `/api/v1/terminal-sessions/${encodeURIComponent(clientId)}/${encodeURIComponent(sessionId)}/replay?${query}`,
    session,
  );
}

/** The most the API returns at once. */
const OUTPUT_PAGE_PIECES = 1_000;
const OUTPUT_PAGE_BYTES = 1024 * 1024;
