import { ApiResponseError, ApiTransportError } from "./api";
import { wasRefused } from "./runRequest";

/** Somebody waits for the answer, so two more attempts have to do. */
export const SHORT_PATIENCE_MS: readonly number[] = [500, 1_500];
/** A transfer of a thousand parts must not end because of one bad moment. */
export const LONG_PATIENCE_MS: readonly number[] = [
  1_000, 2_000, 4_000, 8_000, 15_000,
];

/**
 * Sends a job again when the control plane failed or did not answer. `send`
 * has to keep the job id and to sign anew each time: a signature counts once,
 * and the id makes the control plane answer with the job it already has when
 * the first attempt did work after all.
 */
export async function sendPatiently<Answer>(
  send: () => Promise<Answer>,
  delaysMs: readonly number[],
): Promise<Answer> {
  for (const delay of delaysMs) {
    try {
      return await send();
    } catch (error) {
      if (!isPassing(error)) throw error;
      await new Promise((resolve) => globalThis.setTimeout(resolve, delay));
    }
  }
  return send();
}

/** The control plane had a bad moment, rather than a reason to say no. */
function isPassing(error: unknown): boolean {
  return (
    error instanceof ApiTransportError ||
    (error instanceof ApiResponseError && !wasRefused(error))
  );
}
