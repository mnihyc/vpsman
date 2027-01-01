import type { FileExistingPolicy, JobOutputRecord, JsonValue } from "./types";
import { isObject } from "./jsonObject";
import { decodeOutputPreview } from "./utils";

export const FILE_BROWSER_TEXT_LIMIT_BYTES = 1024 * 1024;
export const FILE_BROWSER_ARCHIVE_LIMIT_BYTES = 16 * 1024 * 1024;

export type FileBrowserEntry = {
  name: string;
  path: string;
  file_type: "directory" | "file" | "other" | "symlink" | string;
  is_dir: boolean;
  is_file: boolean;
  is_symlink: boolean;
  size_bytes: number;
  mode: number;
  uid: number;
  gid: number;
  mtime_unix: number;
  symlink_target: string | null;
};

export type FileListStatus = {
  type: "file_list_dir";
  path: string;
  entries: FileBrowserEntry[];
  total_entries: number | null;
  scanned_entries?: number;
  visible_entries_scanned?: number;
  scan_cap_entries?: number;
  truncated_by_scan_cap?: boolean;
  truncated: boolean;
  offset: number;
  limit: number;
  metadata: FileBrowserEntry;
  status?: string;
  reason?: string | null;
};

export type FileReadTextStatus = {
  type: "file_read_text";
  path: string;
  content_base64: string;
  size_bytes: number;
  sha256_hex: string;
  truncated: boolean;
  metadata: FileBrowserEntry;
};

export type FileOperationStatus = {
  type: string;
  path: string;
  metadata?: FileBrowserEntry;
  status?: string;
  reason?: string;
  new_path?: string;
  sha256_hex?: string;
  size_bytes?: number;
  filename?: string;
  content_type?: string;
  source_kind?: string;
  archive?: boolean;
  hierarchy_sha256_hex?: string;
  content_manifest_sha256_hex?: string;
  manifest_entries?: FileDownloadManifestEntry[];
  manifest_entry_count?: number;
  manifest_emitted_entry_count?: number;
  manifest_truncated?: boolean;
  file_count?: number;
  directory_count?: number;
  symlink_count?: number;
  other_count?: number;
  total_file_bytes?: number;
  overwrite_policy?: FileExistingPolicy;
  ownership_status?: string;
  ownership_reason?: string | null;
};

export type FileDownloadManifestEntry = {
  path: string;
  kind?: string;
  size_bytes?: number;
  sha256_hex?: string;
  symlink_target?: string;
};

export function parseFileListStatus(outputs: JobOutputRecord[]): FileListStatus | null {
  return parseLatestStatus(outputs, "file_list_dir") as FileListStatus | null;
}

export function parseFileReadTextStatus(outputs: JobOutputRecord[]): FileReadTextStatus | null {
  return parseLatestStatus(outputs, "file_read_text") as FileReadTextStatus | null;
}

export function parseLatestFileStatus(outputs: JobOutputRecord[], type?: string): FileOperationStatus | null {
  return parseLatestStatus(outputs, type) as FileOperationStatus | null;
}

function parseLatestStatus(outputs: JobOutputRecord[], type?: string): JsonValue | null {
  for (const output of [...outputs].reverse()) {
    if (output.stream !== "status" || !output.data_base64) {
      continue;
    }
    try {
      const parsed = JSON.parse(decodeOutputPreview(output.data_base64)) as JsonValue;
      if (!isObject(parsed)) {
        continue;
      }
      if (type && parsed.type !== type) {
        continue;
      }
      return parsed;
    } catch {
      continue;
    }
  }
  return null;
}
