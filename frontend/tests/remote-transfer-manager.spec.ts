import { expect, test } from "@playwright/test";
import { bytesToBase64, sha256Hex } from "../src/fileTransfer";
import { readRecoverySettings } from "../src/panels/remote/transfers/recoverySettings";
import type { UploadOptions } from "../src/panels/remote/files/fileActions";
import {
  TransferManager,
  type LocalTransfer,
} from "../src/panels/remote/transfers/transferManager";
import type { TransferApi } from "../src/panels/remote/transfers/transferRun";
import type {
  CreateJobRequest,
  CreateJobResponse,
  JobHistoryRecord,
  JobOutputRecord,
  JobTargetRecord,
} from "../src/types";

const material = { superKeyHex: "22".repeat(32) };
const PART = 64 * 1024;
const options: UploadOptions & { rateLimitKbps: number } = {
  existingPolicy: "skip",
  group: "",
  mode: 0o644,
  owner: "",
  ownershipPolicy: "fail",
  rateLimitKbps: 0,
};

function content(size: number): Uint8Array {
  return Uint8Array.from({ length: size }, (_, index) => (index * 31) % 251);
}

/** A server that keeps files and transfers the way the agent does. */
class FakeServer {
  readonly files = new Map<string, Uint8Array>();
  readonly requests: CreateJobRequest[] = [];
  readonly saved: Array<Record<string, unknown>> = [];
  /** Runs before a job is carried out; may throw to refuse the request. */
  before: (request: CreateJobRequest) => void | Promise<void> = () => undefined;
  failWith: ((request: CreateJobRequest) => string | null) | null = null;
  private readonly outputs = new Map<string, JobOutputRecord[]>();
  private readonly failures = new Map<string, string>();
  private readonly uploads = new Map<string, { path: string; parts: Uint8Array[]; size: number; token: string }>();
  private readonly downloads = new Map<string, { path: string; token: string }>();

  constructor(private readonly clientId = "edge-1") {}

  readonly api: TransferApi = {
    cancelJob: async () => undefined,
    createJob: (request) => this.createJob(request),
    downloadOutputChunk: async () => {
      throw new Error("parts are small enough to arrive inline here");
    },
    loadJob: async (jobId) =>
      ({ status: this.failures.has(jobId) ? "failed" : "completed" }) as JobHistoryRecord,
    loadJobTargets: async (jobId) =>
      [
        {
          client_id: this.clientId,
          exit_code: null,
          job_id: jobId,
          message: this.failures.get(jobId) ?? null,
          status: this.failures.has(jobId) ? "failed" : "completed",
        },
      ] as JobTargetRecord[],
    loadOutputs: async (jobId) => this.outputs.get(jobId) ?? [],
    loadStatusOutputs: async (jobId) =>
      (this.outputs.get(jobId) ?? []).filter((output) => output.stream === "status"),
    saveResult: async (result) => {
      this.saved.push(result);
    },
  };

  types(): string[] {
    return this.requests.map((request) => request.command);
  }

  private async createJob(request: CreateJobRequest): Promise<CreateJobResponse> {
    await this.before(request);
    this.requests.push(request);
    const jobId = request.job_id;
    const failure = this.failWith?.(request) ?? null;
    if (failure) {
      this.failures.set(jobId, failure);
      this.outputs.set(jobId, [this.output(jobId, 0, "status", new TextEncoder().encode(failure))]);
    } else {
      this.outputs.set(jobId, await this.execute(request, jobId));
    }
    return {
      job_id: jobId,
      status: "completed",
      target_count: 1,
    } as CreateJobResponse;
  }

  private output(jobId: string, seq: number, stream: string, data: Uint8Array): JobOutputRecord {
    return {
      client_id: this.clientId,
      created_at: "",
      data_base64: bytesToBase64(data),
      done: stream === "status",
      exit_code: null,
      job_id: jobId,
      seq,
      stream,
    };
  }

  private async execute(request: CreateJobRequest, jobId: string): Promise<JobOutputRecord[]> {
    const operation = request.operation!;
    const status = (value: Record<string, unknown>) =>
      this.output(jobId, 9, "status", new TextEncoder().encode(JSON.stringify(value)));
    const transfer = (type: string, session: string, next: number, size: number, extra = {}) =>
      status({ extra, next_offset: next, session_id: session, size_bytes: size, type });
    switch (operation.type) {
      case "file_push":
        if (this.files.has(operation.path) && operation.existing_policy === "skip") {
          return [status({ path: operation.path, reason: "destination_exists", status: "skipped", type: "file_push" })];
        }
        this.files.set(operation.path, new Uint8Array(Buffer.from(operation.data_base64, "base64")));
        return [status({ path: operation.path, status: "created", type: "file_push" })];
      case "file_transfer_start": {
        const known = this.uploads.get(operation.session_id);
        if (known) {
          expect(operation.resume_token_hash).toBe(known.token);
          const next = known.parts.reduce((sum, part) => sum + part.length, 0);
          return [transfer("file_transfer_start", operation.session_id, next, operation.size_bytes, { resumed: true })];
        }
        if (this.files.has(operation.path) && operation.existing_policy === "skip") {
          return [transfer("file_transfer_start", operation.session_id, operation.size_bytes, operation.size_bytes, { skipped: true })];
        }
        this.uploads.set(operation.session_id, {
          parts: [],
          path: operation.path,
          size: operation.size_bytes,
          token: operation.resume_token_hash,
        });
        return [transfer("file_transfer_start", operation.session_id, 0, operation.size_bytes)];
      }
      case "file_transfer_chunk": {
        const upload = this.uploads.get(operation.session_id)!;
        const next = upload.parts.reduce((sum, part) => sum + part.length, 0);
        expect(operation.offset).toBe(next);
        const bytes = new Uint8Array(Buffer.from(operation.chunk.data_base64, "base64"));
        upload.parts.push(bytes);
        return [transfer("file_transfer_chunk_ack", operation.session_id, next + bytes.length, upload.size)];
      }
      case "file_transfer_commit": {
        const upload = this.uploads.get(operation.session_id)!;
        this.files.set(upload.path, new Uint8Array(Buffer.concat(upload.parts)));
        this.uploads.delete(operation.session_id);
        return [transfer("file_transfer_commit", operation.session_id, upload.size, upload.size, {
          ownership_status: operation.ownership?.owner === "absent" ? "skipped" : "applied",
        })];
      }
      case "file_transfer_abort":
        this.uploads.delete(operation.session_id);
        return [status({ session_id: operation.session_id, status: "aborted", type: "file_transfer_abort" })];
      case "file_transfer_download_start": {
        const file = this.files.get(operation.path)!;
        const known = this.downloads.get(operation.session_id);
        if (known) expect(operation.resume_token_hash).toBe(known.token);
        this.downloads.set(operation.session_id, { path: operation.path, token: operation.resume_token_hash });
        return [
          transfer("file_transfer_download_start", operation.session_id, 0, file.length, {
            sha256_hex: await sha256Hex(file),
          }),
        ];
      }
      case "file_transfer_download_chunk": {
        const file = this.files.get(this.downloads.get(operation.session_id)!.path)!;
        const part = file.slice(operation.offset, operation.offset + operation.max_bytes);
        return [
          this.output(jobId, 1, "stdout", part),
          transfer("file_transfer_download_chunk", operation.session_id, operation.offset + part.length, file.length, {
            chunk_sha256_hex: await sha256Hex(part),
          }),
        ];
      }
      case "file_download":
      case "file_archive_tar": {
        const file = this.files.get(operation.path)!;
        return [
          status({
            filename: "x",
            path: operation.path,
            sha256_hex: await sha256Hex(file),
            size_bytes: file.length,
            type: operation.type,
          }),
        ];
      }
      case "file_chown":
        return [status({ path: operation.path, status: "changed", type: "file_chown" })];
      default:
        throw new Error(`unexpected ${operation.type}`);
    }
  }
}

/** Several servers behind one control plane; a job may go to all of them. */
function fleet(clientIds: string[]) {
  const servers = new Map(clientIds.map((id) => [id, new FakeServer(id)]));
  const targets = new Map<string, FakeServer[]>();
  const requests: CreateJobRequest[] = [];
  const all = async <Item>(jobId: string, read: (server: FakeServer) => Promise<Item[]>) =>
    (await Promise.all(targets.get(jobId)!.map(read))).flat();
  const api: TransferApi = {
    cancelJob: async () => undefined,
    createJob: async (request) => {
      requests.push(request);
      const chosen = request.target_client_ids!.map((id) => servers.get(id)!);
      targets.set(request.job_id, chosen);
      for (const server of chosen) await server.api.createJob(request);
      return {
        job_id: request.job_id,
        status: "completed",
        target_count: chosen.length,
      } as CreateJobResponse;
    },
    downloadOutputChunk: async () => {
      throw new Error("nothing is downloaded here");
    },
    loadJob: async (jobId) => {
      const states = await all(jobId, async (server) => [
        (await server.api.loadJob(jobId)).status,
      ]);
      return {
        status: states.every((state) => state === "completed")
          ? "completed"
          : states.includes("completed")
            ? "partial_success"
            : "failed",
      } as JobHistoryRecord;
    },
    loadJobTargets: (jobId) => all(jobId, (server) => server.api.loadJobTargets(jobId)),
    loadOutputs: (jobId) => all(jobId, (server) => server.api.loadOutputs(jobId)),
    loadStatusOutputs: async (jobId, clientId) =>
      servers.get(clientId)!.api.loadStatusOutputs(jobId, clientId),
    saveResult: async () => undefined,
  };
  return { api, requests, servers };
}

function setup() {
  const server = new FakeServer();
  const manager = new TransferManager();
  const finished: LocalTransfer[] = [];
  manager.connect(server.api, (transfer) => finished.push(transfer));
  const until = async (id: string, ...states: string[]) => {
    await expect
      .poll(() => manager.get(id)?.state, { intervals: [5], timeout: 5_000 })
      .toMatch(new RegExp(`^(${states.join("|")})$`));
    return manager.get(id)!;
  };
  const upload = (
    file: File,
    path: string,
    extra: Partial<typeof options> = {},
    kind: "parts" | "single" = "single",
  ) =>
    manager.upload({
      clientId: "edge-1",
      file,
      material,
      options: { ...options, ...extra },
      path,
      plan: kind === "single" ? { kind } : { kind, save: "browser" },
    });
  return { finished, manager, server, until, upload };
}

test("a small upload is one job, and a taken name is reported as not uploaded", async () => {
  const { finished, server, until, upload } = setup();
  const file = new File(["hello"], "motd");
  const first = await until(upload(file, "/etc/motd"), "done");
  expect(first).toMatchObject({ doneBytes: 5, note: null, parted: false });
  expect(server.types()).toEqual(["file_push"]);

  const second = await until(upload(new File(["other"], "motd"), "/etc/motd"), "skipped");
  expect(second.state).toBe("skipped");
  expect(Buffer.from(server.files.get("/etc/motd")!).toString()).toBe("hello");
  expect(finished.map((transfer) => transfer.state)).toEqual(["done", "skipped"]);
});

test("a large upload can be stopped and goes on where it stopped", async () => {
  const { manager, server, until, upload } = setup();
  const bytes = content(PART * 4 + 100);
  let id = "";
  server.before = (request) => {
    // Stop while the second part is on its way: that part still counts.
    if (server.types().filter((type) => type === "file_transfer_chunk").length === 1 &&
        request.command === "file_transfer_chunk") {
      manager.stop(id);
    }
  };
  id = upload(new File([bytes], "image.raw"), "/srv/image.raw", {}, "parts");
  const stopped = await until(id, "stopped");
  expect(stopped).toMatchObject({ doneBytes: PART * 2, resumable: true, sizeBytes: bytes.length });
  expect(server.files.has("/srv/image.raw")).toBe(false);

  server.before = () => undefined;
  manager.resume(id, material);
  await until(id, "done");
  expect(Buffer.compare(server.files.get("/srv/image.raw")!, bytes)).toBe(0);
  // Two starts, but every part was sent exactly once.
  expect(server.types()).toEqual([
    "file_transfer_start",
    "file_transfer_chunk",
    "file_transfer_chunk",
    "file_transfer_start",
    "file_transfer_chunk",
    "file_transfer_chunk",
    "file_transfer_chunk",
    "file_transfer_commit",
  ]);
  const sessions = new Set(
    server.requests.map((request) => (request.operation as { session_id: string }).session_id),
  );
  expect([...sessions]).toEqual([id]);
});

test("a failed part can be continued, and says what went wrong", async () => {
  const { manager, server, until, upload } = setup();
  const bytes = content(PART * 2);
  let full = true;
  server.failWith = (request) =>
    full && request.command === "file_transfer_chunk" && server.types().length === 3
      ? "command failed: failed to write part: No space left on device (os error 28)"
      : null;
  const id = upload(new File([bytes], "a.bin"), "/srv/a.bin", {}, "parts");
  const failed = await until(id, "failed");
  expect(failed.error?.text).toBe("There is no space left on the server.");
  expect(failed.error?.detail).toContain("os error 28");
  expect(failed.resumable).toBe(true);
  full = false;
  manager.resume(id, material);
  await until(id, "done");
  expect(server.files.get("/srv/a.bin")).toHaveLength(bytes.length);
});

test("an upload that is given up is deleted on the server too", async () => {
  const { manager, server, until, upload } = setup();
  let id = "";
  server.before = (request) => {
    if (request.command === "file_transfer_chunk") manager.stop(id);
  };
  id = upload(new File([content(PART * 3)], "a.bin"), "/srv/a.bin", {}, "parts");
  await until(id, "stopped");
  await manager.discardUpload(id, material);
  const abort = server.requests[server.requests.length - 1];
  const start = server.requests[0].operation as { resume_token_hash: string };
  expect(abort).toMatchObject({
    confirmed: true,
    operation: { resume_token_hash: start.resume_token_hash, session_id: id, type: "file_transfer_abort" },
    privileged: true,
  });
  expect(manager.getSnapshot()).toEqual([]);
});

test("multipart uploads commit the reviewed owner and respect missing accounts", async () => {
  const { server, until, upload } = setup();
  const file = new File([content(PART + 1)], "a");
  const owned = await until(upload(file, "/srv/a", { owner: "www-data" }, "parts"), "done");
  expect(owned.note).toBeNull();
  const ownership = { owner: "www-data", policy: "fail" };
  expect(server.requests[0].operation).toMatchObject({
    type: "file_transfer_start", path: "/srv/a", ownership,
  });
  expect(server.requests[server.requests.length - 1].operation).toMatchObject({
    type: "file_transfer_commit", ownership,
  });
  expect(server.types()).not.toContain("file_chown");

  const before = server.requests.length;
  server.failWith = (request) =>
    request.command === "file_transfer_start" ? "command failed: missing owner/group" : null;
  await until(upload(file, "/srv/b", { owner: "absent" }, "parts"), "failed");
  expect(server.types().slice(before)).toEqual(["file_transfer_start"]);
  expect(server.files.has("/srv/b")).toBe(false);

  server.failWith = () => null;
  const kept = await until(upload(file, "/srv/b", { owner: "absent", ownershipPolicy: "ignore" }, "parts"), "done");
  expect(kept.note).toContain("Uploaded without changing ownership");
  expect(server.requests[server.requests.length - 1].operation).toMatchObject({
    type: "file_transfer_commit", ownership: { owner: "absent", policy: "ignore" },
  });
});

test("a download waits for the selected server even when another server answers", async () => {
  const { manager, server, until } = setup();
  const bytes = content(PART + 1);
  server.files.set("/srv/dump.sql", bytes);
  const load = server.api.loadOutputs;
  server.api.loadOutputs = async (id) =>
    (await load(id)).map((row) => ({ ...row, client_id: "Edge-1" }));
  const id = await manager.download({
    clientId: "edge-1",
    item: { is_dir: false, is_symlink: false, path: "/srv/dump.sql", size_bytes: bytes.length },
    material,
    plan: { kind: "parts", save: "browser" },
    rateLimitKbps: 0,
  });
  const result = await until(id!, "failed");
  expect(result.error?.text).toContain("edge-1 did not confirm");
  expect(result.error?.detail).toContain("missing edge-1");
  expect(server.types()).toEqual(["file_transfer_download_start"]);
});

test("a large download keeps what has arrived across a stop", async () => {
  const saved: Array<{ name: string; bytes: number }> = [];
  const page = globalThis as Record<string, unknown>;
  const createObjectURL = URL.createObjectURL;
  let size = 0;
  URL.createObjectURL = ((blob: Blob) => {
    size = blob.size;
    return "blob:test";
  }) as typeof URL.createObjectURL;
  page.document = {
    body: { appendChild: () => undefined },
    createElement: () => ({
      click() {
        saved.push({ bytes: size, name: (this as unknown as { download: string }).download });
      },
      remove: () => undefined,
    }),
  };
  try {
    const { manager, server, until } = setup();
    const bytes = content(PART * 3 + 7);
    server.files.set("/srv/dump.sql", bytes);
    let id = "";
    server.before = (request) => {
      const parts = server.types().filter((type) => type === "file_transfer_download_chunk");
      if (parts.length === 1 && request.command === "file_transfer_download_chunk") manager.stop(id);
    };
    id = (await manager.download({
      clientId: "edge-1",
      item: { is_dir: false, is_symlink: false, path: "/srv/dump.sql", size_bytes: bytes.length },
      material,
      plan: { kind: "parts", save: "browser" },
      rateLimitKbps: 0,
    }))!;
    const stopped = await until(id, "stopped");
    expect(stopped).toMatchObject({ doneBytes: PART * 2, resumable: true });
    expect(saved).toEqual([]);
    const origin = "https://panel.example";
    const settings = manager.settingsFor(id, origin);
    const description = new File([JSON.stringify(settings)], "session.json");
    expect(await readRecoverySettings(description, origin)).toMatchObject({
      sessionId: id, direction: "download", clientIds: ["edge-1"],
      fileName: "dump.sql", path: "/srv/dump.sql",
      sizeBytes: bytes.length, sha256: await sha256Hex(bytes),
      followSymlinks: false,
    });

    server.before = () => undefined;
    manager.resume(id, material);
    await until(id, "done");
    expect(manager.settingsFor(id, origin)).toBeNull();
    expect(saved).toEqual([{ bytes: bytes.length, name: "dump.sql" }]);
    const offsets = server.requests
      .filter((request) => request.command === "file_transfer_download_chunk")
      .map((request) => (request.operation as { offset: number }).offset);
    expect(offsets).toEqual([0, PART, PART * 2, PART * 3]);
  } finally {
    URL.createObjectURL = createObjectURL;
    delete page.document;
  }
});

test("a small download is saved from the checked result, not from the output list", async () => {
  const { manager, server, until } = setup();
  const bytes = content(40_000);
  server.files.set("/var/log/app.log", bytes);
  const id = (await manager.download({
    clientId: "edge-1",
    item: { is_dir: false, is_symlink: false, path: "/var/log/app.log", size_bytes: bytes.length },
    material,
    plan: { kind: "single" },
    rateLimitKbps: 0,
  }))!;
  const done = await until(id, "done");
  expect(server.saved).toEqual([
    {
      clientId: "edge-1",
      fileName: "app.log",
      jobId: done.jobId,
      kind: "file",
      sha256Hex: await sha256Hex(bytes),
      sizeBytes: 40_000,
    },
  ]);

  server.files.set("/etc", content(10_240));
  const folder = (await manager.download({
    clientId: "edge-1",
    item: { is_dir: true, is_symlink: false, path: "/etc", size_bytes: 4_096 },
    material,
    plan: { kind: "single" },
    rateLimitKbps: 0,
  }))!;
  expect(await until(folder, "done")).toMatchObject({ fileName: "etc.tar", sizeBytes: 10_240 });
  expect(server.requests[server.requests.length - 1].operation).toMatchObject({
    follow_symlinks: false,
    type: "file_archive_tar",
  });
  expect(server.saved[1]).toMatchObject({ kind: "folder" });
});

test("an answer that arrives while the end of a job is read is not called missing", async () => {
  const { server, until, upload } = setup();
  const loadOutputs = server.api.loadOutputs;
  const readBefore = new Set<string>();
  server.api.loadOutputs = async (jobId) => {
    // The first look comes a moment before the answer, every time.
    if (readBefore.has(jobId)) return loadOutputs(jobId);
    readBefore.add(jobId);
    return [];
  };
  const bytes = content(PART * 3);
  await until(upload(new File([bytes], "a.bin"), "/srv/a.bin", {}, "parts"), "done");
  expect(Buffer.compare(server.files.get("/srv/a.bin")!, bytes)).toBe(0);
});

test.describe("one file for several servers", () => {
  const ids = ["edge-1", "edge-2", "edge-3"];
  const start = (manager: TransferManager, bytes: Uint8Array, extra: Partial<typeof options> = {}) =>
    manager.upload(
      {
        clientId: "edge-1",
        file: new File([bytes], "image.raw"),
        material,
        options: { ...options, ...extra },
        path: "/srv/image.raw",
        plan: { kind: "parts", save: "browser" },
      },
      { alsoTo: ids.slice(1) },
    );
  const ended = async (manager: TransferManager, id: string, state: string) => {
    await expect
      .poll(() => manager.get(id)?.state, { intervals: [5], timeout: 5_000 })
      .toBe(state);
    return manager.get(id)!;
  };

  test("a long selector note never drops a destination from a transfer", async () => {
    const clients = Array.from({length: 100}, (_, i) => `instance-upload-${String(i).padStart(3, "0")}`);
    const { api, requests, servers } = fleet(clients);
    const manager = new TransferManager();
    manager.connect(api, null);
    const id = manager.upload({
      clientId: clients[0], file: new File(["example"], "sample.txt"),
      material, options, path: "/srv/sample.txt", plan: {kind:"parts",save:"browser"},
    }, {alsoTo: clients.slice(1)});
    await ended(manager, id, "done");
    expect(requests.map(job => job.command)).toEqual([
      "file_transfer_start", "file_transfer_chunk", "file_transfer_commit",
    ]);
    for (const job of requests) {
      expect(Buffer.byteLength(job.selector_expression)).toBeLessThanOrEqual(2048);
      expect(job.target_client_ids).toEqual(clients);
    }
    for (const server of servers.values()) {
      expect(new TextDecoder().decode(server.files.get("/srv/sample.txt"))).toBe("example");
    }
  });

  test("is sent once to all of them, and goes on without one that fails", async () => {
    const { api, requests, servers } = fleet(ids);
    const manager = new TransferManager();
    manager.connect(api, null);
    const second = servers.get("edge-2")!;
    second.failWith = (request) =>
      request.command === "file_transfer_chunk" && second.types().length === 3
        ? "command failed: failed to write part: No space left on device (os error 28)"
        : null;
    const bytes = content(PART * 3 + 5);
    const done = await ended(manager, start(manager, bytes), "done");
    expect(done.clientIds).toEqual(ids);
    expect(done.failedOn).toEqual([
      { clientId: "edge-2", text: "There is no space left on the server." },
    ]);
    for (const id of ["edge-1", "edge-3"]) {
      expect(Buffer.compare(servers.get(id)!.files.get("/srv/image.raw")!, bytes)).toBe(0);
    }
    expect(second.files.size).toBe(0);
    // One job for each part, and none for the failed server afterwards.
    expect(
      requests.map((request) => [request.command, request.target_client_ids!.length]),
    ).toEqual([
      ["file_transfer_start", 3],
      ["file_transfer_chunk", 3],
      ["file_transfer_chunk", 3],
      ["file_transfer_chunk", 2],
      ["file_transfer_chunk", 2],
      ["file_transfer_commit", 2],
    ]);
  });

  test("does not wait for ever for one that is busy with something else", async () => {
    const { api, servers } = fleet(ids);
    const canceled: string[] = [];
    let stuck = true;
    const { loadJob, loadOutputs } = api;
    api.loadJob = async (jobId) =>
      stuck ? ({ status: "running" } as JobHistoryRecord) : loadJob(jobId);
    api.loadOutputs = async (jobId) =>
      (await loadOutputs(jobId)).filter(
        (output) => !stuck || output.client_id !== "edge-3",
      );
    api.cancelJob = async (jobId, reason) => {
      canceled.push(reason);
      stuck = false;
      const third = servers.get("edge-3")!;
      const outputs = third.api.loadOutputs;
      third.api.loadOutputs = async (id) => (id === jobId ? [] : outputs(id));
      third.api.loadJob = async () => ({ status: "canceled" }) as JobHistoryRecord;
    };
    const manager = new TransferManager();
    manager.connect(api, null);
    const now = Date.now;
    try {
      const id = start(manager, content(PART + 1));
      await expect.poll(() => manager.get(id)!.jobId).not.toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(canceled).toEqual([]);
      Date.now = () => now() + 61_000;
      const done = await ended(manager, id, "done");
      expect(canceled).toEqual(["transfer_step_given_up"]);
      expect(done.failedOn).toEqual([
        { clientId: "edge-3", text: "The server did not answer in time." },
      ]);
      expect(servers.get("edge-1")!.files.get("/srv/image.raw")).toHaveLength(PART + 1);
    } finally {
      Date.now = now;
    }
  });

  test("leaves existing files alone and says on how many servers", async () => {
    const { api, servers } = fleet(ids);
    const manager = new TransferManager();
    manager.connect(api, null);
    servers.get("edge-3")!.files.set("/srv/image.raw", content(3));
    const partly = await ended(manager, start(manager, content(PART + 1)), "done");
    expect(partly.note).toBe("1 of 3 servers had such a file, which was left as it was.");
    expect(servers.get("edge-3")!.files.get("/srv/image.raw")).toHaveLength(3);
    // The second time every server has it.
    const again = await ended(manager, start(manager, content(PART + 1)), "skipped");
    expect(again.failedOn).toEqual([]);
  });

  test("fails when no server is left, and can be given up on all of them", async () => {
    const { api, requests, servers } = fleet(ids);
    const manager = new TransferManager();
    manager.connect(api, null);
    for (const server of servers.values()) {
      server.failWith = (request) =>
        request.command === "file_transfer_chunk" ? "command failed: Read-only file system (os error 30)" : null;
    }
    const id = start(manager, content(PART * 2));
    const failed = await ended(manager, id, "failed");
    expect(failed.error?.text).toMatch(/read-only/i);
    for (const server of servers.values()) server.failWith = null;
    // One of them is gone for good; that must not keep the upload in the list.
    servers.get("edge-2")!.failWith = () => "agent is offline";
    await manager.discardUpload(id, material);
    expect(
      requests
        .filter((request) => request.command === "file_transfer_abort")
        .flatMap((request) => request.target_client_ids)
        .sort(),
    ).toEqual(ids);
    expect(manager.getSnapshot()).toEqual([]);
  });
});

test("runs three at a time, the oldest first, and stops when the console is locked", async () => {
  const { manager, server, until, upload } = setup();
  // Files are read side by side, so requests arrive in any order.
  const waiting = new Map<string, () => void>();
  server.before = ({ operation }) =>
    new Promise<void>((resolve) =>
      waiting.set((operation as { path: string }).path, resolve),
    );
  const release = (path: string) => {
    waiting.get(path)!();
    waiting.delete(path);
  };
  const ids = [1, 2, 3, 4, 5].map((index) =>
    upload(new File([`${index}`], `f${index}`), `/srv/f${index}`),
  );
  await expect
    .poll(() => [...waiting.keys()].sort())
    .toEqual(["/srv/f1", "/srv/f2", "/srv/f3"]);
  expect(ids.map((id) => manager.get(id)!.state)).toEqual([
    "running", "running", "running", "waiting", "waiting",
  ]);
  release("/srv/f1");
  await until(ids[0], "done");
  await expect.poll(() => manager.get(ids[3])!.state).toBe("running");

  manager.stopAll();
  expect(manager.get(ids[4])!.state).toBe("stopped");
  // One job cannot be taken back once it is sent, so it is not called stopped.
  expect(manager.get(ids[1])!.state).toBe("running");
  await expect
    .poll(() => [...waiting.keys()].sort())
    .toEqual(["/srv/f2", "/srv/f3", "/srv/f4"]);
  [...waiting.keys()].forEach(release);
  await until(ids[1], "done");
  await until(ids[2], "done");
  await until(ids[3], "done");
  manager.removeFinished();
  expect(manager.getSnapshot().map((transfer) => transfer.id)).toEqual([ids[4]]);
});

test("a retained upload can move to a new browser and require a shared offset", async () => {
  const { api, requests, servers } = fleet(["edge-1", "edge-2"]);
  const bytes = content(10_003);
  const identity = {
    sessionId: crypto.randomUUID(),
    resumeToken: crypto.randomUUID(),
  };
  const upload = {
    clientId: "edge-1",
    chunkSizeBytes: 4096,
    file: new File([bytes], "config.bin"),
    material,
    options,
    path: "/srv/config.bin",
    plan: { kind: "parts", save: "browser" } as const,
    expectedSha256: await sha256Hex(bytes),
  };
  const tab = () => {
    const manager = new TransferManager();
    manager.connect(api, () => undefined);
    return manager;
  };
  const first = tab();
  const edge = servers.get("edge-1")!;
  edge.before = (request) => {
    if (request.command === "file_transfer_chunk")
      first.stop(identity.sessionId);
  };
  const id = first.upload(upload, { identity });
  await expect.poll(() => first.get(id)?.state).toBe("stopped");
  expect(first.get(id)?.doneBytes).toBe(4096);
  edge.before = () => undefined;
  first.dispose();

  const wrong = tab();
  const before = requests.length;
  wrong.upload(
    { ...upload, file: new File([new Uint8Array(bytes.length)], "config.bin") },
    { identity },
  );
  await expect
    .poll(() => wrong.get(id)?.error?.text)
    .toContain("original file");
  expect(requests).toHaveLength(before);
  wrong.dispose();

  const shared = tab();
  shared.upload(
    { ...upload, sharedOffset: true },
    { identity, alsoTo: ["edge-2"] },
  );
  await expect.poll(() => shared.get(id)?.error?.text).toContain("diverged");
  expect(requests.slice(before).map((request) => request.command)).toEqual([
    "file_transfer_start",
  ]);
  // The token or the offset policy can be corrected without a reload.
  const resumed = shared;
  resumed.upload(upload, { identity, alsoTo: ["edge-2"] });
  await expect.poll(() => resumed.get(id)?.state).toBe("done");
  for (const server of servers.values()) {
    expect(Buffer.compare(server.files.get(upload.path)!, bytes)).toBe(0);
    const offsets = server.requests.flatMap(({ operation }) =>
      operation?.type === "file_transfer_chunk" ? [operation.offset] : [],
    );
    expect(offsets).toEqual([0, 4096, 8192]);
  }
  resumed.dispose();
});
