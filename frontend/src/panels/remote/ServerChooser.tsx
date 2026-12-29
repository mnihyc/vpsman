import { ChevronDown, Search } from "lucide-react";
import {
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { agentDisplayState } from "../../agentDisplayState";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import type { AgentView } from "../../types";
import { Button, Popover } from "../../ui/controls";
import { Dot } from "../../ui/display";
import { recentServers } from "./chosenServer";

/** More than this is a sign to type a few letters, not to scroll. */
const SERVERS_SHOWN = 200;

type Choice = { group: string; id: string | null; server: AgentView | null };

/** The header control that says which server a tool works on. */
export function ServerSwitcher({
  allowAll,
  clientId,
  onChoose,
}: {
  /** The tool also has a view of all servers. */
  allowAll: boolean;
  clientId: string | null;
  onChoose: (clientId: string | null) => void;
}) {
  const { byId, name } = useServers();
  const [open, setOpen] = useState(false);
  const server = clientId ? byId.get(clientId) : undefined;
  const state = server && agentDisplayState(server);
  return (
    <Popover
      align="end"
      className="remChooserPopover"
      label="Choose a server"
      onOpenChange={setOpen}
      open={open}
      trigger={
        <Button className="remSwitcher" iconRight={ChevronDown}>
          {state && <Dot tone={state.tone} />}
          {clientId ? name(clientId) : allowAll ? "All servers" : "Choose a server"}
          {state && state.key !== "online" && (
            <span className="srOnly">, {state.label}</span>
          )}
        </Button>
      }
    >
      <ServerChooser
        allowAll={allowAll}
        chosen={clientId}
        onChoose={(next) => {
          setOpen(false);
          onChoose(next);
        }}
      />
    </Popover>
  );
}

/** A search field and the servers below it, the recently used ones first. */
export function ServerChooser({
  allowAll = false,
  chosen,
  onChoose,
}: {
  allowAll?: boolean;
  chosen: string | null;
  onChoose: (clientId: string | null) => void;
}) {
  const { agents } = useConsole();
  const { byId, name } = useServers();
  const [search, setSearch] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const [recent] = useState(recentServers);

  const { choices, hidden } = useMemo(() => {
    const words = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const found = agents.filter((server) => {
      const text = [
        name(server.id),
        server.display_name,
        server.id,
        server.last_ip ?? "",
        ...server.tags,
      ]
        .join(" ")
        .toLocaleLowerCase();
      return words.every((word) => text.includes(word));
    });
    const list: Choice[] = [];
    if (words.length === 0) {
      if (allowAll) list.push({ group: "", id: null, server: null });
      for (const id of recent) {
        const server = byId.get(id);
        if (server) list.push({ group: "Recent", id, server });
      }
    }
    const sorted = [...found].sort((left, right) =>
      name(left.id).localeCompare(name(right.id), undefined, { numeric: true }),
    );
    for (const server of sorted.slice(0, SERVERS_SHOWN)) {
      list.push({ group: "Servers", id: server.id, server });
    }
    return { choices: list, hidden: sorted.length - SERVERS_SHOWN };
  }, [agents, allowAll, byId, name, recent, search]);

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && choices.length > 0) {
      event.preventDefault();
      const next = (active + step + choices.length) % choices.length;
      setActive(next);
      listRef.current
        ?.querySelector(`#${CSS.escape(`${listId}-${next}`)}`)
        ?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && choices[active]) {
      event.preventDefault();
      onChoose(choices[active].id);
    }
  }

  return (
    <div className="remChooser">
      <span className="inputShell">
        <Search aria-hidden />
        <input
          aria-activedescendant={
            choices[active] ? `${listId}-${active}` : undefined
          }
          aria-autocomplete="list"
          aria-controls={listId}
          aria-expanded
          aria-label="Search servers"
          onChange={(event) => {
            setSearch(event.target.value);
            setActive(0);
          }}
          onKeyDown={handleKey}
          placeholder="Name, tag or address"
          role="combobox"
          type="text"
          value={search}
        />
      </span>
      <div
        aria-label="Servers"
        className="remChooserList"
        id={listId}
        ref={listRef}
        role="listbox"
      >
        {choices.map((choice, index) => {
          const state = choice.server && agentDisplayState(choice.server);
          const starts =
            choice.group !== "" && choice.group !== choices[index - 1]?.group;
          return (
            <div key={`${choice.group}:${choice.id ?? "all"}`} role="presentation">
              {starts && (
                <div aria-hidden className="menuLabel">
                  {choice.group}
                </div>
              )}
              <div
                aria-selected={choice.id === chosen}
                className="menuItem"
                data-highlighted={index === active ? "" : undefined}
                id={`${listId}-${index}`}
                onClick={() => onChoose(choice.id)}
                onMouseMove={() => setActive(index)}
                role="option"
              >
                {state && <Dot tone={state.tone} />}
                <span className="remChooserName">
                  {choice.id ? name(choice.id) : "All servers"}
                </span>
                {state && state.key !== "online" && (
                  <span className="muted">{state.label}</span>
                )}
              </div>
            </div>
          );
        })}
        {choices.length === 0 && (
          <p className="muted remChooserNote">
            {agents.length > 0 ? "No server matches." : "No servers yet."}
          </p>
        )}
        {hidden > 0 && (
          <p className="muted remChooserNote">
            {hidden.toLocaleString("en-US")} more. Type to narrow the list.
          </p>
        )}
      </div>
    </div>
  );
}
