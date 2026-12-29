import {
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DroppableContainer,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";

/** What is dragged, or dropped on: a group of tags or one tag. */
export type TagDragData =
  | { kind: "group"; names: readonly string[]; open: boolean }
  | { kind: "tag"; name: string; topLevel: boolean };

function tagDragData(value: unknown): TagDragData | null {
  const data = (value as { tagDrag?: TagDragData } | undefined)?.tagDrag;
  return data ?? null;
}

/**
 * A group goes between other groups. A tag goes anywhere a tag can be, and a
 * closed group stands for its tags.
 */
function canDropOn(active: TagDragData, over: TagDragData | null): boolean {
  if (!over) return false;
  if (active.kind === "group") {
    return over.kind === "group" || over.topLevel;
  }
  return (
    over.kind === "tag" || (!over.open && !over.names.includes(active.name))
  );
}

function targets(
  active: TagDragData,
  containers: DroppableContainer[],
): DroppableContainer[] {
  return containers.filter((container) =>
    canDropOn(active, tagDragData(container.data.current)),
  );
}

export const nearestTagTarget: CollisionDetection = (args) => {
  const active = tagDragData(args.active.data.current);
  return closestCenter({
    ...args,
    droppableContainers: active
      ? targets(active, args.droppableContainers)
      : args.droppableContainers,
  });
};

/** Arrow keys jump to the next place that would accept what is dragged. */
const nextTagTarget: KeyboardCoordinateGetter = (event, args) => {
  const step =
    event.code === "ArrowDown" || event.code === "ArrowRight"
      ? 1
      : event.code === "ArrowUp" || event.code === "ArrowLeft"
        ? -1
        : 0;
  const { active, collisionRect, droppableContainers, droppableRects } =
    args.context;
  const dragged = tagDragData(active?.data.current);
  if (step === 0 || !collisionRect || !dragged) {
    return sortableKeyboardCoordinates(event, args);
  }
  event.preventDefault();
  const center = collisionRect.top + collisionRect.height / 2;
  const [next] = targets(dragged, droppableContainers.getEnabled())
    .filter((container) => container.id !== args.active)
    .flatMap((container) => droppableRects.get(container.id) ?? [])
    .map((rect) => ({
      distance: step * (rect.top + rect.height / 2 - center),
      rect,
    }))
    .filter(({ distance }) => distance > 1)
    .sort(
      (left, right) =>
        left.distance - right.distance || left.rect.left - right.rect.left,
    );
  return (
    next && {
      x: next.rect.left + (next.rect.width - collisionRect.width) / 2,
      y: next.rect.top + (next.rect.height - collisionRect.height) / 2,
    }
  );
};

/** Six pixels tell a drag from a click on the handle. */
const DRAG_DISTANCE_PX = 6;

export function useTagSensors() {
  return useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: DRAG_DISTANCE_PX },
    }),
    useSensor(KeyboardSensor, { coordinateGetter: nextTagTarget }),
  );
}
