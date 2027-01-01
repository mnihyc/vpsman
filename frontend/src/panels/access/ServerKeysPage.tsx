import { KeyRound, Plus, RefreshCw, SlidersHorizontal } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import {
  agentDisplayState,
  ACCESS_REVOKED_RECOVERY_DETAIL,
} from "../../agentDisplayState";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { LoadProblem, NotLoaded } from "../../components/LoadProblem";
import { ScopeEmpty } from "../../console/ScopeEmpty";
import { useScopedServers } from "../../console/useScopedServers";
import { useConsole } from "../../console/ConsoleContext";
import {
  RouteButton,
  ServerLink,
  useNavigation,
  useServers,
} from "../../console/navigation";
import { useEvidenceSearch } from "../../hooks/useEvidenceSearch";
import { useTableMemory } from "../../listMemory";
import type { GatewaySessionRecord } from "../../types";
import type {
  ClientKeyRevocationView,
  KeyLifecycleClientView,
} from "../../typesAccess";
import { Button, IconButton, Segmented } from "../../ui/controls";
import { CopyValue, Empty, Facts, Status, Time } from "../../ui/display";
import { PageActions, PageSummary } from "../../ui/page";
import { AssignKeyFlow } from "./AssignKeyFlow";
import { ConnectionSettingsSheet } from "./ConnectionSettingsSheet";
import { RevokeKeyDialog } from "./RevokeKeyDialog";
import { ServerKeySheet } from "./ServerKeySheet";
import {
  accessRevoked,
  connectionEndLabel,
  retireReasonLabel,
} from "./serverKeys";
import { useRouteItem } from "./useRouteItem";

const KEYS = [
  { label: "Keys", value: "keys" },
  { label: "Retired keys", value: "retired" },
] as const;

/** All three lists are about servers, so they share what is searched for. */
function useKeySearch() {
  const { onSearchChange, search } = useTableMemory("keys");
  return { onSearchChange, search };
}

/** The keys of the servers, or how their agents are connected. */
export function ServerKeysPage() {
  const { addServer, dashboard, permissions } = useConsole();
  const { route, setTab } = useNavigation();
  const item = useRouteItem("Access", "vps_identities", route.tab);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [assigning, setAssigning] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const loading = dashboard.accessLoading;
  const refresh = () => void dashboard.loadServerKeys();
  const connections = route.tab === "connections";
  // The connections are open to everyone who can see the servers.
  if (!connections && !permissions.admin) {
    return (
      <Empty
        actions={
          <RouteButton subpage="vps_identities" tab="connections" view="Access">
            Show connections
          </RouteButton>
        }
        title="Only admins can see the server keys"
      >
        You can see which servers are connected.
      </Empty>
    );
  }
  const retired = route.tab === "retired";
  const filter = (
    <Segmented
      label="Show"
      onChange={(next) => setTab(next === "keys" ? null : next)}
      options={KEYS}
      value={retired ? "retired" : "keys"}
    />
  );

  return (
    <>
      <PageActions>
        <IconButton
          busy={loading}
          icon={RefreshCw}
          label="Refresh"
          onClick={refresh}
        />
        {permissions.admin && (
          <Button
            icon={SlidersHorizontal}
            iconOnPhone
            onClick={() => setSettingsOpen(true)}
          >
            Connection settings
          </Button>
        )}
        {!connections && (
          <Button icon={Plus} iconOnPhone onClick={addServer} variant="primary">
            Add server
          </Button>
        )}
      </PageActions>
      <LoadProblem
        error={dashboard.accessError}
        busy={loading}
        onRetry={refresh}
      />
      {connections ? (
        <ConnectionsTable loading={loading} />
      ) : retired ? (
        <RetiredKeysTable filter={filter} loading={loading} />
      ) : (
        <KeysTable
          filter={filter}
          loading={loading}
          onAssign={setAssigning}
          onOpen={item.open}
          onRevoke={setRevoking}
        />
      )}
      {item.id && permissions.admin && (
        <ServerKeySheet
          clientId={item.id}
          onAssign={() => setAssigning(item.id)}
          onClose={item.close}
          onRevoke={() => setRevoking(item.id)}
        />
      )}
      {assigning && (
        <AssignKeyFlow
          clientId={assigning}
          onClose={() => setAssigning(null)}
        />
      )}
      {revoking && (
        <RevokeKeyDialog
          clientId={revoking}
          onClose={() => setRevoking(null)}
        />
      )}
      <ConnectionSettingsSheet
        onClose={() => setSettingsOpen(false)}
        open={settingsOpen}
      />
    </>
  );
}

function KeysTable({
  filter,
  loading,
  onAssign,
  onOpen,
  onRevoke,
}: {
  filter: ReactNode;
  loading: boolean;
  onAssign: (clientId: string) => void;
  onOpen: (clientId: string) => void;
  onRevoke: (clientId: string) => void;
}) {
  const { addServer, dashboard } = useConsole();
  const { href, openServer } = useNavigation();
  const { byId, name } = useServers();
  const memory = useKeySearch();
  const selected = useScopedServers();
  const all = dashboard.keyLifecycleReport?.clients ?? [];
  const clients = selected
    ? all.filter((client) => selected.has(client.client_id))
    : all;
  const revoked = clients.filter(accessRevoked).length;

  const columns = useMemo<ConsoleDataGridColumn<KeyLifecycleClientView>[]>(
    () => [
      {
        cell: (client) => name(client.client_id),
        header: "Server",
        id: "server",
        searchValue: (client) => `${client.display_name} ${client.client_id}`,
        sortValue: (client) => client.display_name || client.client_id,
        width: "fit",
      },
      {
        cell: (client) => <KeyState client={client} />,
        header: "Key",
        id: "state",
        mobileState: true,
        searchValue: (client) => keyStateLabel(client),
        // Locked-out servers first, because they need something done.
        sortValue: (client) =>
          `${accessRevoked(client) ? 0 : 1} ${keyStateLabel(client)}`,
        width: "fit",
      },
      {
        cell: (client) => {
          const server = byId.get(client.client_id);
          if (!server) return <span className="muted">–</span>;
          const state = agentDisplayState(server);
          return (
            <Status detail={state.detail} tone={state.tone}>
              {state.label}
            </Status>
          );
        },
        header: "Server state",
        id: "server_state",
        searchValue: (client) => {
          const server = byId.get(client.client_id);
          return server ? agentDisplayState(server).label : "";
        },
        width: "fit",
      },
      {
        cell: (client) =>
          client.current_public_key_sha256_hex ? (
            <CopyValue
              label="key fingerprint"
              value={client.current_public_key_sha256_hex}
            >
              {client.current_public_key_sha256_hex.slice(0, 16)}
            </CopyValue>
          ) : (
            <span className="muted">–</span>
          ),
        header: "Fingerprint",
        id: "fingerprint",
        searchValue: (client) => client.current_public_key_sha256_hex ?? "",
        width: "grow",
      },
      {
        cell: (client) =>
          client.latest_revoked_at ? (
            <>
              <Time value={client.latest_revoked_at} />
              <span className="muted">
                , {retireReasonLabel(client.latest_revocation_reason)}
              </span>
            </>
          ) : (
            <span className="muted">Never</span>
          ),
        header: "Last key retired",
        hideBelow: 1000,
        id: "retired",
        sortValue: (client) => client.latest_revoked_at ?? "",
        width: "grow",
      },
    ],
    [byId, name],
  );
  const rowActions: ConsoleDataGridAction<KeyLifecycleClientView>[] = [
    {
      label: "Assign new key",
      onSelect: ([client]) => onAssign(client.client_id),
      quick: KeyRound,
    },
    {
      label: "Open server",
      onSelect: ([client]) => openServer(client.client_id),
    },
    {
      description: () => ACCESS_REVOKED_RECOVERY_DETAIL,
      disabled: ([client]) => !canRevoke(client),
      label: "Revoke key",
      onSelect: ([client]) => onRevoke(client.client_id),
      separatorBefore: true,
      tone: "danger",
    },
  ];

  return (
    <>
      <PageSummary>
        {clients.length > 0 &&
          `${clients.length} ${clients.length === 1 ? "server" : "servers"}${revoked > 0 ? `, ${revoked} revoked` : ""}`}
      </PageSummary>
      <ConsoleDataGrid
        {...memory}
        columns={columns}
        defaultSorting={[
          { desc: false, id: "state" },
          { desc: false, id: "server" },
        ]}
        empty={
          dashboard.accessError ? (
            <NotLoaded />
          ) : selected && all.length ? (
            <ScopeEmpty title="No keys for these servers" />
          ) : (
            <Empty
              actions={
                <Button icon={Plus} onClick={addServer} variant="primary">
                  Add server
                </Button>
              }
              title="No servers yet"
            >
              Every server gets its own key when it is added.
            </Empty>
          )
        }
        fill
        getRowId={(client) => client.client_id}
        itemLabel="servers"
        loading={loading}
        onOpenRow={(client) => onOpen(client.client_id)}
        rowActions={rowActions}
        rowHref={(client) =>
          href("Access", "vps_identities", { item: client.client_id })
        }
        rows={clients}
        selectable={false}
        storageKey="vpsman.access.agentIdentities"
        title="Server keys"
        toolbarActions={filter}
      />
    </>
  );
}

export function canRevoke(client: KeyLifecycleClientView): boolean {
  return (
    !accessRevoked(client) && client.current_public_key_sha256_hex !== null
  );
}

function keyStateLabel(client: KeyLifecycleClientView): string {
  if (accessRevoked(client)) return "Revoked";
  return client.current_public_key_sha256_hex ? "Active" : "No key";
}

export function KeyState({ client }: { client: KeyLifecycleClientView }) {
  const label = keyStateLabel(client);
  if (label === "Active") return <Status tone="ok">{label}</Status>;
  return (
    <Status
      detail={
        accessRevoked(client) && client.latest_revoked_at
          ? retireReasonLabel(client.latest_revocation_reason)
          : undefined
      }
      tone={label === "Revoked" ? "bad" : "warn"}
    >
      {label}
      {client.latest_revoked_at && accessRevoked(client) && (
        <>
          {" "}
          <Time value={client.latest_revoked_at} />
        </>
      )}
    </Status>
  );
}

function ConnectionsTable({ loading }: { loading: boolean }) {
  const { dashboard, scope } = useConsole();
  const { name } = useServers();
  const memory = useKeySearch();
  const {
    rows: sessions,
    available,
    remote,
    refresh,
  } = useEvidenceSearch<GatewaySessionRecord>(
    "/api/v1/gateway-sessions/search",
    "Search retained connections by server, gateway, address, ID or agent build. Try state = active or connected >= now-24h.",
    null,
    { source: dashboard.gatewaySessions },
  );
  const active = useMemo(() => {
    const ids = scope.active
      ? new Set(scope.agents.map((server) => server.id))
      : null;
    return dashboard.gatewaySessions.filter(
      (session) => !ids || ids.has(session.client_id),
    );
  }, [scope.active, scope.agents, dashboard.gatewaySessions]);

  const columns = useMemo<ConsoleDataGridColumn<GatewaySessionRecord>[]>(
    () => [
      {
        cell: (session) => <ServerLink id={session.client_id} />,
        header: "Server",
        id: "name",
        searchValue: (session) =>
          `${name(session.client_id)} ${session.client_id}`,
        sortValue: (session) => name(session.client_id),
        width: "fit",
      },
      {
        cell: (session) => <ConnectionState session={session} />,
        header: "State",
        id: "state",
        mobileState: true,
        searchValue: (session) => connectionStateLabel(session),
        sortValue: (session) => connectionStateLabel(session),
        width: "fit",
      },
      {
        cell: (session) => <Time value={session.started_at} />,
        header: "Connected",
        id: "connected",
        sortValue: (session) => session.started_at,
        width: "fit",
      },
      {
        cell: (session) => <Time value={session.last_seen_at} />,
        header: "Last activity",
        id: "last_activity",
        sortValue: (session) => session.last_seen_at,
        width: "fit",
      },
      {
        cell: (session) =>
          session.remote_ip ?? <span className="muted">–</span>,
        header: "From",
        id: "remote_ip",
        searchValue: (session) => session.remote_ip ?? "",
        width: "fit",
      },
      {
        cell: (session) =>
          connectionVersion(session) || <span className="muted">–</span>,
        header: "Agent",
        id: "agent_version",
        searchValue: (session) => session.agent_version,
        width: "fit",
      },
      {
        cell: (session) => session.gateway_id,
        header: "Gateway",
        hideBelow: 640,
        id: "gateway",
        mobileValue: true,
        searchValue: (session) => session.gateway_id,
        width: "grow",
      },
    ],
    [name],
  );

  return (
    <>
      <PageSummary>
        {!loading &&
          !dashboard.gatewaySessionsError &&
          `${active.length} connected`}
      </PageSummary>
      <LoadProblem
        available={available}
        what="connection history"
        error={remote.queryError ? null : remote.error}
        onRetry={refresh}
      />
      <ConsoleDataGrid
        {...memory}
        columns={columns}
        defaultSorting={[
          { desc: false, id: "state" },
          { desc: true, id: "last_activity" },
        ]}
        detailSize="md"
        detailTitle={(session) => name(session.client_id)}
        empty={
          remote.error ? (
            <NotLoaded />
          ) : scope.active ? (
            <ScopeEmpty title="No connections for these servers" />
          ) : (
            <Empty title="No connections yet">
              Servers appear here as soon as their agent reaches the gateway.
            </Empty>
          )
        }
        fill
        getRowId={(session) => session.id}
        itemLabel="connections"
        loading={!available && !remote.error}
        renderExpandedRow={(session) => (
          <Facts
            items={[
              {
                label: "Server",
                value: <ServerLink id={session.client_id} />,
              },
              { label: "State", value: <ConnectionState session={session} /> },
              {
                label: "Connected",
                value: <Time value={session.started_at} />,
              },
              {
                label: "Last activity",
                value: <Time value={session.last_seen_at} />,
              },
              session.ended_at !== null && {
                label: "Ended",
                value: <Time value={session.ended_at} />,
              },
              session.end_reason !== null && {
                label: "Reason",
                value: connectionEndLabel(session.end_reason),
              },
              { label: "From", value: session.remote_ip ?? "Not reported" },
              { label: "Gateway", value: session.gateway_id },
              {
                label: "Agent",
                value: connectionVersion(session) || "Not reported",
              },
              session.noise_public_key_hex !== null && {
                label: "Public key",
                value: (
                  <CopyValue
                    label="public key"
                    value={session.noise_public_key_hex}
                  />
                ),
              },
              {
                label: "Connection ID",
                value: <CopyValue label="connection ID" value={session.id} />,
              },
            ]}
          />
        )}
        rows={sessions}
        remote={remote}
        selectable={false}
        storageKey="vpsman.access.gatewaySessions"
        title="Connections"
      />
    </>
  );
}

function connectionVersion(session: GatewaySessionRecord) {
  return [
    session.agent_version,
    session.internal_build_number
      ? "build " + session.internal_build_number
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function connectionStateLabel({
  status,
  end_reason,
}: GatewaySessionRecord): string {
  if (status === "active") return "Connected";
  if (end_reason === "replaced_by_new_session") return "Replaced";
  if (status === "expired") return "Expired";
  return "Ended";
}

function ConnectionState({ session }: { session: GatewaySessionRecord }) {
  return (
    <Status tone={session.status === "active" ? "ok" : "off"}>
      {connectionStateLabel(session)}
    </Status>
  );
}

function RetiredKeysTable({
  filter,
  loading,
}: {
  filter: ReactNode;
  loading: boolean;
}) {
  const { dashboard } = useConsole();
  const { name } = useServers();
  const memory = useKeySearch();
  const selected = useScopedServers();
  const keys = selected
    ? dashboard.clientKeyRevocations.filter((key) =>
        selected.has(key.client_id),
      )
    : dashboard.clientKeyRevocations;
  const operatorNames = useMemo(
    () =>
      new Map(
        dashboard.operators.map((operator) => [operator.id, operator.username]),
      ),
    [dashboard.operators],
  );
  const columns = useMemo<ConsoleDataGridColumn<ClientKeyRevocationView>[]>(
    () => [
      {
        cell: (key) => <ServerLink id={key.client_id} />,
        header: "Server",
        id: "server",
        searchValue: (key) => `${name(key.client_id)} ${key.client_id}`,
        sortValue: (key) => name(key.client_id),
        width: "fit",
      },
      {
        cell: (key) => <Time value={key.created_at} />,
        header: "Retired",
        id: "retired",
        sortValue: (key) => key.created_at,
        width: "fit",
      },
      {
        cell: (key) =>
          key.revoked_by ? (
            (operatorNames.get(key.revoked_by) ?? (
              <span className="code">{key.revoked_by.slice(0, 8)}</span>
            ))
          ) : (
            <span className="muted">–</span>
          ),
        header: "By",
        id: "by",
        searchValue: (key) =>
          key.revoked_by
            ? `${operatorNames.get(key.revoked_by) ?? ""} ${key.revoked_by}`
            : "",
        width: "fit",
      },
      {
        cell: (key) => retireReasonLabel(key.reason),
        header: "Reason",
        id: "reason",
        searchValue: (key) => retireReasonLabel(key.reason),
        size: 260,
        width: "grow",
      },
      {
        cell: (key) => (
          <CopyValue label="key fingerprint" value={key.public_key_sha256_hex}>
            {key.public_key_sha256_hex.slice(0, 16)}
          </CopyValue>
        ),
        header: "Fingerprint",
        id: "fingerprint",
        searchValue: (key) => key.public_key_sha256_hex,
        size: 120,
        width: "grow",
      },
    ],
    [name, operatorNames],
  );

  return (
    <ConsoleDataGrid
      {...memory}
      columns={columns}
      defaultSorting={[{ desc: true, id: "retired" }]}
      empty={
        dashboard.accessError ? (
          <NotLoaded />
        ) : selected && dashboard.clientKeyRevocations.length ? (
          <ScopeEmpty title="No retired keys for these servers" />
        ) : (
          <Empty title="No retired keys">
            A key is listed here once it was revoked or replaced. It can never
            be used again.
          </Empty>
        )
      }
      fill
      getRowId={(key) => key.id}
      itemLabel="retired keys"
      loading={loading}
      rows={keys}
      selectable={false}
      storageKey="vpsman.access.revocations"
      title="Retired keys"
      toolbarActions={filter}
    />
  );
}
