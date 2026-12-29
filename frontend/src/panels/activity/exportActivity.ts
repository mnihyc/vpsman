import { auditServers, type AuditNames } from "../../auditSentence";
import { presentAudit } from "../../auditPresentation";
import { saveBlob } from "../../saveBlob";
import type { AuditLogRecord } from "../../types";
import { getPreferredTimeZone, timestampMillis } from "../../utils";
import { calendarDay, recordedResult } from "./activityLog";

/** One line for each entry of the log, also for those shown as one row. */
export function activityCsv(
  audits: readonly AuditLogRecord[],
  names: AuditNames,
): string {
  const rows = audits.map((audit) => {
    const entry = presentAudit(audit, names);
    return [
      isoTime(audit.created_at),
      entry.actor,
      entry.what,
      auditServers(audit, names) ?? "",
      recordedResult(audit)?.label ?? "",
      entry.sourceIp ?? "",
      audit.action,
      audit.target,
      audit.id,
      entry.references.find((reference) => reference.kind === "job")?.id ?? "",
    ];
  });
  return [
    [
      "Time",
      "Who",
      "What",
      "Servers",
      "Result",
      "From",
      "Action",
      "Target",
      "Event ID",
      "Job ID",
    ],
    ...rows,
  ]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");
}

function isoTime(value: string): string {
  const time = timestampMillis(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : value;
}

/** Quoted where needed, and never read as a formula by a spreadsheet. */
function csvCell(value: string): string {
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function saveActivity(
  format: "csv" | "json",
  audits: readonly AuditLogRecord[],
  names: AuditNames,
): void {
  const day = calendarDay(new Date().toISOString(), getPreferredTimeZone());
  saveBlob(
    format === "csv"
      ? new Blob([activityCsv(audits, names)], { type: "text/csv" })
      : new Blob([JSON.stringify(audits, null, 2)], {
          type: "application/json",
        }),
    `vpsman-activity-${day}.${format}`,
  );
}
