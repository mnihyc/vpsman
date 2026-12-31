import type { ReactNode } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { JobLink, useNavigation, useServers } from "../../console/navigation";
import { useConsole } from "../../console/ConsoleContext";
import { serverCount } from "../../runTargets";
import type { RuntimeRetryTarget } from "../../types";
import { Button } from "../../ui/controls";
import { hasPermission } from "../access/permissions";
import { Status } from "../../ui/display";
import { Section } from "../../ui/page";
import { useRetrySettings } from "./useRetrySettings";
import {
  retryTarget,
  confirmationJob,
  syncRank,
  type SyncLook,
} from "./syncState";
import { useApplyProgress, type SavedChange } from "./useApplyProgress";

type ResultRow = {
  clientId: string;
  look: SyncLook;
  name: string;
  revision?: string;
  job: string | null;
  retry: RuntimeRetryTarget | null;
};

/** Which servers run the new settings by now. Leaving this page is safe. */
export function ApplyResult({
  actions,
  change,
  onChange,
  title,
}: {
  actions?: ReactNode;
  change: SavedChange;
  onChange: (change: SavedChange) => void;
  title: string;
}) {
  const { dashboard } = useConsole();
  const { go, href } = useNavigation();
  const { name } = useServers();
  const { looks, settled } = useApplyProgress(change);
  const recovery = useRetrySettings();
  const jobs = hasPermission(dashboard.operator?.scopes ?? [], "jobs:read");
  const saved = new Map(change.outcomes.map((item) => [item.client_id, item]));
  const reports = new Map(
    dashboard.runtimeConfigApplyStates.map((item) => [item.client_id, item]),
  );
  const rows = [...looks].map(([clientId, look]): ResultRow => {
    const report = reports.get(clientId);
    const outcome = saved.get(clientId);
    const revision = outcome?.desired_revision;
    return {
      clientId,
      look,
      name: name(clientId),
      revision,
      job: jobs ? confirmationJob(outcome, report) : null,
      retry:
        look.state === "failed" &&
        outcome?.status === "queued" &&
        revision &&
        report?.source_revision === revision
          ? retryTarget(report)
          : null,
    };
  });
  if (rows.length === 0) {
    return (
      <Section
        actions={actions}
        description="The effective settings are unchanged, so nothing is sent."
        title={title}
      />
    );
  }
  const targets = (chosen: ResultRow[]) =>
    chosen.flatMap((row) => (row.retry ? [row.retry] : []));
  const retry = (selected: RuntimeRetryTarget[]) =>
    void recovery.retry(selected, (receipts) => {
      const retried = new Map(receipts.map((item) => [item.client_id, item]));
      onChange({
        ...change,
        savedAt: Date.now(),
        outcomes: change.outcomes.map(
          (item) => retried.get(item.client_id) ?? item,
        ),
      });
    });
  const retryAction = {
    hidden: (chosen: ResultRow[]) =>
      !recovery.canChange || !chosen.some((row) => row.retry),
    label: "Retry failed",
    disabled: (chosen: ResultRow[]) =>
      Boolean(recovery.unavailable(targets(chosen))),
    description: (chosen: ResultRow[]) =>
      recovery.unavailable(targets(chosen)) ??
      "Retry only failed applications for the saved revision",
    onSelect: (chosen: ResultRow[]) => retry(targets(chosen)),
  };
  return (
    <Section
      actions={
        <>
          <Button onClick={() => void dashboard.loadRuntimeConfigApplyStates()}>
            Check application
          </Button>
          {actions}
        </>
      }
      description={
        <span aria-live="polite">
          {progressText(rows)}
          {!settled && " You can leave this page while the servers finish."}
          {dashboard.runtimeConfigApplyError &&
            " Application reports could not be refreshed."}
        </span>
      }
      flush
      title={title}
    >
      <ConsoleDataGrid
        actions={
          recovery.canChange && targets(rows).length ? [retryAction] : []
        }
        columns={COLUMNS}
        renderMatchingActions={(matching, selection) => {
          const failures = targets(matching);
          if (!recovery.canChange || !failures.length || selection.length)
            return null;
          return (
            <div className="cfgRetryBar">
              <Button
                disabledReason={recovery.unavailable(failures)}
                onClick={() => retry(failures)}
              >
                Retry failed ({failures.length})
              </Button>
            </div>
          );
        }}
        defaultSorting={[{ desc: false, id: "state" }]}
        getRowId={(row) => row.clientId}
        itemLabel="servers"
        onOpenRow={(row) => go("Config", "per_vps", { item: row.clientId })}
        rowHref={(row) => href("Config", "per_vps", { item: row.clientId })}
        rowActions={[
          retryAction,
          {
            label: "Open settings",
            onSelect: ([row]) =>
              go("Config", "per_vps", { item: row.clientId }),
          },
        ]}
        rows={rows}
        searchable={rows.length > 10}
        storageKey="vpsman.grid.config.result"
        title={title}
      />
    </Section>
  );
}

const COLUMNS: ConsoleDataGridColumn<ResultRow>[] = [
  {
    cell: (row) => row.name,
    header: "Server",
    id: "server",
    searchValue: (row) => `${row.name} ${row.clientId}`,
    sortValue: (row) => row.name,
    width: "fit",
  },
  {
    cell: (row) => (
      <Status pulse={row.look.state === "sending"} tone={row.look.tone}>
        {row.look.label}
      </Status>
    ),
    header: "State",
    id: "state",
    mobileState: true,
    searchValue: (row) => row.look.label,
    sortValue: (row) => syncRank(row.look.state),
    width: "fit",
  },
  {
    cell: (row) => row.revision ?? <span className="muted">–</span>,
    header: "Revision",
    id: "revision",
    searchValue: (row) => row.revision,
    width: "fit",
  },
  {
    cell: (row) => (
      <div className="cfgResultDetail">
        {row.look.detail}
        {row.job && <JobLink id={row.job}>Open job</JobLink>}
        {!row.job && !row.look.detail && <span className="muted">–</span>}
      </div>
    ),
    header: "Details",
    id: "detail",
    searchValue: (row) => [row.look.detail, row.job].filter(Boolean).join(" "),
    width: "grow",
  },
];

function progressText(rows: readonly ResultRow[]): string {
  const count = (...states: string[]) =>
    rows.filter((row) => states.includes(row.look.state)).length;
  const parts = [
    [count("failed", "outdated"), "need attention", "needs attention"],
    [count("synced"), "run the new settings", "runs the new settings"],
    [
      count("sending", "unconfirmed", "checking"),
      "are being changed",
      "is being changed",
    ],
    [count("offline"), "get it when they connect", "gets it when it connects"],
    [
      count("paused"),
      "are waiting for access or a first connection",
      "is waiting for access or a first connection",
    ],
  ] as const;
  return `${parts
    .filter(([amount]) => amount > 0)
    .map(
      ([amount, many, one]) =>
        `${serverCount(amount)} ${amount === 1 ? one : many}`,
    )
    .join(", ")}.`;
}
