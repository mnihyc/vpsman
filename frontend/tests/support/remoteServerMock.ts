import { createHash } from "node:crypto";
import type { Page } from "@playwright/test";
import type {
  CreateJobRequest,
  JobHistoryRecord,
  JobOperation,
  JobOutputRecord,
  JobTargetRecord,
} from "../../src/types";

/**
 * Servers with files, and the part of the control plane that carries file jobs.
 * They answer as the agent and the API do, including the two limits that decide
 * how the console has to read. A status message above 32 KiB fails the job, and
 * of every part of output above 32 KiB the list of outputs has only the start.
 *
 * Install it after `installConsoleApiMock`, which answers everything else.
 */

const STATUS_LIMIT_BYTES = 32 * 1024;
const INLINE_OUTPUT_BYTES = 32 * 1024;
const OUTPUT_PART_BYTES = 64 * 1024;
const LIST_LIMIT = 1_000;

type FileNode = {
  content: Buffer;
  gid: number;
  mode: number;
  mtime: number;
  target: string | null;
  type: "directory" | "file" | "symlink";
  uid: number;
};

type Output = { data: Buffer; stream: "status" | "stdout" };

type Upload = {
  mode: number;
  parts: Buffer[];
  path: string;
  size: number;
  skipped: boolean;
  token: string;
};

const sha256 = (data: Buffer | string) =>
  createHash("sha256").update(data).digest("hex");

const nameOf = (path: string) =>
  path === "/" ? "/" : path.slice(path.lastIndexOf("/") + 1);

const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";

/** The files of one server, and an agent that works on them. */
export class FakeServer {
  readonly nodes = new Map<string, FileNode>();
  /** Folders the agent may not read. */
  readonly forbidden = new Set<string>();
  /** Counts up, so that every change has its own time. */
  private clock = Date.UTC(2026, 11, 28, 9) / 1_000;
  private readonly uploads = new Map<string, Upload>();
  private readonly downloads = new Map<
    string,
    { path: string; sha256: string; size: number; token: string }
  >();

  constructor() {
    this.nodes.set("/", this.node("directory", { mode: 0o755 }));
  }

  /* Building ----------------------------------------------------------------- */

  folder(path: string, over: Partial<FileNode> = {}): this {
    if (path !== "/" && !this.nodes.has(parentOf(path))) {
      this.folder(parentOf(path));
    }
    this.nodes.set(path, this.node("directory", { mode: 0o755, ...over }));
    return this;
  }

  file(
    path: string,
    content: Buffer | string = "",
    over: Partial<FileNode> = {},
  ): this {
    if (!this.nodes.has(parentOf(path))) this.folder(parentOf(path));
    this.nodes.set(
      path,
      this.node("file", { content: Buffer.from(content), ...over }),
    );
    return this;
  }

  link(path: string, target: string): this {
    if (!this.nodes.has(parentOf(path))) this.folder(parentOf(path));
    this.nodes.set(path, this.node("symlink", { mode: 0o777, target }));
    return this;
  }

  text(path: string): string | null {
    return this.nodes.get(path)?.content.toString() ?? null;
  }

  private node(
    type: FileNode["type"],
    over: Partial<FileNode> = {},
  ): FileNode {
    this.clock += 60;
    return {
      content: Buffer.alloc(0),
      gid: 0,
      mode: 0o644,
      mtime: this.clock,
      target: null,
      uid: 0,
      ...over,
      type,
    };
  }

  /* Reading ------------------------------------------------------------------ */

  private children(folder: string): string[] {
    const prefix = folder === "/" ? "/" : `${folder}/`;
    return [...this.nodes.keys()].filter(
      (path) =>
        path !== "/" &&
        path.startsWith(prefix) &&
        !path.slice(prefix.length).includes("/"),
    );
  }

  private within(folder: string): string[] {
    return [...this.nodes.keys()].filter((path) =>
      path.startsWith(`${folder}/`),
    );
  }

  /** Follows links in the folders of a path, and the last part when asked. */
  private resolve(path: string, followLast: boolean, depth = 0): string {
    if (depth > 8) throw new Error("Too many levels of symbolic links (os error 40)");
    let current = "";
    const parts = path.split("/").filter(Boolean);
    for (const [index, part] of parts.entries()) {
      const next = `${current}/${part}`;
      const node = this.nodes.get(next);
      if (node?.type === "symlink" && (index < parts.length - 1 || followLast)) {
        const target = node.target!.startsWith("/")
          ? node.target!
          : `${current}/${node.target}`;
        const absolute: string[] = [];
        for (const step of target.split("/")) {
          if (step === "..") absolute.pop();
          else if (step && step !== ".") absolute.push(step);
        }
        return this.resolve(
          `/${[...absolute, ...parts.slice(index + 1)].join("/")}`,
          followLast,
          depth + 1,
        );
      }
      current = next;
    }
    return current || "/";
  }

  private lookup(path: string, follow: boolean, doing: string): [string, FileNode] {
    const real = this.resolve(path, follow);
    const node = this.nodes.get(real);
    if (!node) {
      throw new Error(`${doing} ${path}: No such file or directory (os error 2)`);
    }
    return [real, node];
  }

  private metadata(path: string, node: FileNode) {
    return {
      file_type: node.type,
      gid: node.gid,
      is_dir: node.type === "directory",
      is_file: node.type === "file",
      is_symlink: node.type === "symlink",
      mode: node.mode,
      mtime_unix: node.mtime,
      path,
      size_bytes:
        node.type === "directory"
          ? 4_096
          : node.type === "symlink"
            ? node.target!.length
            : node.content.length,
      symlink_target: node.target,
      uid: node.uid,
    };
  }

  private entry(path: string, node: FileNode) {
    return { ...this.metadata(path, node), name: nameOf(path) };
  }

  /* Doing -------------------------------------------------------------------- */

  /** Runs one operation, or throws what the agent would report. */
  execute(operation: JobOperation): Output[] {
    const status = (value: Record<string, unknown>): Output => ({
      data: Buffer.from(JSON.stringify({ type: operation.type, ...value })),
      stream: "status",
    });
    switch (operation.type) {
      case "shell": {
        // Only the count that comes before a folder is collected.
        const root = operation.argv[4];
        const inside = [...this.nodes.keys()].filter(
          (path) => path === root || path.startsWith(root === "/" ? "/" : `${root}/`),
        );
        const counted = inside.slice(0, 400);
        const length = counted.reduce((sum, path) => sum + path.length + 1, 0);
        return [
          { data: Buffer.from(`${counted.length} ${length}\n`), stream: "stdout" },
          status({ exit_code: 0 }),
        ];
      }
      case "file_list_dir": {
        const { path } = operation;
        const [real, folder] = this.lookup(path, true, "failed to stat directory");
        if (folder.type !== "directory") {
          throw new Error("file list path is not a directory");
        }
        if (this.forbidden.has(real)) {
          throw new Error(
            `failed to read directory ${path}: Permission denied (os error 13)`,
          );
        }
        const offset = operation.offset ?? 0;
        const limit = Math.min(Math.max(operation.limit, 1), LIST_LIMIT);
        const all = this.children(real);
        const visible = all
          .filter((child) => operation.show_hidden || !nameOf(child).startsWith("."))
          .map((child) => ({
            // The agent names entries by the path that was asked for.
            path: path === "/" ? `/${nameOf(child)}` : `${path}/${nameOf(child)}`,
            node: this.nodes.get(child)!,
          }))
          .sort((left, right) => {
            const folders =
              Number(right.node.type === "directory") -
              Number(left.node.type === "directory");
            const [a, b] = [nameOf(left.path), nameOf(right.path)];
            return folders || compare(a.toLowerCase(), b.toLowerCase()) || compare(a, b);
          });
        const page = visible.slice(offset, offset + limit);
        return [
          status({
            entries: page.map(({ node, path: child }) => this.entry(child, node)),
            limit,
            metadata: this.metadata(path, folder),
            offset,
            path,
            scan_cap_entries: 10_000,
            scanned_entries: all.length,
            total_entries: visible.length,
            truncated: offset + limit < visible.length,
            truncated_by_scan_cap: false,
            visible_entries_scanned: visible.length,
          }),
        ];
      }
      case "file_stat": {
        const { path } = operation;
        const [, node] = this.lookup(path, false, "failed to stat");
        return [status({ metadata: this.metadata(path, node), path })];
      }
      case "file_read_text": {
        const { path } = operation;
        const node = this.regularFile(path, operation.follow_symlinks, "read");
        if (node.content.length > operation.max_bytes) {
          throw new Error("file exceeds text read limit");
        }
        if (!isUtf8(node.content)) {
          throw new Error("file content is not valid UTF-8 text");
        }
        return [
          status({
            content_base64: node.content.toString("base64"),
            metadata: this.metadata(path, node),
            path,
            sha256_hex: sha256(node.content),
            size_bytes: node.content.length,
            truncated: false,
          }),
        ];
      }
      case "file_write_text":
        return [status(this.writeText(operation))];
      case "file_mkdir": {
        const { mode, path, recursive } = operation;
        if (this.nodes.has(path)) {
          throw new Error(`failed to create directory ${path}: File exists (os error 17)`);
        }
        if (!recursive) this.lookup(parentOf(path), true, "failed to create directory");
        this.folder(path, { mode });
        return [
          status({
            metadata: this.entry(path, this.nodes.get(path)!),
            mode,
            path,
            status: "created",
          }),
        ];
      }
      case "file_rename": {
        const { new_path: to, path } = operation;
        this.lookup(path, false, "failed to rename");
        if (this.nodes.has(to)) throw new Error("rename destination already exists");
        this.lookup(parentOf(to), true, "failed to rename to");
        for (const child of [path, ...this.within(path)]) {
          this.nodes.set(to + child.slice(path.length), this.nodes.get(child)!);
          this.nodes.delete(child);
        }
        return [status({ new_path: to, overwrite: false, path, status: "renamed" })];
      }
      case "file_delete": {
        const { path, recursive } = operation;
        if (!this.nodes.has(path)) throw new Error("delete target does not exist");
        if (!recursive && this.within(path).length > 0) {
          throw new Error(
            `failed to remove directory ${path}: Directory not empty (os error 39)`,
          );
        }
        for (const child of [path, ...this.within(path)]) this.nodes.delete(child);
        return [status({ path, recursive, status: "deleted" })];
      }
      case "file_chmod": {
        const { follow_symlinks: follow, mode, path, recursive } = operation;
        if (this.nodes.get(path)?.type === "symlink" && !follow) {
          throw new Error(
            "chmod target is a symlink; set follow_symlinks to mutate the target",
          );
        }
        const [real] = this.lookup(path, true, "failed to change mode of");
        for (const child of recursive ? [real, ...this.within(real)] : [real]) {
          this.nodes.get(child)!.mode = mode;
        }
        return [status({ follow_symlinks: follow, mode, path, recursive, status: "changed" })];
      }
      case "file_chown": {
        const { group, owner, path, recursive } = operation;
        const [real] = this.lookup(path, true, "failed to change owner of");
        const uid = idOf(owner);
        const gid = idOf(group);
        if (uid === undefined || gid === undefined) {
          throw new Error(`missing owner/group: ${uid === undefined ? owner : group}`);
        }
        for (const child of recursive ? [real, ...this.within(real)] : [real]) {
          const node = this.nodes.get(child)!;
          node.uid = uid ?? node.uid;
          node.gid = gid ?? node.gid;
        }
        return [status({ ownership_status: "changed", path, recursive, status: "changed" })];
      }
      case "file_copy": {
        const { follow_symlinks: follow, new_path: to, path } = operation;
        const [real, source] = this.lookup(path, follow, "failed to stat copy source");
        const items = [real, ...this.within(real)];
        if (!follow && items.some((item) => this.nodes.get(item)!.type === "symlink")) {
          throw new Error("copy source is a symlink; set follow_symlinks to copy the target");
        }
        if (this.nodes.has(to)) throw new Error("copy destination already exists");
        if (source.type === "directory" && `${to}/`.startsWith(`${real}/`)) {
          throw new Error("cannot copy a directory into itself");
        }
        for (const item of items) {
          const [from] = this.lookup(item, follow, "failed to copy");
          this.nodes.set(to + item.slice(real.length), { ...this.nodes.get(from)! });
        }
        return [status({ new_path: to, path, status: "copied" })];
      }
      case "file_download": {
        const { path } = operation;
        const [real, node] = this.lookup(path, operation.follow_symlinks, "failed to stat download source");
        if (node.type === "symlink") {
          throw new Error("path is a symlink; set follow_symlinks to use the target");
        }
        if (node.type === "directory") {
          const inside = this.within(real);
          const archive = Buffer.from(`tar of ${real}\n${inside.join("\n")}`);
          const manifest = inside.sort().map((child) => {
            const item = this.nodes.get(child)!;
            return {
              kind: item.type,
              path: child.slice(real.length + 1),
              sha256_hex: item.type === "file" ? sha256(item.content) : null,
              size_bytes: item.type === "file" ? item.content.length : null,
              symlink_target: item.target,
            };
          });
          const describe = (withContent: boolean) =>
            sha256(
              JSON.stringify(
                manifest.map((item) =>
                  withContent ? item : { kind: item.kind, path: item.path },
                ),
              ),
            );
          return [
            ...parts(archive),
            status({
              archive: true,
              content_manifest_sha256_hex: describe(true),
              content_type: "application/x-tar",
              directory_count: manifest.filter((item) => item.kind === "directory").length,
              file_count: manifest.filter((item) => item.kind === "file").length,
              filename: `${nameOf(real)}.tar`,
              hierarchy_sha256_hex: describe(false),
              manifest_emitted_entry_count: manifest.length,
              manifest_entries: manifest,
              manifest_entry_count: manifest.length,
              manifest_truncated: false,
              path,
              sha256_hex: sha256(archive),
              size_bytes: archive.length,
              source_kind: "directory",
              total_file_bytes: manifest.reduce(
                (sum, item) => sum + (item.size_bytes ?? 0),
                0,
              ),
            }),
          ];
        }
        if (node.content.length > operation.max_bytes) {
          throw new Error("file exceeds download limit");
        }
        return [
          ...parts(node.content),
          status({
            archive: false,
            chunk_bytes: OUTPUT_PART_BYTES,
            content_type: "application/octet-stream",
            filename: nameOf(path),
            path,
            sha256_hex: sha256(node.content),
            size_bytes: node.content.length,
            source_kind: "file",
          }),
        ];
      }
      case "file_archive_tar": {
        const { path } = operation;
        const [real] = this.lookup(path, false, "failed to stat archive source");
        const archive = Buffer.from(`tar of ${real}\n${this.within(real).join("\n")}`);
        return [
          ...parts(archive),
          status({
            filename: `${nameOf(real)}.tar`,
            path,
            sha256_hex: sha256(archive),
            size_bytes: archive.length,
          }),
        ];
      }
      case "file_push":
      case "file_push_chunked": {
        const data = Buffer.from(
          operation.type === "file_push"
            ? operation.data_base64
            : operation.chunks.map((chunk) => chunk.data_base64).join(""),
          "base64",
        );
        const { path } = operation;
        const known = this.nodes.has(path);
        if (known && operation.existing_policy === "skip") {
          return [status({ path, reason: "destination_exists", status: "skipped" })];
        }
        this.lookup(parentOf(path), true, "failed to stat destination folder");
        const uid = idOf(operation.owner);
        const gid = idOf(operation.group);
        if (uid === undefined || gid === undefined) {
          throw new Error(`missing owner/group: ${operation.owner ?? operation.group}`);
        }
        this.file(path, data, {
          gid: gid ?? 0,
          mode: operation.mode,
          uid: uid ?? 0,
        });
        return [status({ path, status: known ? "updated" : "created" })];
      }
      case "file_transfer_start": {
        const id = operation.session_id;
        const resumed = this.uploads.get(id);
        const answer = (next: number, extra: Record<string, unknown>) => [
          status({
            extra,
            next_offset: next,
            path: operation.path,
            session_id: id,
            size_bytes: operation.size_bytes,
          }),
        ];
        if (resumed) {
          if (resumed.token !== operation.resume_token_hash) {
            throw new Error("file transfer resume token does not match");
          }
          return answer(Buffer.concat(resumed.parts).length, { resumed: true });
        }
        const skipped =
          this.nodes.has(operation.path) && operation.existing_policy === "skip";
        if (skipped) {
          return answer(operation.size_bytes, {
            reason: "destination_exists",
            resumed: false,
            skipped: true,
          });
        }
        this.uploads.set(id, {
          mode: operation.mode,
          parts: [],
          path: operation.path,
          size: operation.size_bytes,
          skipped,
          token: operation.resume_token_hash,
        });
        return answer(0, { resumed: false });
      }
      case "file_transfer_chunk": {
        const upload = this.upload(operation.session_id, operation.resume_token_hash);
        upload.parts.push(Buffer.from(operation.chunk.data_base64, "base64"));
        return [
          {
            data: Buffer.from(
              JSON.stringify({
                extra: { ack_offset: operation.offset },
                next_offset: Buffer.concat(upload.parts).length,
                session_id: operation.session_id,
                size_bytes: upload.size,
                type: "file_transfer_chunk_ack",
              }),
            ),
            stream: "status",
          },
        ];
      }
      case "file_transfer_commit": {
        const upload = this.upload(operation.session_id, operation.resume_token_hash);
        this.file(upload.path, Buffer.concat(upload.parts), { mode: upload.mode });
        this.uploads.delete(operation.session_id);
        return [
          status({
            next_offset: upload.size,
            path: upload.path,
            session_id: operation.session_id,
            size_bytes: upload.size,
          }),
        ];
      }
      case "file_transfer_abort":
        this.uploads.delete(operation.session_id);
        return [status({ session_id: operation.session_id, status: "aborted" })];
      case "file_transfer_download_start": {
        const { path } = operation;
        const node = this.regularFile(path, operation.follow_symlinks, "stat");
        const known = this.downloads.get(operation.session_id);
        const hash = sha256(node.content);
        if (known && known.sha256 !== hash) {
          throw new Error("file transfer download metadata does not match request");
        }
        this.downloads.set(operation.session_id, {
          path,
          sha256: hash,
          size: node.content.length,
          token: operation.resume_token_hash,
        });
        return [
          status({
            extra: { resumed: Boolean(known), sha256_hex: hash },
            next_offset: 0,
            path,
            session_id: operation.session_id,
            size_bytes: node.content.length,
          }),
        ];
      }
      case "file_transfer_download_chunk": {
        const session = this.downloads.get(operation.session_id)!;
        const [, node] = this.lookup(session.path, true, "failed to open");
        const part = node.content.subarray(
          operation.offset,
          operation.offset + operation.max_bytes,
        );
        return [
          ...parts(part),
          status({
            extra: { chunk_sha256_hex: sha256(part), offset: operation.offset },
            next_offset: operation.offset + part.length,
            path: session.path,
            session_id: operation.session_id,
            size_bytes: session.size,
          }),
        ];
      }
      default:
        throw new Error(`unsupported command ${operation.type}`);
    }
  }

  private regularFile(path: string, follow: boolean, doing: string): FileNode {
    const [, node] = this.lookup(path, follow, `failed to ${doing} file`);
    if (node.type === "symlink") {
      throw new Error("path is a symlink; set follow_symlinks to use the target");
    }
    if (node.type === "directory") throw new Error("path is not a regular file");
    return node;
  }

  private upload(id: string, token: string): Upload {
    const upload = this.uploads.get(id);
    if (!upload) throw new Error("file transfer session does not exist");
    if (upload.token !== token) {
      throw new Error("file transfer resume token does not match");
    }
    return upload;
  }

  private writeText(
    operation: Extract<JobOperation, { type: "file_write_text" }>,
  ): Record<string, unknown> {
    const { create, expected_sha256_hex: expected, mode, path } = operation;
    const data = Buffer.from(operation.content_base64, "base64");
    const existing = this.nodes.get(path);
    if (existing && create) {
      throw new Error("file write create target already exists");
    }
    if (!existing && !create) throw new Error("file write target does not exist");
    if (existing?.type === "directory") {
      throw new Error("file write target is a directory");
    }
    if (existing?.type === "symlink") {
      throw new Error("file write target is a symlink");
    }
    if (existing && expected && sha256(existing.content) !== expected) {
      throw new Error("file changed since it was opened");
    }
    if (!existing) this.lookup(parentOf(path), true, "failed to write");
    this.file(path, data, {
      gid: existing?.gid ?? 0,
      mode,
      uid: existing?.uid ?? 0,
    });
    return {
      atomic: true,
      metadata: this.entry(path, this.nodes.get(path)!),
      mode,
      path,
      sha256_hex: sha256(data),
      size_bytes: data.length,
      status: existing ? "updated" : "created",
    };
  }
}

function parts(data: Buffer): Output[] {
  const list: Output[] = [];
  for (let offset = 0; offset < data.length; offset += OUTPUT_PART_BYTES) {
    list.push({
      data: data.subarray(offset, offset + OUTPUT_PART_BYTES),
      stream: "stdout",
    });
  }
  return list;
}

function isUtf8(data: Buffer): boolean {
  return Buffer.from(data.toString("utf8"), "utf8").equals(data);
}

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Null: not asked for. Undefined: nobody has this name on the server. */
function idOf(name: string | null | undefined): number | null | undefined {
  if (!name) return null;
  return { deploy: 1000, nginx: 101, root: 0, "www-data": 33 }[name];
}

type StoredJob = {
  createdAt: string;
  outputs: Map<string, Output[]>;
  request: CreateJobRequest;
  targets: JobTargetRecord[];
};

type Answer = {
  /** Base64, because files are not text. */
  body: string;
  headers: Record<string, string>;
  status: number;
};

/** Carries file jobs to the fake servers and keeps what they answered. */
export class RemoteServers {
  readonly requests: CreateJobRequest[] = [];
  /** Counts of files, which come before a path is read from many servers. */
  readonly counts: CreateJobRequest[] = [];
  private readonly servers = new Map<string, FakeServer>();
  private readonly jobs = new Map<string, StoredJob>();
  /** Runs before a job is carried out. May wait, or throw to refuse it. */
  before: (request: CreateJobRequest) => void | Promise<void> = () => undefined;
  /** Jobs that were taken back, with the reasons that were given. */
  readonly canceled: Array<{ command: string; reason: string }> = [];
  private blocker: JobHistoryRecord | null = null;

  constructor(private readonly build: (clientId: string) => FakeServer) {}

  /** From now on this job has the servers for itself: new ones stay queued. */
  block(command = "runtime_config_sync") {
    this.blocker = {
      ...this.record("b10cb10c-0000-4000-8000-000000000001", {
        createdAt: new Date(Date.now() - 12 * 60_000).toISOString(),
        outputs: new Map(),
        request: { command } as CreateJobRequest,
        targets: [],
      }),
      completed_at: null,
      status: "running",
      target_count: 1,
    } as JobHistoryRecord;
  }

  /** It is done, and the servers get to everything that has waited. */
  proceed() {
    this.blocker = null;
    for (const job of this.jobs.values()) {
      if (job.targets.some(({ status }) => status === "queued")) this.carryOut(job);
    }
  }

  server(clientId: string): FakeServer {
    let server = this.servers.get(clientId);
    if (!server) {
      server = this.build(clientId);
      this.servers.set(clientId, server);
    }
    return server;
  }

  /** The operations that were sent, in order, with their types only. */
  sent(type?: JobOperation["type"]): JobOperation[] {
    return this.requests
      .map((request) => request.operation!)
      .filter((operation) => !type || operation.type === type);
  }

  async handle(
    method: string,
    address: string,
    body: string | null,
  ): Promise<Answer | null> {
    const url = new URL(address);
    const { pathname, searchParams } = url;
    if (pathname === "/api/v1/jobs" && method === "POST" && body) {
      const request = JSON.parse(body) as CreateJobRequest;
      const counts = isCount(request);
      if (!this.blocker && !counts && !request.operation?.type.startsWith("file_")) {
        return null;
      }
      return this.create(request, counts ? this.counts : this.requests);
    }
    if (this.blocker && method === "POST" && body) {
      if (pathname === "/api/v1/jobs/search") {
        const rows = [this.blocker];
        return json({ as_of: this.blocker.created_at, next_cursor: null, rows, total: 1 });
      }
      if (pathname === "/api/v1/job-targets/statuses") {
        const { items } = JSON.parse(body) as { items: JobTargetRecord[] };
        return json(items.map((item) => ({ ...item, status: "running" })));
      }
    }
    const match = /^\/api\/v1\/jobs\/([^/]+)(\/.*)?$/.exec(pathname);
    const job = match && this.jobs.get(match[1]);
    if (!match || !job) return null;
    const rest = match[2] ?? "";
    if (rest === "/cancel" && method === "POST" && body) {
      this.canceled.push({
        command: job.request.command,
        reason: (JSON.parse(body) as { reason: string }).reason,
      });
      job.targets = job.targets.map((target) =>
        target.status === "queued" ? { ...target, status: "canceled" } : target,
      );
      return json({ cancel_acks: [], job_id: match[1], status: "canceled" });
    }
    if (method !== "GET") return null;
    if (rest === "") return json(this.record(match[1], job));
    if (rest === "/targets") return json(job.targets);
    if (rest === "/outputs") {
      return json({
        has_more: false,
        items: this.outputs(match[1], job).filter(
          (output) =>
            (!searchParams.get("client_id") ||
              output.client_id === searchParams.get("client_id")) &&
            (!searchParams.get("stream") ||
              output.stream === searchParams.get("stream")),
        ),
        limit: 1_000,
        next_cursor: null,
      });
    }
    if (rest === "/outputs/download-bundle") {
      const clients = searchParams.get("clients")?.split(",") ?? [];
      return bytes(Buffer.from(`files of ${clients.join(", ")}`));
    }
    const output = /^\/outputs\/([^/]+)\/(.+)$/.exec(rest);
    if (!output) return null;
    const sent = job.outputs.get(decodeURIComponent(output[1])) ?? [];
    const single = /^(\d+)\/download$/.exec(output[2]);
    if (single) return bytes(sent[Number(single[1])].data);
    if (output[2] === "file-download" || output[2] === "download") {
      return bytes(
        Buffer.concat(
          sent.filter(({ stream }) => stream === "stdout").map(({ data }) => data),
        ),
      );
    }
    return null;
  }

  private async create(
    request: CreateJobRequest,
    log: CreateJobRequest[],
  ): Promise<Answer> {
    log.push(request);
    try {
      await this.before(request);
    } catch (error) {
      return json({ error: (error as Error).message }, 409);
    }
    const job: StoredJob = {
      createdAt: new Date().toISOString(),
      outputs: new Map(),
      request,
      targets: request.target_client_ids.map(
        (clientId) =>
          ({
            client_id: clientId,
            job_id: request.job_id,
            status: "queued",
          }) as JobTargetRecord,
      ),
    };
    if (!this.blocker) this.carryOut(job);
    this.jobs.set(request.job_id, job);
    return json({
      job_id: request.job_id,
      status: "running",
      target_count: job.targets.length,
      target_counts: {},
    });
  }

  private carryOut(job: StoredJob) {
    const { outputs, request } = job;
    const now = new Date().toISOString();
    job.targets = request.target_client_ids.map((clientId): JobTargetRecord => {
      const base = {
        client_id: clientId,
        completed_at: now,
        job_id: request.job_id,
        started_at: now,
      } as JobTargetRecord;
      try {
        const answer = this.server(clientId).execute(request.operation!);
        const oversized = answer.some(
          ({ data, stream }) =>
            stream === "status" && data.length > STATUS_LIMIT_BYTES,
        );
        if (oversized) {
          const message = "job_status_output_too_large: The result exceeded 32768 bytes.";
          return { ...base, exit_code: 1, message, status: "failed" };
        }
        outputs.set(clientId, answer);
        return { ...base, exit_code: 0, message: "completed", status: "completed" };
      } catch (error) {
        const message = `command failed: ${(error as Error).message}`;
        outputs.set(clientId, [{ data: Buffer.from(message), stream: "status" }]);
        return { ...base, exit_code: 1, message, status: "failed" };
      }
    });
  }

  private record(id: string, job: StoredJob) {
    const failed = job.targets.filter(({ status }) => status !== "completed");
    const state = job.targets.find(({ status }) =>
      ["canceled", "queued"].includes(status),
    )?.status;
    return {
      actor_id: "99999999-aaaa-4bbb-8ccc-000000000001",
      command_type: job.request.command,
      completed_at: job.createdAt,
      created_at: job.createdAt,
      id,
      max_timeout_secs: job.request.max_timeout_secs,
      payload_hash: "0".repeat(64),
      privileged: job.request.privileged,
      source_schedule_id: null,
      status:
        state ??
        (failed.length === 0
          ? "completed"
          : failed.length < job.targets.length
            ? "partial_success"
            : "failed"),
      target_count: job.targets.length,
    };
  }

  /** Of a large part the list has only the beginning, as in production. */
  private outputs(id: string, job: StoredJob): JobOutputRecord[] {
    return [...job.outputs].flatMap(([clientId, list]) =>
      list.map(({ data, stream }, seq): JobOutputRecord => {
        const apart = stream !== "status" && data.length >= INLINE_OUTPUT_BYTES;
        return {
          artifact_size_bytes: apart ? data.length : null,
          client_id: clientId,
          created_at: job.createdAt,
          data_base64: data.subarray(0, INLINE_OUTPUT_BYTES).toString("base64"),
          done: seq === list.length - 1,
          exit_code: seq === list.length - 1 ? 0 : null,
          job_id: id,
          seq,
          storage: apart ? "object_store" : "inline",
          stream,
        };
      }),
    );
  }
}

function isCount({ operation }: CreateJobRequest): boolean {
  return operation?.type === "shell" && operation.argv[3] === "count-files";
}

function json(value: unknown, status = 200): Answer {
  return {
    body: Buffer.from(JSON.stringify(value)).toString("base64"),
    headers: { "Content-Type": "application/json" },
    status,
  };
}

function bytes(data: Buffer): Answer {
  return {
    body: data.toString("base64"),
    headers: {
      "Content-Length": String(data.length),
      "Content-Type": "application/octet-stream",
      "x-vpsman-artifact-sha256": sha256(data),
    },
    status: 200,
  };
}

/** A server as people know it, with something for every kind of file. */
export function ordinaryServer(clientId: string): FakeServer {
  const server = new FakeServer();
  for (const folder of ["/boot", "/dev", "/home", "/opt", "/tmp", "/usr/bin"]) {
    server.folder(folder);
  }
  server
    .file("/etc/hostname", `${clientId}\n`)
    .file("/etc/hosts", "127.0.0.1 localhost\n::1 localhost\n")
    .file("/etc/shadow", "root:*:19000:0:99999:7:::\n", { gid: 42, mode: 0o640 })
    .link("/etc/os-release", "../usr/lib/os-release")
    .file("/usr/lib/os-release", 'NAME="Debian GNU/Linux"\nVERSION_ID="13"\n')
    .file("/etc/nginx/nginx.conf", NGINX_CONF)
    .file("/etc/nginx/mime.types", "types {\n  text/html html;\n}\n")
    .folder("/etc/nginx/conf.d")
    .file("/etc/nginx/sites-available/default", "server {\n  listen 80;\n}\n")
    .link("/etc/nginx/sites-enabled/default", "/etc/nginx/sites-available/default")
    .file("/root/.bashrc", "alias ll='ls -la'\n")
    .folder("/root/.ssh", { mode: 0o700 })
    .file("/srv/app/app.py", APP_PY, { gid: 1000, mode: 0o755, uid: 1000 })
    .file("/srv/app/config.yaml", "listen: 0.0.0.0:3000\nworkers: 4\n", {
      gid: 1000,
      uid: 1000,
    })
    .file("/srv/app/.env", "TOKEN=secret\n", { gid: 1000, mode: 0o600, uid: 1000 })
    .file("/srv/app/logo.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 0xff]))
    .file("/srv/app/access.log", logLines(2_400))
    .link("/srv/current", "app")
    .link("/srv/gone", "/srv/nothing-here")
    .folder("/root/blocked");
  server.forbidden.add("/root/blocked");
  for (let index = 1; index <= 420; index += 1) {
    server.file(
      `/var/log/journal/system-${String(index).padStart(4, "0")}.log`,
      `entry ${index}\n`,
    );
  }
  return server;
}

const NGINX_CONF = `user www-data;
worker_processes auto;

events {
    worker_connections 1024;
}

http {
    include /etc/nginx/mime.types;
    sendfile on;
    keepalive_timeout 65;
    include /etc/nginx/sites-enabled/*;
}
`;

const APP_PY = `import http.server


def main():
    http.server.test(port=3000)


if __name__ == "__main__":
    main()
`;

/** About 60 bytes a line, so 2,400 lines do not fit into one status message. */
function logLines(count: number): string {
  return Array.from(
    { length: count },
    (_, index) =>
      `10.0.0.${index % 250} - - [28/Dec/2026] "GET /page/${index} HTTP/1.1" 200\n`,
  ).join("");
}

/** Answers file jobs of this page. Returns the servers, to look into them. */
export async function installRemoteServers(
  page: Page,
  build: (clientId: string) => FakeServer = ordinaryServer,
): Promise<RemoteServers> {
  const servers = new RemoteServers(build);
  await page.exposeBinding(
    "__remoteServers",
    (_source, method: string, address: string, body: string | null) =>
      servers.handle(method, address, body),
  );
  await page.addInitScript(() => {
    const previous = window.fetch.bind(window);
    const ask = (
      window as unknown as {
        __remoteServers: (
          method: string,
          address: string,
          body: string | null,
        ) => Promise<Answer | null>;
      }
    ).__remoteServers;
    window.fetch = async (input, init) => {
      const address = new URL(
        input instanceof Request ? input.url : String(input),
        window.location.href,
      );
      if (!/^\/api\/v1\/job(s|-targets)(\/|$)/.test(address.pathname)) {
        return previous(input, init);
      }
      const method =
        init?.method ?? (input instanceof Request ? input.method : "GET");
      const answer = await ask(
        method.toUpperCase(),
        address.href,
        typeof init?.body === "string" ? init.body : null,
      );
      if (!answer) return previous(input, init);
      return new Response(
        Uint8Array.from(atob(answer.body), (char) => char.charCodeAt(0)),
        { headers: answer.headers, status: answer.status },
      );
    };
  });
  return servers;
}
