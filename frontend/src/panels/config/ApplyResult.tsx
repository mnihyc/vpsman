import type { ReactNode } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useNavigation, useServers } from "../../console/navigation";
import { useConsole } from "../../console/ConsoleContext";
import { serverCount } from "../../runTargets";
import { Status } from "../../ui/display";
import { Section } from "../../ui/page";
import { confirmationJob, syncRank, type SyncLook } from "./syncState";
import { useApplyProgress, type SavedChange } from "./useApplyProgress";

type ResultRow = { clientId: string; look: SyncLook; name: string };

/** Which servers run the new settings by now. Leaving this page is safe. */
export function ApplyResult({
  actions,
  change,
  title,
}: {
  actions?: ReactNode;
  change: SavedChange;
  title: string;
}) {
  const { dashboard } = useConsole();
  const { go, openJob } = useNavigation();
  const { name } = useServers();
  const { looks, settled } = useApplyProgress(change);
  const rows = [...looks].map(
    ([clientId, look]): ResultRow => ({ clientId, look, name: name(clientId) }),
  );
  const jobOf = (clientId: string) =>
    confirmationJob(
      change.outcomes.find((item) => item.client_id === clientId),
      dashboard.runtimeConfigApplyStates.find(
        (item) => item.client_id === clientId,
      ),
    );
  return (
    <Section
      actions={actions}
      description={
        <span aria-live="polite">
          {progressText(rows)}
          {!settled && " You can leave this page; the rest goes on by itself."}
        </span>
      }
      flush
      title={title}
    >
      <ConsoleDataGrid
        columns={COLUMNS}
        defaultSorting={[{ desc: false, id: "state" }]}
        getRowId={(row) => row.clientId}
        itemLabel="servers"
        onOpenRow={(row) => go("Config", "per_vps", { item: row.clientId })}
        rowActions={[
          {
            hidden: ([row]) =>
              row.look.state !== "failed" || !jobOf(row.clientId),
            label: "Open job",
            onSelect: ([row]) => {
              const jobId = jobOf(row.clientId);
              if (jobId) openJob(jobId);
            },
          },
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
    cell: (row) => row.look.detail ?? <span className="muted">–</span>,
    header: "Details",
    id: "detail",
    searchValue: (row) => row.look.detail,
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
    [
      count("offline", "paused"),
      "get it when they connect",
      "gets it when it connects",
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
