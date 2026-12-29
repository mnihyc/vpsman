import { useState } from "react";
import { useSteadyRefresh } from "../../hooks/useSteadyRefresh";
import { HeldBack } from "../jobs/HeldBack";

/** What is in the way may change while the job itself still waits. */
const LOOK_AGAIN_MS = 15_000;

/** What a server does first, while a job for it is still queued. */
export function JobWaits({
  clientId,
  jobId,
}: {
  clientId: string;
  jobId: string;
}) {
  const [looks, setLooks] = useState(0);
  useSteadyRefresh(() => setLooks((count) => count + 1), LOOK_AGAIN_MS);
  return <HeldBack clientIds={[clientId]} jobId={jobId} version={looks} />;
}
