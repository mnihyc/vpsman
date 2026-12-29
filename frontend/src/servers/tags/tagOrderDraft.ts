import {
  buildTagOrderBlocks,
  moveTagOrderBlock,
  moveTagOrderLeaf,
  naturallySortedTagNames,
  naturallySortTagOrderBlock,
  normalizeNaturalTagOrder,
  reconcileTagOrderDraft,
  sameTagOrder,
  tagOrderLeafId,
  type TagOrderBlock,
} from "../../tagOrder";

/**
 * The order tags are shown in, while somebody is changing it. The saved order
 * can change underneath: the draft then takes over new and deleted tags and
 * keeps everything the person has moved.
 */
export type TagOrder = { names: string[]; sortByName: boolean };

export type TagOrderDraft = { current: TagOrder; saved: TagOrder };

export function startTagOrder(saved: TagOrder): TagOrderDraft {
  return { current: saved, saved };
}

export function tagOrderChanged({ current, saved }: TagOrderDraft): boolean {
  return (
    current.sortByName !== saved.sortByName ||
    !sameTagOrder(current.names, saved.names)
  );
}

export function withSavedOrder(
  draft: TagOrderDraft,
  saved: TagOrder,
): TagOrderDraft {
  if (!tagOrderChanged(draft)) return startTagOrder(saved);
  const { names, sortByName } = draft.current;
  return {
    current: {
      names: reconcileTagOrderDraft(names, saved.names, sortByName),
      sortByName,
    },
    saved,
  };
}

/** Sorting by name applies inside each group; the groups stay where they are. */
export function withSortByName(
  draft: TagOrderDraft,
  sortByName: boolean,
): TagOrderDraft {
  const { names } = draft.current;
  return withOrder(draft, {
    names: sortByName ? normalizeNaturalTagOrder(names) : names,
    sortByName,
  });
}

export function withSortedGroup(
  draft: TagOrderDraft,
  blockId: string,
): TagOrderDraft {
  return withOrder(draft, {
    ...draft.current,
    names: naturallySortTagOrderBlock(draft.current.names, blockId),
  });
}

/** Moves a tag or a whole group to the place of what it was dropped on. */
export function withDrop(
  draft: TagOrderDraft,
  activeId: string,
  overId: string,
): TagOrderDraft {
  const { names, sortByName } = draft.current;
  const blocks = buildTagOrderBlocks(names);
  const over = blockOf(blocks, overId);
  const moving = blocks.find(
    (block) => block.names.length > 1 && block.id === activeId,
  );
  if (moving) {
    if (!over) return draft;
    return withOrder(draft, {
      names: moveTagOrderBlock(names, moving.id, over.id, sortByName),
      sortByName,
    });
  }
  const tag = tagOf(names, activeId);
  // Dropped on a closed group: before it when it came from below, else after.
  const start = over?.names[0];
  const target =
    tagOf(names, overId) ??
    (over && tag && start && names.indexOf(tag) < names.indexOf(start)
      ? over.names[over.names.length - 1]
      : start);
  if (!tag || !target) return draft;
  return withOrder(draft, {
    names: moveTagOrderLeaf(names, tag, target, sortByName),
    sortByName,
  });
}

/** The same move one step at a time, for the menu and the keyboard. */
export function withStep(
  draft: TagOrderDraft,
  id: string,
  step: -1 | 1,
): TagOrderDraft {
  const blocks = buildTagOrderBlocks(draft.current.names);
  const own = blockOf(blocks, id);
  if (!own) return draft;
  const tag = tagOf(draft.current.names, id);
  if (tag && own.names.length > 1) {
    const neighbor = own.names[own.names.indexOf(tag) + step];
    return neighbor ? withDrop(draft, id, tagOrderLeafId(neighbor)) : draft;
  }
  const next = blocks[blocks.indexOf(own) + step];
  return next ? withDrop(draft, topLevelId(own), topLevelId(next)) : draft;
}

export function sortedByName(block: TagOrderBlock): boolean {
  return sameTagOrder(block.names, naturallySortedTagNames(block.names));
}

function withOrder(draft: TagOrderDraft, current: TagOrder): TagOrderDraft {
  return { current, saved: draft.saved };
}

/** A group of one is just that tag. */
export function topLevelId(block: TagOrderBlock): string {
  return block.names.length > 1 ? block.id : tagOrderLeafId(block.names[0]);
}

export function tagOf(
  names: readonly string[],
  id: string,
): string | undefined {
  return names.find((name) => tagOrderLeafId(name) === id);
}

export function blockOf(
  blocks: readonly TagOrderBlock[],
  id: string,
): TagOrderBlock | undefined {
  return blocks.find(
    (block) =>
      block.id === id ||
      block.names.some((name) => tagOrderLeafId(name) === id),
  );
}
