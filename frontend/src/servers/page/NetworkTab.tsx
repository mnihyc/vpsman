import { useMemo } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { JobLink } from "../../console/navigation";
import {
  useByteCountFormatter,
  useByteRateFormatter,
  type ByteCountFormatter,
  type ByteRateFormatter,
} from "../../panelDisplay";
import { ServerNetwork } from "../../panels/network/ServerNetwork";
import { Button, followInApp } from "../../ui/controls";
import { Empty, Notice, Status, Time } from "../../ui/display";
import { Section } from "../../ui/page";
import { formatMoment } from "../../utils";
import { newestRates } from "../serverMetrics";
import { trafficGap } from "../serverWords";
import type { ServerRow } from "../serverRow";
import { useServerAccess } from "../useServerAccess";
import {
  countedBytes,
  countingProblem,
  interfaceRows,
  type InterfaceRow,
} from "./interfaces";
import type { ServerTabs } from "./serverTabs";
import { useInterfaceReading } from "./useInterfaceReading";

const HIDDEN_AT_FIRST = {
  mac: false,
  mtu: false,
  received_total: false,
  sent_total: false,
};
/** A handful of interfaces is read faster than a search is typed. */
const SEARCH_FROM = 10;

/** The interfaces of the server, its tunnels, and the ports it forwards. */
export function NetworkTab({
  row,
  tabs,
}: {
  row: ServerRow;
  tabs: ServerTabs;
}) {
  return (
    <div className="srvTables">
      <Interfaces row={row} tabs={tabs} />
      <ServerNetwork clientId={row.id} />
    </div>
  );
}

function Interfaces({ row, tabs }: { row: ServerRow; tabs: ServerTabs }) {
  const { id } = row;
  const { dashboard, permissions } = useConsole();
  const { telemetryNetworkRates, telemetryTunnels, vpsRuleValues } = dashboard;
  const { runReason } = useServerAccess();
  const { ask, asking, problem, reading } = useInterfaceReading(id);
  const bytes = useByteCountFormatter();
  const rate = useByteRateFormatter();
  const rows = useMemo(() => {
    const own = <T extends { client_id: string }>(records: readonly T[]) =>
      records.filter((record) => record.client_id === id);
    return interfaceRows({
      rates: newestRates(own(telemetryNetworkRates)).get(id) ?? [],
      reading,
      rules: own(vpsRuleValues),
      traffic: row.traffic.record,
      tunnels: own(telemetryTunnels),
    });
  }, [
    id,
    reading,
    row.traffic.record,
    telemetryNetworkRates,
    telemetryTunnels,
    vpsRuleValues,
  ]);
  const columns = useMemo(() => interfaceColumns(bytes, rate), [bytes, rate]);
  const offline =
    row.state.key === "online"
      ? null
      : "The server can only answer while it is online";
  return (
    <Section
      actions={
        <Button
          busy={asking}
          disabledReason={
            runReason ??
            (!permissions.readJobDetails
              ? "Reading interface addresses requires permission to view job output"
              : offline)
          }
          onClick={() => void ask()}
        >
          {reading ? "Read again" : "Read addresses"}
        </Button>
      }
      description={
        <>
          <TrafficPeriod row={row} />{" "}
          <a
            href={tabs.href("config", { view: "traffic" })}
            onClick={(event) =>
              followInApp(event, () => tabs.open("config", { view: "traffic" }))
            }
          >
            Choose what counts
          </a>
          {reading?.observedAt && (
            <>
              . Addresses were read <Time value={reading.observedAt} />.
            </>
          )}
        </>
      }
      title="Interfaces"
    >
      <div className="srvInterfaces">
        {problem && (
          <Notice title="The interfaces could not be read" tone="bad">
            {problem.text}{" "}
            {problem.jobId && (
              <JobLink id={problem.jobId}>Show the job</JobLink>
            )}
          </Notice>
        )}
        {reading && reading.problems.length > 0 && (
          <Notice title="The server did not answer everything" tone="warn">
            {reading.problems.join(". ")}
          </Notice>
        )}
        <ConsoleDataGrid
          columns={columns}
          defaultColumnVisibility={HIDDEN_AT_FIRST}
          defaultPageSize={25}
          empty={
            <Empty compact title="No interface has reported anything yet">
              {offline
                ? "They appear here once the server is online."
                : "Read them from the server to see them here."}
            </Empty>
          }
          getRowId={(entry) => entry.name}
          itemLabel="interfaces"
          rows={rows}
          searchable={rows.length > SEARCH_FROM}
          selectable={false}
          storageKey="vpsman.servers.interfaces"
          title="Interfaces"
        />
      </div>
    </Section>
  );
}

/** Since when traffic is counted, and until when. */
function TrafficPeriod({ row }: { row: ServerRow }) {
  const { record } = row.traffic;
  if (!record || record.reset_day === null || record.selectors.length === 0) {
    return <>{trafficGap(row.traffic)}.</>;
  }
  if (record.reset_day === -1)
    return <>All retained samples count. Traffic never resets.</>;
  if (row.traffic.state === "period_ended" && record.cycle_end) {
    return (
      <>
        Counts below cover the previous period, ending{" "}
        {formatMoment(record.cycle_end)}.
      </>
    );
  }
  if (!record.cycle_start) return <>The traffic period is unavailable.</>;
  return (
    <>
      Traffic is counted since {formatMoment(record.cycle_start)}
      {record.cycle_end
        ? ` and resets ${formatMoment(record.cycle_end)}.`
        : "."}
    </>
  );
}

const NONE = <span className="muted">–</span>;

function interfaceColumns(
  bytes: ByteCountFormatter,
  rate: ByteRateFormatter,
): ConsoleDataGridColumn<InterfaceRow>[] {
  const amount = (
    id: string,
    header: string,
    value: (row: InterfaceRow) => number | null,
    text: (value: number) => string,
  ): ConsoleDataGridColumn<InterfaceRow> => ({
    align: "end",
    cell: (row) => {
      const own = value(row);
      return own === null ? NONE : text(own);
    },
    header,
    id,
    searchValue: () => "",
    sortValue: (row) => value(row) ?? -1,
    width: "fit",
  });
  return [
    {
      cell: (row) => (
        <span className="srvInterfaceName">
          <span className="code">{row.name}</span>
          {row.tunnel && <span className="muted">tunnel</span>}
        </span>
      ),
      header: "Interface",
      id: "name",
      searchValue: (row) => `${row.name} ${row.tunnel ? "tunnel" : ""}`,
      width: "fit",
    },
    {
      cell: (row) =>
        row.state === "unknown" ? (
          NONE
        ) : (
          <Status tone={row.state === "up" ? "ok" : "off"}>
            {row.state === "up" ? "Up" : "Down"}
          </Status>
        ),
      header: "State",
      id: "state",
      mobileState: true,
      searchValue: (row) => row.state,
      sortValue: (row) => row.state,
      width: "fit",
    },
    {
      cell: (row) =>
        row.facts && row.facts.addresses.length > 0 ? (
          <span className="code">{row.facts.addresses.join(", ")}</span>
        ) : (
          NONE
        ),
      header: "Addresses",
      id: "addresses",
      minSize: 160,
      searchValue: (row) => row.facts?.addresses.join(" ") ?? "",
      size: 320,
      width: "grow",
    },
    amount("received", "Received now", (row) => row.received, rate),
    amount("sent", "Sent now", (row) => row.sent, rate),
    {
      align: "end",
      cell: (row) => <Counted bytes={bytes} row={row} />,
      header: "Counted traffic",
      id: "counted",
      searchValue: () => "",
      sortValue: (row) =>
        row.counted.reduce((sum, entry) => sum + countedBytes(entry), 0),
      width: "fit",
    },
    {
      cell: (row) => usedFor(row) ?? NONE,
      header: "Counts for",
      id: "used",
      searchValue: (row) => usedFor(row) ?? "",
      width: "fit",
    },
    amount(
      "mtu",
      "MTU",
      (row) => row.facts?.mtu ?? row.tunnel?.mtu ?? null,
      String,
    ),
    {
      cell: (row) =>
        row.facts?.mac ? <span className="code">{row.facts.mac}</span> : NONE,
      header: "MAC address",
      id: "mac",
      searchValue: (row) => row.facts?.mac ?? "",
      width: "fit",
    },
    amount(
      "received_total",
      "Received since start",
      (row) =>
        row.facts?.receivedBytes ??
        row.tunnel?.rx_bytes ??
        row.counted[0]?.latest_rx_bytes ??
        null,
      bytes,
    ),
    amount(
      "sent_total",
      "Sent since start",
      (row) =>
        row.facts?.sentBytes ??
        row.tunnel?.tx_bytes ??
        row.counted[0]?.latest_tx_bytes ??
        null,
      bytes,
    ),
  ];
}

const DIRECTIONS: Record<string, string> = { rx: "in", tx: "out" };

function Counted({
  bytes,
  row,
}: {
  bytes: ByteCountFormatter;
  row: InterfaceRow;
}) {
  if (row.counted.length === 0) return NONE;
  const problem = countingProblem(row);
  if (problem) return <Status tone="warn">{problem}</Status>;
  return (
    <>
      {row.counted
        .map((entry) =>
          [bytes(countedBytes(entry)), DIRECTIONS[entry.direction]]
            .filter(Boolean)
            .join(" "),
        )
        .join(", ")}
    </>
  );
}

function usedFor(row: InterfaceRow): string | null {
  const uses = [
    row.inSpeed && "speed",
    row.counted.length > 0 && "traffic",
  ].filter(Boolean);
  if (uses.length === 0) return null;
  const [first, ...rest] = uses.join(" and ");
  return `${first.toUpperCase()}${rest.join("")}`;
}
