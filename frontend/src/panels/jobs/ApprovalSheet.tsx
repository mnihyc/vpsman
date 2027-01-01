import { useRef, useState } from "react";
import { apiPost } from "../../api";
import { ServerNames } from "../../components/ServerPicker";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation, useServers } from "../../console/navigation";
import { errorText } from "../../errorText";
import { useOneAtATime } from "../../hooks/useOneAtATime";
import {
  approvalStatusLook,
  durationText,
  jobTypeLabel,
  sentence,
} from "../../jobLabels";
import { storedOperation } from "../../operationText";
import { serverCount } from "../../runTargets";
import type { JobApprovalRecord } from "../../types";
import { Button, Field, TextArea } from "../../ui/controls";
import {
  CodeBlock,
  CopyValue,
  Facts,
  Notice,
  Status,
  Time,
  toast,
} from "../../ui/display";
import { focusFirstMistake } from "../../ui/firstMistake";
import { FormNotice } from "../../ui/FormNotice";
import { Sheet } from "../../ui/overlays";
import { Disclosure } from "../../ui/page";
import { StoredRequest } from "./SubmittedRequest";

const NOTE_MAX_LENGTH = 1024;

/** One request for approval: what it would do, and the decision about it. */
export function ApprovalSheet({
  approval: listed,
  onChange,
  onClose,
}: {
  approval: JobApprovalRecord;
  onChange: () => void;
  onClose: () => void;
}) {
  const { dashboard, permissions } = useConsole();
  const { openJob } = useNavigation();
  const once = useOneAtATime();
  const sheetRef = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState("");
  const [noteMissing, setNoteMissing] = useState(false);
  const [deciding, setDeciding] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState<JobApprovalRecord | null>(null);
  const [unknown, setUnknown] = useState(false);
  const [checking, setChecking] = useState(false);
  // A read of the current page can arrive before an earlier decision is
  // published. Never put a decided request back into the pending state.
  const approval =
    checked && (listed.status === "pending" || checked.job_recorded)
      ? checked
      : listed;
  const pending = approval.status === "pending";
  const retry =
    approval.status === "approved" && approval.job_recorded === false;
  const look = approvalStatusLook(approval);

  async function checkDecision() {
    setChecking(true);
    try {
      const reply = await apiPost<{ rows: JobApprovalRecord[] }>(
        "/api/v1/job-approvals/search",
        dashboard.apiToken,
        { q: `id = ${approval.id}`, limit: 1 },
      );
      const record = reply.rows.find(
        (row) => row.id === approval.id && row.job_id === approval.job_id,
      );
      setUnknown(!record);
      if (record) {
        setChecked(record);
        if (record.status === "rejected" || record.job_recorded) setError(null);
      }
    } catch {
      setUnknown(true);
    } finally {
      setChecking(false);
      onChange();
    }
  }

  async function decide(decision: "approve" | "reject") {
    const reason = retry ? null : note.trim() || null;
    if (decision === "reject" && !reason) {
      setNoteMissing(true);
      focusFirstMistake(sheetRef.current);
      return;
    }
    setDeciding(decision);
    setError(null);
    try {
      const { job } =
        decision === "approve"
          ? await dashboard.approveJobApproval(approval.id, {
              confirmed: true,
              reason,
            })
          : await dashboard.rejectJobApproval(approval.id, {
              confirmed: true,
              reason,
            });
      toast({
        title: retry
          ? "Job submitted"
          : decision === "approve"
            ? "Approved"
            : "Rejected",
        tone: "info",
      });
      onChange();
      onClose();
      if (job) openJob(job.job_id);
    } catch (failure) {
      // A decision can commit even when dispatch fails or its reply is lost.
      setError(errorText(failure));
      await checkDecision();
      setDeciding(null);
    }
  }

  return (
    <Sheet
      closeDisabled={deciding !== null}
      footer={
        !unknown &&
        (pending || retry) &&
        permissions.runJobs && (
          <>
            {pending && (
              <Button
                busy={deciding === "reject"}
                disabled={deciding !== null}
                onClick={() => void once(() => decide("reject"))}
              >
                Reject
              </Button>
            )}
            <Button
              busy={deciding === "approve"}
              disabled={deciding !== null}
              onClick={() => void once(() => decide("approve"))}
              variant={approval.destructive ? "danger" : "primary"}
            >
              {retry ? "Retry dispatch" : "Approve and run"}
            </Button>
          </>
        )
      }
      keepOnOutsideClick={note.trim() !== ""}
      onClose={onClose}
      open
      size="lg"
      title={jobTypeLabel(approval.command_type)}
    >
      <div className="approval" ref={sheetRef}>
        <Facts
          items={[
            {
              label: "Status",
              value: <Status tone={look.tone}>{look.label}</Status>,
            },
            {
              label: "Servers",
              value: <ApprovalServers approval={approval} />,
            },
            {
              label: "Asked by",
              value: `${approval.requester_username} (${approval.requester_role})`,
            },
            { label: "Asked", value: <Time value={approval.requested_at} /> },
            {
              label: "Why",
              value: approval.request_reason ?? "No reason given",
            },
            { label: "Risk", value: sentence(approval.risk) },
            {
              label: "Time limit",
              value: durationText(approval.max_timeout_secs),
            },
            !pending && {
              label: look.label,
              value: (
                <>
                  <Time value={approval.decided_at} /> by{" "}
                  {approval.decision_username ?? "an operator"}
                </>
              ),
            },
            !pending &&
              approval.decision_reason !== null && {
                label: "Note",
                value: approval.decision_reason,
              },
            approval.status === "approved" &&
              !retry && {
                label: "Job",
                value: (
                  <Button
                    onClick={() => openJob(approval.job_id)}
                    variant="link"
                  >
                    Open the job
                  </Button>
                ),
              },
          ]}
        />
        {/* What is decided on is always in sight. */}
        <StoredRequest
          load={async () =>
            storedOperation(
              (await dashboard.loadJobApprovalRequest(approval.id)).operation,
            )
          }
        />
        <Disclosure label="Technical details">
          <Facts
            items={[
              {
                label: "Servers chosen by",
                value: approval.selector_expression ? (
                  <CodeBlock copyLabel={null} wrap>
                    {approval.selector_expression}
                  </CodeBlock>
                ) : (
                  "A fixed list"
                ),
              },
              {
                label: "Job ID",
                value: <CopyValue label="job ID" value={approval.job_id} />,
              },
              {
                label: "Approval ID",
                value: <CopyValue label="approval ID" value={approval.id} />,
              },
              {
                label: "Request hash",
                value: (
                  <CopyValue
                    label="request hash"
                    value={approval.payload_hash}
                  />
                ),
              },
              {
                label: "Fingerprint",
                value: (
                  <CopyValue
                    label="fingerprint"
                    value={approval.request_fingerprint}
                  />
                ),
              },
            ]}
          />
        </Disclosure>
        {pending && permissions.runJobs && (
          <Field
            error={noteMissing ? "Say why it is rejected" : undefined}
            hint="Needed to reject. It is kept with the decision."
            label="Note"
          >
            <TextArea
              disabled={deciding !== null}
              maxLength={NOTE_MAX_LENGTH}
              onChange={(event) => {
                setNote(event.target.value);
                setNoteMissing(false);
              }}
              rows={3}
              value={note}
            />
          </Field>
        )}
        {retry && (
          <Notice tone="warn" title="Approved, not started">
            No job has been recorded for this approval. Retrying uses the same
            request and job ID. The decision stays on record.
          </Notice>
        )}
        {unknown && (
          <FormNotice
            action={
              <Button busy={checking} onClick={() => void checkDecision()}>
                Check status
              </Button>
            }
            title="The decision may already be saved"
            tone="warn"
          >
            Check its current status before sending it again.
          </FormNotice>
        )}
        {error && !unknown && (
          <FormNotice
            tone="bad"
            title={
              retry ? "Dispatch failed" : "The request could not be confirmed"
            }
          >
            {error}
          </FormNotice>
        )}
      </div>
    </Sheet>
  );
}

/** The exact servers the approval is for, those that are gone included. */
function ApprovalServers({ approval }: { approval: JobApprovalRecord }) {
  const { byId, name } = useServers();
  const ids = approval.target_client_ids;
  if (ids.length <= 3) return <>{ids.map(name).join(", ")}</>;
  const gone = ids.filter((id) => !byId.has(id));
  return (
    <>
      <ServerNames servers={ids.flatMap((id) => byId.get(id) ?? [])}>
        {serverCount(ids.length)}
      </ServerNames>
      {gone.length > 0 &&
        `, ${gone.length} of them no longer in the inventory: ${gone.join(", ")}`}
    </>
  );
}
