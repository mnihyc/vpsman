import { JobLink, ServerLink } from "../../../console/navigation";
import { durationText } from "../../../jobLabels";
import { useByteCountFormatter } from "../../../panelDisplay";
import type { TerminalSessionRecord } from "../../../typesTerminal";
import { CopyValue, Facts, Status, Time } from "../../../ui/display";
import { Sheet } from "../../../ui/overlays";
import { terminalEndText, terminalStateLook } from "./sessionModel";

export function TerminalDetails({
  onClose,
  record,
}: {
  onClose: () => void;
  /** Null while closed. */
  record: TerminalSessionRecord | null;
}) {
  const formatBytes = useByteCountFormatter();
  const look = record && terminalStateLook(record);
  return (
    <Sheet onClose={onClose} open={record !== null} title="Terminal">
      {record && look && (
        <Facts
          items={[
            { label: "Server", value: <ServerLink id={record.client_id} /> },
            {
              label: "State",
              value: (
                <>
                  <Status pulse={look.active} tone={look.tone}>
                    {look.label}
                  </Status>{" "}
                  <span className="muted">{terminalEndText(record)}</span>
                </>
              ),
            },
            { label: "Program", value: <code>{record.argv.join(" ")}</code> },
            Boolean(record.cwd) && {
              label: "Started in",
              value: <code>{record.cwd}</code>,
            },
            {
              label: "Opened",
              value: <Time empty="Not opened" value={record.opened_at} />,
            },
            {
              label: "Last activity",
              value: <Time value={record.observed_at} />,
            },
            record.idle_timeout_secs !== null && {
              label: "Closes after",
              value: `${durationText(record.idle_timeout_secs)} without typing`,
            },
            record.output_retained_bytes !== null && {
              label: "Output kept",
              value: `${formatBytes(record.output_retained_bytes)}${
                record.flow_window_bytes
                  ? ` of at most ${formatBytes(record.flow_window_bytes)}`
                  : ""
              }`,
            },
            {
              label: "Session ID",
              value: <CopyValue label="session ID" value={record.session_id} />,
            },
            { label: "Opened by", value: <JobLink id={record.job_id} /> },
          ]}
        />
      )}
    </Sheet>
  );
}
