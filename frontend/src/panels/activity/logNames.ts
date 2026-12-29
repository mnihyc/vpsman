import { auditClientIds, auditText, auditTexts } from "../../auditMetadata";
import { recordedName, type AuditNames } from "../../auditSentence";
import type {
  AuditLogRecord,
  OperatorView,
  ScheduleRecord,
} from "../../types";

/**
 * Most entries record only the id of what was changed. Others name it, above
 * all the one that created it, so the log explains itself. Rows come newest
 * first: after a renaming the newest name counts.
 */
export function logNames(
  rows: readonly AuditLogRecord[],
  /** The id itself for a server that is not in the fleet any more. */
  server: AuditNames["server"],
  {
    operators,
    schedules,
  }: {
    operators: ReadonlyArray<Pick<OperatorView, "id" | "username">>;
    schedules: ReadonlyArray<Pick<ScheduleRecord, "id" | "name">>;
  },
): AuditNames {
  const objects = new Map(
    schedules.map((schedule) => [`schedule:${schedule.id}`, schedule.name]),
  );
  const owners = new Map<string, string>();
  const formerServers = new Map<string, string>();
  const people = new Map(
    operators.map((operator) => [operator.id, operator.username]),
  );
  const learn = (
    names: Map<string, string>,
    id: string | null | undefined,
    name: string | null,
  ) => {
    if (id && name && !names.has(id)) names.set(id, name);
  };
  for (const row of rows) {
    const username = auditText(row, "operator_username");
    learn(people, row.actor_id, username);
    learn(
      people,
      auditText(row, "target_operator_id"),
      auditText(row, "target_operator_username"),
    );
    learn(owners, auditText(row, "operator_session_id"), username);
    learn(objects, row.target, recordedName(row));
    const displayName = auditTexts(row, [
      "new_display_name",
      "requested_display_name",
    ]);
    if (displayName) learn(formerServers, auditClientIds(row)[0], displayName);
  }
  return {
    object: (target) => objects.get(target) ?? null,
    person: (operatorId) => people.get(operatorId) ?? null,
    server: (clientId) => {
      const name = server(clientId);
      const former = formerServers.get(clientId);
      return name === clientId && former ? `${former} (${clientId})` : name;
    },
    sessionOwner: (sessionId) => owners.get(sessionId) ?? null,
  };
}
