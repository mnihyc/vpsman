import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ChevronRight, Ellipsis, GripVertical } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { RouteLink } from "../../console/navigation";
import {
  tagNamespaceDisplayLabel,
  tagOrderLeafId,
  type TagOrderBlock,
} from "../../tagOrder";
import {
  followInApp,
  IconButton,
  Menu,
  Popover,
  Switch,
  type MenuItem,
} from "../../ui/controls";
import { Tag } from "../../ui/display";
import { serverCount } from "../../runTargets";
import { usageText, type TagUsage, type TagUser } from "../tagChanges";
import { useTaggedServers } from "../taggedServers";
import type { TagDragData } from "./tagOrderDnd";

export type TagRowData = {
  menu: MenuItem[];
  name: string;
  onShownChange: (shown: boolean) => void;
  servers: number;
  shown: boolean;
  usage: TagUsage;
};

/** Why tags cannot be moved right now, or null when they can. */
export type OrderLock = string | null;

export function TagGroup({
  block,
  children,
  lock,
  menu,
  onToggle,
  open,
  servers,
}: {
  block: TagOrderBlock;
  children: ReactNode;
  lock: OrderLock;
  menu: MenuItem[];
  onToggle: () => void;
  open: boolean;
  /** Servers with at least one of these tags. */
  servers: number;
}) {
  const label = tagNamespaceDisplayLabel(block.names[0]).replace(/:$/, "");
  const drag = useDrag(
    block.id,
    { kind: "group", names: block.names, open },
    lock,
  );
  return (
    <div
      className="srvTagGroup"
      data-dragging={drag.dragging || undefined}
      ref={drag.ref}
      role="listitem"
      style={drag.style}
    >
      <div className="srvTagRow srvTagGroupHead">
        <DragHandle drag={drag} label={`Move the group ${label}`} lock={lock} />
        <button
          aria-expanded={open}
          className="srvTagToggle"
          onClick={onToggle}
          type="button"
        >
          <ChevronRight aria-hidden />
          <strong>{label}</strong>
          <span className="muted num">{block.names.length}</span>
        </button>
        <span className="muted num">
          {servers === 0 ? "No server" : serverCount(servers)}
        </span>
        <span />
        <span />
        <RowMenu items={menu} label={`Actions for the group ${label}`} />
      </div>
      {open && (
        <SortableContext
          items={block.names.map(tagOrderLeafId)}
          strategy={verticalListSortingStrategy}
        >
          <div aria-label={label} role="list">
            {children}
          </div>
        </SortableContext>
      )}
    </div>
  );
}

export function TagRow({
  child,
  lock,
  row,
}: {
  /** Part of a group, so it is set in. */
  child: boolean;
  lock: OrderLock;
  row: TagRowData;
}) {
  const { href, open } = useTaggedServers();
  const drag = useDrag(
    tagOrderLeafId(row.name),
    { kind: "tag", name: row.name, topLevel: !child },
    lock,
  );
  return (
    <div
      className="srvTagRow"
      data-child={child || undefined}
      data-dragging={drag.dragging || undefined}
      ref={drag.ref}
      role="listitem"
      style={drag.style}
    >
      <DragHandle drag={drag} label={`Move ${row.name}`} lock={lock} />
      <span className="srvTagName">
        <Tag>{row.name}</Tag>
      </span>
      {row.servers === 0 ? (
        <span className="muted">No server</span>
      ) : (
        <a
          className="num"
          href={href(row.name)}
          onClick={(event) => followInApp(event, () => open(row.name))}
        >
          {serverCount(row.servers)}
        </a>
      )}
      <TagUse usage={row.usage} />
      <Switch
        checked={row.shown}
        label={
          <span className="srOnly">Show {row.name} in the server list</span>
        }
        onChange={row.onShownChange}
      />
      <RowMenu items={row.menu} label={`Actions for ${row.name}`} />
    </div>
  );
}

function TagUse({ usage }: { usage: TagUsage }) {
  const text = usageText(usage);
  if (!text) return <span className="muted">–</span>;
  return (
    <span>
      <Popover
        label="Used by"
        trigger={
          <button
            className="btn"
            data-size="sm"
            data-variant="link"
            type="button"
          >
            <span className="btnLabel">{text}</span>
          </button>
        }
      >
        <div className="srvTagUse">
          <UseList
            subpage="schedules"
            users={usage.schedules}
            view="Automation"
          />
          <UseList subpage="alerts" users={usage.rules} view="Observability" />
        </div>
      </Popover>
    </span>
  );
}

function UseList({
  subpage,
  users,
  view,
}: {
  subpage: string;
  users: readonly TagUser[];
  view: "Automation" | "Observability";
}) {
  if (users.length === 0) return null;
  return (
    <div>
      <strong>{view === "Automation" ? "Schedules" : "Alert rules"}</strong>
      <ul>
        {users.map((user) => (
          <li key={user.id}>
            <RouteLink item={user.id} subpage={subpage} view={view}>
              {user.name}
            </RouteLink>
          </li>
        ))}
      </ul>
    </div>
  );
}

function RowMenu({ items, label }: { items: MenuItem[]; label: string }) {
  return (
    <Menu
      items={items}
      label={label}
      trigger={
        <IconButton icon={Ellipsis} label={label} size="sm" tooltip="Actions" />
      }
    />
  );
}

/* Dragging ---------------------------------------------------------------------- */

type Drag = Pick<ReturnType<typeof useSortable>, "attributes" | "listeners"> & {
  dragging: boolean;
  ref: (element: HTMLElement | null) => void;
  style: CSSProperties;
};

function useDrag(id: string, tagDrag: TagDragData, lock: OrderLock): Drag {
  const {
    attributes,
    isDragging,
    listeners,
    setNodeRef,
    transform,
    transition,
  } = useSortable({ data: { tagDrag }, disabled: lock !== null, id });
  return {
    attributes,
    dragging: isDragging,
    listeners,
    ref: setNodeRef,
    style: { transform: CSS.Translate.toString(transform), transition },
  };
}

function DragHandle({
  drag,
  label,
  lock,
}: {
  drag: Drag;
  label: string;
  lock: OrderLock;
}) {
  return (
    <IconButton
      {...drag.attributes}
      {...drag.listeners}
      className="srvTagHandle"
      disabledReason={lock}
      icon={GripVertical}
      label={label}
      size="sm"
      tooltip="Drag to move"
    />
  );
}
