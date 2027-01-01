import { useMemo, type ReactNode } from "react";
import type { ConsoleDataGridColumn } from "../../components/ConsoleDataGrid";
import {
  JobLink,
  RouteLink,
  ServerLink,
  useServers,
} from "../../console/navigation";
import { useByteCountFormatter } from "../../panelDisplay";
import { pingReason } from "../../tunnelReasons";
import type { NetworkObservationRecord } from "../../types";
import { CodeBlock, Facts, Status, Time } from "../../ui/display";
import { Disclosure } from "../../ui/page";
import { formatFullTime } from "../../utils";
import { lossPercent, megabits, milliseconds } from "./networkText";
import { statusReason } from "./testResults";
import { Missing } from "./TunnelParts";

/** One stored result of a ping, a speed test or an interface check. */
export type StoredResult = NetworkObservationRecord;

const KIND_LABELS: Record<string, string> = {
  network_speed_test: "Speed test",
  network_status: "Interface check",
  tunnel_reachability: "Ping",
};

export function resultKind(result: StoredResult): string {
  return KIND_LABELS[result.kind] ?? result.kind.replace(/_/g, " ");
}

function resultSource(result: StoredResult): string {
  return result.source === "automatic" ? "Automatic" : "By hand";
}

/**
 * Which way it went. A speed test is reported by the server that received the
 * data, everything else by the one that asked.
 */
function resultWay(result: StoredResult): { from: string; to: string | null } {
  return result.role === "server" && result.peer_client_id
    ? { from: result.peer_client_id, to: result.client_id }
    : { from: result.client_id, to: result.peer_client_id };
}

/** Passed, or the reason why not. */
function resultText(result: StoredResult): string {
  if (result.healthy) return "Passed";
  if (result.healthy === null) return "No verdict";
  if (result.kind === "tunnel_reachability") {
    return pingReason(result.reason) ?? "Failed";
  }
  return result.reason ? statusReason(result.reason) : "Failed";
}

function resultTone(result: StoredResult) {
  if (result.healthy) return "ok";
  return result.healthy === null ? "off" : "bad";
}

export type ResultTunnel = {
  /** The tunnel is gone, so there is no page to open. */
  deleted: boolean;
  name: string;
};

export function useResultColumns({
  tunnelOf,
}: {
  /** Set on the page that lists the results of every tunnel. */
  tunnelOf?: (result: StoredResult) => ResultTunnel;
} = {}): ConsoleDataGridColumn<StoredResult>[] {
  const { name } = useServers();
  return useMemo(() => {
    const measured = (
      id: string,
      header: string,
      read: (result: StoredResult) => number | null,
      format: (value: number | null) => string | null,
    ): ConsoleDataGridColumn<StoredResult> => ({
      align: "end",
      cell: (result) => format(read(result)) ?? <Missing />,
      header,
      id,
      minSize: 72,
      size: 96,
      sortValue: (result) => read(result) ?? -1,
      width: "fit",
    });
    return [
      {
        cell: (result) => <Time value={result.observed_at} />,
        header: "When",
        id: "when",
        minSize: 90,
        searchValue: (result) => formatFullTime(result.observed_at),
        size: 110,
        sortValue: (result) => result.observed_at,
        width: "fit",
      },
      ...(tunnelOf
        ? [
            {
              cell: (result: StoredResult): ReactNode => {
                const tunnel = tunnelOf(result);
                return tunnel.deleted || !result.plan_id ? (
                  <>
                    {tunnel.name}
                    <span className="netAside">deleted</span>
                  </>
                ) : (
                  <RouteLink
                    item={result.plan_id}
                    subpage="tunnel_plans"
                    view="Network"
                  >
                    {tunnel.name}
                  </RouteLink>
                );
              },
              header: "Tunnel",
              id: "tunnel",
              minSize: 120,
              searchValue: (result: StoredResult) => tunnelOf(result).name,
              size: 180,
              width: "fit" as const,
            },
          ]
        : []),
      {
        cell: (result) => resultKind(result),
        header: "Test",
        id: "test",
        minSize: 80,
        searchValue: resultKind,
        size: 110,
        width: "fit",
      },
      {
        cell: (result) => (
          <Status tone={resultTone(result)}>{resultText(result)}</Status>
        ),
        header: "Result",
        id: "result",
        minSize: 110,
        mobileState: true,
        searchValue: resultText,
        size: 180,
        width: "fit",
      },
      {
        cell: (result) => {
          const { from, to } = resultWay(result);
          return (
            <>
              <ServerLink id={from} />
              {to && <span className="netAside">to {name(to)}</span>}
            </>
          );
        },
        header: "From",
        hideBelow: 820,
        id: "from",
        minSize: 140,
        mobileValue: true,
        searchValue: (result) =>
          `${name(result.client_id)} ${result.client_id}${result.peer_client_id ? ` ${name(result.peer_client_id)} ${result.peer_client_id}` : ""}`,
        size: 240,
        width: "grow",
      },
      measured(
        "latency",
        "Latency",
        (result) => result.latency_avg_ms,
        milliseconds,
      ),
      {
        ...measured(
          "loss",
          "Loss",
          (result) => result.packet_loss_ratio,
          lossPercent,
        ),
        hideBelow: 680,
        mobileValue: true,
      },
      measured("speed", "Speed", (result) => result.throughput_mbps, megabits),
      {
        cell: resultSource,
        header: "Started",
        hideBelow: 1250,
        id: "source",
        minSize: 80,
        searchValue: resultSource,
        size: 100,
        width: "fit",
      },
      {
        cell: (result) =>
          result.job_id ? <JobLink id={result.job_id} /> : <Missing />,
        header: "Job",
        hideBelow: 1330,
        id: "job",
        minSize: 80,
        searchValue: (result) => result.job_id,
        size: 90,
        width: "fit",
      },
    ];
  }, [name, tunnelOf]);
}

function wayText(
  { from, to }: { from: string; to: string | null },
  name: (clientId: string) => string,
): string {
  return to ? `${name(from)} to ${name(to)}` : name(from);
}

/** A few results without the tools of a table: when, what, where, how. */
export function ResultLines({ results }: { results: readonly StoredResult[] }) {
  const { name } = useServers();
  return (
    <table className="netLinesTable">
      <thead className="srOnly">
        <tr>
          <th scope="col">When</th>
          <th scope="col">Test</th>
          <th scope="col">From</th>
          <th scope="col">Result</th>
          <th scope="col">Measured</th>
          <th scope="col">Job</th>
        </tr>
      </thead>
      <tbody>
        {results.map((result) => (
          <tr key={result.id}>
            <td className="muted">
              <Time value={result.observed_at} />
            </td>
            <td>{resultKind(result)}</td>
            <td>{wayText(resultWay(result), name)}</td>
            <td>
              <Status tone={resultTone(result)}>{resultText(result)}</Status>
            </td>
            <td className="num">
              {[
                milliseconds(result.latency_avg_ms),
                result.packet_loss_ratio
                  ? `${lossPercent(result.packet_loss_ratio)} loss`
                  : null,
                megabits(result.throughput_mbps),
              ]
                .filter(Boolean)
                .join(", ")}
            </td>
            <td>{result.job_id && <JobLink id={result.job_id} />}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Everything one result says, for the sheet beside the list. */
export function ResultDetails({ result }: { result: StoredResult }) {
  const formatBytes = useByteCountFormatter();
  const { name } = useServers();
  const way = resultWay(result);
  const packets =
    result.received !== null && result.transmitted !== null
      ? `${result.received} of ${result.transmitted} answered`
      : null;
  const spread =
    result.latency_min_ms !== null && result.latency_max_ms !== null
      ? `${milliseconds(result.latency_min_ms)} to ${milliseconds(result.latency_max_ms)}`
      : null;
  return (
    <>
      <Facts
        items={[
          {
            label: "Result",
            value: (
              <Status tone={resultTone(result)}>{resultText(result)}</Status>
            ),
          },
          { label: "Measured", value: formatFullTime(result.observed_at) },
          { label: "From", value: <ServerLink id={way.from} /> },
          way.to !== null && {
            label: "To",
            value: <ServerLink id={way.to} />,
          },
          result.target !== null && {
            label: "Address",
            value: <span className="code">{result.target}</span>,
          },
          result.latency_avg_ms !== null && {
            label: "Latency",
            value: `${milliseconds(result.latency_avg_ms)}${spread ? `, ${spread}` : ""}`,
          },
          result.packet_loss_ratio !== null && {
            label: "Loss",
            value: `${lossPercent(result.packet_loss_ratio)}${packets ? `, ${packets}` : ""}`,
          },
          result.throughput_mbps !== null && {
            label: "Speed",
            value: `${megabits(result.throughput_mbps)}${result.bytes ? `, ${formatBytes(result.bytes)}` : ""}`,
          },
          result.role !== null && {
            label: "Measured by",
            value: `${name(result.client_id)}, which ${result.role === "server" ? "received" : "sent"} the data`,
          },
          { label: "Started", value: resultSource(result) },
          result.job_id !== null && {
            label: "Job",
            value: <JobLink id={result.job_id}>Open job and its output</JobLink>,
          },
        ]}
      />
      <Disclosure label="Technical details">
        <Facts
          items={[
            { label: "Result id", value: <span className="code">{result.id}</span> },
            result.interface_name !== null && {
              label: "Interface",
              value: <span className="code">{result.interface_name}</span>,
            },
            result.topology_identity_hash !== null && {
              label: "Tunnel fingerprint",
              value: (
                <span className="code">{result.topology_identity_hash}</span>
              ),
            },
            result.reason !== null && {
              label: "Reported reason",
              value: <span className="code">{result.reason}</span>,
            },
            { label: "Stored", value: formatFullTime(result.received_at) },
          ]}
        />
        <CodeBlock wrap>{JSON.stringify(result.metadata, null, 2)}</CodeBlock>
      </Disclosure>
    </>
  );
}
