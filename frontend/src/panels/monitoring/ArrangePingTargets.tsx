import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useConfirm } from "../../console/confirm";
import { useServers, useUnsavedGuard } from "../../console/navigation";
import {
  arrangementToSave,
  refreshArrangement,
  sameArrangement,
  savedArrangement,
  type ArrangedTarget,
  type Arrangement,
} from "../../monitoring/pingArrangement";
import {
  pingAddress,
  pingKind,
  pingRefusal,
} from "../../monitoring/pingTargets";
import { defaultPingTargetColor } from "../../pingTargetDisplay";
import type { PingTargetView } from "../../types";
import { Button } from "../../ui/controls";
import { Notice, toast } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { ColorPicker } from "./ColorPicker";

/** Order and colors of the ping targets in every chart, for everyone. */
export function ArrangePingTargets({
  onClose,
  onSave,
  targets,
}: {
  onClose: () => void;
  onSave: (rows: ArrangedTarget[]) => Promise<void>;
  targets: PingTargetView[];
}) {
  const confirm = useConfirm();
  const { name } = useServers();
  const [{ base, draft }, setState] = useState<Arrangement>(() => {
    const saved = savedArrangement(targets);
    return { base: saved, draft: saved };
  });
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [spoken, setSpoken] = useState("");
  const byId = useMemo(
    () => new Map(targets.map((target) => [target.id, target])),
    [targets],
  );
  const changed = !sameArrangement(base, draft);
  const sensors = useSensors(
    // A few pixels tell a drag from a click, as in the list of tags.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  useUnsavedGuard(
    changed,
    "The order and colors of the ping targets have not been saved.",
  );
  useEffect(
    () => setState((current) => refreshArrangement(current, targets)),
    [targets],
  );

  function setDraft(next: (draft: ArrangedTarget[]) => ArrangedTarget[]) {
    setFailure(null);
    setState((current) => ({ ...current, draft: next(current.draft) }));
  }

  function move(id: string, onto: string) {
    const from = draft.findIndex((row) => row.target_id === id);
    const to = draft.findIndex((row) => row.target_id === onto);
    if (from < 0 || to < 0) return;
    setSpoken(
      `${byId.get(id)?.name ?? "Ping target"} is now number ${to + 1} of ${draft.length}.`,
    );
    setDraft((rows) => arrayMove(rows, from, to));
  }

  async function save() {
    const rows = arrangementToSave(draft);
    if (!rows || !changed || saving) return;
    setSaving(true);
    setFailure(null);
    try {
      await onSave(rows);
    } catch (error) {
      setFailure(pingRefusal(error, name).message);
      setSaving(false);
      return;
    }
    toast({ title: "Order and colors saved", tone: "ok" });
    onClose();
  }

  async function close() {
    if (
      !changed ||
      (await confirm({
        cancelLabel: "Keep editing",
        confirmLabel: "Discard",
        run: () => undefined,
        title: "Discard the new order and colors?",
        tone: "warning",
      }))
    ) {
      onClose();
    }
  }

  return (
    <Sheet
      closeDisabled={saving}
      description="Used in every chart, for everyone"
      footer={
        <>
          {changed && (
            <span data-align="start">
              <Button
                disabled={saving}
                onClick={() => setDraft(() => base)}
                variant="quiet"
              >
                Reset
              </Button>
            </span>
          )}
          <Button disabled={saving} onClick={() => void close()}>
            Cancel
          </Button>
          <Button
            busy={saving}
            disabledReason={changed ? null : "Nothing has been changed"}
            onClick={() => void save()}
            variant="primary"
          >
            Save
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={() => void close()}
      open
      title="Order and colors"
    >
      {failure && (
        <Notice title="The order and colors were not saved" tone="bad">
          {failure}
        </Notice>
      )}
      <span aria-live="polite" className="srOnly" role="status">
        {spoken}
      </span>
      <DndContext
        collisionDetection={closestCenter}
        onDragEnd={({ active, over }) => {
          if (over && active.id !== over.id) {
            move(String(active.id), String(over.id));
          }
        }}
        sensors={sensors}
      >
        <SortableContext
          items={draft.map((row) => row.target_id)}
          strategy={verticalListSortingStrategy}
        >
          <ol aria-label="Ping targets in order" className="monArrange">
            {draft.map((row) => {
              const target = byId.get(row.target_id);
              return (
                target && (
                  <ArrangedRow
                    color={row.color}
                    disabled={saving}
                    key={row.target_id}
                    onColor={(color) =>
                      setDraft((rows) =>
                        rows.map((candidate) =>
                          candidate.target_id === row.target_id
                            ? { ...candidate, color }
                            : candidate,
                        ),
                      )
                    }
                    target={target}
                  />
                )
              );
            })}
          </ol>
        </SortableContext>
      </DndContext>
    </Sheet>
  );
}

function ArrangedRow({
  color,
  disabled,
  onColor,
  target,
}: {
  color: string;
  disabled: boolean;
  onColor: (color: string) => void;
  target: PingTargetView;
}) {
  const {
    attributes,
    isDragging,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
  } = useSortable({ disabled, id: target.id });
  return (
    <li
      data-dragging={isDragging || undefined}
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <button
        {...attributes}
        {...listeners}
        aria-label={`Move ${target.name}`}
        className="monGrip"
        disabled={disabled}
        ref={setActivatorNodeRef}
        title="Drag, or press Space and use the arrow keys"
        type="button"
      >
        <GripVertical aria-hidden />
      </button>
      <span className="monArrangeName">
        <strong>{target.name}</strong>
        <small>
          {pingKind(target)} {pingAddress(target)}
        </small>
      </span>
      <ColorPicker
        color={color}
        defaultColor={defaultPingTargetColor(target.id).toUpperCase()}
        disabled={disabled}
        name={target.name}
        onChange={onColor}
      />
    </li>
  );
}
