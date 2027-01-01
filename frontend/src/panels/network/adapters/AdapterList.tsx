import { Pencil, Plus, SquareTerminal, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../../components/ConsoleDataGrid";
import { useConfirm } from "../../../console/confirm";
import { useConsole } from "../../../console/ConsoleContext";
import { useNavigation } from "../../../console/navigation";
import { useRecordById } from "../../../hooks/useRecordById";
import { useTableMemory } from "../../../listMemory";
import { AdapterImpact, impactSummary } from "./AdapterImpact";
import type {
  AdapterUsageRecord,
  NetworkAdapterDefinitionRecord,
} from "../../../types";
import { Button, IconButton, Menu } from "../../../ui/controls";
import {
  CodeBlock,
  CopyValue,
  Empty,
  Facts,
  Notice,
  LoadingRows,
  Time,
  toast,
  TwoLines,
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
  const { go, href, leave, route } = useNavigation();
  const { writeReason } = useNetworkAccess();
  const confirm = useConfirm();
  const table = useTableMemory("adapters");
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
  const close = () => leave("Network", "adapters");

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
          <TwoLines below={adapter.description} whole>
            {adapter.name}
          </TwoLines>
        ),
        header: "Adapter",
        id: "name",
        minSize: 200,
        mobilePrimary: true,
        searchValue: (adapter) =>
          `${adapter.name} ${adapter.description ?? ""}`,
        size: 420,
        sortValue: (adapter) => adapter.name,
        tooltip: (adapter) =>
          [adapter.name, adapter.description].filter(Boolean).join("\n"),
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
        cell: (adapter) => commandNames(adapter),
        header: "Commands",
        hideBelow: 900,
        id: "commands",
        minSize: 160,
        searchValue: commandNames,
        size: 240,
        tooltip: commandNames,
        width: "grow",
      },
      {
        cell: (adapter) =>
          useKnown ? (
            <TwoLines
              below={tunnelsUsing(adapter.id, tunnelPlans)
                .map((plan) => plan.name)
                .join(", ")}
            >
              {usedByText(adapter, tunnelPlans)}
            </TwoLines>
          ) : (
            <Missing />
          ),
        header: "Used by",
        id: "used_by",
        minSize: 160,
        searchValue: (adapter) =>
          tunnelsUsing(adapter.id, tunnelPlans)
            .map((plan) => plan.name)
            .join(" "),
        size: 260,
        sortValue: (adapter) => useCount(adapter, tunnelPlans),
        tooltip: (adapter) =>
          tunnelsUsing(adapter.id, tunnelPlans)
            .map((plan) => plan.name)
            .join("\n") || null,
        width: "grow",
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
      quick: Pencil,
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
      label: "Delete",
      onSelect: ([adapter]) => void remove(adapter),
      separatorBefore: true,
      tone: "danger",
    },
  ];

  const create = (inHeader = false) => (
    <NewAdapterMenu
      inHeader={inHeader}
      onChoose={(kind) => setEdit({ kind, mode: "create" })}
      reason={writeReason}
    />
  );

  return (
    <>
      <PageActions>{create(true)}</PageActions>
      {(error || (rollout && open?.id !== rollout.adapterId)) && (
        <div className="netNotices">
          <LoadNotice
            error={error}
            loadedAt={loadedAt}
            onRetry={() => void dashboard.loadNetworkAdapterDefinitions()}
            what="The adapters"
          />
          {rollout && open?.id !== rollout.adapterId && (
            <RolloutNotice
              onDismiss={() => setRollout(null)}
              rollout={rollout}
            />
          )}
        </div>
      )}
      <ConsoleDataGrid
        {...table}
        columns={columns}
        empty={
          loadedAt ? (
            <Empty
              actions={create()}
              icon={SquareTerminal}
              title="No adapters yet"
            >
              An adapter teaches vpsman your own commands. You only need one for
              tunnels, forwarding rules or routing daemons it does not know.
            </Empty>
          ) : (
            NOT_LOADED
          )
        }
        fill
        getRowId={(adapter) => adapter.id}
        itemLabel="adapters"
        loading={!loadedAt && !error}
        onOpenRow={(adapter) => go("Network", "adapters", { item: adapter.id })}
        rowActions={actions}
        rowHref={(adapter) => href("Network", "adapters", { item: adapter.id })}
        rows={adapters}
        searchPlaceholder="Filter by adapter, purpose or tunnel"
        storageKey="vpsman.network.adapters"
        title="Adapters"
      />
      <Sheet
        actions={
          open && (
            <IconButton
              disabledReason={deleteReason(open)}
              icon={Trash2}
              label="Delete"
              onClick={() => void remove(open)}
            />
          )
        }
        description={open?.description}
        footer={
          open && (
            <>
              <span data-align="start">
                <Button
                  disabledReason={writeReason}
                  onClick={() => setEdit({ adapter: open, mode: "details" })}
                >
                  Rename
                </Button>
              </span>
              <Button
                disabledReason={writeReason}
                onClick={() => setEdit({ adapter: open, mode: "commands" })}
                variant="primary"
              >
                Edit commands
              </Button>
            </>
          )
        }
        onClose={close}
        open={route.item !== null && (open !== null || Boolean(loadedAt))}
        size="lg"
        title={open?.name ?? "Adapter not found"}
      >
        {open ? (
          <div className="netForm">
            {rollout?.adapterId === open.id && (
              <RolloutNotice
                rollout={rollout}
                onDismiss={() => setRollout(null)}
              />
            )}
            <AdapterDetails key={open.id + open.updated_at} adapter={open} />
          </div>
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

/** "Check, Start, Stop" */
function commandNames(adapter: NetworkAdapterDefinitionRecord): string {
  const commands = editableCommands(adapter);
  return COMMAND_FIELDS[adapter.adapter_kind]
    .filter((field) => hasCommand(commands, field.id))
    .map((field) => field.label)
    .join(", ");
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
  inHeader,
  onChoose,
  reason,
}: {
  inHeader: boolean;
  onChoose: (kind: (typeof ADAPTER_KINDS)[number]) => void;
  reason: string | null;
}) {
  if (reason) {
    return (
      <Button
        disabledReason={reason}
        icon={Plus}
        iconOnPhone={inHeader}
        variant="primary"
      >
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
        <Button icon={Plus} iconOnPhone={inHeader} variant="primary">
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
  const {
    value: usage,
    loading,
    error,
    retry,
  } = useRecordById<AdapterUsageRecord>(
    "/api/v1/network-adapter-definitions",
    adapter.id,
  );
  const current = usage?.definition ?? adapter;
  const commands = editableCommands(current);
  return (
    <div className="netForm">
      <Facts
        items={[
          {
            label: "What it does",
            value: ADAPTER_PURPOSES[current.adapter_kind].text,
          },
          { label: "Changed", value: formatFullTime(current.updated_at) },
        ]}
      />
      <section className="stack" data-gap="sm">
        <h3>If the commands change</h3>
        {loading && <LoadingRows label="Loading affected resources" rows={2} />}
        {error && (
          <Notice
            tone="warn"
            action={<Button onClick={retry}>Try again</Button>}
          >
            {error}
          </Notice>
        )}
        {usage && (
          <>
            <p>
              {impactSummary(current.adapter_kind, usage.affected_resources)}
            </p>
            <AdapterImpact resources={usage.affected_resources} links />
          </>
        )}
      </section>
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
        <CodeBlock>{JSON.stringify(current.definition, null, 2)}</CodeBlock>
      </Disclosure>
    </div>
  );
}
