import { RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { useEvidenceSearch } from "../../hooks/useEvidenceSearch";
import { useListMemory, useTableMemory } from "../../listMemory";
import type { useApprovalCounts } from "./useApprovalCounts";
import { PageSummary } from "../../ui/page";
import { approvalStatusLook, jobTypeLabel, sentence } from "../../jobLabels";
import { serverCount } from "../../runTargets";
import type { JobApprovalRecord } from "../../types";
import { Button, IconButton, ToolbarSelect } from "../../ui/controls";
import { Empty, Notice, Status, Time } from "../../ui/display";
import { formatMoment } from "../../utils";
import { ApprovalSheet } from "./ApprovalSheet";

/** Up to this many servers are named in the list. */
const NAMED = 2;

/** The scope limits the list only. An approval always names the full request. */
export function ApprovalList({
  approvals,
}: {
  approvals: ReturnType<typeof useApprovalCounts>;
}) {
  const [filter, setFilter] = useListMemory("approvals:status", "");
  const table = useTableMemory("approvals");
  const [opened, setOpened] = useState<JobApprovalRecord | null>(null);
  const { scope } = useConsole();
  const { name } = useServers();
  const { rows, remote, refresh } = useEvidenceSearch<JobApprovalRecord>(
    "/api/v1/job-approvals/search",
    "Search retained requests. Try requester = ops, state = awaiting_dispatch or requested >= now-7d.",
    filter || null,
  );
  const columns = useMemo(() => approvalColumns(name), [name]);
  const reload = () => {
    refresh();
    approvals.refresh();
  };
  const counts = approvals.counts;
  const filters = [
    { label: "Any", value: "" },
    {
      count: counts ? counts.pending + counts.awaiting_dispatch : undefined,
      label: "Needs action",
      value: "state in [pending, awaiting_dispatch]",
    },
    {
      count: counts?.pending,
      label: "Waiting for approval",
      value: "state = pending",
    },
    {
      count: counts?.awaiting_dispatch,
      label: "Approved, not started",
      value: "state = awaiting_dispatch",
    },
    { label: "Approved", value: "state = approved" },
    { label: "Rejected", value: "state = rejected" },
  ];
  return (
    <>
      <PageSummary>
        {[
          counts &&
            counts.pending > 0 &&
            `${counts.pending} waiting for approval`,
          counts &&
            counts.awaiting_dispatch > 0 &&
            `${counts.awaiting_dispatch} approved but not started`,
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
        {...table}
        columns={columns}
        empty={
          filter ? (
            <Empty title="No matching requests" />
          ) : (
            <Empty title="Nothing has been requested for approval">
              A job can be requested through the API instead of being started.
              It waits here, with its servers and its risk, until somebody
              approves or rejects it. Jobs started in this console do not need
              that.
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
            <ToolbarSelect
              idle=""
              label="Status"
              onChange={setFilter}
              options={filters}
              value={filter}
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

function approvalColumns(
  name: (clientId: string) => string,
): ConsoleDataGridColumn<JobApprovalRecord>[] {
  return [
    {
      cell: (approval) => (
        <span className="jobIdentity">
          <span>{jobTypeLabel(approval.command_type)}</span>
          <small>
            <span className="code" title={approval.job_id}>
              {approval.job_id.slice(0, 8)}
            </span>
            {approval.privileged && " · Privileged"}
          </small>
        </span>
      ),
      header: "Job",
      id: "command",
      searchValue: (approval) =>
        `${jobTypeLabel(approval.command_type)} ${approval.command_type} ${approval.job_id} ${approval.id}`,
      sortValue: (approval) => jobTypeLabel(approval.command_type),
      width: "fit",
    },
    {
      cell: (approval) => {
        const look = approvalStatusLook(approval);
        return <Status tone={look.tone}>{look.label}</Status>;
      },
      header: "Status",
      id: "status",
      mobileState: true,
      searchValue: (approval) =>
        `${approvalStatusLook(approval).label} ${approval.status}`,
      sortValue: (approval) => approval.status,
      width: "fit",
    },
    {
      cell: (approval) => {
        const ids = approval.target_client_ids;
        return (
          <span className="jobIdentity">
            <span>
              {ids.length === 1
                ? name(ids[0])
                : serverCount(approval.target_count)}
            </span>
            <small>
              {ids.length > 1 && ids.length <= NAMED
                ? ids.map(name).join(", ")
                : approval.selector_expression || "A fixed list"}
            </small>
          </span>
        );
      },
      header: "Servers",
      id: "scope",
      minSize: 150,
      searchValue: (approval) =>
        `${approval.selector_expression} ${approval.target_client_ids.join(" ")}`,
      size: 220,
      sortValue: (approval) => approval.target_count,
      width: "grow",
    },
    {
      cell: (approval) => (
        <span className="jobIdentity">
          <Status
            tone={
              approval.destructive
                ? "warn"
                : approval.privileged
                  ? "info"
                  : "off"
            }
          >
            {sentence(approval.risk)}
          </Status>
          {approval.force_unprivileged && (
            <small>Also on agents without root</small>
          )}
        </span>
      ),
      header: "Risk",
      hideBelow: 1000,
      id: "risk",
      searchValue: (approval) => approval.risk,
      sortValue: (approval) => approval.risk,
      width: "fit",
    },
    {
      cell: (approval) => (
        <span className="jobIdentity">
          <span>{approval.requester_username}</span>
          <small>{sentence(approval.requester_role)}</small>
        </span>
      ),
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
      size: 320,
      sortValue: (approval) => approval.request_reason ?? "",
      width: "grow",
    },
    {
      cell: (approval) => (
        <span className="jobIdentity">
          <Time value={approval.requested_at} />
          <small>{formatMoment(approval.requested_at)}</small>
        </span>
      ),
      header: "Asked",
      hideBelow: 787,
      id: "requested",
      mobileValue: true,
      searchValue: (approval) => approval.requested_at,
      sortValue: (approval) => approval.requested_at,
      width: "fit",
    },
  ];
}
