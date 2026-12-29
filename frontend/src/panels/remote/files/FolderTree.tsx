import { ChevronRight, Folder, Pin } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { FolderState } from "./useFolders";
import { pathChain, pathName } from "./paths";

type TreeRow = {
  depth: number;
  expanded: boolean;
  /** Unique, also for the row that reads the rest of a folder. */
  key: string;
  /** Stands for the folders in `path` that have not been read yet. */
  more: boolean;
  path: string;
};

/** The folders of a server, read one by one as they are opened. */
export function FolderTree({
  current,
  folders,
  onExpand,
  onOpen,
  pinned,
}: {
  current: string;
  folders: ReadonlyMap<string, FolderState>;
  /** Reads a folder that is shown for the first time. */
  onExpand: (path: string) => void;
  onOpen: (path: string) => void;
  pinned: readonly string[];
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(["/"]),
  );
  const [focused, setFocused] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  // The way to the open folder is always visible.
  useEffect(() => {
    setExpanded((known) => new Set([...known, ...pathChain(current)]));
  }, [current]);

  const rows = treeRows(folders, expanded, current);
  const active = rows.some((row) => row.key === focused) ? focused : current;

  function toggle(path: string, open: boolean) {
    setExpanded((known) => {
      const next = new Set(known);
      if (open) next.add(path);
      else next.delete(path);
      return next;
    });
    if (open && !folders.get(path)?.listing) onExpand(path);
  }

  function open(row: TreeRow) {
    if (row.more) onExpand(row.path);
    else onOpen(row.path);
  }

  function focus(row: TreeRow | undefined) {
    if (!row) return;
    setFocused(row.key);
    list.current
      ?.querySelector<HTMLElement>(`[data-key="${CSS.escape(row.key)}"]`)
      ?.focus();
  }

  function handleKey(event: KeyboardEvent, row: TreeRow, index: number) {
    const actions: Record<string, () => void> = {
      ArrowDown: () => focus(rows[index + 1]),
      ArrowLeft: () =>
        row.expanded && row.path !== "/"
          ? toggle(row.path, false)
          : focus(
              rows
                .slice(0, index)
                .reverse()
                .find((other) => other.depth < row.depth),
            ),
      ArrowRight: () =>
        row.expanded || row.more
          ? focus(rows[index + 1])
          : toggle(row.path, true),
      ArrowUp: () => focus(rows[index - 1]),
      End: () => focus(rows[rows.length - 1]),
      Enter: () => open(row),
      Home: () => focus(rows[0]),
    };
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    action();
  }

  return (
    <div className="remTree">
      {pinned.length > 0 && (
        <ul aria-label="Pinned folders" className="remPins">
          {pinned.map((path) => (
            <li key={path}>
              <button
                aria-current={path === current ? "location" : undefined}
                onClick={() => onOpen(path)}
                title={path}
                type="button"
              >
                <Pin aria-hidden />
                <span>{path}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <ul aria-label="Folders" ref={list} role="tree">
        {rows.map((row, index) => {
          const state = folders.get(row.path);
          // Known to have no folders inside, or not readable: nothing to expand.
          const leaf = state?.listing
            ? !state.listing.entries.some((entry) => entry.is_dir)
            : Boolean(state?.problem);
          const common = {
            "aria-level": row.depth + 1,
            "data-key": row.key,
            onClick: () => open(row),
            onFocus: () => setFocused(row.key),
            onKeyDown: (event: KeyboardEvent) => handleKey(event, row, index),
            role: "treeitem",
            style: { paddingLeft: `${row.depth * 14}px` },
            tabIndex: row.key === active ? 0 : -1,
          };
          if (row.more) {
            return (
              <li
                {...common}
                aria-label={`Show all folders in ${row.path}`}
                aria-selected={false}
                className="remTreeMore"
                key={row.key}
              >
                <span aria-hidden className="remTreeToggle" />
                {state?.loading ? "Reading" : "Show all"}
              </li>
            );
          }
          return (
            <li
              {...common}
              aria-expanded={leaf ? undefined : row.expanded}
              aria-selected={row.path === current}
              key={row.key}
            >
              <span
                aria-hidden
                className="remTreeToggle"
                data-hidden={leaf || undefined}
                data-loading={state?.loading || undefined}
                data-open={row.expanded || undefined}
                onClick={(event) => {
                  event.stopPropagation();
                  if (!leaf) toggle(row.path, !row.expanded);
                }}
              >
                <ChevronRight />
              </span>
              <Folder aria-hidden />
              <span>{pathName(row.path)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function treeRows(
  folders: ReadonlyMap<string, FolderState>,
  expanded: ReadonlySet<string>,
  current: string,
): TreeRow[] {
  const chain = pathChain(current);
  const rows: TreeRow[] = [];
  const visit = (path: string, depth: number) => {
    const open = expanded.has(path);
    const { listing = null, problem = null } = folders.get(path) ?? {};
    rows.push({ depth, expanded: open, key: path, more: false, path });
    if (!open) return;
    const known = (listing?.entries ?? [])
      .filter((entry) => entry.is_dir)
      .map((entry) => entry.path);
    // The way to the open folder is known before its parents have been read,
    // and stays visible when it leads through a hidden folder or a link.
    const next = chain[chain.indexOf(path) + 1];
    if (chain.includes(path) && next && !known.includes(next)) known.push(next);
    known.sort((left, right) =>
      left.localeCompare(right, undefined, { sensitivity: "base" }),
    );
    for (const child of known) visit(child, depth + 1);
    // Only the way through this folder is known, not what else is in it.
    if (!listing && !problem && known.length > 0) {
      rows.push({
        depth: depth + 1,
        expanded: false,
        key: `${path}/…`,
        more: true,
        path,
      });
    }
  };
  visit("/", 0);
  return rows;
}
