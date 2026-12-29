import { saveBlob } from "../../saveBlob";

/** Programs whose names stay lower case, even at the start of a sentence. */
const LOWER_CASE_NAMES = /^(lsblk|systemctl|journalctl|rc-\w+|chkconfig)\b/;

/** Turns a reason written by the agent into a sentence of its own. */
export function asSentence(text: string): string {
  const trimmed = text.replace(/\s+/g, " ").trim();
  if (!trimmed) return "";
  const start = LOWER_CASE_NAMES.test(trimmed)
    ? trimmed
    : trimmed[0].toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(start) ? start : `${start}.`;
}

/** An error whose message is already written for people: shown as it is. */
export class PlainError extends Error {}

/** "1 file", "3 files", "1,204 files" */
export function counted(
  count: number,
  singular: string,
  plural = `${singular}s`,
): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? singular : plural}`;
}

/** "edge-01", or "5 servers". */
export function serversText(
  clientIds: readonly string[],
  name: (clientId: string) => string,
): string {
  return clientIds.length === 1
    ? name(clientIds[0])
    : `${clientIds.length} servers`;
}

/** Hands text that is already in the browser to its downloads. */
export function saveTextFile(text: string, fileName: string): void {
  saveBlob(new Blob([text], { type: "text/plain;charset=utf-8" }), fileName);
}
