import { RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { FLEET_DETAIL_LIMIT } from "../../constants";
import { approvalStatusLook, jobTypeLabel } from "../../jobLabels";
import type { JobApprovalRecord } from "../../types";
import { Button, IconButton } from "../../ui/controls";
import { Empty, Notice, Status, Time } from "../../ui/display";
import { ApprovalSheet } from "./ApprovalSheet";

/** Jobs that somebody asked for and that wait for a second person. */
export function ApprovalList({
  loaded,
}: {
  /** They have been read at least once. */
  loaded: boolean;
}) {
  const { jobApprovals, jobSourcesError, jobSourcesLoading, loadJobApprovals } =
    useConsole().dashboard;
  const loading = jobSourcesLoading(["jobApprovals"]);
  const error = jobSourcesError(["jobApprovals"]);
  const [openId, setOpenId] = useState<string | null>(null);
  const opened = jobApprovals.find(({ id }) => id === openId);
  const columns = useMemo(approvalColumns, []);
  return (
    <>
      {error && (
        <div className="pageNotice">
          <Notice
            action={
              <Button
                busy={loading}
                onClick={() => void loadJobApprovals()}
                size="sm"
              >
                Try again
              </Button>
            }
            title={
              jobApprovals.length > 0
                ? "The list could not be refreshed"
                : "The approvals could not be loaded"
            }
            tone="bad"
          >
            {error}
          </Notice>
        </div>
      )}
      <ConsoleDataGrid
        columns={columns}
        defaultSorting={[{ desc: true, id: "requested" }]}
        empty={
          <Empty title="Nothing waits for approval">
            Jobs that another program asks for through the API show up here
            when they need a second person.
          </Empty>
        }
        fill
        getRowId={(approval) => approval.id}
        itemLabel="requests"
        loading={!loaded}
        onOpenRow={(approval) => setOpenId(approval.id)}
        rows={jobApprovals}
        rowsTruncated={jobApprovals.length >= FLEET_DETAIL_LIMIT}
        storageKey="vpsman.jobs.approvals"
        title="Requests for approval"
        toolbarActions={
          <IconButton
            busy={loading}
            icon={RefreshCw}
            label="Refresh"
            onClick={() => void loadJobApprovals()}
          />
        }
      />
      {opened && (
        <ApprovalSheet
          approval={opened}
          key={opened.id}
          onClose={() => setOpenId(null)}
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
      // Those that wait come first, however long ago they were asked for.
      sortValue: (approval) => (approval.status === "pending" ? 0 : 1),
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
      id: "risk",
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
