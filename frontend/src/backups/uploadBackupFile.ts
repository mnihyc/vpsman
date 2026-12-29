import { apiPost } from "../api";
import type { AuthSession } from "../authSession";
import { bytesToBase64, readFileSlice, sha256FileHex } from "../fileTransfer";
import type {
  BackupArtifactRecord,
  BackupArtifactUploadSessionRecord,
} from "../types";

const CHUNK_BYTES = 4 * 1024 * 1024;

/**
 * Sends a backup file to the control plane in parts. The parts are checked
 * against the hash of the whole file before anything is stored.
 */
export async function uploadBackupFileInParts(
  apiToken: AuthSession | null,
  backupId: string,
  objectKey: string,
  file: File,
): Promise<BackupArtifactRecord> {
  if (file.size <= 0) throw new Error("The file is empty");
  const sessions = `/api/v1/backups/${backupId}/artifact-upload-sessions`;
  const expectedSha256Hex = await sha256FileHex(file);
  let session: BackupArtifactUploadSessionRecord | null = null;
  try {
    session = await apiPost<BackupArtifactUploadSessionRecord>(
      sessions,
      apiToken,
      {
        object_key: objectKey,
        expected_sha256_hex: expectedSha256Hex,
        expected_size_bytes: file.size,
        confirmed: true,
      },
    );
    const chunkSize = Math.max(
      1,
      Math.min(CHUNK_BYTES, session.max_chunk_bytes),
    );
    let offset = session.next_offset_bytes;
    while (offset < file.size) {
      const chunk = await readFileSlice(
        file,
        offset,
        Math.min(offset + chunkSize, file.size),
      );
      const view = await apiPost<BackupArtifactUploadSessionRecord>(
        `${sessions}/${session.upload_id}/chunks`,
        apiToken,
        { offset_bytes: offset, data_base64: bytesToBase64(chunk) },
      );
      offset = view.next_offset_bytes;
    }
    return await apiPost<BackupArtifactRecord>(
      `${sessions}/${session.upload_id}/commit`,
      apiToken,
      { confirmed: true },
    );
  } catch (error) {
    if (session) {
      try {
        await apiPost<BackupArtifactUploadSessionRecord>(
          `${sessions}/${session.upload_id}/abort`,
          apiToken,
          { confirmed: true },
        );
      } catch (cleanupError) {
        throw new Error(
          `${messageOf(error)}. The unfinished upload could not be removed either: ${messageOf(cleanupError)}`,
        );
      }
    }
    throw error;
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "The upload failed";
}
