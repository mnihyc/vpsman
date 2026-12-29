import { ApiResponseError } from "./api";

/** An error in words a person can act on. */
export function errorText(error: unknown): string {
  if (error instanceof ApiResponseError) {
    const [summary] = error.message.split(` (${error.status})`);
    // What the control plane adds may end like a sentence already.
    return `${summary.replace(/[.\s]+$/, "")}. ${error.recovery}`;
  }
  if (error instanceof Error && error.message) return error.message;
  return typeof error === "string" && error
    ? error
    : "Something went wrong. Try again.";
}
