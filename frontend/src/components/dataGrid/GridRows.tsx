import * as ContextMenu from "@radix-ui/react-context-menu";
import type { Row } from "@tanstack/react-table";
import { type Cell } from "@tanstack/react-table";
import { ChevronRight, Ellipsis, Pencil } from "lucide-react";
import {
  Fragment,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { IconButton, Menu, type MenuItem } from "../../ui/controls";
import type { GridGroup } from "./gridState";
import type {
  ConsoleDataGridAction,
  ConsoleDataGridColumn,
  GridCardState,
} from "./types";

/** Everything the three ways of drawing rows share. */
export type GridRowModel<T> = {
  /** What can be done with this row. */
  actionsOf: (row: T) => ConsoleDataGridAction<T>[];
  activate: (row: Row<T>) => void;
  actionable: boolean;
  collapsed: ReadonlySet<string>;
  columnOf: (id: string) => ConsoleDataGridColumn<T> | undefined;
  controlId: string;
  /** The one row the Tab key reaches. Arrow keys move on from there. */
  tabStopId: string | null;
  groupOf: (row: Row<T>) => GridGroup<T> | null;
  hasMenu: boolean;
  /** Some row has a menu: the others leave its place free. */
  menuInRows: boolean;
  /** Asked for when a menu opens, not for every row that is drawn. */
  menuItems: (row: Row<T>) => MenuItem[];
  /** What the row is about, for the names of its controls. */
  nameOf: (row: T) => string;
  onFocusRow: (id: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>, row: Row<T>) => void;
  onSelectGroup: (group: GridGroup<T>, selected: boolean) => void;
  onSelectRow: (row: Row<T>, extend: boolean) => void;
  onToggleGroup: (id: string) => void;
  onInvoke: (action: ConsoleDataGridAction<T>, row: T) => void;
  openId: string | null;
  primaryId: string | undefined;
  rowHref?: (row: T) => string;
  rows: Row<T>[];
  selectable: boolean;
  selectedInGroup: (group: GridGroup<T>) => number;
};

/** Rows with their group headings; a collapsed group keeps only its heading. */
function GroupedRows<T>({
  model,
  render,
  table = false,
}: {
  model: GridRowModel<T>;
  table?: boolean;
  render: (row: Row<T>) => ReactNode;
}) {
  let previous: string | null = null;
  return (
    <>
      {model.rows.map((row) => {
        const group = model.groupOf(row);
        const starts = group !== null && group.id !== previous;
        previous = group?.id ?? null;
        return (
          <Fragment key={row.id}>
            {starts && (
              <GroupHeading group={group} model={model} table={table} />
            )}
            {!(group && model.collapsed.has(group.id)) && render(row)}
          </Fragment>
        );
      })}
    </>
  );
}

function GroupHeading<T>({
  group,
  model,
  table,
}: {
  table: boolean;
  group: GridGroup<T>;
  model: GridRowModel<T>;
}) {
  const open = !model.collapsed.has(group.id);
  const selected = model.selectedInGroup(group);
  return (
    <div className="gridGroupRow" role={table ? "row" : "listitem"}>
      <div className="gridGroupCell" role={table ? "gridcell" : undefined}>
        {model.selectable && (
          <label className="gridGroupSelect">
            <input
              aria-label={`Select group ${typeof group.label === "string" ? group.label : group.id}`}
              checked={selected > 0 && selected === group.rows.length}
              onChange={(event) =>
                model.onSelectGroup(group, event.target.checked)
              }
              ref={(input) => {
                if (input) {
                  input.indeterminate =
                    selected > 0 && selected < group.rows.length;
                }
              }}
              type="checkbox"
            />
          </label>
        )}
        <button
          aria-expanded={open}
          className="gridGroupToggle"
          onClick={() => model.onToggleGroup(group.id)}
          type="button"
        >
          <ChevronRight aria-hidden />
          <strong>{group.label}</strong>
          <span className="muted num">{group.rows.length}</span>
        </button>
        {group.detail && <span className="muted">{group.detail}</span>}
      </div>
    </div>
  );
}

export function GridTableRows<T>({ model }: { model: GridRowModel<T> }) {
  return (
    <div className="gridBody" role="rowgroup">
      <GroupedRows
        table
        model={model}
        render={(row) => (
          <RowContextMenu model={model} row={row}>
            <div
              aria-selected={model.selectable ? row.getIsSelected() : undefined}
              className={row.getIsSelected() ? "gridRow selected" : "gridRow"}
              data-actionable={model.actionable || undefined}
              data-open={row.id === model.openId || undefined}
              data-row-id={row.id}
              onClick={() => model.actionable && model.activate(row)}
              onFocus={() => model.onFocusRow(row.id)}
              onKeyDown={(event) => model.onKeyDown(event, row)}
              role="row"
              tabIndex={
                !model.actionable && !model.selectable
                  ? undefined
                  : row.id === model.tabStopId
                    ? 0
                    : -1
              }
            >
              {model.selectable && (
                <div className="gridCell gridPinned" role="gridcell">
                  <SelectBox model={model} row={row} tabbable={false} />
                </div>
              )}
              {row.getVisibleCells().map((cell) => (
                <TableCell cell={cell} key={cell.id} model={model} row={row} />
              ))}
              {model.hasMenu && (
                <div className="gridCell gridRowMenu" role="gridcell">
                  <RowActions model={model} row={row} tabbable={false} />
                </div>
              )}
            </div>
          </RowContextMenu>
        )}
      />
    </div>
  );
}

function TableCell<T>({
  cell,
  model,
  row,
}: {
  cell: Cell<T, unknown>;
  model: GridRowModel<T>;
  row: Row<T>;
}) {
  const column = model.columnOf(cell.column.id);
  const authored = column?.tooltip?.(row.original);
  return (
    <div
      className={
        cell.column.id === model.primaryId ? "gridCell gridPrimary" : "gridCell"
      }
      data-align={column?.align}
      data-column={cell.column.id}
      data-grow={column?.width === "grow" || undefined}
      role="gridcell"
    >
      <div
        className="gridCellContent"
        data-truncate={authored === undefined ? "" : undefined}
        title={authored?.trim() || undefined}
      >
        <CellContent cell={cell} model={model} row={row} />
      </div>
    </div>
  );
}

/** Phone layout: one block per row with the name on top. */
export function GridPhoneRows<T>({ model }: { model: GridRowModel<T> }) {
  return (
    <div className="gridBody gridCards" role="list">
      <GroupedRows
        model={model}
        render={(row) => {
          const cells = row.getVisibleCells();
          const primary =
            cells.find((cell) => cell.column.id === model.primaryId) ??
            cells[0];
          const state = cells.find(
            (cell) =>
              cell !== primary && model.columnOf(cell.column.id)?.mobileState,
          );
          return (
            <div
              className={row.getIsSelected() ? "gridCard selected" : "gridCard"}
              data-actionable={model.actionable || undefined}
              data-row-id={row.id}
              onClick={() => model.actionable && model.activate(row)}
              onKeyDown={(event) => model.onKeyDown(event, row)}
              role="listitem"
              tabIndex={model.actionable ? 0 : undefined}
            >
              <div className="gridCardHead">
                {model.selectable && (
                  <label
                    className="gridCardSelect"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <SelectBox model={model} row={row} tabbable />
                  </label>
                )}
                <div className="gridCardTitle">
                  {primary && (
                    <strong>
                      <CellContent cell={primary} model={model} row={row} />
                    </strong>
                  )}
                  {state && (
                    <div>
                      <CellContent cell={state} model={model} row={row} />
                    </div>
                  )}
                </div>
                {model.hasMenu && (
                  <RowActions model={model} row={row} tabbable />
                )}
              </div>
              <dl className="gridCardFields">
                {cells
                  .filter((cell) => cell !== primary && cell !== state)
                  .map((cell) => (
                    <div key={cell.id}>
                      <dt>{model.columnOf(cell.column.id)?.header}</dt>
                      <dd>
                        <CellContent cell={cell} model={model} row={row} />
                      </dd>
                    </div>
                  ))}
              </dl>
            </div>
          );
        }}
      />
    </div>
  );
}

/** Cards designed by the page, on the same rows, order and selection. */
export function GridBoard<T>({
  model,
  renderCard,
}: {
  model: GridRowModel<T>;
  renderCard: (row: T, state: GridCardState) => ReactNode;
}) {
  return (
    <div className="gridBody gridBoard" role="list">
      <GroupedRows
        model={model}
        render={(row) => (
          <RowContextMenu model={model} row={row}>
            <div
              className={
                row.getIsSelected() ? "gridBoardItem selected" : "gridBoardItem"
              }
              data-actionable={model.actionable || undefined}
              data-row-id={row.id}
              onClick={() => model.actionable && model.activate(row)}
              onKeyDown={(event) => model.onKeyDown(event, row)}
              role="listitem"
              tabIndex={model.actionable ? 0 : undefined}
            >
              {renderCard(row.original, {
                menu: model.hasMenu ? (
                  <RowActions model={model} row={row} tabbable />
                ) : null,
                selected: row.getIsSelected(),
                toggle: model.selectable
                  ? () => model.onSelectRow(row, false)
                  : undefined,
              })}
            </div>
          </RowContextMenu>
        )}
      />
    </div>
  );
}

function CellContent<T>({
  cell,
  model,
  row,
}: {
  cell: Cell<T, unknown>;
  model: GridRowModel<T>;
  row: Row<T>;
}) {
  // Called, not rendered as a component of its own: a page may hand over new
  // columns at any refresh, and its buttons have to live through that.
  const content = model.columnOf(cell.column.id)?.cell(row.original);
  if (cell.column.id !== model.primaryId || !model.rowHref)
    return <>{content}</>;
  return (
    <a
      className="gridRowLink"
      href={model.rowHref(row.original)}
      onClick={(event) => {
        event.stopPropagation();
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        model.activate(row);
      }}
      tabIndex={-1}
    >
      {content}
    </a>
  );
}

function SelectBox<T>({
  model,
  row,
  tabbable,
}: {
  model: GridRowModel<T>;
  row: Row<T>;
  tabbable: boolean;
}) {
  return (
    <input
      aria-label={`Select ${model.nameOf(row.original)}`}
      checked={row.getIsSelected()}
      id={`${model.controlId}-select-${encodeURIComponent(row.id)}`}
      onChange={() => undefined}
      onClick={(event) => {
        event.stopPropagation();
        model.onSelectRow(row, event.shiftKey);
      }}
      tabIndex={tabbable ? 0 : -1}
      type="checkbox"
    />
  );
}

/** The daily actions of a row in plain sight, and the menu with all of them. */
function RowActions<T>({
  model,
  row,
  tabbable,
}: {
  model: GridRowModel<T>;
  row: Row<T>;
  tabbable: boolean;
}) {
  const actions = model.actionsOf(row.original);
  if (actions.length === 0) return null;
  // Edit stands at the same place in every list: last, before the menu.
  const quick = actions
    .filter((action) => action.quick)
    .sort((a, b) => Number(a.quick === Pencil) - Number(b.quick === Pencil));
  const name = model.nameOf(row.original);
  return (
    <span
      className="gridRowActions"
      onClick={(event) => event.stopPropagation()}
    >
      {quick.map((action) => {
        const disabled = action.disabled?.([row.original]) ?? false;
        const why = disabled ? action.description?.([row.original]) : null;
        return (
          <IconButton
            disabled={disabled}
            disabledReason={why}
            icon={action.quick!}
            key={action.label}
            label={`${action.label}: ${name}`}
            onClick={() => model.onInvoke(action, row.original)}
            size="sm"
            tabIndex={tabbable ? 0 : -1}
            tooltip={why || action.label}
          />
        );
      })}
      {actions.length > quick.length ? (
        <Menu
          items={() => model.menuItems(row)}
          label={`Actions for ${name}`}
          trigger={
            <IconButton
              icon={Ellipsis}
              label={`Actions for ${name}`}
              size="sm"
              tabIndex={tabbable ? 0 : -1}
              tooltip="Actions"
            />
          }
        />
      ) : (
        model.menuInRows && <span className="gridNoMenu" />
      )}
    </span>
  );
}

function RowContextMenu<T>({
  children,
  model,
  row,
}: {
  children: ReactNode;
  model: GridRowModel<T>;
  row: Row<T>;
}) {
  if (model.actionsOf(row.original).length === 0) return children;
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          className="menu"
          collisionPadding={12}
          data-overlay-part=""
          loop
        >
          <RowContextMenuItems model={model} row={row} />
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

function RowContextMenuItems<T>({
  model,
  row,
}: {
  model: GridRowModel<T>;
  row: Row<T>;
}) {
  return (
    <>
      {model.menuItems(row).map((item, index) => (
        <Fragment key={item.key ?? item.label}>
          {item.separatorBefore && index > 0 && (
            <ContextMenu.Separator className="menuSeparator" />
          )}
          <ContextMenu.Item
            className="menuItem"
            data-tone={item.tone}
            disabled={item.disabled || Boolean(item.disabledReason)}
            onSelect={() => item.onSelect?.()}
          >
            <span className="menuItemText">
              <span>{item.label}</span>
              {item.disabledReason && <small>{item.disabledReason}</small>}
            </span>
          </ContextMenu.Item>
        </Fragment>
      ))}
    </>
  );
}

/** Shows the full text of a cut-off cell, looked up only while it is hovered. */
export function revealCutText(event: MouseEvent<HTMLElement>): void {
  const cell = (event.target as HTMLElement).closest<HTMLElement>(
    "[data-truncate]",
  );
  if (!cell) return;
  // A state cuts its own text, so that its dot stays.
  const state = cell.querySelector(":scope > .status > span:last-child");
  const cut = [cell, state].some(
    (part) => part && part.scrollWidth > part.clientWidth + 1,
  );
  if (cut) {
    cell.title = (cell.textContent ?? "").trim();
  } else {
    cell.removeAttribute("title");
  }
}
