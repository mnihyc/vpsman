import type { ReactNode } from "react";
import { JobLink, ServerLink } from "../../../console/navigation";
import { useByteCountFormatter } from "../../../panelDisplay";
import { CopyValue, Facts, Meter, Notice, Status, Time } from "../../../ui/display";
import { Disclosure } from "../../../ui/page";
import { WaitingReason } from "../WaitingNote";
import { useWaitingJobs } from "../waitingJobs";
import { speedLimitText } from "./transferChoice";
import {
  missingCopyText,
  recordPercent,
  type TransferRow,
} from "./transferRows";
import { KeepTransfer } from "./TransferRecovery";
import type { TransferLook } from "./useTransfers";

/** One transfer: how far it is, what went wrong, and what can be done. */
export function TransferDetails({
  actions,
  look,
  row,
}: {
  actions: ReactNode;
  look: TransferLook;
  row: TransferRow;
}) {
  const formatBytes = useByteCountFormatter();
  const { local, record } = row;
  const percent =
    local?.parted && local.sizeBytes
      ? Math.round((local.doneBytes / local.sizeBytes) * 100)
      : record && recordPercent(record);
  const missing = record && missingCopyText(record);
  const jobId = local?.jobId ?? record?.last_job_id ?? null;
  const waiting = useWaitingJobs().get(jobId ?? "");
  const hash = record?.sha256_hex;
  const limit = speedLimitText(record?.rate_limit_kbps ?? null);
  return (
    <div className="remDetails">
      {actions && <div className="btnRow">{actions}</div>}
      {local?.state === "failed" && local.error && (
        <Notice tone="bad">{local.error.text}</Notice>
      )}
      {waiting && <WaitingReason job={waiting} />}
      {missing && <Notice tone="info">{missing}</Notice>}
      {local && local.failedOn.length > 0 && (
        <Notice title="These servers did not get the file" tone="warn">
          <ul className="remPaths">
            {local.failedOn.map(({ clientId, text }) => (
              <li key={clientId}>
                <ServerLink id={clientId} />: {text}
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {local && local.unownedOn.length > 0 && (
        <Notice title="The owner was not set on these servers" tone="info">
          <ul className="remPaths">
            {local.unownedOn.map((clientId) => (
              <li key={clientId}>
                <ServerLink id={clientId} />
              </li>
            ))}
          </ul>
        </Notice>
      )}
      <Facts
        items={[
          {
            label: "State",
            value: (
              <>
                <Status pulse={look.active} tone={look.tone}>
                  {look.label}
                </Status>{" "}
                {local?.state !== "failed" && look.detail && (
                  <span className="muted num">{look.detail}</span>
                )}
              </>
            ),
          },
          ...(percent !== null && percent < 100
            ? [
                {
                  label: "Arrived",
                  value: (
                    <span className="remArrived">
                      <Meter
                        label={`${percent}% of ${row.name}`}
                        tone="accent"
                        value={percent}
                      />
                      <span className="num">{percent}%</span>
                    </span>
                  ),
                },
              ]
            : []),
          {
            label: row.direction === "upload" ? "Uploaded to" : "Downloaded from",
            value: (
              <ul className="remPaths">
                {row.clientIds.map((id) => (
                  <li key={id}>
                    <ServerLink id={id} />
                  </li>
                ))}
              </ul>
            ),
          },
          {
            label: "Path on the server",
            value: <CopyValue label="path" value={row.path} />,
          },
          {
            label: "Size",
            value:
              row.sizeBytes === null ? "Not known" : formatBytes(row.sizeBytes),
          },
          ...(limit ? [{ label: "Speed limit", value: limit }] : []),
          {
            label: local?.finishedAt === null ? "Started" : "Last change",
            value: <Time value={new Date(row.at).toISOString()} />,
          },
        ]}
      />
      {local?.parted && <KeepTransfer key={row.id} row={row}/>}
      <Disclosure label="Technical details">
        <Facts
          items={[
            ...(hash
              ? [
                  {
                    label: "SHA-256",
                    value: <CopyValue label="SHA-256" value={hash} />,
                  },
                ]
              : []),
            {
              label: "Transfer",
              value: <CopyValue label="id" value={row.sessionId} />,
            },
            ...(jobId
              ? [{ label: "Last job", value: <JobLink id={jobId} /> }]
              : []),
            ...(local?.error?.detail
              ? [{ label: "Error", value: local.error.detail }]
              : []),
          ]}
        />
      </Disclosure>
    </div>
  );
}
