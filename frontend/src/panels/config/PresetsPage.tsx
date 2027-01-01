import { Copy, Pencil, Plus, Server, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { useConfirm } from "../../console/confirm";
import {
  ServerLink,
  useNavigation,
  useServers,
} from "../../console/navigation";
import type {
  ConfigurationPresetRecord,
  ConfigurationSourceView,
} from "../../types";
import { useTableMemory } from "../../listMemory";
import { Button, IconButton } from "../../ui/controls";
import { Empty, LoadingRows, Notice, Time, toast } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { PageActions, PageSummary } from "../../ui/page";
import { ChangeLink, NO_CHANGE, useMayChange } from "./mayChange";
import {
  behaviorDetail,
  behaviorLabel,
  BEHAVIORS,
  isBehavior,
} from "./presetDefinitions";
import { PresetEditor, type PresetEditorMode } from "./PresetEditor";
import { PresetFacts } from "./PresetPicker";

/** Shared answers to "how does the agent do this?", grouped by what they do. */
export function PresetsPage() {
  const { dashboard } = useConsole();
  const { go, href, leave, route } = useNavigation();
  const presets = dashboard.configurationPresets;
  const actions = usePresetActions();
  const { onSearchChange, search } = useTableMemory("config:presets");
  const mayChange = useMayChange();
  const selected = presets.find((preset) => preset.id === route.item) ?? null;
  const mode = mayChange
    ? editorMode(route.item ? selected : null, route.tab)
    : null;
  const closeEditor = () => leave("Config", "sources", { item: route.item });
  const loaded = dashboard.configurationPresetsLoadedAt !== null;
  const error = dashboard.configurationPresetsError;
  const own = presets.filter((preset) => preset.kind === "custom").length;

  return (
    <>
      <PageSummary>
        {loaded &&
          (own === 0
            ? "Only built-in presets so far"
            : `${own} of your own, ${presets.length - own} built-in`)}
      </PageSummary>
      <PageActions>
        <ChangeLink subpage="bulk_patch" tab="preset" view="Config">
          Use a preset on servers
        </ChangeLink>
        <ChangeLink
          icon={Plus}
          subpage="sources"
          tab="new"
          variant="primary"
          view="Config"
        >
          New preset
        </ChangeLink>
      </PageActions>
      {error && (
        <div className="pageNotice">
          <Notice
            action={
              <Button
                busy={dashboard.configurationPresetsLoading}
                onClick={() => void dashboard.loadConfigurationInventory(true)}
                size="sm"
              >
                Try again
              </Button>
            }
            title={
              loaded
                ? "Could not refresh. You see the last known presets."
                : "The presets cannot be loaded"
            }
            tone={loaded ? "warn" : "bad"}
          >
            {error}
          </Notice>
        </div>
      )}
      {(loaded || !error) && (
        <ConsoleDataGrid
          columns={COLUMNS}
          empty="No presets"
          fill
          getRowId={(preset) => preset.id}
          groupBy={(preset) => ({
            detail: behaviorDetail(preset.behavior),
            id: preset.behavior,
            label: behaviorLabel(preset.behavior),
            order: BEHAVIORS.indexOf(preset.behavior),
          })}
          itemLabel="presets"
          loading={!loaded}
          onOpenRow={(preset) => go("Config", "sources", { item: preset.id })}
          onSearchChange={onSearchChange}
          rowActions={
            mayChange
              ? [
                  {
                    hidden: ([preset]) => preset.is_default,
                    label: "Use on servers",
                    onSelect: ([preset]) => actions.use(preset),
                    quick: Server,
                  },
                  {
                    label: "Duplicate",
                    onSelect: ([preset]) => actions.copy(preset),
                    quick: Copy,
                  },
                  {
                    hidden: ([preset]) => preset.kind !== "custom",
                    label: "Edit",
                    onSelect: ([preset]) => actions.edit(preset),
                    quick: Pencil,
                  },
                  {
                    description: ([preset]) => deleteBlocked(preset) ?? "",
                    disabled: ([preset]) => deleteBlocked(preset) !== null,
                    hidden: ([preset]) => preset.kind !== "custom",
                    label: "Delete",
                    onSelect: ([preset]) => void actions.remove(preset),
                    separatorBefore: true,
                    tone: "danger",
                  },
                ]
              : []
          }
          rowHref={(preset) => href("Config", "sources", { item: preset.id })}
          rows={presets}
          search={search}
          storageKey="vpsman.grid.config.presets"
          title="Presets"
        />
      )}
      {(loaded || !error) && route.item && !mode && (
        <PresetSheet
          loading={!loaded}
          onClose={() => leave("Config", "sources")}
          preset={selected}
        />
      )}
      {mode && (
        <PresetEditor
          key={`${mode.kind}:${mode.kind === "create" ? "" : mode.preset.id}`}
          mode={mode}
          onClose={closeEditor}
          onSaved={(item) =>
            mode.kind === "edit"
              ? closeEditor()
              : go("Config", "sources", { force: true, item, replace: true })
          }
        />
      )}
    </>
  );
}

function editorMode(
  preset: ConfigurationPresetRecord | null,
  tab: string | null,
): PresetEditorMode | null {
  if (preset) {
    if (tab === "copy") return { kind: "copy", preset };
    return tab === "edit" && preset.kind === "custom"
      ? { kind: "edit", preset }
      : null;
  }
  // "new" may name what the preset is for: "new-latency_probe".
  if (!tab?.startsWith("new")) return null;
  const behavior = tab.slice("new-".length);
  return {
    behavior: isBehavior(behavior) ? behavior : "host_metrics",
    kind: "create",
  };
}

function deleteBlocked(preset: ConfigurationPresetRecord): string | null {
  return preset.override_vps_count > 0
    ? "Servers still use it. Give them another preset first."
    : null;
}

function usePresetActions(onRemoved?: () => void) {
  const { dashboard } = useConsole();
  const { go } = useNavigation();
  const confirm = useConfirm();
  return {
    copy: (preset: ConfigurationPresetRecord) =>
      go("Config", "sources", { item: preset.id, tab: "copy" }),
    edit: (preset: ConfigurationPresetRecord) =>
      go("Config", "sources", { item: preset.id, tab: "edit" }),
    remove: async (preset: ConfigurationPresetRecord) => {
      const removed = await confirm({
        confirmLabel: "Delete preset",
        detail: "No server uses it, so nothing changes on any server.",
        run: () => dashboard.deleteConfigurationPreset(preset.id),
        title: `Delete ${preset.name}?`,
        tone: "danger",
      });
      if (!removed) return;
      toast({ title: "Preset deleted" });
      onRemoved?.();
    },
    use: (preset: ConfigurationPresetRecord) =>
      go("Config", "bulk_patch", { tab: `preset-${preset.id}` }),
  };
}

function PresetSheet({
  loading,
  onClose,
  preset,
}: {
  loading: boolean;
  onClose: () => void;
  preset: ConfigurationPresetRecord | null;
}) {
  const { dashboard } = useConsole();
  const { name } = useServers();
  const actions = usePresetActions(onClose);
  const mayChange = useMayChange();
  const users = useMemo(
    () =>
      dashboard.configurationSources
        .filter((source) => source.effective_preset_id === preset?.id)
        .sort((left, right) =>
          name(left.client_id).localeCompare(name(right.client_id)),
        ),
    [dashboard.configurationSources, name, preset?.id],
  );
  if (!preset) {
    return (
      <Sheet onClose={onClose} open title="Preset">
        {loading ? (
          <LoadingRows label="Loading preset" rows={4} />
        ) : (
          <Empty title="This preset no longer exists">
            It was deleted, or the link is wrong.
          </Empty>
        )}
      </Sheet>
    );
  }
  const own = preset.kind === "custom";
  return (
    <Sheet
      actions={
        mayChange &&
        own && (
          <IconButton
            disabledReason={deleteBlocked(preset)}
            icon={Trash2}
            label="Delete"
            onClick={() => void actions.remove(preset)}
          />
        )
      }
      description={preset.description ?? undefined}
      footer={
        <>
          {mayChange && (
            <Button onClick={() => actions.copy(preset)}>Duplicate</Button>
          )}
          {mayChange && own && (
            <Button onClick={() => actions.edit(preset)}>Edit</Button>
          )}
          {!preset.is_default && (
            <Button
              disabledReason={mayChange ? null : NO_CHANGE}
              onClick={() => actions.use(preset)}
              variant="primary"
            >
              Use on servers
            </Button>
          )}
        </>
      }
      onClose={onClose}
      open
      title={preset.name}
    >
      <div className="cfgForm">
        <p className="muted">
          {behaviorLabel(preset.behavior)}. {kindText(preset)} Changed{" "}
          <Time value={preset.updated_at} />.
        </p>
        <PresetFacts preset={preset} />
        <PresetUsers sources={users} total={preset.effective_vps_count} />
      </div>
    </Sheet>
  );
}

const USERS_SHOWN = 12;

function PresetUsers({
  sources,
  total,
}: {
  sources: readonly ConfigurationSourceView[];
  total: number;
}) {
  const [all, setAll] = useState(false);
  if (total === 0) return <p className="muted">No server uses it.</p>;
  const shown = all ? sources : sources.slice(0, USERS_SHOWN);
  return (
    <div>
      <h3 className="cfgSubhead">
        Used by {total === 1 ? "1 server" : `${total} servers`}
      </h3>
      <ul className="cfgUsers">
        {shown.map((source) => (
          <li key={source.client_id}>
            <ServerLink id={source.client_id} tab="configuration" />
          </li>
        ))}
      </ul>
      {!all && sources.length > shown.length ? (
        <Button onClick={() => setAll(true)} size="sm" variant="link">
          Show all {total}
        </Button>
      ) : (
        total > shown.length && (
          <p className="muted">{total - shown.length} more</p>
        )
      )}
    </div>
  );
}

function kindText(preset: ConfigurationPresetRecord): string {
  if (preset.is_default) {
    return "Every server uses it unless another preset is set for it.";
  }
  return preset.kind === "system"
    ? "Built-in. Duplicate it to change it."
    : "Your own preset.";
}

const COLUMNS: ConsoleDataGridColumn<ConfigurationPresetRecord>[] = [
  {
    cell: (preset) => preset.name,
    header: "Preset",
    id: "name",
    rowName: (preset) => preset.name,
    searchValue: (preset) => `${preset.name} ${behaviorLabel(preset.behavior)}`,
    // The default leads its group, then alphabetically.
    sortValue: (preset) => `${preset.is_default ? 0 : 1} ${preset.name}`,
    width: "fit",
  },
  {
    cell: (preset) =>
      preset.is_default
        ? "Default"
        : preset.kind === "system"
          ? "Built-in"
          : "Own",
    header: "Kind",
    id: "kind",
    mobileState: true,
    searchValue: (preset) => (preset.is_default ? "default" : preset.kind),
    width: "fit",
  },
  {
    cell: (preset) => preset.description ?? <span className="muted">–</span>,
    header: "Description",
    hideBelow: 760,
    id: "description",
    searchValue: (preset) => preset.description,
    size: 420,
    width: "grow",
  },
  {
    align: "end",
    cell: (preset) =>
      preset.effective_vps_count === 0 ? (
        <span className="muted">–</span>
      ) : (
        preset.effective_vps_count
      ),
    header: "Servers",
    headerTitle: "Servers that use this preset now",
    id: "servers",
    sortValue: (preset) => preset.effective_vps_count,
    width: "fit",
  },
  {
    align: "end",
    cell: (preset) => <Time value={preset.updated_at} />,
    header: "Changed",
    hideBelow: 900,
    id: "updated",
    sortValue: (preset) => preset.updated_at,
    width: "fit",
  },
];
