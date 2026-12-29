import { Bookmark, Link2, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  readSavedViews,
  writeSavedViews,
  type SavedView,
} from "../../monitoring/savedViews";
import {
  Button,
  Field,
  IconButton,
  Popover,
  TextInput,
} from "../../ui/controls";
import { toast, useCopy } from "../../ui/display";

/**
 * Named combinations of metric, range, grouping and servers, kept in this
 * browser. The same choices are in the address, so a view can also be sent.
 */
export function SavedViews({
  current,
  link,
  onApply,
}: {
  current: Pick<SavedView, "scope" | "search">;
  /** Address of what is shown now. */
  link: () => string;
  onApply: (view: SavedView) => void;
}) {
  const [views, setViews] = useState(readSavedViews);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [copied, copy] = useCopy();
  const matches = (view: SavedView) =>
    view.search === current.search && view.scope === current.scope;

  function change(next: SavedView[]) {
    setViews(next);
    writeSavedViews(next);
  }

  function save() {
    const label = name.trim();
    if (!label) return;
    const same = (view: SavedView) =>
      view.name.toLocaleLowerCase() === label.toLocaleLowerCase();
    change(
      [
        ...views.filter((view) => !same(view)),
        { ...current, name: label },
      ].sort((left, right) => left.name.localeCompare(right.name)),
    );
    setName("");
    setOpen(false);
    toast({ title: `View "${label}" saved` });
  }

  function remove(view: SavedView) {
    change(views.filter((entry) => entry !== view));
    toast({
      action: { label: "Undo", onClick: () => change(views) },
      title: `View "${view.name}" deleted`,
    });
  }

  return (
    <Popover
      align="end"
      className="monViews"
      label="Saved views"
      onOpenChange={setOpen}
      open={open}
      trigger={<Button icon={Bookmark}>Views</Button>}
    >
      {views.length > 0 && (
        <ul>
          {views.map((view) => (
            <li key={view.name}>
              <button
                aria-pressed={matches(view)}
                className="menuItem"
                onClick={() => {
                  onApply(view);
                  setOpen(false);
                }}
                type="button"
              >
                <span className="menuItemText">{view.name}</span>
              </button>
              <IconButton
                icon={Trash2}
                label={`Delete view ${view.name}`}
                onClick={() => remove(view)}
                size="sm"
                tooltip="Delete"
              />
            </li>
          ))}
        </ul>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <Field
          hint="Keeps metric, time range, order, groups and servers in this browser."
          label="Save what you see as"
        >
          <TextInput
            maxLength={60}
            onChange={(event) => setName(event.target.value)}
            placeholder="Memory of the databases"
            value={name}
          />
        </Field>
        <div className="btnRow">
          <Button
            disabledReason={name.trim() ? null : "Enter a name first"}
            type="submit"
            variant="primary"
          >
            Save view
          </Button>
          <Button icon={Link2} onClick={() => void copy(link())}>
            {copied ? "Link copied" : "Copy link"}
          </Button>
        </div>
      </form>
    </Popover>
  );
}
