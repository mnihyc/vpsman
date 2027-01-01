import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Columns3,
  Search,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import {
  Button,
  IconButton,
  Menu,
  Popover,
  Segmented,
  type MenuItem,
} from "../../ui/controls";
import type { ConsoleDataGridAction } from "./types";

/** Bulk actions shown as buttons before the rest move into a menu. */
const INLINE_ACTIONS = 4;

export function GridToolbar({
  children,
  columnMenu,
  count,
  search,
}: {
  /** Filters of this table. */
  children?: ReactNode;
  columnMenu?: ReactNode;
  count: ReactNode;
  search?: ReactNode;
}) {
  return (
    <div className="toolbar gridToolbar">
      <div className="gridFilters">
        {search && <span data-grow="">{search}</span>}
        {children}
      </div>
      <span className="gridCount" role="status">
        {count}
      </span>
      {columnMenu}
    </div>
  );
}

/**
 * What can be done with the selected rows. It comes up below them: the filters
 * stay usable to find more, and no row moves away under the pointer.
 */
export function SelectionActions<T>({
  actions,
  matching,
  menuItems,
  onClear,
  onInvoke,
  onSearch,
  onSelectAll,
  outside,
  rows,
}: {
  actions: ConsoleDataGridAction<T>[];
  /** Rows that match the filter, or null when that number is not known. */
  matching: number | null;
  menuItems: (actions: ConsoleDataGridAction<T>[], rows: T[]) => MenuItem[];
  onClear: () => void;
  onInvoke: (action: ConsoleDataGridAction<T>, rows: T[]) => void;
  /** Leads back to a search that scrolls away, to find more rows. */
  onSearch?: () => void;
  onSelectAll: () => void;
  outside?: { count: number; label: string; onDeselect: () => void };
  rows: T[];
}) {
  const inside = rows.length - (outside?.count ?? 0);
  const remaining = matching === null ? 0 : matching - inside;
  // Keep the usual shortcuts in place when a list needs another direct action.
  // A single remaining item gets its own button instead of a one-item menu.
  const inline = (action: ConsoleDataGridAction<T>, index: number) =>
    index < INLINE_ACTIONS || action.keepVisible;
  const more = actions.filter((action, index) => !inline(action, index));
  const buttons = more.length > 1 ? actions.filter(inline) : actions;
  return (
    <div aria-label="Selection" className="gridSelection" role="toolbar">
      <span className="gridSelectionCount">
        <IconButton
          icon={X}
          label="Clear the selection"
          onClick={onClear}
          size="sm"
        />
        <strong aria-live="polite">{rows.length} selected</strong>
      </span>
      {outside && inside === 0 && (
        <span className="muted">
          {outside.count} {outside.label}
        </span>
      )}
      {remaining > 0 && (
        <Button onClick={onSelectAll} variant="link">
          {outside
            ? `Add ${remaining} ${remaining === 1 ? "match" : "matches"}`
            : `Select all ${matching}`}
        </Button>
      )}
      {outside && inside > 0 && (
        <Button onClick={outside.onDeselect} variant="link">
          Deselect {outside.count} {outside.label}
        </Button>
      )}
      {onSearch && (
        <IconButton
          icon={Search}
          label="Search for more"
          onClick={onSearch}
          size="sm"
        />
      )}
      {buttons.map((action) => {
        const disabled = action.disabled?.(rows) ?? false;
        const description = action.description?.(rows);
        return (
          <Button
            disabled={disabled}
            disabledReason={disabled ? description : null}
            key={action.label}
            onClick={() => onInvoke(action, rows)}
            tooltip={description}
            variant={action.tone === "danger" ? "quiet-danger" : "default"}
          >
            {action.label}
          </Button>
        );
      })}
      {more.length > 1 && (
        <Menu
          items={menuItems(more, rows)}
          label="More actions"
          trigger={<Button iconRight={ChevronDown}>More</Button>}
        />
      )}
    </div>
  );
}

export type ColumnChoice = {
  canHide: boolean;
  id: string;
  label: string;
  visible: boolean;
};

export function ColumnMenu({
  choices,
  phoneTable,
  onPhoneTable,
  customized,
  onMove,
  onReset,
  onToggle,
  title,
}: {
  choices: ColumnChoice[];
  phoneTable: boolean;
  onPhoneTable?: (show: boolean) => void;
  customized: boolean;
  onMove: (id: string, step: -1 | 1) => void;
  onReset: () => void;
  onToggle: (id: string, visible: boolean) => void;
  title: string;
}) {
  return (
    <Popover
      align="end"
      label={`${title}: columns`}
      trigger={<IconButton icon={Columns3} label="Columns" variant="default" />}
    >
      <div className="columnChooser">
        {onPhoneTable && (
          <Segmented
            label="Phone layout"
            value={phoneTable ? "table" : "cards"}
            onChange={(value) => onPhoneTable(value === "table")}
            options={[
              { value: "cards", label: "Cards" },
              { value: "table", label: "Table" },
            ]}
          />
        )}
        <strong>Columns</strong>
        <ul>
          {choices.map((choice, index) => (
            <li key={choice.id}>
              <label className="check">
                <input
                  checked={choice.visible}
                  disabled={!choice.canHide}
                  onChange={(event) =>
                    onToggle(choice.id, event.target.checked)
                  }
                  type="checkbox"
                />
                <span>{choice.label}</span>
              </label>
              <IconButton
                disabled={index === 0}
                icon={ArrowUp}
                label={`Move ${choice.label} earlier`}
                onClick={() => onMove(choice.id, -1)}
                size="sm"
              />
              <IconButton
                disabled={index === choices.length - 1}
                icon={ArrowDown}
                label={`Move ${choice.label} later`}
                onClick={() => onMove(choice.id, 1)}
                size="sm"
              />
            </li>
          ))}
        </ul>
        <Button
          disabled={!customized}
          onClick={onReset}
          size="sm"
          variant="quiet"
        >
          Reset to default
        </Button>
      </div>
    </Popover>
  );
}
