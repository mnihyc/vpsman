import { useEffect, useRef, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { ServerLink } from "../../console/navigation";
import { useErrorLines } from "../../hooks/useErrorLines";
import { groupResults } from "../../jobResults";
import type { JobTargetRecord } from "../../types";
import { LoadingRows } from "../../ui/display";
import { SheetPart } from "./SheetPart";

/** More servers than this are counted, more reasons are left to the job. */
const SHOWN = 3;
const ENDED = () => false;

/**
 * An alert about a job only knows how many servers it had. The job says on
 * which of them it went wrong, and why. Mount it once per job (`key={jobId}`).
 */
export function JobServers({ jobId }: { jobId: string }) {
  const { loadJobTargets } = useConsole().dashboard;
  const load = useRef(loadJobTargets);
  load.current = loadJobTargets;
  const [targets, setTargets] = useState<JobTargetRecord[]>([]);
  const [state, setState] = useState<"known" | "loading" | "unknown">("loading");
  const errors = useErrorLines(jobId, targets);

  useEffect(() => {
    let current = true;
    load.current(jobId).then(
      (found) => {
        if (!current) return;
        setTargets(found);
        setState("known");
      },
      () => {
        if (current) setState("unknown");
      },
    );
    return () => {
      current = false;
    };
  }, [jobId]);

  if (state !== "known") {
    return (
      <SheetPart title="Servers">
        {state === "loading" ? (
          <LoadingRows label="Loading the servers of the job" rows={1} />
        ) : (
          <p className="muted">They could not be loaded.</p>
        )}
      </SheetPart>
    );
  }
  if (targets.length === 0) return null;
  const groups = groupResults(targets, ENDED, { errors });
  const problems = groups.filter(({ look }) => look.tone !== "ok");
  // A job can fail although every server says that it is done.
  const told = problems.length > 0 ? problems : groups;
  const others =
    targets.length -
    told.reduce((sum, { clientIds }) => sum + clientIds.length, 0);
  return (
    <SheetPart title="Servers">
      <ul className="alertNames">
        {told.slice(0, SHOWN).map(({ clientIds, key, look, preview, reason }) => (
          <li key={key}>
            {clientIds.length > SHOWN ? (
              <strong>{clientIds.length} servers</strong>
            ) : (
              clientIds.map((id) => <ServerLink id={id} key={id} />)
            )}
            <span>{reason ?? look.label}</span>
            {preview && <code>{preview}</code>}
          </li>
        ))}
        {told.length > SHOWN && (
          <li className="muted">
            {told.length - SHOWN} more reasons on the job's page
          </li>
        )}
      </ul>
      {others > 0 && (
        <p className="muted">
          It succeeded on {others} other {others === 1 ? "server" : "servers"}.
        </p>
      )}
    </SheetPart>
  );
}
