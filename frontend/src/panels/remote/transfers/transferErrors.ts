import { ApiResponseError, ApiTransportError } from "../../../api";
import { errorText } from "../../../errorText";
import { TransferStepIncomplete } from "../../../resumableFileTransfer";
import { fileErrorText, knownFileError } from "../files/fileErrors";
import { ServerJobError } from "../serverJob";
import { PlainError } from "../text";

/** What to say about a transfer that did not finish, and what to fold away. */
export function describeTransferError(error: unknown): {
  detail: string | null;
  text: string;
} {
  if (error instanceof ServerJobError) {
    return {
      detail: error.detail,
      text:
        error.status === "failed" && error.detail
          ? fileErrorText(error.detail)
          : `${error.message}.`,
    };
  }
  if (error instanceof ApiResponseError && error.status >= 500) {
    // Its own words are for whoever looks after the control plane.
    return {
      detail: errorText(error),
      text: "The control plane has a problem and did not take the job. Try again in a moment.",
    };
  }
  if (error instanceof ApiResponseError || error instanceof ApiTransportError) {
    return { detail: null, text: errorText(error) };
  }
  if (error instanceof PlainError) return { detail: null, text: error.message };
  const message = error instanceof Error ? error.message : String(error);
  if (/unsupported_command_version|agent_rejected_unsupported/i.test(message)) {
    return { detail: message, text: "The agent does not support these transfer settings. Update the agent and retry." };
  }
  // A download that no longer matches is another matter: its file changed.
  if (/ownership differs|file transfer session metadata does not match start/i.test(message)) {
    return { detail: message, text: "Use the original transfer settings, including the owner and existing-file policy." };
  }
  if (/metadata (does not|did not) match|identity|source changed/i.test(message)) {
    return {
      detail: message,
      text: "The file has changed since this transfer began. Start it over.",
    };
  }
  // What the control plane has kept is checked while it is being saved.
  if (/^Artifact /.test(message)) {
    return {
      detail: message,
      text: "The file did not arrive complete, so nothing was saved. Try again.",
    };
  }
  const known = knownFileError(message);
  if (known) return { detail: message, text: known };
  if (error instanceof TransferStepIncomplete && error.reasons.size > 0) {
    const missing = error.reasons.size;
    const subject = missing === 1 ? "The server" : `${missing} servers`;
    return {
      detail: message,
      text: `${subject} did not confirm the transfer step. Check the job before resuming.`,
    };
  }
  // Messages of the transfer itself name jobs and offsets; only the plain
  // ones are meant for people.
  return /\bjob\b|offset|hash|ACK|bytes;/.test(message)
    ? { detail: message, text: "The transfer broke off." }
    : { detail: null, text: message };
}
