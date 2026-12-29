import { RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { useEvidenceSearch } from "../../hooks/useEvidenceSearch";
import type { useApprovalCounts } from "./useApprovalCounts";
import { PageSummary } from "../../ui/page";
import { approvalStatusLook, jobTypeLabel } from "../../jobLabels";
import type { JobApprovalRecord } from "../../types";
import { Button, IconButton, Select } from "../../ui/controls";
import { Empty, Notice, Status, Time } from "../../ui/display";
import { ApprovalSheet } from "./ApprovalSheet";

const FILTERS = [
  { label: "All requests", value: "" },
  { label: "Needs action", value: "state in [pending, awaiting_dispatch]" },
  { label: "Waiting for approval", value: "state = pending" },
  { label: "Awaiting dispatch", value: "state = awaiting_dispatch" },
  { label: "Dispatched", value: "state = approved" },
  { label: "Rejected", value: "state = rejected" },
];

/** The scope limits the list only. An approval always names the full request. */
export function ApprovalList({
  approvals,
}: {
  approvals: ReturnType<typeof useApprovalCounts>;
}) {
  const [filter, setFilter] = useState("");
  const [opened, setOpened] = useState<JobApprovalRecord | null>(null);
  const { scope } = useConsole();
  const { rows, remote, refresh } = useEvidenceSearch<JobApprovalRecord>(
    "/api/v1/job-approvals/search",
    "Search retained requests. Try requester = ops, state = awaiting_dispatch or requested >= now-7d.",
    filter || null,
  );
  const columns = useMemo(approvalColumns, []);
  const reload = () => {
    refresh();
    approvals.refresh();
  };
  const counts = approvals.counts;
  return (
    <>
      <PageSummary>
        {[
          counts &&
            counts.pending > 0 &&
            `${counts.pending} waiting for approval`,
          counts &&
            counts.awaiting_dispatch > 0 &&
            `${counts.awaiting_dispatch} awaiting dispatch`,
          scope.active && "Decisions apply to every server in each request",
        ]
          .filter(Boolean)
          .join(", ")}
      </PageSummary>
      {remote.error && !remote.queryError && (
        <div className="pageNotice">
          <Notice
            action={
              <Button busy={remote.loading} onClick={reload} size="sm">
                Try again
              </Button>
            }
            title={
              rows.length
                ? "The list could not be refreshed"
                : "The approvals could not be loaded"
            }
            tone="bad"
          >
            {remote.error}
          </Notice>
        </div>
      )}
      <ConsoleDataGrid
        columns={columns}
        empty={
          filter ? (
            <Empty title="No matching requests" />
          ) : (
            <Empty title="No requests for approval">
              Requests submitted for review through the API appear here.
            </Empty>
          )
        }
        fill
        getRowId={(approval) => approval.id}
        itemLabel="requests"
        onOpenRow={setOpened}
        remote={remote}
        rows={rows}
        searchPlaceholder="Requester, server, ID or reason"
        storageKey="vpsman.jobs.approvals"
        title="Requests for approval"
        toolbarActions={
          <>
            <Select
              aria-label="Approval status"
              options={FILTERS}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
            <IconButton
              busy={remote.loading}
              icon={RefreshCw}
              label="Refresh"
              onClick={reload}
            />
          </>
        }
      />
      {opened && (
        <ApprovalSheet
          approval={rows.find((item) => item.id === opened.id) ?? opened}
          key={opened.id}
          onClose={() => setOpened(null)}
          onChange={reload}
        />
      )}
    </>
  );
}

function approvalColumns(): ConsoleDataGridColumn<JobApprovalRecord>[] {
  return [
    {
      cell: (approval) => jobTypeLabel(approval.command_type),
      header: "Job",
      id: "command",
      searchValue: (approval) =>
        `${jobTypeLabel(approval.command_type)} ${approval.command_type} ${approval.job_id} ${approval.id}`,
      sortValue: (approval) => jobTypeLabel(approval.command_type),
      width: "fit",
    },
    {
      cell: (approval) => {
        if (approval.status === "approved" && approval.job_recorded === false) {
          return <Status tone="warn">Awaiting dispatch</Status>;
        }
        const look = approvalStatusLook(approval.status);
        return <Status tone={look.tone}>{look.label}</Status>;
      },
      header: "Status",
      id: "status",
      mobileState: true,
      searchValue: (approval) =>
        `${approvalStatusLook(approval.status).label} ${approval.status}`,
      sortValue: (approval) => approval.status,
      width: "fit",
    },
    {
      align: "end",
      cell: (approval) => approval.target_count.toLocaleString(),
      header: "Servers",
      id: "scope",
      searchValue: (approval) =>
        `${approval.selector_expression} ${approval.target_client_ids.join(" ")}`,
      sortValue: (approval) => approval.target_count,
      width: "fit",
    },
    {
      cell: (approval) => approval.requester_username,
      header: "Asked by",
      id: "requester",
      searchValue: (approval) =>
        `${approval.requester_username} ${approval.requester_role}`,
      sortValue: (approval) => approval.requester_username,
      width: "fit",
    },
    {
      cell: (approval) =>
        approval.request_reason ?? <span className="muted">–</span>,
      header: "Why",
      id: "reason",
      searchValue: (approval) =>
        `${approval.request_reason ?? ""} ${approval.risk}`,
      sortValue: (approval) => approval.request_reason ?? "",
      width: "grow",
    },
    {
      cell: (approval) => <Time value={approval.requested_at} />,
      header: "Asked",
      id: "requested",
      searchValue: (approval) => approval.requested_at,
      sortValue: (approval) => approval.requested_at,
      width: "fit",
    },
  ];
}
