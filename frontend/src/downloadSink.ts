import { bytesToHex } from "./bytes";
import { createSha256Accumulator } from "./fileTransfer";
import { saveBlob } from "./saveBlob";

/**
 * Where the parts of a download are collected. Nothing is handed over before
 * the size and the SHA-256 of the whole file match what the server reported.
 */
export type DownloadSink = {
  /** Throws away what has arrived. */
  abort: (reason?: unknown) => Promise<void>;
  append: (chunk: Uint8Array) => Promise<void>;
  complete: (expectedSha256Hex: string, sizeBytes: number) => Promise<void>;
};

type WritableFile = {
  abort?: (reason?: unknown) => Promise<void>;
  close: () => Promise<void>;
  write: (chunk: Uint8Array) => Promise<void>;
};

export type DiskFile = { createWritable: () => Promise<WritableFile> };

type SaveFilePickerWindow = Window & {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
  }) => Promise<DiskFile>;
};

/** Whether this browser can write a download straight into a chosen file. */
export function browserSavesToDisk(): boolean {
  return typeof window !== "undefined" && "showSaveFilePicker" in window;
}

/**
 * Asks where to save. The browser allows this only right after a click, so it
 * has to happen before anything is requested from the server.
 */
export async function chooseDiskFile(fileName: string): Promise<DiskFile> {
  const picker = (window as SaveFilePickerWindow).showSaveFilePicker;
  if (!picker) {
    throw new Error("This browser cannot write downloads straight to disk.");
  }
  return picker.call(window, { suggestedName: fileName });
}

/** The person closed the save dialog: a decision, not a failure. */
export function isSaveCanceled(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

export async function diskSink(file: DiskFile): Promise<DownloadSink> {
  const writable = await file.createWritable();
  const hasher = createSha256Accumulator();
  let writtenBytes = 0;
  let closed = false;
  return {
    async abort(reason) {
      if (!closed && writable.abort) await writable.abort(reason);
      closed = true;
    },
    async append(chunk) {
      hasher.update(chunk);
      writtenBytes += chunk.length;
      await writable.write(chunk);
    },
    async complete(expectedSha256Hex, sizeBytes) {
      verify(writtenBytes, hasher.digest(), expectedSha256Hex, sizeBytes);
      await writable.close();
      closed = true;
    },
  };
}

/** Collects the file in memory and hands it to the browser's downloads. */
export function memorySink(fileName: string): DownloadSink {
  const hasher = createSha256Accumulator();
  const chunks: Uint8Array[] = [];
  let writtenBytes = 0;
  return {
    async abort() {
      chunks.length = 0;
    },
    async append(chunk) {
      hasher.update(chunk);
      chunks.push(chunk);
      writtenBytes += chunk.length;
    },
    async complete(expectedSha256Hex, sizeBytes) {
      verify(writtenBytes, hasher.digest(), expectedSha256Hex, sizeBytes);
      saveBytes(joinChunks(chunks, sizeBytes), fileName);
      chunks.length = 0;
    },
  };
}

function verify(
  writtenBytes: number,
  digest: Uint8Array,
  expectedSha256Hex: string,
  sizeBytes: number,
) {
  if (writtenBytes !== sizeBytes) {
    throw new Error(
      `The download is not complete: ${writtenBytes} of ${sizeBytes} bytes arrived. Nothing was saved.`,
    );
  }
  if (bytesToHex(digest) !== expectedSha256Hex) {
    throw new Error(
      "The download does not match the file on the server. Nothing was saved. Start it again.",
    );
  }
}

export function joinChunks(chunks: Uint8Array[], sizeBytes: number): Uint8Array {
  const bytes = new Uint8Array(sizeBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  if (offset !== sizeBytes) {
    throw new Error(
      `Transfer byte count mismatch: got ${offset}, expected ${sizeBytes}`,
    );
  }
  return bytes;
}

function saveBytes(bytes: Uint8Array, fileName: string) {
  const body = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  saveBlob(new Blob([body], { type: "application/octet-stream" }), fileName);
}
