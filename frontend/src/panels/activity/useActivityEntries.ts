import { useMemo } from "react";
import type { ActivityQuery } from "../../api";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { terminalKey } from "../remote/terminal/sessionModel";
import { useJobPeople } from "../../hooks/useJobPeople";
import { activityEntries, oldestResult } from "./activityLog";
import { logNames } from "./logNames";
import { useActivityLog } from "./useActivityLog";
import { useServerJobs } from "./useServerJobs";

/**
 * The log as lines, with the names of what its entries are about. For one
 * server, a line gives the result there.
 */
export function useActivityEntries(
  searches: readonly ActivityQuery[],
  clientId: string | null,
) {
  const { jobs, operators, schedules, terminalSessions } =
    useConsole().dashboard;
  const { name } = useServers();
  const log = useActivityLog(searches);
  const { rows } = log;
  const ofServer = useServerJobs(
    clientId,
    useMemo(
      () => (clientId === null ? null : oldestResult(rows, clientId)),
      [clientId, rows],
    ),
  );
  useJobPeople(ofServer.jobs);
  const names = useMemo(
    () => logNames(rows, name, { operators, schedules }),
    [name, operators, rows, schedules],
  );
  const entries = useMemo(
    () =>
      ofServer.ready
        ? activityEntries(
            rows,
            // A job that every page knows is kept up to date.
            new Map([...ofServer.jobs, ...jobs].map((job) => [job.id, job])),
            new Map(
              terminalSessions.map((session) => [
                terminalKey(session),
                session,
              ]),
            ),
            names,
            clientId,
          )
        : [],
    [
      clientId,
      jobs,
      names,
      ofServer.jobs,
      ofServer.ready,
      rows,
      terminalSessions,
    ],
  );
  return {
    entries,
    log: {
      ...log,
      error: log.error ?? ofServer.error,
      loading: log.loading || ofServer.reading,
      retry: () => {
        log.loadOlder?.();
        ofServer.retry();
      },
    },
    names,
  };
}
