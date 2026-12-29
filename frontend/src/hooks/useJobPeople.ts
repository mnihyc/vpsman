import { useEffect, useRef } from "react";
import { useConsole } from "../console/ConsoleContext";
import type { JobHistoryRecord } from "../types";

/**
 * Reads the names of the schedules and operators behind these jobs, once,
 * when one of them is not known yet.
 */
export function useJobPeople(jobs: readonly JobHistoryRecord[]): void {
  const { dashboard, permissions } = useConsole();
  const { loadSchedules, loadTeam, operator, operators, schedules } = dashboard;
  const asked = useRef({ operators: false, schedules: false });
  const needsSchedules =
    permissions.readSchedules &&
    jobs.some(
      ({ source_schedule_id }) =>
        source_schedule_id !== null &&
        !schedules.some(({ id }) => id === source_schedule_id),
    );
  const needsOperators =
    permissions.admin &&
    jobs.some(
      ({ actor_id }) =>
        actor_id !== null &&
        actor_id !== operator?.id &&
        !operators.some(({ id }) => id === actor_id),
    );
  useEffect(() => {
    if (needsSchedules && !asked.current.schedules) {
      asked.current.schedules = true;
      void loadSchedules();
    }
  }, [loadSchedules, needsSchedules]);
  useEffect(() => {
    if (needsOperators && !asked.current.operators) {
      asked.current.operators = true;
      void loadTeam();
    }
  }, [loadTeam, needsOperators]);
}
