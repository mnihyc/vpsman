/** Hands a finished download to the browser under a safe file name. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = safeFileName(name);
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** Path separators and control characters cannot be part of a file name. */
function safeFileName(
  value: string | null | undefined,
  fallback = "download.bin",
): string {
  const cleaned = (value ?? "")
    .trim()
    // eslint-disable-next-line no-control-regex -- these are what is removed
    .replace(/[\\/\u0000-\u001f\u007f]+/g, "_")
    .slice(0, 180);
  return cleaned || fallback;
}
