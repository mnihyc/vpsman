import { useMemo, useState } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../components/ConsoleDataGrid";
import { useConsole } from "../console/ConsoleContext";
import { useNavigation } from "../console/navigation";
import { useByteRateFormatter } from "../panelDisplay";
import { Segmented } from "../ui/controls";
import { Sheet } from "../ui/overlays";
import type { ListSorting } from "./listView";
import { serverColumns, type ColumnContext } from "./serverColumns";
import type { ServerRow } from "./serverRow";

type Topic = "agent" | "facts" | "network" | "now";

const TOPICS: ReadonlyArray<{ label: string; value: Topic }> = [
  { label: "Now", value: "now" },
  { label: "Network", value: "network" },
  { label: "Facts", value: "facts" },
  { label: "Agent", value: "agent" },
];

/** Columns of the list that each topic shows side by side. */
const LIST_COLUMNS: Record<Topic, readonly string[]> = {
  agent: ["name", "build", "arch", "rights"],
  facts: [
    "name",
    "status",
    "location",
    "provider",
    "product",
    "os",
    "contact",
    "tags",
  ],
  network: ["name", "network", "traffic"],
  now: ["name", "cpu", "load", "memory", "disk", "network", "traffic"],
};

const START_SORTING: Record<Topic, string> = {
  agent: "build",
  facts: "name",
  network: "network",
  now: "memory",
};

function startSorting(topic: Topic): ListSorting {
  const id = START_SORTING[topic];
  return [{ desc: id !== "name", id }];
}

type Column = ConsoleDataGridColumn<ServerRow>;

/** The selected servers next to each other, one topic at a time. */
export function CompareSheet({
  context,
  onClose,
  rows,
}: {
  /** What the list's own columns are made with, so both read the same. */
  context: Omit<ColumnContext, "forOrder" | "sorting">;
  onClose: () => void;
  /** Null while it is closed. */
  rows: ServerRow[] | null;
}) {
  const [topic, setTopic] = useState<Topic>("now");
  const [sorting, setSorting] = useState<ListSorting>(startSorting("now"));
  const { serverHref } = useNavigation();
  const extra = useExtraColumns();
  const shown = useMemo(() => {
    const known = new Map(
      serverColumns({ ...context, forOrder: (row) => row, sorting }).map(
        (column) => [column.id, column],
      ),
    );
    return [
      ...LIST_COLUMNS[topic].flatMap((id) => {
        const column = known.get(id);
        return column ? [{ ...column, hideBelow: undefined }] : [];
      }),
      ...extra[topic],
    ];
  }, [context, extra, sorting, topic]);
  return (
    <Sheet
      onClose={onClose}
      open={rows !== null}
      size="xl"
      title={`Compare ${rows?.length ?? 0} servers`}
    >
      {rows && (
        <ConsoleDataGrid
          columns={shown}
          defaultPageSize={250}
          getRowId={(row) => row.id}
          itemLabel="servers"
          key={topic}
          onSortingChange={setSorting}
          rowHref={(row) => serverHref(row.id)}
          rows={rows}
          searchable={false}
          sorting={sorting}
          storageKey={`vpsman.servers.compare.${topic}`}
          title="Compared servers"
          toolbarActions={
            <Segmented
              label="Compare by"
              onChange={(next) => {
                setTopic(next);
                setSorting(startSorting(next));
              }}
              options={TOPICS}
              value={topic}
            />
          }
        />
      )}
    </Sheet>
  );
}

/** Details that are only worth a column when servers stand side by side. */
function useExtraColumns(): Record<Topic, Column[]> {
  const { dashboard } = useConsole();
  const rate = useByteRateFormatter();
  const rates = dashboard.telemetryNetworkRates;
  return useMemo(() => {
    const yesNo = (value: boolean) => (value ? "Yes" : "No");
    const capability = (
      id: string,
      header: string,
      value: (row: ServerRow) => string,
    ): Column => ({
      cell: value,
      header,
      id,
      searchValue: value,
      sortValue: value,
      width: "fit",
    });
    return {
      agent: [
        capability("uid", "User ID", (row) =>
          String(row.server.capabilities.effective_uid ?? "–"),
        ),
        capability("tunnels", "Can manage tunnels", (row) =>
          yesNo(row.server.capabilities.can_manage_runtime_tunnels),
        ),
        capability("limits", "Can limit processes", (row) =>
          yesNo(row.server.capabilities.can_apply_process_limits),
        ),
      ],
      facts: [],
      network: [
        {
          cell: (row) => {
            const own = rates
              .filter((entry) => entry.client_id === row.id)
              .sort((left, right) =>
                left.interface.localeCompare(right.interface),
              );
            return own.length === 0 ? (
              <span className="muted">–</span>
            ) : (
              own
                .map(
                  (entry) =>
                    `${entry.interface} ${rate(entry.rx_bps_avg)} in, ${rate(entry.tx_bps_avg)} out`,
                )
                .join("; ")
            );
          },
          header: "Every interface",
          id: "interfaces",
          minSize: 260,
          size: 420,
          sortValue: () => "",
          width: "grow",
        },
      ],
      now: [],
    };
  }, [rate, rates]);
}
