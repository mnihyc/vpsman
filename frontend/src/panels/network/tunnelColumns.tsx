import { useMemo } from "react";
import { Sparkline } from "../../components/charts";
import type { ConsoleDataGridColumn } from "../../components/ConsoleDataGrid";
import { useServers } from "../../console/navigation";
import { costText, routingModeLabel } from "../../tunnelRouting";
import type { TunnelEndpointSide, TunnelPlanRecord } from "../../types";
import { Status, Time, TwoLines } from "../../ui/display";
import {
  lossPercent,
  lossTone,
  MANAGER_LABELS,
  megabits,
  milliseconds,
  tunnelManager,
} from "./networkText";
import {
  endText,
  Missing,
  TunnelEndNames,
  TunnelState,
  tunnelType,
} from "./TunnelParts";
import type { TunnelTraffic } from "./tunnelTraffic";
import type { TunnelRow } from "./useTunnelRows";

/** Off until somebody wants them: they repeat a second line, or are rare. */
export const HIDDEN_TUNNEL_COLUMNS = {
  average_latency: false,
  average_loss: false,
  average_speed: false,
  bandwidth: false,
  failed_tests: false,
  last_result: false,
  left_end: false,
  managed_by: false,
  right_end: false,
  routing: false,
};

const noTraffic = () => null;

export function useTunnelColumns(
  trafficOf: (plan: TunnelPlanRecord) => TunnelTraffic | null = noTraffic,
): ConsoleDataGridColumn<TunnelRow>[] {
  const { byId, name } = useServers();
  return useMemo(() => {
    const end = (
      side: TunnelEndpointSide,
      header: string,
    ): ConsoleDataGridColumn<TunnelRow> => {
      const index = side === "left" ? 0 : 1;
      return {
        cell: ({ ends }) => {
          const state = ends[index];
          return (
            <Status
              detail={state.problem}
              pulse={state.busy}
              tone={state.tone}
            >
              {endText(state)}
            </Status>
          );
        },
        header,
        headerTitle: `State on the ${side === "left" ? "first" : "second"} server`,
        id: `${side}_end`,
        minSize: 150,
        searchValue: ({ ends }) => endText(ends[index]),
        size: 220,
        width: "fit",
      };
    };
    const measured = (
      id: string,
      header: string,
      read: (row: TunnelRow) => number | null | undefined,
      format: (value: number | null | undefined) => string | null,
      extra: Partial<ConsoleDataGridColumn<TunnelRow>> = {},
    ): ConsoleDataGridColumn<TunnelRow> => ({
      align: "end",
      cell: (row) => format(read(row)) ?? <Missing />,
      header,
      id,
      minSize: 76,
      searchValue: (row) => format(read(row)),
      size: 96,
      sortValue: (row) => read(row) ?? -1,
      width: "fit",
      ...extra,
    });
    return [
      {
        cell: (row) => (
          <TwoLines below={typeText(row)} whole>
            {row.plan.name}
          </TwoLines>
        ),
        header: "Tunnel",
        id: "tunnel",
        minSize: 160,
        mobilePrimary: true,
        searchValue: (row) =>
          `${row.plan.name} ${typeText(row)} ${row.plan.id}`,
        size: 220,
        sortValue: (row) => row.plan.name,
        tooltip: (row) => `${row.plan.name}\n${typeText(row)}`,
        width: "grow",
      },
      {
        cell: (row) => <TunnelEndNames ends={row.ends} />,
        header: "Servers",
        headerTitle: "The dot is the state of the tunnel on that server",
        hideBelow: 873,
        id: "servers",
        minSize: 150,
        mobileValue: true,
        searchValue: ({ plan }) =>
          [plan.left_client_id, plan.right_client_id]
            .map((id) =>
              [name(id), id, ...(byId.get(id)?.tags ?? [])].join(" "),
            )
            .join(" "),
        size: 250,
        sortValue: (row) =>
          `${name(row.plan.left_client_id)} ${name(row.plan.right_client_id)}`,
        tooltip: ({ ends }) =>
          ends.map((own) => `${name(own.clientId)}: ${endText(own)}`).join("\n"),
        width: "grow",
      },
      {
        cell: (row) => <StatusCell row={row} />,
        header: "Status",
        id: "status",
        minSize: 140,
        mobileState: true,
        searchValue: (row) =>
          [row.status.label, row.status.detail].filter(Boolean).join(" "),
        size: 200,
        sortValue: (row) => row.status.label,
        tooltip: ({ status }) =>
          status.detail ? `${status.label}\n${status.lines.join("\n")}` : null,
        width: "grow",
      },
      measured(
        "latency",
        "Latency",
        (row) => row.edge?.latest_latency_avg_ms,
        milliseconds,
        {
          cell: ({ edge, plan }) => {
            const curve = edge?.latency_series_ms ?? [];
            return (
              <TwoLines
                below={
                  curve.length > 1 && (
                    <span className="netCellCurve">
                      <Sparkline
                        height={14}
                        label={`Latency of ${plan.name}`}
                        unit="ms"
                        values={curve}
                        wide
                      />
                    </span>
                  )
                }
              >
                {milliseconds(edge?.latest_latency_avg_ms) ?? <Missing />}
              </TwoLines>
            );
          },
          tooltip: ({ edge }) =>
            edge?.latency_avg_ms == null
              ? null
              : `${milliseconds(edge.latency_avg_ms)} on average in this period`,
        },
      ),
      measured(
        "loss",
        "Loss",
        (row) => row.edge?.latest_packet_loss_ratio,
        lossPercent,
        {
          cell: ({ edge }) => {
            const now = edge?.latest_packet_loss_ratio;
            const average = edge?.packet_loss_avg_ratio;
            return (
              <TwoLines
                below={average != null && `avg ${lossPercent(average)}`}
                tone={lossTone(now)}
              >
                {lossPercent(now) ?? <Missing />}
              </TwoLines>
            );
          },
          headerTitle: "Lost packets of the last test and of the whole period",
        },
      ),
      measured(
        "speed",
        "Speed",
        (row) => row.edge?.latest_speed_mbps,
        megabits,
        {
          cell: ({ edge, plan }) => (
            <TwoLines below={`of ${megabits(plan.plan.bandwidth_mbps)}`}>
              {megabits(edge?.latest_speed_mbps) ?? <Missing />}
            </TwoLines>
          ),
          headerTitle:
            "The last speed test, and the bandwidth set for this tunnel",
          hideBelow: 723,
          mobileValue: true,
        },
      ),
      {
        align: "end",
        cell: (row) => <CostCell row={row} />,
        header: "Cost",
        headerTitle: "OSPF cost the servers reported last",
        hideBelow: 956,
        id: "cost",
        minSize: 64,
        mobileValue: true,
        searchValue: (row) => (row.needsApproval ? "cost to approve" : ""),
        size: 96,
        sortValue: (row) => row.plan.left_current_ospf_cost ?? -1,
        tooltip: ({ routing }) =>
          routing && [routing.label, routing.detail].filter(Boolean).join("\n"),
        width: "fit",
      },
      {
        align: "end",
        cell: (row) => {
          const traffic = trafficOf(row.plan);
          if (!traffic) return <Missing />;
          return (
            <TwoLines below={megabits(traffic[1]) ?? "–"} equal>
              {megabits(traffic[0]) ?? "–"}
            </TwoLines>
          );
        },
        header: "Traffic now",
        headerTitle:
          "What each of the two servers sends through the tunnel, in their order",
        hideBelow: 1280,
        id: "traffic",
        minSize: 90,
        searchValue: () => undefined,
        size: 110,
        sortValue: (row) => {
          const traffic = trafficOf(row.plan);
          return traffic ? Math.max(traffic[0] ?? 0, traffic[1] ?? 0) : -1;
        },
        tooltip: ({ plan }) => {
          const traffic = trafficOf(plan);
          return (
            traffic &&
            [plan.left_client_id, plan.right_client_id]
              .map((id, index) => `${name(id)} sends ${megabits(traffic[index]) ?? "an unknown amount"}`)
              .join("\n")
          );
        },
        width: "fit",
      },
      {
        cell: ({ plan }) => {
          const [pair] = addressPairs(plan);
          return pair ? (
            <TwoLines below={pair.right} equal>
              {pair.left}
            </TwoLines>
          ) : (
            <Missing />
          );
        },
        header: "Addresses",
        headerTitle: "Addresses inside the tunnel, in the order of the servers",
        hideBelow: 1420,
        id: "addresses",
        minSize: 110,
        searchValue: ({ plan }) =>
          addressPairs(plan)
            .map((pair) => `${pair.left} ${pair.right}`)
            .join(" "),
        size: 150,
        sortValue: ({ plan }) => addressPairs(plan)[0]?.left ?? "",
        tooltip: ({ plan }) =>
          addressPairs(plan)
            .map((pair) => `${pair.left} ↔ ${pair.right}`)
            .join("\n") || null,
        width: "fit",
      },
      {
        align: "end",
        cell: ({ plan }) => {
          const { left_mtu: left, right_mtu: right } = plan.plan;
          if (left == null && right == null) return <Missing />;
          return left === right ? (
            left
          ) : (
            <TwoLines below={right ?? "–"} equal>
              {left ?? "–"}
            </TwoLines>
          );
        },
        header: "MTU",
        hideBelow: 1500,
        id: "mtu",
        minSize: 60,
        searchValue: () => undefined,
        size: 70,
        sortValue: (row) => row.plan.plan.left_mtu ?? -1,
        width: "fit",
      },
      end("left", "First end"),
      end("right", "Second end"),
      measured(
        "average_latency",
        "Average latency",
        (row) => row.edge?.latency_avg_ms,
        milliseconds,
      ),
      measured(
        "average_loss",
        "Average loss",
        (row) => row.edge?.packet_loss_avg_ratio,
        lossPercent,
      ),
      measured(
        "average_speed",
        "Average speed",
        (row) => row.edge?.throughput_avg_mbps,
        megabits,
      ),
      {
        align: "end",
        cell: ({ edge }) =>
          edge ? (
            <TwoLines
              below={`of ${edge.sample_count.toLocaleString()}`}
              tone={edge.degraded_count > 0 ? "warn" : undefined}
            >
              {edge.degraded_count.toLocaleString()}
            </TwoLines>
          ) : (
            <Missing />
          ),
        header: "Failed tests",
        id: "failed_tests",
        minSize: 80,
        searchValue: () => undefined,
        size: 100,
        sortValue: (row) => row.edge?.degraded_count ?? -1,
        width: "fit",
      },
      {
        align: "end",
        cell: (row) => (
          <Time empty="–" value={row.edge?.latest_observed_at ?? null} />
        ),
        header: "Last result",
        id: "last_result",
        minSize: 90,
        size: 110,
        sortValue: (row) => row.edge?.latest_observed_at ?? "",
        width: "fit",
      },
      {
        cell: (row) => row.routing?.label ?? <Missing />,
        header: "Routing cost",
        id: "routing",
        minSize: 120,
        searchValue: (row) => row.routing?.label,
        size: 190,
        width: "fit",
      },
      {
        align: "end",
        cell: ({ plan }) => (
          <TwoLines
            below={plan.input.dynamic_bandwidth && "follows speed tests"}
          >
            {megabits(plan.plan.bandwidth_mbps)}
          </TwoLines>
        ),
        header: "Bandwidth",
        id: "bandwidth",
        minSize: 90,
        searchValue: () => undefined,
        size: 120,
        sortValue: (row) => row.plan.plan.bandwidth_mbps,
        width: "fit",
      },
      {
        cell: (row) => MANAGER_LABELS[tunnelManager(row.plan)],
        header: "Run by",
        id: "managed_by",
        minSize: 90,
        searchValue: (row) => MANAGER_LABELS[tunnelManager(row.plan)],
        size: 170,
        width: "fit",
      },
    ];
  }, [byId, name, trafficOf]);
}

/** Who runs it is only worth a word when it is not vpsman. */
function typeText({ plan }: TunnelRow): string {
  switch (tunnelManager(plan)) {
    case "custom_adapter":
      return `${tunnelType(plan)}, own script`;
    case "external_observed":
      return `${tunnelType(plan)}, only watched`;
    default:
      return tunnelType(plan);
  }
}

function StatusCell({ row: { edge, status } }: { row: TunnelRow }) {
  const label = <TunnelState status={status} withDetail={false} />;
  // What is wrong and where comes before how long ago that was.
  if (status.group === "problem" && !status.detail) {
    return <span className="netWhole">{label}</span>;
  }
  const at = edge?.latest_observed_at;
  return (
    <TwoLines
      below={
        status.detail ? (
          <span className="netReason">{status.detail}</span>
        ) : (
          at && (
            <>
              Tested <Time value={at} />
            </>
          )
        )
      }
      whole
    >
      {label}
    </TwoLines>
  );
}

function CostCell({ row }: { row: TunnelRow }) {
  const { needsApproval, plan, update } = row;
  if (!plan.plan.ospf) return <Missing>Off</Missing>;
  const { left_current_ospf_cost: left, right_current_ospf_cost: right } = plan;
  return (
    <TwoLines
      below={
        needsApproval && update ? (
          <span className="netWaits">
            approve{" "}
            {costText(
              update.left_recommended_ospf_cost,
              update.right_recommended_ospf_cost,
            )}
          </span>
        ) : (
          routingModeLabel(plan.plan.ospf.mode)
        )
      }
    >
      {left != null || right != null ? costText(left, right) : <Missing>?</Missing>}
    </TwoLines>
  );
}

function addressPairs(plan: TunnelPlanRecord) {
  return [plan.plan.ipv4_tunnel, plan.plan.ipv6_tunnel].flatMap((pair) =>
    pair ? [pair] : [],
  );
}
