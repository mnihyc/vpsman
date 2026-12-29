import { Ellipsis, Plus, SquareTerminal } from "lucide-react";
import { useMemo, useState } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../../components/ConsoleDataGrid";
import { useConfirm } from "../../../console/confirm";
import { useConsole } from "../../../console/ConsoleContext";
import {
  RouteLink,
  useNavigation,
  useServers,
} from "../../../console/navigation";
import type { NetworkAdapterDefinitionRecord } from "../../../types";
import { Button, IconButton, Menu } from "../../../ui/controls";
import {
  CodeBlock,
  CopyValue,
  Empty,
  Facts,
  Time,
  toast,
} from "../../../ui/display";
import { Sheet } from "../../../ui/overlays";
import { Disclosure, PageActions } from "../../../ui/page";
import { formatFullTime } from "../../../utils";
import { LoadNotice, NOT_LOADED } from "../LoadNotice";
import { plural } from "../networkText";
import { Missing } from "../TunnelParts";
import { useNetworkAccess } from "../useNetworkAccess";
import {
  ADAPTER_KINDS,
  ADAPTER_PURPOSES,
  argvOf,
  commandOf,
  COMMAND_FIELDS,
  editableCommands,
  hasCommand,
  rulesUsing,
  tunnelsUsing,
  useCount,
} from "./adapterCommands";
import {
  AdapterEditor,
  type AdapterEdit,
  type AdapterRollout,
} from "./AdapterEditor";
import { RolloutNotice } from "./RolloutNotice";

export function AdapterList() {
  const { dashboard } = useConsole();
  const { go, href, route } = useNavigation();
  const { writeReason } = useNetworkAccess();
  const confirm = useConfirm();
  const [edit, setEdit] = useState<AdapterEdit | null>(null);
  const [rollout, setRollout] = useState<AdapterRollout | null>(null);
  const {
    networkAdapterDefinitions: adapters,
    topologyError: error,
    topologyLoadedAt,
    tunnelPlans,
  } = dashboard;
  const loadedAt = topologyLoadedAt.networkAdapterDefinitions;
  const useKnown = Boolean(topologyLoadedAt.tunnelPlans);
  const open = adapters.find((adapter) => adapter.id === route.item) ?? null;
  const close = () => go("Network", "adapters");

  async function remove(adapter: NetworkAdapterDefinitionRecord) {
    const removed = await confirm({
      confirmLabel: "Delete adapter",
      detail: "Nothing uses it. The script itself stays on your servers.",
      run: async () => {
        await dashboard.deleteNetworkAdapterDefinition(adapter.id);
        toast({ title: "Adapter deleted" });
      },
      title: `Delete ${adapter.name}?`,
      tone: "danger",
    });
    if (removed && route.item === adapter.id) close();
  }

  const deleteReason = (adapter: NetworkAdapterDefinitionRecord) => {
    if (writeReason) return writeReason;
    if (!useKnown) return "Not known yet what uses it";
    const count = useCount(adapter, tunnelPlans);
    return count > 0
      ? `Used by ${plural(count, "tunnel or rule", "tunnels and rules")}. Choose another adapter there first`
      : null;
  };

  const columns = useMemo<
    ConsoleDataGridColumn<NetworkAdapterDefinitionRecord>[]
  >(
    () => [
      {
        cell: (adapter) => (
          <>
            {adapter.name}
            {adapter.description && (
              <span className="netAside">{adapter.description}</span>
            )}
          </>
        ),
        header: "Adapter",
        id: "name",
        minSize: 200,
        mobilePrimary: true,
        searchValue: (adapter) =>
          `${adapter.name} ${adapter.description ?? ""}`,
        size: 420,
        sortValue: (adapter) => adapter.name,
        width: "grow",
      },
      {
        cell: (adapter) => ADAPTER_PURPOSES[adapter.adapter_kind].label,
        header: "What it does",
        id: "purpose",
        minSize: 130,
        searchValue: (adapter) => ADAPTER_PURPOSES[adapter.adapter_kind].label,
        size: 170,
        width: "fit",
      },
      {
        cell: (adapter) =>
          useKnown ? usedByText(adapter, tunnelPlans) : <Missing />,
        header: "Used by",
        id: "used_by",
        minSize: 120,
        searchValue: (adapter) =>
          tunnelsUsing(adapter.id, tunnelPlans)
            .map((plan) => plan.name)
            .join(" "),
        size: 190,
        sortValue: (adapter) => useCount(adapter, tunnelPlans),
        width: "fit",
      },
      {
        cell: (adapter) => <Time value={adapter.updated_at} />,
        header: "Changed",
        id: "updated",
        minSize: 90,
        size: 110,
        sortValue: (adapter) => adapter.updated_at,
        width: "fit",
      },
    ],
    [tunnelPlans, useKnown],
  );

  const actions: ConsoleDataGridAction<NetworkAdapterDefinitionRecord>[] = [
    {
      description: () => writeReason ?? "",
      disabled: () => Boolean(writeReason),
      label: "Edit commands",
      onSelect: ([adapter]) => setEdit({ adapter, mode: "commands" }),
    },
    {
      description: () => writeReason ?? "",
      disabled: () => Boolean(writeReason),
      label: "Rename",
      onSelect: ([adapter]) => setEdit({ adapter, mode: "details" }),
    },
    {
      description: ([adapter]) => deleteReason(adapter) ?? "",
      disabled: ([adapter]) => deleteReason(adapter) !== null,
      label: "Delete adapter",
      onSelect: ([adapter]) => void remove(adapter),
      separatorBefore: true,
      tone: "danger",
    },
  ];

  const create = (
    <NewAdapterMenu
      onChoose={(kind) => setEdit({ kind, mode: "create" })}
      reason={writeReason}
    />
  );

  return (
    <>
      <PageActions>{create}</PageActions>
      {(error || rollout) && (
        <div className="netNotices">
          <LoadNotice
            error={error}
            loadedAt={loadedAt}
            onRetry={() => void dashboard.loadNetworkAdapterDefinitions()}
            what="The adapters"
          />
          {rollout && (
            <RolloutNotice
              onDismiss={() => setRollout(null)}
              rollout={rollout}
            />
          )}
        </div>
      )}
      <ConsoleDataGrid
        columns={columns}
        empty={
          loadedAt ? (
            <Empty
              actions={create}
              icon={SquareTerminal}
              title="No adapters yet"
            >
              An adapter teaches vpsman your own commands. You only need one
              for tunnels, forwarding rules or routing daemons it does not
              know.
            </Empty>
          ) : (
            NOT_LOADED
          )
        }
        fill
        getRowId={(adapter) => adapter.id}
        itemLabel="adapters"
        loading={!loadedAt && !error}
        onOpenRow={(adapter) =>
          go("Network", "adapters", { item: adapter.id })
        }
        rowActions={actions}
        rowHref={(adapter) =>
          href("Network", "adapters", { item: adapter.id })
        }
        rows={adapters}
        searchPlaceholder="Filter by adapter, purpose or tunnel"
        storageKey="vpsman.network.adapters"
        title="Adapters"
      />
      <Sheet
        actions={
          open && (
            <Menu
              items={[
                {
                  disabledReason: writeReason,
                  label: "Rename",
                  onSelect: () => setEdit({ adapter: open, mode: "details" }),
                },
                {
                  disabledReason: deleteReason(open),
                  label: "Delete adapter",
                  onSelect: () => void remove(open),
                  tone: "danger",
                },
              ]}
              label={`More actions for ${open.name}`}
              trigger={<IconButton icon={Ellipsis} label="More actions" />}
            />
          )
        }
        description={open?.description}
        footer={
          open && (
            <Button
              disabledReason={writeReason}
              onClick={() => setEdit({ adapter: open, mode: "commands" })}
            >
              Edit commands
            </Button>
          )
        }
        onClose={close}
        open={route.item !== null && (open !== null || Boolean(loadedAt))}
        size="lg"
        title={open?.name ?? "Adapter not found"}
      >
        {open ? (
          <AdapterDetails adapter={open} />
        ) : (
          <Empty title="This adapter no longer exists" />
        )}
      </Sheet>
      {edit && (
        <AdapterEditor
          edit={edit}
          onClose={() => setEdit(null)}
          onSaved={(_adapter, started) => setRollout(started)}
        />
      )}
    </>
  );
}

function usedByText(
  adapter: NetworkAdapterDefinitionRecord,
  plans: Parameters<typeof tunnelsUsing>[1],
) {
  const tunnels = tunnelsUsing(adapter.id, plans).length;
  const rules = adapter.port_forward_rule_count ?? 0;
  if (tunnels + rules === 0) return <span className="muted">Not used</span>;
  return [
    tunnels > 0 && plural(tunnels, "tunnel"),
    rules > 0 && plural(rules, "rule"),
  ]
    .filter(Boolean)
    .join(", ");
}

function NewAdapterMenu({
  onChoose,
  reason,
}: {
  onChoose: (kind: (typeof ADAPTER_KINDS)[number]) => void;
  reason: string | null;
}) {
  if (reason) {
    return (
      <Button disabledReason={reason} icon={Plus} variant="primary">
        New adapter
      </Button>
    );
  }
  return (
    <Menu
      header="What should it do?"
      items={ADAPTER_KINDS.map((kind) => ({
        description: ADAPTER_PURPOSES[kind].text,
        key: kind,
        label: ADAPTER_PURPOSES[kind].label,
        onSelect: () => onChoose(kind),
      }))}
      label="Purpose of the new adapter"
      trigger={
        <Button icon={Plus} variant="primary">
          New adapter
        </Button>
      }
    />
  );
}

function AdapterDetails({
  adapter,
}: {
  adapter: NetworkAdapterDefinitionRecord;
}) {
  const { dashboard } = useConsole();
  const { name } = useServers();
  const tunnels = tunnelsUsing(adapter.id, dashboard.tunnelPlans);
  const rules = rulesUsing(adapter.id, dashboard.portForwardRules);
  const unnamedRules = Math.max(
    0,
    (adapter.port_forward_rule_count ?? 0) - rules.length,
  );
  const commands = editableCommands(adapter);
  return (
    <div className="netForm">
      <Facts
        items={[
          {
            label: "What it does",
            value: ADAPTER_PURPOSES[adapter.adapter_kind].text,
          },
          {
            label: "Used by",
            value:
              !dashboard.topologyLoadedAt.tunnelPlans ? (
                <Missing />
              ) : tunnels.length + rules.length + unnamedRules === 0 ? (
                "Nothing yet"
              ) : (
                <span className="netLines">
                  {tunnels.map((plan) => (
                    <RouteLink
                      item={plan.id}
                      key={plan.id}
                      subpage="tunnel_plans"
                      view="Network"
                    >
                      {plan.name}
                    </RouteLink>
                  ))}
                  {rules.map((rule) => (
                    <span key={rule.id}>
                      <RouteLink
                        item={rule.id}
                        subpage="port_forwards"
                        view="Network"
                      >
                        {rule.name}
                      </RouteLink>
                      <span className="netAside">{name(rule.client_id)}</span>
                    </span>
                  ))}
                  {unnamedRules > 0 && (
                    <span>
                      {plural(unnamedRules, "rule")} still being removed
                    </span>
                  )}
                </span>
              ),
          },
          { label: "Changed", value: formatFullTime(adapter.updated_at) },
        ]}
      />
      {COMMAND_FIELDS[adapter.adapter_kind]
        .filter((field) => hasCommand(commands, field.id))
        .map((field) => (
          <div key={field.id}>
            <h3 className="netCommandTitle">{field.label}</h3>
            <CodeBlock wrap>
              {argvOf(commandOf(commands, field.id)).join("\n")}
            </CodeBlock>
          </div>
        ))}
      <Disclosure label="Technical details">
        <Facts
          items={[
            {
              label: "Adapter id",
              value: <CopyValue label="adapter id" value={adapter.id} />,
            },
          ]}
        />
        <CodeBlock>{JSON.stringify(adapter.definition, null, 2)}</CodeBlock>
      </Disclosure>
    </div>
  );
}
