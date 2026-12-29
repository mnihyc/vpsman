import { useMemo } from "react";
import type { ConsoleDataGridColumn } from "../../components/ConsoleDataGrid";
import { useServers } from "../../console/navigation";
import type { TunnelEndpointSide } from "../../types";
import { Status, Time } from "../../ui/display";
import {
  lossPercent,
  MANAGER_LABELS,
  megabits,
  milliseconds,
  tunnelManager,
} from "./networkText";
import {
  Missing,
  TunnelCost,
  TunnelServers,
  TunnelState,
  tunnelType,
} from "./TunnelParts";
import type { TunnelRow } from "./useTunnelRows";

/** Off until somebody wants them. */
export const HIDDEN_TUNNEL_COLUMNS = {
  addresses: false,
  average_latency: false,
  average_loss: false,
  average_speed: false,
  bandwidth: false,
  failed_tests: false,
  last_result: false,
  left_end: false,
  managed_by: false,
  mtu: false,
  right_end: false,
  routing: false,
};

export function useTunnelColumns(): ConsoleDataGridColumn<TunnelRow>[] {
  const { name } = useServers();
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
              {state.label}, {state.reach.label.toLowerCase()}
            </Status>
          );
        },
        header,
        headerTitle: `State on the ${side === "left" ? "first" : "second"} server`,
        id: `${side}_end`,
        minSize: 150,
        searchValue: ({ ends }) =>
          `${ends[index].label} ${ends[index].reach.label}`,
        size: 220,
        width: "fit",
      };
    };
    const measured = (
      id: string,
      header: string,
      read: (row: TunnelRow) => number | null | undefined,
      format: (value: number | null | undefined) => string | null,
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
    });
    return [
      {
        cell: (row) => (
          <>
            {row.plan.name}
            <span className="netAside">{tunnelType(row.plan)}</span>
          </>
        ),
        header: "Tunnel",
        id: "tunnel",
        minSize: 170,
        mobilePrimary: true,
        searchValue: (row) => `${row.plan.name} ${tunnelType(row.plan)}`,
        size: 260,
        sortValue: (row) => row.plan.name,
        width: "fit",
      },
      {
        cell: (row) => <TunnelServers plan={row.plan} />,
        header: "Servers",
        id: "servers",
        minSize: 160,
        searchValue: (row) =>
          [row.plan.left_client_id, row.plan.right_client_id]
            .map((id) => `${name(id)} ${id}`)
            .join(" "),
        size: 260,
        sortValue: (row) =>
          `${name(row.plan.left_client_id)} ${name(row.plan.right_client_id)}`,
        width: "grow",
      },
      {
        cell: (row) => <TunnelState status={row.status} />,
        header: "Status",
        id: "status",
        minSize: 130,
        mobileState: true,
        searchValue: (row) =>
          [row.status.label, row.status.detail].filter(Boolean).join(" "),
        size: 230,
        sortValue: (row) => row.status.label,
        width: "fit",
      },
      measured(
        "latency",
        "Latency",
        (row) => row.edge?.latest_latency_avg_ms,
        milliseconds,
      ),
      measured(
        "loss",
        "Loss",
        (row) => row.edge?.latest_packet_loss_ratio,
        lossPercent,
      ),
      measured("speed", "Speed", (row) => row.edge?.latest_speed_mbps, megabits),
      {
        cell: (row) => <TunnelCost row={row} />,
        header: "Cost",
        headerTitle: "OSPF cost the servers reported last",
        id: "cost",
        minSize: 64,
        searchValue: (row) => (row.needsApproval ? "cost to approve" : ""),
        size: 96,
        sortValue: (row) => row.plan.left_current_ospf_cost ?? -1,
        tooltip: (row) => row.routing?.label ?? null,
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
        cell: (row) =>
          row.edge ? (
            `${row.edge.degraded_count} of ${row.edge.sample_count}`
          ) : (
            <Missing />
          ),
        header: "Failed tests",
        id: "failed_tests",
        minSize: 90,
        size: 110,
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
        cell: (row) =>
          `${row.plan.plan.bandwidth_mbps} Mbps${row.plan.input.dynamic_bandwidth ? ", follows speed tests" : ""}`,
        header: "Bandwidth",
        id: "bandwidth",
        minSize: 90,
        size: 120,
        sortValue: (row) => row.plan.plan.bandwidth_mbps,
        width: "fit",
      },
      {
        align: "end",
        cell: (row) => mtuText(row) ?? <Missing />,
        header: "MTU",
        id: "mtu",
        minSize: 70,
        size: 100,
        sortValue: (row) => row.plan.plan.left_mtu ?? -1,
        width: "fit",
      },
      {
        cell: (row) => addressesOf(row).join(", ") || <Missing />,
        header: "Addresses",
        id: "addresses",
        minSize: 150,
        searchValue: (row) => addressesOf(row).join(" "),
        size: 240,
        width: "grow",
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
  }, [name]);
}

function mtuText({ plan }: TunnelRow): string | null {
  const { left_mtu: left, right_mtu: right } = plan.plan;
  if (left == null && right == null) return null;
  return left === right ? String(left) : `${left ?? "?"} / ${right ?? "?"}`;
}

function addressesOf({ plan }: TunnelRow): string[] {
  return [plan.plan.ipv4_tunnel, plan.plan.ipv6_tunnel].flatMap((pair) =>
    pair ? [`${pair.left} ↔ ${pair.right}`] : [],
  );
}
