import { createHash, randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import type { RestoreEntry } from "../../src/backups/restoreHistory";
import type {
  BackupArtifactRecord,
  BackupRequestRecord,
  CreateJobRequest,
  CreateMigrationLinkRequest,
  CreateRestorePlanRequest,
  JobOperation,
  MigrationLinkRecord,
  RestorePlanRecord,
} from "../../src/types";
import type { FileTransferSessionRecord } from "../../src/typesFileTransfer";
import { installConsoleApiMock } from "./consoleLayoutFixtures";
import { installRemoteServers, type RemoteServers } from "./remoteServerMock";

/**
 * Stored backups and servers that can restore them. The file really travels
 * from the control plane over the browser to the server, and what a restore
 * reports is what it has done to the files there.
 */

type RestoreOperation = Extract<JobOperation, { type: "restore" }>;
type UndoOperation = Extract<JobOperation, { type: "restore_rollback" }>;
type Report = Record<string, unknown>;

type FinishedJob = {
  clientId: string;
  exitCode: number;
  message: string;
  report: Report | null;
  request: CreateJobRequest;
};

type Answer = { body: string; status: number; type: string };

export const BACKUP_ID = "a0000001-1111-4222-8333-444455556666";
const ARTIFACT_ID = "b0000001-1111-4222-8333-444455556666";
/** Not the server's own files, but what they were when the backup was made. */
const SAVED = {
  "/etc/hostname": "edge-sfo-01\n",
  "/etc/hosts": "127.0.0.1 localhost\n10.0.0.1 old-gateway\n",
};
const ARCHIVE = Buffer.from(JSON.stringify(SAVED).padEnd(90_000, " "));

const sha256 = (data: Buffer | string) =>
  createHash("sha256").update(data).digest("hex");

const now = () => new Date().toISOString();

/** A restore that has ended, for the list of recent ones. */
export const endedRestore = (entry: Partial<RestoreEntry>): RestoreEntry => ({
  backup_id: BACKUP_ID,
  client_id: "agent-sfo-01",
  created_at: now(),
  exit_code: 0,
  job_id: randomUUID(),
  kind: "restore",
  message: null,
  name: "edge-sfo-01",
  report: null,
  source_restore_job_id: null,
  status: "completed",
  ...entry,
});

/** A restore of edge-sfo-01's backup that was only written down. */
export const preparedRestore = (
  plan: Partial<RestorePlanRecord> & { target_client_id: string },
): RestorePlanRecord => ({
  actor_id: null,
  command_scope: `client:${plan.target_client_id}`,
  created_at: now(),
  destination_root: "/srv/rehearsal",
  id: randomUUID(),
  include_config: false,
  note: null,
  paths: Object.keys(SAVED),
  payload_hash: "0".repeat(64),
  source_backup_request_id: BACKUP_ID,
  source_client_id: "agent-sfo-01",
  status: "planned_metadata_only",
  ...plan,
});

class RestoreMock {
  /** Every restore and undo that was sent, in order. */
  readonly jobs: CreateJobRequest[] = [];
  readonly links: MigrationLinkRecord[] = [];
  readonly linkRequests: CreateMigrationLinkRequest[] = [];
  readonly plans: RestorePlanRecord[] = [];
  readonly planRequests: CreateRestorePlanRequest[] = [];
  /** The command after the next restore fails; its files are in place. */
  commandFails = false;
  /** Holds back the end of restore jobs while it is set. */
  waitFor: Promise<void> | null = null;
  /** The list of transfers cannot be read. */
  transfersFail = false;
  readonly receiptQueries: URLSearchParams[] = [];
  private readonly finished = new Map<string, FinishedJob>();
  readonly newer: RestoreEntry[] = [];
  readonly outputReads: URLSearchParams[] = [];
  reportsFail = false;
  readonly historyQueries: {
    client_ids?: string[];
    q: string;
    limit: number;
    offset: number;
  }[] = [];

  constructor(readonly servers: RemoteServers) {}

  async handle(
    method: string,
    address: string,
    body: string | null,
  ): Promise<Answer | null> {
    const { pathname } = new URL(address);
    if (pathname === `/api/v1/backups/${BACKUP_ID}/artifact`) {
      return {
        body: ARCHIVE.toString("base64"),
        status: 200,
        type: "application/x-tar",
      };
    }
    const undoPaths = pathname.match(
      /^\/api\/v1\/jobs\/([^/]+)\/targets\/([^/]+)\/restore-undos$/,
    );
    if (undoPaths) {
      const completed = [...this.finished.values()].flatMap((job) => {
        const op = job.request.operation;
        return op?.type === "restore_rollback" &&
          op.source_restore_job_id === undoPaths[1] &&
          job.clientId === undoPaths[2] &&
          job.exitCode === 0
          ? op.restored_files.map((file) => file.destination_path)
          : [];
      });
      return json({ completed, pending: [] });
    }
    if (pathname === "/api/v1/file-transfers") {
      const { searchParams } = new URL(address);
      this.receiptQueries.push(searchParams);
      return this.transfersFail
        ? json({ error: "x", message: "Transfer source failed" }, 503)
        : json(
            this.transfers().filter(
              (transfer) =>
                (!searchParams.has("client_id") ||
                  searchParams.get("client_id") === transfer.client_id) &&
                (!searchParams.has("session_id") ||
                  searchParams.get("session_id") === transfer.session_id) &&
                (!searchParams.has("upload_sha256_hex") ||
                  searchParams.get("upload_sha256_hex") ===
                    transfer.sha256_hex),
            ),
          );
    }
    if (pathname === "/api/v1/restore-plans") {
      return json(body ? this.savePlan(JSON.parse(body) as never) : this.plans);
    }
    if (pathname === "/api/v1/migration-links") {
      return json(body ? this.saveLink(JSON.parse(body) as never) : this.links);
    }
    if (pathname === "/api/v1/migration-runs" && body) {
      const { link, job } = JSON.parse(body) as {
        job: CreateJobRequest;
        link: CreateMigrationLinkRequest;
      };
      return json({
        migration_link: this.saveLink(link),
        restore_job: this.start(job),
      });
    }
    if (pathname === "/api/v1/jobs" && method === "POST" && body) {
      const request = JSON.parse(body) as CreateJobRequest;
      return request.operation?.type.startsWith("restore")
        ? json(this.start(request))
        : null;
    }
    if (pathname === "/api/v1/backups/restores/search" && body) {
      const query = JSON.parse(body);
      this.historyQueries.push(query);
      const { client_ids, q, limit, offset } = query;
      const exact = q.match(/^id = "([^"]+)"$/)?.[1];
      const retained: RestoreEntry[] = [...this.finished]
        .reverse()
        .map(([job_id, job]) => {
          const op = job.request.operation;
          const kind =
            op?.type === "restore_rollback"
              ? "undo"
              : op?.type === "restore" && op.dry_run
                ? "test"
                : "restore";
          const report = job.report;
          const count =
            kind === "undo"
              ? report?.rolled_back_count
              : kind === "test"
                ? report?.matched_count
                : report?.restored_count;
          return {
            job_id,
            client_id: job.clientId,
            name: job.clientId,
            created_at: now(),
            kind,
            status: job.exitCode === 0 ? "completed" : "failed",
            message: job.message,
            exit_code: job.exitCode,
            backup_id:
              op?.type === "restore" ? op.source_backup_request_id : null,
            source_restore_job_id:
              op?.type === "restore_rollback" ? op.source_restore_job_id : null,
            report:
              typeof count === "number"
                ? {
                    files: count,
                    failed: Number(report?.failed_count ?? 0),
                    command_failed: report?.status === "post_restore_failed",
                  }
                : null,
          };
        });
      const found = [...this.newer, ...retained].filter(
        (row) =>
          (!client_ids || client_ids.includes(row.client_id)) &&
          (exact
            ? exact === row.job_id
            : [
                row.name,
                row.job_id,
                row.backup_id,
                row.kind,
                row.status,
                row.message,
              ]
                .join(" ")
                .includes(q)),
      );
      return json({
        fields: [],
        total: found.length,
        rows: found.slice(offset, offset + limit),
      });
    }
    if (pathname === "/api/v1/jobs/search" && body?.includes("restore")) {
      const rows = [...this.finished].map(([id, job]) =>
        this.read(id, job, ""),
      );
      return json({ has_more: false, next_cursor: null, rows });
    }
    const match = /^\/api\/v1\/jobs\/([^/]+)(\/targets|\/outputs)?$/.exec(
      pathname,
    );
    const job = match && this.finished.get(match[1]);
    if (!match || !job || method !== "GET") return null;
    if (match[2] === "/outputs") {
      this.outputReads.push(new URL(address).searchParams);
      if (this.reportsFail)
        return json(
          {
            message: "Report storage is unavailable",
            error: "report_unavailable",
          },
          503,
        );
    }
    await this.waitFor;
    return json(this.read(match[1], job, match[2] ?? ""));
  }

  /* The control plane ---------------------------------------------------------- */

  /** Uploads become a record once they are finished, as in production. */
  private transfers(): FileTransferSessionRecord[] {
    const starts = new Map(
      this.servers.requests.flatMap(({ operation, target_client_ids }) =>
        operation?.type === "file_transfer_start"
          ? [[operation.session_id, { ...operation, target_client_ids }]]
          : [],
      ),
    );
    return this.servers.requests.flatMap(({ job_id, operation }) => {
      const start =
        operation?.type === "file_transfer_commit"
          ? starts.get(operation.session_id)
          : undefined;
      if (!start) return [];
      return [
        {
          chunk_size_bytes: start.chunk_size_bytes,
          client_id: start.target_client_ids[0],
          direction: "upload",
          handoff_available: false,
          handoff_download_path: null,
          handoff_evidence_status: "not_applicable",
          handoff_object_key: null,
          handoff_unavailable_reason: null,
          last_chunk_sha256_hex: null,
          last_chunk_size_bytes: null,
          last_command_type: "file_transfer_commit",
          last_event: "committed",
          last_job_id: job_id,
          last_seq: 0,
          observed_at: now(),
          path: start.path,
          progress_bytes: start.size_bytes,
          progress_ratio: 1,
          rate_limit_kbps: 0,
          resumed: false,
          session_id: start.session_id,
          sha256_hex: start.sha256_hex,
          size_bytes: start.size_bytes,
          status: "completed",
        } as FileTransferSessionRecord,
      ];
    });
  }

  private savePlan(request: CreateRestorePlanRequest): RestorePlanRecord {
    this.planRequests.push(request);
    const plan = preparedRestore({
      destination_root: request.destination_root,
      include_config: request.include_config,
      note: request.note ?? null,
      paths: request.paths,
      source_backup_request_id: request.source_backup_request_id,
      target_client_id: request.target_client_id,
    });
    this.plans.push(plan);
    return plan;
  }

  private saveLink(request: CreateMigrationLinkRequest): MigrationLinkRecord {
    this.linkRequests.push(request);
    const { id, ...plan } = this.plans.find(
      (item) => item.id === request.restore_plan_id,
    )!;
    const link = {
      ...plan,
      created_at: now(),
      id: randomUUID(),
      note: request.note ?? null,
      restore_plan_id: id,
      status: "linked_metadata_only",
    } as unknown as MigrationLinkRecord;
    this.links.push(link);
    return link;
  }

  /* The server ----------------------------------------------------------------- */

  private start(request: CreateJobRequest) {
    this.jobs.push(request);
    const [clientId] = request.target_client_ids;
    const base = { clientId, request };
    let job: FinishedJob;
    try {
      const report =
        request.operation?.type === "restore"
          ? this.restore(clientId, request.operation, request.job_id)
          : this.undo(clientId, request.operation as UndoOperation);
      const failed =
        report.status === "post_restore_failed" || report.status === "partial";
      job = {
        ...base,
        exitCode: failed ? 1 : 0,
        message: failed ? String(report.message) : "completed",
        report,
      };
    } catch (error) {
      const message = `command failed: ${(error as Error).message}`;
      job = { ...base, exitCode: 1, message, report: null };
    }
    this.finished.set(request.job_id, job);
    return {
      job_id: request.job_id,
      status: "running",
      target_count: 1,
      target_counts: {},
    };
  }

  private restore(
    clientId: string,
    operation: RestoreOperation,
    jobId: string,
  ): Report {
    const server = this.servers.server(clientId);
    const path = operation.archive_path ?? "";
    const archive = server.text(path);
    if (archive === null) {
      throw new Error(
        `failed to stat restore archive ${path}: No such file or directory (os error 2)`,
      );
    }
    if (sha256(archive) !== operation.archive_sha256_hex) {
      throw new Error("restore archive sha256 mismatch");
    }
    const files = Object.entries(JSON.parse(archive) as typeof SAVED).filter(
      ([path]) =>
        operation.paths.some(
          (item) => path === item || path.startsWith(item + "/"),
        ),
    );
    const report = {
      destination_root: operation.destination_root,
      dry_run: operation.dry_run,
      matched_count: files.length,
      type: "restore",
    };
    if (operation.dry_run) {
      return {
        ...report,
        restored_count: 0,
        rollback_available: false,
        status: "rehearsed",
      };
    }
    const restored = files.map(([path, content]) => {
      const destination = `${operation.destination_root ?? ""}${path}`;
      const before = server.text(destination);
      const rollback = before === null ? null : `${destination}.${jobId}.bak`;
      if (rollback && before !== null) server.file(rollback, before);
      server.file(destination, content);
      return {
        archive_path: path,
        destination_path: destination,
        rollback_path: rollback,
        sha256_hex: sha256(content),
        size_bytes: content.length,
      };
    });
    const failed = this.commandFails;
    this.commandFails = false;
    return {
      ...report,
      message: failed
        ? "restore post-hook failed after files were restored"
        : "restore completed",
      post_restore: failed
        ? {
            exit_code: 3,
            status: "failed",
            stderr_preview: "Unit my-app.service not found.\n",
            stdout_preview: "",
          }
        : { status: "not_configured" },
      restored_count: restored.length,
      restored_files: restored,
      rollback_available: true,
      status: failed ? "post_restore_failed" : "restored",
    };
  }

  /** Puts a file back only when it is still what the restore wrote. */
  private undo(clientId: string, operation: UndoOperation): Report {
    const server = this.servers.server(clientId);
    for (const file of operation.restored_files) {
      const current = server.text(file.destination_path);
      if (current === null || sha256(current) !== file.restored_sha256_hex) {
        throw new Error(file.destination_path + " changed since restore");
      }
    }
    let undone = 0;
    for (const file of operation.restored_files) {
      const before = file.rollback_path && server.text(file.rollback_path);
      if (before) server.file(file.destination_path, before);
      else server.nodes.delete(file.destination_path);
      undone += 1;
    }
    return {
      failed_count: 0,
      failures: [],
      rolled_back_count: undone,
      status: "completed",
      type: "restore_rollback",
    };
  }

  private read(id: string, job: FinishedJob, what: string): unknown {
    const status = job.exitCode === 0 ? "completed" : "failed";
    if (what === "/targets") {
      return [
        {
          client_id: job.clientId,
          completed_at: now(),
          exit_code: job.exitCode,
          job_id: id,
          message: job.message,
          started_at: now(),
          status,
        },
      ];
    }
    if (what === "/outputs") {
      return {
        has_more: false,
        items: [
          {
            client_id: job.clientId,
            created_at: now(),
            data_base64: Buffer.from(
              job.report ? JSON.stringify(job.report) : job.message,
            ).toString("base64"),
            done: true,
            exit_code: job.exitCode,
            job_id: id,
            seq: 0,
            storage: "inline",
            stream: "status",
          },
        ],
        limit: 1_000,
        next_cursor: null,
      };
    }
    return {
      command_type: job.request.command,
      completed_at: now(),
      created_at: now(),
      id,
      privileged: true,
      status,
      target_count: 1,
    };
  }
}

function json(value: unknown, status = 200): Answer {
  return {
    body: Buffer.from(JSON.stringify(value)).toString("base64"),
    status,
    type: "application/json",
  };
}

/** One stored backup of edge-sfo-01 with two files. */
export const savedBackup = {
  actor_id: null,
  artifact_id: ARTIFACT_ID,
  client_id: "agent-sfo-01",
  command_scope: "client:agent-sfo-01",
  created_at: "2026-06-02T09:00:00Z",
  follow_symlinks: false,
  id: BACKUP_ID,
  include_config: false,
  missing_path_policy: "skip",
  note: null,
  paths: Object.keys(SAVED),
  payload_hash: "a".repeat(64),
  source_job_id: "c0000001-1111-4222-8333-444455556666",
  source_schedule_id: null,
  status: "artifact_metadata_recorded",
} as BackupRequestRecord;

export const savedFile = {
  client_id: "agent-sfo-01",
  content_available: true,
  created_at: "2026-06-02T09:00:05Z",
  id: ARTIFACT_ID,
  object_key: `backups/agent-sfo-01/${BACKUP_ID}.tar`,
  sha256_hex: sha256(ARCHIVE),
  size_bytes: ARCHIVE.length,
  status: "active",
} as BackupArtifactRecord;

type MockOptions = Parameters<typeof installConsoleApiMock>[1];

/** The signed-in console with one stored backup and servers that restore it. */
export async function installRestoreMock(
  page: Page,
  options: MockOptions = {},
): Promise<RestoreMock> {
  await installConsoleApiMock(page, {
    backupArtifactsOverride: [savedFile],
    backupsOverride: [savedBackup],
    storedAuthSession: true,
    ...options,
  });
  const mock = new RestoreMock(await installRemoteServers(page));
  await page.exposeBinding(
    "__restoreMock",
    (_source, method: string, address: string, body: string | null) =>
      mock.handle(method, address, body),
  );
  await page.addInitScript(() => {
    const previous = window.fetch.bind(window);
    const { __restoreMock: ask } = window as unknown as {
      __restoreMock: (
        method: string,
        address: string,
        body: string | null,
      ) => Promise<Answer | null>;
    };
    window.fetch = async (input, init) => {
      const address = new URL(
        input instanceof Request ? input.url : String(input),
        window.location.href,
      );
      if (
        !/^\/api\/v1\/(backups\/restores\/search$|backups\/[^/]+\/artifact$|file-transfers$|jobs(\/|$)|migration-|restore-plans$)/.test(
          address.pathname,
        )
      ) {
        return previous(input, init);
      }
      const answer = await ask(
        (init?.method ?? "GET").toUpperCase(),
        address.href,
        typeof init?.body === "string" ? init.body : null,
      );
      if (!answer) return previous(input, init);
      return new Response(
        Uint8Array.from(atob(answer.body), (char) => char.charCodeAt(0)),
        { headers: { "Content-Type": answer.type }, status: answer.status },
      );
    };
  });
  return mock;
}
