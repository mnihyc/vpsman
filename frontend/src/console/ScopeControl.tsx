import { Bookmark, Layers, Trash2, X } from "lucide-react";
import { useState } from "react";
import { SearchExpressionInput } from "../components/SearchExpressionInput";
import { Button, Field, IconButton, Popover, TextInput } from "../ui/controls";
import { toast } from "../ui/display";
import { useConsole } from "./ConsoleContext";
import { RailTip } from "./Sidebar";

/**
 * Narrows the whole console to some servers. It stays visible in the sidebar
 * and turns colored while active, so a filtered page is never a surprise.
 */
export function ScopeControl({ rail }: { rail: boolean }) {
  const { agents, dashboard, scope } = useConsole();
  const [open, setOpen] = useState(false);
  const label = scope.active
    ? (scope.activeSavedView?.name ?? scope.fleetQuery)
    : "All servers";
  const count = scope.active
    ? `${scope.agents.length} of ${agents.length}`
    : String(agents.length);
  // Until the list has been read, a number would only be wrong.
  const known = dashboard.fleetCoreEvidenceAvailable;
  return (
    <div className="sideScopeRow" data-active={scope.active || undefined}>
      <Popover
        className="scopePopover"
        label="Choose servers to show"
        onOpenChange={setOpen}
        open={open}
        trigger={
          <button
            aria-label={
              known
                ? `Showing ${label}, ${count} servers. Change`
                : `Showing ${label}. Change`
            }
            className="sideScope"
            title={rail ? undefined : label}
            type="button"
          >
            <Layers aria-hidden />
            <span>{label}</span>{" "}
            {known && <small className="num">{count}</small>}
          </button>
        }
      >
        <ScopeEditor onDone={() => setOpen(false)} />
      </Popover>
      {scope.active && (
        <RailTip enabled={rail} text="Show all servers">
          <IconButton
            icon={X}
            label="Show all servers"
            onClick={scope.clearFleetView}
            size="sm"
          />
        </RailTip>
      )}
    </div>
  );
}

function ScopeEditor({ onDone }: { onDone: () => void }) {
  const { agents, dashboard, scope } = useConsole();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const query = scope.fleetQuery.trim();
  const saved = scope.savedViews.some((view) => view.query.trim() === query);

  function save() {
    const saveAs = name.trim() || query;
    scope.saveFleetView(saveAs);
    setNaming(false);
    setName("");
    toast({ title: `"${saveAs}" saved` });
  }

  return (
    <div className="scopeEditor">
      <div className="scopeEditorHead">
        <strong>Show only some servers</strong>
        <p>
          Filters server lists and preselects new work. Saved items keep all
          their servers.
        </p>
      </div>
      <SearchExpressionInput
        agents={dashboard.fleetCoreEvidenceAvailable ? agents : undefined}
        ariaLabel="Servers to show"
        inputId="fleet-search"
        onChange={scope.setFleetQuery}
        placeholder="Name, tag, provider:…, status:offline"
        showMatchCount
        suggestionsInline
        value={scope.fleetQuery}
      />
      {scope.savedViews.length > 0 && (
        <div className="scopeSaved">
          <span className="navGroupLabel">Saved</span>
          <ul>
            {scope.savedViews.map((view) => (
              <li key={view.id}>
                <button
                  aria-pressed={view.id === scope.activeSavedViewId}
                  className="menuItem"
                  onClick={() => {
                    scope.applySavedFleetView(view.id);
                    onDone();
                  }}
                  type="button"
                >
                  <Bookmark aria-hidden />
                  <span className="menuItemText">
                    <span>{view.name}</span>
                    {view.name !== view.query && <small>{view.query}</small>}
                  </span>
                </button>
                <IconButton
                  icon={Trash2}
                  label={`Delete saved view ${view.name}`}
                  onClick={() => {
                    const undo = scope.deleteSavedFleetView(view.id);
                    toast({
                      action: { label: "Undo", onClick: undo },
                      title: `"${view.name}" deleted`,
                    });
                  }}
                  size="sm"
                  tooltip="Delete"
                />
              </li>
            ))}
          </ul>
        </div>
      )}
      {naming ? (
        <form
          className="scopeNaming"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <Field label="Name">
            <TextInput
              autoFocus
              onChange={(event) => setName(event.target.value)}
              placeholder={query}
              value={name}
            />
          </Field>
          <div className="btnRow">
            <Button type="submit" variant="primary">
              Save
            </Button>
            <Button onClick={() => setNaming(false)} variant="quiet">
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="btnRow">
          <Button
            disabledReason={
              !query
                ? "Enter a filter first"
                : saved
                  ? "This filter is already saved"
                  : null
            }
            icon={Bookmark}
            onClick={() => setNaming(true)}
            size="sm"
          >
            Save this filter
          </Button>
          <Button
            disabled={!scope.active}
            onClick={() => {
              scope.clearFleetView();
              onDone();
            }}
            size="sm"
            variant="quiet"
          >
            Show all servers
          </Button>
        </div>
      )}
    </div>
  );
}
