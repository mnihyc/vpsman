import { Plus } from "lucide-react";
import { useState } from "react";
import { Button, Popover, SearchInput } from "../../ui/controls";
import {
  AGENT_SETTING_GROUPS,
  AGENT_SETTINGS,
  filterAgentSettings,
  type AgentSetting,
} from "./agentSettings";

/** Finds a setting by what it does and adds it to the change. */
export function AddSetting({
  chosen,
  onAdd,
}: {
  chosen: ReadonlySet<string>;
  onAdd: (setting: AgentSetting) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const left = AGENT_SETTINGS.filter((spec) => !chosen.has(spec.key));
  const found = filterAgentSettings(left, query);

  function add(setting: AgentSetting) {
    onAdd(setting);
    setOpen(false);
    setQuery("");
  }

  return (
    <Popover
      className="cfgAdd"
      label="Add a setting"
      onOpenChange={setOpen}
      open={open}
      trigger={
        <Button
          disabledReason={
            left.length === 0 ? "Every setting is already in the list" : null
          }
          icon={Plus}
        >
          {chosen.size === 0 ? "Choose a setting" : "Add another setting"}
        </Button>
      }
    >
      <SearchInput label="Find a setting" onChange={setQuery} value={query} />
      <div className="cfgAddList">
        {AGENT_SETTING_GROUPS.map((group) => {
          const rows = found.filter((spec) => spec.group === group.id);
          return rows.length === 0 ? null : (
            <div aria-label={group.title} key={group.id} role="group">
              <span className="cfgAddGroup">{group.title}</span>
              {rows.map((spec) => (
                <button key={spec.key} onClick={() => add(spec)} type="button">
                  <span>{spec.name}</span>
                </button>
              ))}
            </div>
          );
        })}
        {found.length === 0 && (
          <p className="muted">Nothing matches "{query.trim()}"</p>
        )}
      </div>
    </Popover>
  );
}
