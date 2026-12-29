import type { MouseEvent, ReactNode, TouchEvent } from "react";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  horizontalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { Header } from "@tanstack/react-table";
import { ArrowDown, ArrowUp } from "lucide-react";
import { flushSync } from "react-dom";
import type { ConsoleDataGridColumn } from "./types";

/** The drag provider adds a live region. Keep that beside the grid so
 * assistive technology can navigate the header as an ordinary row. */
export function ColumnOrdering({
  children,
  onMoveColumn,
}: {
  children: ReactNode;
  onMoveColumn: (id: string, overId: string) => void;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );
  return (
    <DndContext
      collisionDetection={closestCenter}
      onDragEnd={({ active, over }) => {
        if (over && active.id !== over.id) {
          onMoveColumn(String(active.id), String(over.id));
        }
      }}
      sensors={sensors}
    >
      {children}
    </DndContext>
  );
}

/** The sticky header row: click to sort, drag to reorder, drag an edge to resize. */
export function GridHeader<T>({
  columnOf,
  controlId,
  headers,
  onSeedSize,
  onSelectPage,
  primaryId,
  selectState,
  title,
  trailing,
}: {
  columnOf: (id: string) => ConsoleDataGridColumn<T> | undefined;
  controlId: string;
  headers: Header<T, unknown>[];
  /** Records the on-screen width before the first resize of a column. */
  onSeedSize: (id: string, size: number) => void;
  onSelectPage: (selected: boolean) => void;
  primaryId: string | undefined;
  /** Undefined when rows cannot be selected. */
  selectState?: "all" | "none" | "some";
  title: string;
  /** Leaves room for the row menu. */
  trailing: boolean;
}) {
  return (
    <div className="gridHeaderGroup" role="rowgroup">
      <SortableContext
        items={headers.map((header) => header.column.id)}
        strategy={horizontalListSortingStrategy}
      >
        <div className="gridRow gridHeaderRow" role="row">
          {selectState && (
            <div className="gridHeaderCell gridPinned" role="columnheader">
              <input
                aria-label={`Select all ${title}`}
                checked={selectState === "all"}
                id={`${controlId}-select-all`}
                onChange={(event) => onSelectPage(event.target.checked)}
                ref={(input) => {
                  if (input) input.indeterminate = selectState === "some";
                }}
                type="checkbox"
              />
            </div>
          )}
          {headers.map((header) => (
            <HeaderCell
              column={columnOf(header.column.id)}
              header={header}
              key={header.id}
              onSeedSize={(size) => onSeedSize(header.column.id, size)}
              primary={header.column.id === primaryId}
            />
          ))}
          {trailing && (
            <div className="gridHeaderCell" role="columnheader">
              <span className="srOnly">Actions</span>
            </div>
          )}
        </div>
      </SortableContext>
    </div>
  );
}

const ARIA_SORT = { asc: "ascending", desc: "descending" } as const;

function HeaderCell<T>({
  column,
  header,
  onSeedSize,
  primary,
}: {
  column: ConsoleDataGridColumn<T> | undefined;
  header: Header<T, unknown>;
  onSeedSize: (size: number) => void;
  primary: boolean;
}) {
  const { isDragging, listeners, setNodeRef, transform, transition } =
    useSortable({ id: header.column.id });
  const sorted = header.column.getIsSorted();
  const startResize = (
    event: MouseEvent<HTMLElement> | TouchEvent<HTMLElement>,
  ) => {
    event.stopPropagation();
    const cell = event.currentTarget.parentElement;
    const width = cell?.getBoundingClientRect().width ?? header.getSize();
    // The drag reads the size right away; without this the column would jump.
    flushSync(() => onSeedSize(Math.round(width)));
    header.getResizeHandler()(event);
  };
  return (
    <div
      aria-sort={sorted ? ARIA_SORT[sorted] : undefined}
      className={primary ? "gridHeaderCell gridPrimary" : "gridHeaderCell"}
      data-align={column?.align}
      data-column={header.column.id}
      data-dragging={isDragging || undefined}
      ref={setNodeRef}
      role="columnheader"
      style={{ transform: CSS.Transform.toString(transform), transition }}
      {...listeners}
    >
      {header.column.getCanSort() ? (
        <button
          className="gridHeaderButton"
          onClick={header.column.getToggleSortingHandler()}
          title={column?.headerTitle}
          type="button"
        >
          <span>{column?.header}</span>
          {sorted === "asc" && <ArrowUp aria-hidden />}
          {sorted === "desc" && <ArrowDown aria-hidden />}
        </button>
      ) : (
        <span className="gridHeaderButton" title={column?.headerTitle}>
          {column?.header}
        </span>
      )}
      {header.column.getCanResize() && (
        <span
          aria-hidden
          className="gridResizeHandle"
          data-active={header.column.getIsResizing() || undefined}
          onDoubleClick={() => header.column.resetSize()}
          onMouseDown={startResize}
          onPointerDown={(event) => event.stopPropagation()}
          onTouchStart={startResize}
        />
      )}
    </div>
  );
}
