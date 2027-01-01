import { Plus, Waypoints } from "lucide-react";
import { useEffect, useMemo } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import {
  ServerLink,
  useNavigation,
  useServers,
} from "../../console/navigation";
import { Button, followInApp, LinkButton } from "../../ui/controls";
import { Empty } from "../../ui/display";
import { Section } from "../../ui/page";
import "../../ui/pages/network.css";
import { useForwardActions } from "./forwarding/forwardActions";
import { useForwardColumns } from "./forwarding/forwardColumns";
import { forwardRowActions } from "./forwarding/ForwardList";
import { useForwardRows, type ForwardRow } from "./forwarding/useForwardRows";
import { LoadNotice, NOT_LOADED } from "./LoadNotice";
import { ReportNotice, useTunnelActions } from "./tunnelActions";
import { useTunnelColumns } from "./tunnelColumns";
import { tunnelRowActions } from "./TunnelList";
import { TunnelPanel } from "./TunnelPanel";
import { useNetworkAccess } from "./useNetworkAccess";
import { useOpenWithServer } from "./useOpenWithServer";
import { useTunnelRows, type TunnelRow } from "./useTunnelRows";

/** A handful of rows is read faster than a search is typed. */
const SEARCH_FROM = 10;

/** The tunnels and forwarding rules of one server, for its own page. */
export function ServerNetwork({ clientId }: { clientId: string }) {
  const { watchServerNetwork } = useConsole().dashboard;
  // Loads both and keeps them fresh while they are on the screen.
  useEffect(() => watchServerNetwork(), [watchServerNetwork]);
  return (
    <>
      <ServerTunnels clientId={clientId} />
      <ServerForwards clientId={clientId} />
    </>
  );
}

function ServerTunnels({ clientId }: { clientId: string }) {
  const { dashboard } = useConsole();
  const { go, href } = useNavigation();
  const { name } = useServers();
  const { writeReason } = useNetworkAccess();
  const openWith = useOpenWithServer();
  const { error, loaded, loadedAt, rows } = useTunnelRows();
  const actions = useTunnelActions();
  const all = useTunnelColumns();
  const own = useMemo(
    () =>
      rows.filter(
        ({ plan }) =>
          plan.left_client_id === clientId || plan.right_client_id === clientId,
      ),
    [clientId, rows],
  );
  const columns = useMemo((): ConsoleDataGridColumn<TunnelRow>[] => {
    const other = ({ plan }: TunnelRow) =>
      plan.left_client_id === clientId
        ? plan.right_client_id
        : plan.left_client_id;
    const pick = (id: string) => all.filter((column) => column.id === id);
    return [
      ...pick("tunnel"),
      {
        cell: (row) => <ServerLink id={other(row)} tab="network" />,
        header: "To",
        id: "peer",
        minSize: 140,
        searchValue: (row) => `${name(other(row))} ${other(row)}`,
        size: 220,
        sortValue: (row) => name(other(row)),
        width: "grow",
      },
      ...["status", "latency", "loss", "speed", "cost"].flatMap(pick),
    ];
  }, [all, clientId, name]);
  return (
    <Section
      actions={
        <>
          {/* The map only draws tunnels that are on. */}
          {own.some(({ plan }) => plan.enabled) && (
            <LinkButton
              href={`?server=${encodeURIComponent(clientId)}${href("Network", "graph")}`}
              icon={Waypoints}
              onClick={(event) =>
                followInApp(event, () => openWith("graph", clientId))
              }
              variant="quiet"
            >
              Show on the map
            </LinkButton>
          )}
          <Button
            disabledReason={writeReason}
            icon={Plus}
            onClick={() => openWith("tunnel_plans", clientId)}
          >
            New tunnel
          </Button>
        </>
      }
      title="Tunnels"
    >
      <ReportNotice onDismiss={actions.clearReport} report={actions.report} />
      <LoadNotice
        error={error}
        loadedAt={loadedAt}
        onRetry={() => void dashboard.loadTunnelNetwork()}
        what="The tunnels"
      />
      <ConsoleDataGrid
        columns={columns}
        defaultPageSize={25}
        detailSize="md"
        detailTitle={(row) => row.plan.name}
        empty={
          loaded ? (
            <Empty compact title="No tunnel to another server yet" />
          ) : (
            NOT_LOADED
          )
        }
        getRowId={(row) => row.id}
        itemLabel="tunnels"
        loading={!loaded && !error}
        onOpenRow={(row) => go("Network", "tunnel_plans", { item: row.id })}
        renderExpandedRow={(row) => (
          <TunnelPanel key={row.id} row={row} testFirst />
        )}
        rowActions={tunnelRowActions(actions, writeReason, (row) =>
          go("Network", "tunnel_plans", { item: row.id, tab: "edit" }),
        )}
        rowHref={(row) => href("Network", "tunnel_plans", { item: row.id })}
        rows={own}
        searchable={own.length > SEARCH_FROM}
        selectable={false}
        storageKey="vpsman.network.serverTunnels"
        title="Tunnels"
      />
    </Section>
  );
}

function ServerForwards({ clientId }: { clientId: string }) {
  const { dashboard } = useConsole();
  const { go, href } = useNavigation();
  const { writeReason } = useNetworkAccess();
  const openWith = useOpenWithServer();
  const { error, loaded, loadedAt, rows } = useForwardRows();
  const actions = useForwardActions();
  const all = useForwardColumns();
  const own = useMemo(
    () => rows.filter(({ rule }) => rule.client_id === clientId),
    [clientId, rows],
  );
  const columns = useMemo(
    (): ConsoleDataGridColumn<ForwardRow>[] =>
      ["rule", "incoming", "target", "status", "matches"].flatMap((id) =>
        all.filter((column) => column.id === id),
      ),
    [all],
  );
  return (
    <Section
      actions={
        <Button
          disabledReason={writeReason}
          icon={Plus}
          onClick={() => openWith("port_forwards", clientId)}
        >
          Forward a port
        </Button>
      }
      title="Port forwarding"
    >
      <ReportNotice onDismiss={actions.clearReport} report={actions.report} />
      <LoadNotice
        error={error}
        loadedAt={loadedAt}
        onRetry={() => void dashboard.loadPortForwardRules()}
        what="The forwarding rules"
      />
      <ConsoleDataGrid
        columns={columns}
        defaultPageSize={25}
        empty={
          loaded ? <Empty compact title="No port is forwarded" /> : NOT_LOADED
        }
        getRowId={(row) => row.id}
        itemLabel="rules"
        loading={!loaded && !error}
        onOpenRow={(row) => go("Network", "port_forwards", { item: row.id })}
        rowActions={forwardRowActions(actions, writeReason, (row, tab) =>
          go("Network", "port_forwards", { item: row.id, tab }),
        )}
        rowHref={(row) => href("Network", "port_forwards", { item: row.id })}
        rows={own}
        searchable={own.length > SEARCH_FROM}
        selectable={false}
        storageKey="vpsman.network.serverForwards"
        title="Forwarding rules"
      />
    </Section>
  );
}
