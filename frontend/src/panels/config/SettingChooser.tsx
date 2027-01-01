import { useListMemory } from "../../listMemory";
import { Button, SearchInput } from "../../ui/controls";
import {
  AGENT_SETTING_GROUPS,
  AGENT_SETTINGS,
  filterAgentSettings,
  type AgentSetting,
} from "./agentSettings";

/** Every setting by what it is for. One click puts it on the list or takes it off. */
export function SettingChooser({
  chosen,
  onToggle,
}: {
  chosen: ReadonlySet<string>;
  onToggle: (setting: AgentSetting) => void;
}) {
  const [query, setQuery] = useListMemory("config:change:search", "");
  const found = filterAgentSettings(AGENT_SETTINGS, query);
  return (
    <div aria-label="Settings to change" className="cfgChooser" role="group">
      <div data-page-search>
        <SearchInput label="Find a setting" onChange={setQuery} value={query} />
      </div>
      {AGENT_SETTING_GROUPS.map((group) => {
        const settings = found.filter((spec) => spec.group === group.id);
        return settings.length === 0 ? null : (
          <div aria-label={group.title} key={group.id} role="group">
            <strong>{group.title}</strong>
            <span>
              {settings.map((spec) => (
                <Button
                  key={spec.key}
                  onClick={() => onToggle(spec)}
                  pressed={chosen.has(spec.key)}
                  size="sm"
                >
                  {spec.name}
                </Button>
              ))}
            </span>
          </div>
        );
      })}
      {found.length === 0 && (
        <p className="muted">Nothing matches "{query.trim()}"</p>
      )}
    </div>
  );
}
