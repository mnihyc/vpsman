import {
  Play,
  RotateCw,
  ScrollText,
  Square,
  type LucideIcon,
} from "lucide-react";
import { useMemo } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../../components/ConsoleDataGrid";
import { useConsole } from "../../../console/ConsoleContext";
import { useListMemory, useTableMemory } from "../../../listMemory";
import type { HostServiceAction, HostServiceRecord } from "../../../types";
import { Button, Segmented } from "../../../ui/controls";
import { Empty, Status, TwoLines } from "../../../ui/display";
import { InventoryDownload } from "../HostCommands";
import { useServerAccess } from "../access";
import {
  ActionProblemNotice,
  Freshness,
  SnapshotEmpty,
  SnapshotNotices,
  ToolSummary,
} from "../ToolNotices";
import { useServerActions } from "../useServerActions";
import { useSnapshot } from "../useSnapshot";
import { WaitingNote } from "../WaitingNote";
import { ServiceDetails } from "./ServiceDetails";
import {
  bootText,
  countServices,
  matchesServiceFilter,
  providerName,
  SERVICE_LIMIT,
  serviceAction,
  serviceActionAllowed,
  serviceActionLabel,
  serviceActions,
  servicesCutText,
  serviceLimitsText,
  serviceReason,
  serviceStateLook,
  serviceStateOrder,
  serviceTitle,
  sortServices,
  startsAtBoot,
  type ServiceFilter,
} from "./serviceModel";

const ACTIONS: readonly HostServiceAction[] = [
  "restart",
  "start",
  "stop",
  "enable",
  "disable",
];
/** What is done to a service day after day stands in its row. */
const QUICK: Partial<Record<HostServiceAction, LucideIcon>> = {
  restart: RotateCw,
  start: Play,
  stop: Square,
};

const FILTERS: ReadonlyArray<{ label: string; value: ServiceFilter }> = [
  { label: "All", value: "all" },
  { label: "Failed", value: "failed" },
  { label: "Running", value: "running" },
  { label: "Start at boot", value: "boot" },
];

/** The services of one server: what failed, what runs, and its logs. */
export function ServerServices({ clientId }: { clientId: string }) {
  const { dashboard } = useConsole();
  const access = useServerAccess(clientId);
  const [filter, setFilter] = useListMemory<ServiceFilter>(
    "services:state",
    "all",
  );
  const table = useTableMemory("services");
  const snapshot = useSnapshot({
    access,
    clientId,
    load: (id) => dashboard.loadHostServiceInventory(id, SERVICE_LIMIT),
    maxAgeSecs: 120,
    maxTimeoutSecs: 60,
    operation: (current) => ({
      type: "service_inventory",
      expected_provider: current?.capability?.provider ?? null,
      limit: SERVICE_LIMIT,
    }),
  });
  const { data } = snapshot;
  const capability = data?.capability ?? null;
  const { clearProblem, problem, running, start } = useServerActions(
    snapshot.refresh,
  );
  const change = (service: HostServiceRecord, action: HostServiceAction) => {
    const provider = capability?.provider;
    if (!provider) return;
    void start(
      serviceAction({
        action,
        clientId,
        provider,
        serverName: access.name,
        service,
      }),
    );
  };

  const services = useMemo(() => sortServices(data?.services ?? []), [data]);
  const counts = useMemo(() => countServices(services), [services]);
  const rows = useMemo(
    () => services.filter((service) => matchesServiceFilter(service, filter)),
    [filter, services],
  );
  const columns = useMemo<ConsoleDataGridColumn<HostServiceRecord>[]>(
    () => [
      {
        cell: (service) => serviceTitle(service.name),
        header: "Service",
        id: "service",
        searchValue: (service) => service.name,
        size: 100,
        sortValue: (service) => service.name,
        width: "fit",
      },
      {
        cell: (service) => {
          const doing = running.get(service.name);
          const look = serviceStateLook(service);
          const reason = serviceReason(service);
          return (
            <TwoLines below={!doing && reason}>
              <Status
                pulse={Boolean(doing) || look.active}
                tone={doing ? "info" : look.tone}
              >
                {doing ?? look.label}
              </Status>
            </TwoLines>
          );
        },
        header: "State",
        id: "state",
        mobileState: true,
        searchValue: (service) =>
          `${serviceStateLook(service).label} ${service.active_state} ${service.sub_state} ${service.state_reason ?? ""}`,
        sortValue: serviceStateOrder,
        width: "fit",
      },
      {
        cell: (service) =>
          startsAtBoot(service) ? (
            bootText(service)
          ) : (
            <span className="muted">{bootText(service)}</span>
          ),
        header: "Starts at boot",
        id: "boot",
        searchValue: (service) =>
          `${bootText(service)} ${service.enabled_state}`,
        sortValue: (service) => (startsAtBoot(service) ? 0 : 1),
        width: "fit",
      },
      {
        cell: (service) => service.description,
        header: "Description",
        hideBelow: 720,
        id: "description",
        searchValue: (service) => service.description,
        size: 300,
        width: "grow",
      },
    ],
    [running],
  );
  const rowActions: ConsoleDataGridAction<HostServiceRecord>[] = [
    ...ACTIONS.map((action): ConsoleDataGridAction<HostServiceRecord> => ({
      description: () =>
        access.blocked ?? "This service is being changed right now",
      disabled: ([service]) =>
        access.blocked !== null || running.has(service?.name ?? ""),
      hidden: ([service]) =>
        !service ||
        !serviceActions(service).includes(action) ||
        !serviceActionAllowed(capability, action),
      label: serviceActionLabel(action),
      onSelect: ([service]) => change(service, action),
      quick: QUICK[action],
      separatorBefore: action === "enable" || action === "disable",
      tone: action === "stop" ? "danger" : "normal",
    })),
    {
      expandRow: true,
      label: "Show log",
      onSelect: () => undefined,
      quick: ScrollText,
      separatorBefore: true,
    },
  ];

  return (
    <div className="fill">
      {capability?.provider && (
        <ToolSummary>
          {[providerName(capability.provider), capability.provider_version]
            .filter(Boolean)
            .join(" ")}
        </ToolSummary>
      )}
      <WaitingNote clientId={clientId} />
      <SnapshotNotices
        access={access}
        observedAt={data?.observed_at}
        snapshot={snapshot}
        recoveryAction={
          capability?.provider && (
            <Button
              size="sm"
              onClick={() => void snapshot.refresh({ detect: true })}
            >
              Detect service manager again
            </Button>
          )
        }
      >
        {serviceLimitsText(capability)}
      </SnapshotNotices>
      <ActionProblemNotice
        onDismiss={clearProblem}
        onRetry={({ operation, rowId }) => {
          // The states may have changed, so ask again about the current ones.
          const service = services.find((item) => item.name === rowId);
          if (service && operation.type === "service_action") {
            change(service, operation.action);
          }
        }}
        problem={problem}
      />
      <ConsoleDataGrid
        {...table}
        columns={columns}
        defaultPageSize={100}
        detailTitle={(service) => serviceTitle(service.name)}
        empty={
          services.length > 0 ? (
            <Empty
              actions={
                <Button
                  onClick={() => {
                    setFilter("all");
                    table.onSearchChange("");
                  }}
                >
                  Show all services
                </Button>
              }
              title="No service is in this state"
            />
          ) : data?.observed_at ? (
            <Empty title="This server reported no services" />
          ) : (
            <SnapshotEmpty
              access={access}
              label="Read the services"
              snapshot={snapshot}
            />
          )
        }
        fill
        getRowId={(service) => service.name}
        itemLabel="services"
        loading={
          services.length === 0 && (snapshot.loading || snapshot.refreshing)
        }
        pageResetKey={`${clientId}:${filter}`}
        renderExpandedRow={(service) => (
          <ServiceDetails
            access={access}
            capability={capability}
            clientId={clientId}
            observedAt={data?.observed_at ?? null}
            onAction={change}
            running={running.has(service.name)}
            service={service}
          />
        )}
        rowActions={rowActions}
        rows={rows}
        rowsTruncated={data?.truncated ?? false}
        storageKey="vpsman.remote.services"
        title={`Services on ${access.name}`}
        toolbarActions={
          <>
            <Segmented
              label="Show"
              onChange={setFilter}
              options={FILTERS.map((option) => ({
                ...option,
                count: data?.observed_at ? counts[option.value] : undefined,
              }))}
              value={filter}
            />
            <InventoryDownload inventory={data} />
            <Freshness
              access={access}
              observedAt={data?.observed_at}
              onRefresh={() => void snapshot.refresh()}
              refreshing={snapshot.refreshing}
            />
          </>
        }
        truncatedStatus={servicesCutText(data)}
      />
    </div>
  );
}
