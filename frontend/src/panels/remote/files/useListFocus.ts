import { useEffect, useRef, type FocusEvent } from "react";
import type { FileBrowserEntry } from "../../../fileBrowser";
import { pathChain } from "./paths";

/**
 * Keeps somebody who works with the keyboard in the list of files. The row
 * that had the focus is gone once a folder is opened, the editor is closed or
 * a file is deleted. The list goes on with the first row, with the folder or
 * the file they came from, or with the next row. It never takes the focus
 * away from anything else.
 */
export function useListFocus({
  editing,
  entries,
  path,
}: {
  /** The file in the editor, which is shown in place of the list. */
  editing: string | null;
  /** What the list shows; null until the folder has been read. */
  entries: readonly FileBrowserEntry[] | null;
  path: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const before = useRef({ editing, path });
  /** Where to go on in the list that comes next. Unknown means the first row. */
  const next = useRef<string | null>(null);
  const last = useRef<{ id: string; index: number } | null>(null);

  const rows = () => [
    ...(list.current?.querySelectorAll<HTMLElement>("[data-row-id]") ?? []),
  ];

  useEffect(() => {
    const { editing: closed, path: from } = before.current;
    before.current = { editing, path };
    if (from !== path) {
      const way = pathChain(from);
      const step = way.indexOf(path);
      // Going up leads to the folder on the way back down.
      next.current = step < 0 ? "" : way[step + 1];
      last.current = null;
    } else if (closed && !editing) {
      next.current = closed;
    }
    if (editing || !entries) return;
    const wanted = next.current;
    next.current = null;
    if (document.activeElement && document.activeElement !== document.body) {
      return;
    }
    const shown = rows();
    const rowOf = (id: string) =>
      shown.find((row) => row.dataset.rowId === id);
    if (wanted !== null) (rowOf(wanted) ?? shown[0])?.focus();
    else if (last.current && !rowOf(last.current.id)) {
      shown[Math.min(last.current.index, shown.length - 1)]?.focus();
    }
  }, [editing, entries, path]);

  return {
    onFocus(event: FocusEvent<HTMLElement>) {
      const row = event.target.closest<HTMLElement>("[data-row-id]");
      const id = row?.dataset.rowId;
      if (row && id) last.current = { id, index: rows().indexOf(row) };
    },
    ref: list,
  };
}
