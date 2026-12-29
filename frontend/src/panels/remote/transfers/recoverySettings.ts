import {
  FILE_TRANSFER_CHUNK_BYTES,
  MAX_INLINE_FILE_PUSH_BYTES,
} from "../../../fileTransfer";
import {
  MAX_FILE_TRANSFER_RATE_LIMIT_KBPS,
  MAX_BROWSER_RESUMABLE_UPLOAD_BYTES,
  MAX_BROWSER_STREAMING_RESUMABLE_DOWNLOAD_BYTES,
} from "../../../resumableFileTransfer";
import { serverIdProblem } from "../../access/serverKeys";
import { normalizePath } from "../files/paths";
import { ownerProblem, type UploadOptions } from "../files/fileActions";
import type { TransferRequest } from "./transferRun";

/** Portable transfer settings. The file, token, signing material, handles
 * and acknowledged offsets never belong here. The receiving agents supply
 * their own current offsets when asked to resume. */
export type TransferSettings = {
  format: "vpsman-transfer-v1";
  origin: string;
  sessionId: string;
  clientIds: string[];
  path: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  chunkSizeBytes: number;
  rateLimitKbps: number;
} & (
  | { direction: "upload"; options: UploadOptions; sharedOffset: boolean }
  | { direction: "download"; followSymlinks: boolean }
);

export const TRANSFER_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

/** Pick fields explicitly. Serializing the task would also export credentials. */
export function recoverySettings(
  origin: string,
  sessionId: string,
  fileName: string,
  sizeBytes: number,
  sha256: string,
  request: TransferRequest,
): TransferSettings {
  const common = {
    format: "vpsman-transfer-v1" as const,
    origin,
    sessionId,
    fileName,
    sizeBytes,
    sha256,
    chunkSizeBytes: request.chunkSizeBytes ?? FILE_TRANSFER_CHUNK_BYTES,
  };
  if (request.direction === "upload") {
    const {
      mode,
      existingPolicy,
      owner,
      group,
      ownershipPolicy,
      rateLimitKbps,
    } = request.options;
    return {
      ...common,
      direction: "upload",
      path: request.path,
      clientIds: [...request.clientIds],
      options: { mode, existingPolicy, owner, group, ownershipPolicy },
      rateLimitKbps,
      sharedOffset: !!request.sharedOffset,
    };
  }
  return {
    ...common,
    direction: "download",
    clientIds: [request.clientId],
    path: request.item.path,
    followSymlinks: request.item.is_symlink,
    rateLimitKbps: request.rateLimitKbps,
  };
}

function invalid(): never {
  throw new Error("Choose a recovery file saved by Transfers.");
}
function fields(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}
function text(value: unknown): string {
  if (typeof value !== "string" || /[\u0000-\u001f]/.test(value)) invalid();
  return value;
}
function integer(value: unknown, min: number, max: number): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < min ||
    value > max
  )
    invalid();
  return value;
}
function flag(value: unknown): boolean {
  if (typeof value !== "boolean") invalid();
  return value;
}

export async function readRecoverySettings(
  file: File,
  origin: string,
): Promise<TransferSettings> {
  // Even the maximum job roster (1,000 IDs of 120 characters) plus paths
  // fits comfortably inside the existing browser inline-file budget.
  if (file.size > MAX_INLINE_FILE_PUSH_BYTES) invalid();
  let parsed: unknown;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    invalid();
  }
  const data = fields(parsed);
  if (data.format !== "vpsman-transfer-v1") invalid();
  if (data.origin !== origin)
    throw new Error(
      "This recovery file belongs to a different control plane. Open it there.",
    );
  if (
    !Array.isArray(data.clientIds) ||
    !data.clientIds.length ||
    data.clientIds.length > 1000
  )
    invalid();
  const clientIds = data.clientIds.map(text);
  if (
    new Set(clientIds).size !== clientIds.length ||
    clientIds.some((id) => id !== id.trim() || serverIdProblem(id))
  )
    invalid();
  const path = text(data.path),
    sessionId = text(data.sessionId),
    fileName = text(data.fileName),
    sha256 = text(data.sha256);
  if (
    !TRANSFER_ID.test(sessionId) ||
    !/^[a-f0-9]{64}$/.test(sha256) ||
    !fileName ||
    fileName.includes("/") ||
    normalizePath(path) !== path ||
    path === "/" ||
    new TextEncoder().encode(path).length > 4096
  )
    invalid();
  const common = {
    format: data.format as "vpsman-transfer-v1",
    origin,
    sessionId,
    clientIds,
    path,
    fileName,
    sha256,
    chunkSizeBytes: integer(data.chunkSizeBytes, 1, FILE_TRANSFER_CHUNK_BYTES),
    rateLimitKbps: integer(
      data.rateLimitKbps,
      0,
      MAX_FILE_TRANSFER_RATE_LIMIT_KBPS,
    ),
  };
  if (data.direction === "download" && clientIds.length === 1) {
    return {
      ...common,
      direction: "download",
      followSymlinks: flag(data.followSymlinks),
      sizeBytes: integer(
        data.sizeBytes,
        0,
        MAX_BROWSER_STREAMING_RESUMABLE_DOWNLOAD_BYTES,
      ),
    };
  }
  if (data.direction !== "upload") invalid();
  const { mode, existingPolicy, ownershipPolicy, owner, group } = fields(
    data.options,
  );
  if (
    (existingPolicy !== "skip" && existingPolicy !== "replace") ||
    (ownershipPolicy !== "fail" && ownershipPolicy !== "ignore") ||
    ownerProblem(text(owner), text(group))
  )
    invalid();
  return {
    ...common,
    direction: "upload",
    sizeBytes: integer(data.sizeBytes, 1, MAX_BROWSER_RESUMABLE_UPLOAD_BYTES),
    sharedOffset: flag(data.sharedOffset),
    options: {
      mode: integer(mode, 0, 0o777),
      existingPolicy,
      ownershipPolicy,
      owner: text(owner),
      group: text(group),
    },
  };
}
