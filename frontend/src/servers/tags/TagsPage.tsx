import { DndContext, DragOverlay, type DragEndEvent } from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { ChevronsDownUp, ChevronsUpDown, Plus, Tags } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useMediaQuery } from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation, useUnsavedGuard } from "../../console/navigation";
import { errorText } from "../../errorText";
import { useListMemory } from "../../listMemory";
import { defaultFleetTagVisible, fleetTagVisible } from "../../tagDisplay";
import {
  buildTagOrderBlocks,
  tagNamespaceDisplayLabel,
  tagOrderLeafId,
  type TagOrderBlock,
} from "../../tagOrder";
import {
  Button,
  IconButton,
  SearchInput,
  Switch,
  type MenuItem,
} from "../../ui/controls";
import { Empty, LoadingRows, Notice, Tag, toast } from "../../ui/display";
import { PageActions, PageSummary, SaveBar } from "../../ui/page";
import { tagUsage } from "../tagChanges";
import { useServerAccess } from "../useServerAccess";
import { useTagChanges } from "../useTagChanges";
import { useTaggedServers } from "../taggedServers";
import { CreateTagDialog } from "./CreateTagDialog";
import { nearestTagTarget, useTagSensors } from "./tagOrderDnd";
import {
  blockOf,
  sortedByName,
  startTagOrder,
  tagOf,
  tagOrderChanged,
  topLevelId,
  withDrop,
  withSavedOrder,
  withSortByName,
  withSortedGroup,
  withStep,
} from "./tagOrderDraft";
import { TagGroup, TagRow, type OrderLock, type TagRowData } from "./TagRows";
import { useCollapsedGroups } from "./useCollapsedGroups";

/** Every tag: which servers have it, what uses it, and the order they show in. */
export function TagsPage() {
  const { agents, dashboard, preferences } = useConsole();
  const { leave, route, setTab } = useNavigation();
  const { writeReason } = useServerAccess();
  const { open: showServers } = useTaggedServers();
  const { remove } = useTagChanges();
  const [search, setSearch] = useListMemory("tags:search", "");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const phone = useMediaQuery("(max-width: 720px)");
  const { collapsed, collapseAll, toggle } = useCollapsedGroups();
  const sensors = useTagSensors();

  const saved = useMemo(
    () => ({
      names: dashboard.tags.map((tag) => tag.name),
      sortByName: dashboard.namespaceNaturalSortEnabled,
    }),
    [dashboard.namespaceNaturalSortEnabled, dashboard.tags],
  );
  const [draft, setDraft] = useState(() => startTagOrder(saved));
  useEffect(() => {
    setDraft((current) => withSavedOrder(current, saved));
  }, [saved]);
  const changed = tagOrderChanged(draft);
  useUnsavedGuard(
    changed,
    "The new order of the tags has not been saved.",
    // Creating a tag opens over this page and keeps the draft.
    (next) => next.view === "Fleet" && next.subpage === "groups",
  );

  const { names, sortByName } = draft.current;
  const typed = search.trim().toLocaleLowerCase();
  const blocks = useMemo(
    () =>
      buildTagOrderBlocks(
        typed
          ? names.filter((name) => name.toLocaleLowerCase().includes(typed))
          : names,
      ),
    [names, typed],
  );
  const serversOf = useMemo(() => {
    const byTag = new Map<string, Set<string>>();
    for (const agent of agents) {
      for (const tag of agent.tags) {
        const ids = byTag.get(tag) ?? new Set();
        ids.add(agent.id);
        byTag.set(tag, ids);
      }
    }
    return byTag;
  }, [agents]);

  const lock: OrderLock =
    writeReason ??
    (saving
      ? "The order is being saved"
      : typed
        ? "Clear the search to move tags"
        : null);
  const groups = blocks.filter((block) => block.names.length > 1);
  const isOpen = (block: TagOrderBlock) =>
    typed !== "" || !collapsed.has(block.namespace ?? "");
  const allClosed = groups.length > 0 && !groups.some(isOpen);

  const moves = (id: string): MenuItem[] =>
    ([-1, 1] as const).map((step) => ({
      disabledReason:
        lock ??
        (withStep(draft, id, step) === draft
          ? `It is already the ${step < 0 ? "first" : "last"}`
          : null),
      key: String(step),
      label: step < 0 ? "Move up" : "Move down",
      onSelect: () => setDraft((current) => withStep(current, id, step)),
      separatorBefore: step < 0,
    }));
  const isShown = (name: string) =>
    fleetTagVisible(name, preferences.fleet_tag_visibility_overrides);
  const rowOf = (name: string): TagRowData => ({
    menu: [
      { label: "Show servers", onSelect: () => showServers(name) },
      // A phone has no room for the switch in the row.
      ...(phone
        ? [
            {
              checked: isShown(name),
              label: "In server list",
              onSelect: () => void showInList(name, !isShown(name)),
            },
          ]
        : []),
      ...moves(tagOrderLeafId(name)),
      {
        disabledReason: writeReason,
        label: "Delete",
        onSelect: () => void deleteTag(name),
        separatorBefore: true,
        tone: "danger",
      },
    ],
    name,
    onShownChange: (shown) => void showInList(name, shown),
    servers: serversOf.get(name)?.size ?? 0,
    shown: isShown(name),
    usage: tagUsage(name, dashboard.schedules, dashboard.fleetAlertPolicies),
  });

  async function save() {
    setSaving(true);
    setSaveError(null);
    try {
      const state = await dashboard.updateTagOrder({
        namespace_natural_sort_enabled: sortByName,
        ordered_tags: names,
      });
      setDraft(
        startTagOrder({
          names: state.tags.map((tag) => tag.name),
          sortByName: state.namespace_natural_sort_enabled,
        }),
      );
      toast({ title: "Order saved", tone: "ok" });
    } catch (failure) {
      setSaveError(errorText(failure));
    }
    setSaving(false);
  }

  async function deleteTag(name: string) {
    setError(null);
    try {
      await remove(name);
    } catch (failure) {
      setError(errorText(failure));
    }
  }

  async function showInList(name: string, shown: boolean) {
    try {
      await dashboard.updateOperatorPreferences((stored) => {
        // Only what differs from the default is stored.
        const { [name]: _previous, ...overrides } =
          stored.fleet_tag_visibility_overrides;
        if (shown !== defaultFleetTagVisible(name)) overrides[name] = shown;
        return { fleet_tag_visibility_overrides: overrides };
      });
    } catch (failure) {
      toast({
        detail: errorText(failure),
        title: `${name} could not be ${shown ? "shown" : "hidden"}`,
        tone: "bad",
      });
    }
  }

  function drop({ active, over }: DragEndEvent) {
    setDragged(null);
    if (!over || active.id === over.id) return;
    setDraft((current) =>
      withDrop(current, String(active.id), String(over.id)),
    );
  }

  const labelOf = (id: string): string => {
    const tag = tagOf(names, id);
    if (tag) return tag;
    const block = blockOf(blocks, id);
    return block ? `the group ${groupLabel(block)}` : "the tag";
  };
  const known = dashboard.tagInventoryEvidenceAvailable || names.length > 0;

  return (
    <>
      <PageSummary>
        {names.length > 0 &&
          `${names.length} ${names.length === 1 ? "tag" : "tags"}, shown in this order everywhere`}
      </PageSummary>
      <PageActions>
        <Button
          disabledReason={writeReason}
          icon={Plus}
          onClick={() => setTab("new")}
          variant="primary"
        >
          Create tag
        </Button>
      </PageActions>
      {dashboard.tagOrderError && (
        <div className="pageNotice">
          <Notice
            action={
              <Button onClick={() => void dashboard.loadTagOrder()} size="sm">
                Try again
              </Button>
            }
            title={
              names.length > 0
                ? "Could not refresh. You see the last known tags."
                : "The tags could not be loaded"
            }
            tone={names.length > 0 ? "warn" : "bad"}
          >
            {dashboard.tagOrderError}
          </Notice>
        </div>
      )}
      {error && (
        <div className="pageNotice">
          <Notice
            onDismiss={() => setError(null)}
            title="Nothing was changed"
            tone="bad"
          >
            {error}
          </Notice>
        </div>
      )}
      {!known && !dashboard.tagOrderError && (
        <LoadingRows label="Loading tags" />
      )}
      {known && names.length === 0 && (
        <Empty
          actions={
            !writeReason && (
              <Button
                icon={Plus}
                onClick={() => setTab("new")}
                variant="primary"
              >
                Create your first tag
              </Button>
            )
          }
          icon={Tags}
          title="No tags yet"
        >
          Tags sort servers by what they are for, like role:edge or
          customer:acme. Schedules and alert rules can choose servers by them.
        </Empty>
      )}
      {names.length > 0 && (
        <>
          <div className="toolbar" data-page-search="">
            <span data-grow="">
              <SearchInput
                label="Search tags"
                onChange={setSearch}
                placeholder="Search tags"
                value={search}
              />
            </span>
            <Switch
              checked={sortByName}
              disabled={writeReason !== null || saving}
              label="Sort by name inside each group"
              onChange={(next) =>
                setDraft((current) => withSortByName(current, next))
              }
            />
            <span className="toolbarSpacer" />
            {groups.length > 0 && !typed && (
              <IconButton
                icon={allClosed ? ChevronsUpDown : ChevronsDownUp}
                label={allClosed ? "Open all groups" : "Close all groups"}
                onClick={() =>
                  collapseAll(
                    allClosed
                      ? []
                      : groups.flatMap((block) => block.namespace ?? []),
                  )
                }
                variant="default"
              />
            )}
          </div>
          {blocks.length === 0 ? (
            <Empty
              actions={
                <Button onClick={() => setSearch("")}>Clear search</Button>
              }
              title="No matching tags"
            />
          ) : (
            <div className="srvTagTable">
              <div aria-hidden className="srvTagRow srvTagHead">
                <span />
                <span>Tag</span>
                <span>Servers</span>
                <span>Used by</span>
                <span>In server list</span>
                <span />
              </div>
              <DndContext
                accessibility={{
                  announcements: {
                    onDragCancel: () => "Moving was canceled.",
                    onDragEnd: ({ active, over }) =>
                      over && over.id !== active.id
                        ? `${labelOf(String(active.id))} was moved. Save the order to keep it.`
                        : `${labelOf(String(active.id))} stays where it was.`,
                    onDragOver: ({ active, over }) =>
                      over && over.id !== active.id
                        ? `Drop to move ${labelOf(String(active.id))} to the place of ${labelOf(String(over.id))}.`
                        : undefined,
                    onDragStart: ({ active }) =>
                      `Picked up ${labelOf(String(active.id))}.`,
                  },
                }}
                collisionDetection={nearestTagTarget}
                onDragCancel={() => setDragged(null)}
                onDragEnd={drop}
                onDragStart={({ active }) => setDragged(String(active.id))}
                sensors={sensors}
              >
                <SortableContext
                  items={blocks.map(topLevelId)}
                  strategy={verticalListSortingStrategy}
                >
                  <div aria-label="Tags" role="list">
                    {blocks.map((block) =>
                      block.names.length === 1 ? (
                        <TagRow
                          child={false}
                          key={block.id}
                          lock={lock}
                          row={rowOf(block.names[0])}
                        />
                      ) : (
                        <TagGroup
                          block={block}
                          key={block.id}
                          lock={lock}
                          menu={[
                            {
                              disabledReason:
                                lock ??
                                (sortByName
                                  ? "Every group is sorted by name already"
                                  : sortedByName(block)
                                    ? "It is sorted already"
                                    : null),
                              label: "Sort by name",
                              onSelect: () =>
                                setDraft((current) =>
                                  withSortedGroup(current, block.id),
                                ),
                            },
                            ...moves(block.id),
                          ]}
                          onToggle={() => toggle(block.namespace ?? "")}
                          open={isOpen(block)}
                          servers={serversWithAny(block, serversOf)}
                        >
                          {block.names.map((name) => (
                            <TagRow
                              child
                              key={name}
                              lock={lock}
                              row={rowOf(name)}
                            />
                          ))}
                        </TagGroup>
                      ),
                    )}
                  </div>
                </SortableContext>
                <DragOverlay dropAnimation={null}>
                  {dragged && (
                    <div className="srvTagDragged">
                      <DraggedLabel
                        id={dragged}
                        names={names}
                        blocks={blocks}
                      />
                    </div>
                  )}
                </DragOverlay>
              </DndContext>
            </div>
          )}
          <SaveBar
            message={
              saveError ? (
                <span className="fieldError" role="alert">
                  The order was not saved. {saveError}
                </span>
              ) : (
                "The order has changed"
              )
            }
            open={changed}
          >
            <Button
              disabled={saving}
              onClick={() => {
                setSaveError(null);
                setDraft((current) => startTagOrder(current.saved));
              }}
            >
              Discard
            </Button>
            <Button busy={saving} onClick={() => void save()} variant="primary">
              Save order
            </Button>
          </SaveBar>
        </>
      )}
      <CreateTagDialog
        known={names}
        onClose={() => leave("Fleet", "groups")}
        open={route.tab === "new" && !writeReason}
      />
    </>
  );
}

function DraggedLabel({
  blocks,
  id,
  names,
}: {
  blocks: readonly TagOrderBlock[];
  id: string;
  names: readonly string[];
}) {
  const tag = tagOf(names, id);
  if (tag) return <Tag>{tag}</Tag>;
  const block = blockOf(blocks, id);
  return block ? (
    <>
      <strong>{groupLabel(block)}</strong>{" "}
      <span className="muted num">{block.names.length}</span>
    </>
  ) : null;
}

function groupLabel(block: TagOrderBlock): string {
  return tagNamespaceDisplayLabel(block.names[0]).replace(/:$/, "");
}

function serversWithAny(
  block: TagOrderBlock,
  serversOf: ReadonlyMap<string, ReadonlySet<string>>,
): number {
  const ids = new Set<string>();
  for (const name of block.names) {
    for (const id of serversOf.get(name) ?? []) ids.add(id);
  }
  return ids.size;
}
