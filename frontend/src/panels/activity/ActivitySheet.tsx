import { ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ApiResponseError } from "../../api";
import {
  auditNumber,
  auditText,
  auditTexts,
  readableCode,
} from "../../auditMetadata";
import { presentAudit, type AuditReference } from "../../auditPresentation";
import {
  auditServers,
  recordedName,
  type AuditNames,
} from "../../auditSentence";
import { useConsole } from "../../console/ConsoleContext";
import {
  RouteButton,
  RouteLink,
  ServerLink,
  useNavigation,
  useServers,
} from "../../console/navigation";
import { errorText } from "../../errorText";
import type { AuditLogRecord } from "../../types";
import { Button } from "../../ui/controls";
import {
  CodeBlock,
  CopyValue,
  Empty,
  Facts,
  LoadingRows,
  Status,
} from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { Disclosure } from "../../ui/page";
import {
  formatFullTime,
  getPreferredTimeZone,
  timestampMillis,
} from "../../utils";
import { deviceLabel } from "../access/sessions";
import { targetLink } from "./activityLinks";
import {
  activityEntries,
  calendarDay,
  type ActivityEntry,
  recordedResult,
} from "./activityLog";

/** The entries of the log behind one line, and where they lead. */
export function ActivitySheet({
  clientId,
  entries,
  id,
  names,
  onClose,
  rows,
}: {
  clientId?: string;
  entries: readonly ActivityEntry[];
  id: string;
  names: AuditNames;
  onClose: () => void;
  rows: readonly AuditLogRecord[];
}) {
  const line = entries.find((entry) => entry.id === id);
  const inLoaded = line ? undefined : rows.find((row) => row.id === id);
  const fetched = useSingleEntry(line || inLoaded ? null : id);
  const single = inLoaded ?? fetched.audit;
  const entry =
    line ??
    (single
      ? // On its own, not as part of its group: that is what was linked to.
        {
          ...activityEntries([single], NO_JOBS, NO_TERMINALS, names, null)[0],
          kind: "event" as const,
        }
      : undefined);

  if (!entry) {
    return (
      <Sheet onClose={onClose} open title="Activity">
        {fetched.failure ? (
          <Empty
            actions={
              fetched.missing ? undefined : (
                <Button onClick={fetched.retry}>Try again</Button>
              )
            }
            title={
              fetched.missing
                ? "This entry does not exist"
                : "This entry could not be loaded"
            }
          >
            {fetched.missing
              ? "It was removed by a cleanup, or the link is wrong."
              : fetched.failure}
          </Empty>
        ) : (
          <LoadingRows label="Loading the entry" rows={4} />
        )}
      </Sheet>
    );
  }
  return (
    <Sheet
      footer={<EntryLinks entry={entry} clientId={clientId} />}
      onClose={onClose}
      open
      title={entry.what}
    >
      <EntryDetails entry={entry} names={names} />
    </Sheet>
  );
}

const NO_JOBS = new Map();
const NO_TERMINALS = new Map();

/** Reads an entry that is not among the loaded ones. */
function useSingleEntry(id: string | null) {
  const { dashboard } = useConsole();
  const { loadAuditEvent } = dashboard;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{
    audit?: AuditLogRecord;
    failure?: string;
    missing?: boolean;
  }>({});
  useEffect(() => {
    if (id === null) return undefined;
    let current = true;
    setState({});
    loadAuditEvent(id).then(
      (audit) => {
        if (current && audit) setState({ audit });
      },
      (reason: unknown) => {
        if (!current) return;
        setState({
          failure: errorText(reason),
          missing: reason instanceof ApiResponseError && reason.status === 404,
        });
      },
    );
    return () => {
      current = false;
    };
  }, [attempt, id, loadAuditEvent]);
  return { ...state, retry: () => setAttempt(attempt + 1) };
}

function EntryLinks({
  entry,
  clientId,
}: {
  entry: ActivityEntry;
  clientId?: string;
}) {
  const { dashboard, permissions } = useConsole();
  const { route } = useNavigation();
  const { byId } = useServers();
  const { references } = presentAudit(entry.lead);
  const first = (kind: AuditReference["kind"]) =>
    references.find((reference) => reference.kind === kind)?.id;
  const job = first("job");
  const terminal =
    first("terminal") ??
    dashboard.terminalSessions.find((record) => record.job_id === job)
      ?.session_id;
  const schedule = first("schedule");
  const target = targetLink(entry.lead);
  const server = entry.clientIds.length === 1 ? entry.clientIds[0] : undefined;
  return (
    <>
      {server && byId.has(server) && route.item !== server && (
        <RouteButton item={server} subpage="instance_detail" view="Fleet">
          Open server
        </RouteButton>
      )}
      {schedule && target?.subpage !== "schedules" && (
        <RouteButton item={schedule} subpage="schedules" view="Automation">
          Open schedule
        </RouteButton>
      )}
      {target && (target.view !== "Access" || permissions.admin) && (
        <RouteButton
          item={target.item}
          subpage={target.subpage}
          view={target.view}
        >
          {target.label}
        </RouteButton>
      )}
      {entry.kind === "terminal" && server && terminal && (
        <RouteButton
          item={server}
          tab={terminal}
          subpage="terminal"
          view="Remote Operations"
        >
          Open terminal
        </RouteButton>
      )}
      {entry.kind !== "terminal" && job && (
        <RouteButton
          item={job}
          tab={
            clientId && entry.clientIds.includes(clientId)
              ? clientId
              : undefined
          }
          subpage="history"
          variant="primary"
          view="Jobs"
        >
          Open job
        </RouteButton>
      )}
    </>
  );
}

const SERVERS_SHOWN = 6;

const DETAIL_LABELS: Record<ActivityEntry["kind"], string> = {
  event: "Detail",
  "failed-sign-ins": "Repeated",
  job: "Started by",
  terminal: "Used for",
};

function EntryDetails({
  entry,
  names,
}: {
  entry: ActivityEntry;
  names: AuditNames;
}) {
  const { lead } = entry;
  const presentation = presentAudit(lead, names);
  // Every run of a schedule gives the same internal reason.
  const reason =
    lead.action === "schedule.due_materialized"
      ? null
      : auditTexts(lead, ["reason", "message", "write_error", "error"]);
  const device = deviceLabel(presentation.userAgent);
  const from = [presentation.sourceIp, device].filter(Boolean).join(", ");
  return (
    <div className="stack" data-gap="lg">
      <Facts
        items={[
          {
            label: "Who",
            value: (
              <span className="actInline">
                <span>
                  {entry.person}
                  {presentation.actorDetail && (
                    <span className="muted">, {presentation.actorDetail}</span>
                  )}
                </span>
                {presentation.actorId !== null && (
                  <RouteLink
                    subpage="events"
                    tab={`person:${presentation.actorId}`}
                    view="Audit"
                  >
                    Everything they did
                  </RouteLink>
                )}
              </span>
            ),
          },
          { label: "When", value: formatFullTime(entry.at) },
          entry.outcome && {
            label: "Result",
            value: (
              <Status tone={entry.outcome.tone}>{entry.outcome.label}</Status>
            ),
          },
          Boolean(reason) &&
            entry.kind !== "failed-sign-ins" && {
              label: "Reason",
              value: /^[a-z0-9_.]+$/.test(reason ?? "")
                ? readableCode(reason ?? "")
                : reason,
            },
          entry.clientIds.length > 0 && {
            label: entry.clientIds.length === 1 ? "Server" : "Servers",
            value: <Servers ids={entry.clientIds} />,
          },
          Boolean(from) && { label: "From", value: from },
          entry.detail !== null && {
            label: DETAIL_LABELS[entry.kind],
            value: entry.detail,
          },
        ]}
      />
      {entry.audits.length > 1 ? (
        <Steps entry={entry} names={names} />
      ) : (
        <Disclosure label="Technical details">
          <RawEntry audit={lead} />
        </Disclosure>
      )}
    </div>
  );
}

function Servers({ ids }: { ids: string[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? ids : ids.slice(0, SERVERS_SHOWN);
  return (
    <span className="actInline">
      {shown.map((id) => (
        <ServerLink id={id} key={id} />
      ))}
      {shown.length < ids.length && (
        <Button onClick={() => setAll(true)} variant="link">
          {`and ${ids.length - shown.length} more`}
        </Button>
      )}
    </span>
  );
}

const STEPS_SHOWN = 12;

/** Every entry behind the line; for a job, its failures come first. */
function Steps({ entry, names }: { entry: ActivityEntry; names: AuditNames }) {
  const [all, setAll] = useState(false);
  const steps = useMemo(() => {
    if (entry.kind !== "job") return entry.audits;
    const isBad = (audit: AuditLogRecord) => {
      const tone = recordedResult(audit)?.tone;
      return tone === "bad" || tone === "warn";
    };
    return [
      ...entry.audits.filter(isBad),
      ...entry.audits.filter((audit) => !isBad(audit)),
    ];
  }, [entry]);
  const shown = all ? steps : steps.slice(0, STEPS_SHOWN);
  const timeZone = getPreferredTimeZone();
  const day = calendarDay(entry.at, timeZone);
  return (
    <section aria-label="Entries" className="stack" data-gap="sm">
      <h3>{entry.kind === "job" ? "What happened" : "All entries"}</h3>
      <div>
        {shown.map((audit) => (
          <Step
            audit={audit}
            key={audit.id}
            names={names}
            sameDay={calendarDay(audit.created_at, timeZone) === day}
          />
        ))}
      </div>
      {shown.length < steps.length && (
        <div className="btnRow">
          <Button onClick={() => setAll(true)}>
            {`Show all ${steps.length}`}
          </Button>
        </div>
      )}
    </section>
  );
}

/** What a job's own entries say, without repeating the job in each line. */
function stepTitle(audit: AuditLogRecord, names: AuditNames): string | null {
  if (audit.action === "job.target_result") return auditServers(audit, names);
  if (audit.action === "schedule.due_materialized") {
    return `Started by the schedule ${recordedName(audit) ?? ""}`.trim();
  }
  return audit.action === "job.dispatch_requested" ? "Requested" : null;
}

function clockWithSeconds(value: string): string {
  return new Date(timestampMillis(value)).toLocaleTimeString([], {
    timeZone: getPreferredTimeZone() ?? undefined,
  });
}

/** One entry of a group. Its raw form unfolds in place. */
function Step({
  audit,
  names,
  sameDay,
}: {
  audit: AuditLogRecord;
  names: AuditNames;
  sameDay: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { what } = presentAudit(audit, names);
  const outcome = recordedResult(audit);
  const exitCode = auditNumber(audit, "exit_code");
  const message = auditText(audit, "message");
  const detail = [
    exitCode !== null && exitCode !== 0 ? `Exit code ${exitCode}` : null,
    message && message !== "completed" ? message : null,
  ].filter(Boolean);
  return (
    <details
      className="actStep"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <ChevronRight aria-hidden />
        <span>
          {stepTitle(audit, names) ?? what}
          {detail.length > 0 && <small>{detail.join(", ")}</small>}
        </span>
        {outcome && <Status tone={outcome.tone}>{outcome.label}</Status>}
        <time
          dateTime={audit.created_at}
          title={formatFullTime(audit.created_at)}
        >
          {sameDay
            ? clockWithSeconds(audit.created_at)
            : formatFullTime(audit.created_at)}
        </time>
      </summary>
      {open && <RawEntry audit={audit} />}
    </details>
  );
}

const REFERENCE_LABELS: Record<AuditReference["kind"], string> = {
  gateway_session: "Connection ID",
  job: "Job ID",
  operator_session: "Sign-in session ID",
  schedule: "Schedule ID",
  terminal: "Terminal session ID",
};

/** The entry as it was recorded, for looking something up. */
function RawEntry({ audit }: { audit: AuditLogRecord }) {
  const presentation = presentAudit(audit);
  const recordedBy = [
    auditText(audit, "origin_kind"),
    auditText(audit, "component"),
  ].filter((part) => part !== null);
  return (
    <div className="stack">
      <Facts
        items={[
          { label: "Action", value: <code>{audit.action}</code> },
          { label: "Target", value: <code>{audit.target}</code> },
          {
            label: "Event ID",
            value: <CopyValue label="event ID" value={audit.id} />,
          },
          audit.command_hash !== null && {
            label: "Content hash",
            value: (
              <CopyValue label="content hash" value={audit.command_hash} />
            ),
          },
          ...presentation.references.map((reference) => ({
            label: REFERENCE_LABELS[reference.kind],
            value: (
              <CopyValue
                label={REFERENCE_LABELS[reference.kind]}
                value={reference.id}
              />
            ),
          })),
          recordedBy.length > 0 && {
            label: "Recorded by",
            value: recordedBy.map(readableCode).join(", "),
          },
          presentation.userAgent !== null && {
            label: "Browser reports",
            value: presentation.userAgent,
          },
        ]}
      />
      <CodeBlock wrap>{JSON.stringify(audit.metadata, null, 2)}</CodeBlock>
    </div>
  );
}
