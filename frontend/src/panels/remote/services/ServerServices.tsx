import { useMemo, useState } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../../components/ConsoleDataGrid";
import { useConsole } from "../../../console/ConsoleContext";
import type { HostServiceAction, HostServiceRecord } from "../../../types";
import { Button, Segmented } from "../../../ui/controls";
import { Empty, Status } from "../../../ui/display";
import { InventoryDownload } from "../HostCommands";
import { useServerAccess } from "../access";
import {
  ActionProblemNotice,
  Freshness,
  SnapshotEmpty,
  SnapshotNotices,
} from "../ToolNotices";
import { useServerActions } from "../useServerActions";
import { useSnapshot } from "../useSnapshot";
import { WaitingNote } from "../WaitingNote";
import { ServiceDetails } from "./ServiceDetails";
import {
  bootText,
  countServices,
  matchesServiceFilter,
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

/** The services of one server: what failed, what runs, and its logs. */
export function ServerServices({ clientId }: { clientId: string }) {
  const { dashboard } = useConsole();
  const access = useServerAccess(clientId);
  const [filter, setFilter] = useState<ServiceFilter>("all");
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
          return doing ? (
            <Status pulse tone="info">
              {doing}
            </Status>
          ) : (
            <Status
              detail={serviceReason(service)}
              pulse={look.active}
              tone={look.tone}
            >
              {look.label}
            </Status>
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
        cell: (service) => bootText(service),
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
  const rowActions = ACTIONS.map<ConsoleDataGridAction<HostServiceRecord>>(
    (action) => ({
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
      separatorBefore: action === "enable" || action === "disable",
      tone: action === "stop" ? "danger" : "normal",
    }),
  );

  return (
    <div className="fill">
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
        columns={columns}
        defaultPageSize={100}
        detailTitle={(service) => serviceTitle(service.name)}
        empty={
          services.length > 0 ? (
            <Empty
              actions={
                <Button onClick={() => setFilter("all")}>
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
              options={[
                { label: "All", value: "all" },
                {
                  count: data?.observed_at ? counts.failed : undefined,
                  label: "Failed",
                  value: "failed",
                },
                { label: "Running", value: "running" },
                { label: "Start at boot", value: "boot" },
              ]}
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
