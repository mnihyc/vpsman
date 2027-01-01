import * as PopoverPrimitive from "@radix-ui/react-popover";
import { Check, ChevronsUpDown, Search } from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { useConsole } from "../console/ConsoleContext";
import type { ServerResolution } from "../hooks/useServerResolution";
import { durationText } from "../jobLabels";
import { usePanelDisplaySettings } from "../panelDisplay";
import {
  agentMay,
  planRun,
  reachText,
  serverCount,
  type RunNeed,
} from "../runTargets";
import {
  agentsMatchingExpression,
  parseSearchExpression,
  vpsRuleSearchUnavailable,
} from "../searchExpression";
import { searchProblem } from "../searchProblem";
import {
  choiceCovers,
  choiceIncludes,
  NO_CHOICE,
  parseServerChoice,
  serverChoiceExpression,
  toggleServer,
  toggleTag,
  wordsAsExpression,
  type ServerChoice,
} from "../serverChoice";
import type { AgentView } from "../types";
import {
  Button,
  Field,
  keepOpenForOverlayParts,
  Popover,
  Segmented,
} from "../ui/controls";
import { Tag } from "../ui/display";
import { formatVpsName } from "../utils";
import { useVpsRuleSearchContext } from "../vpsRuleSearchContext";
import { SearchExpressionInput } from "./SearchExpressionInput";
import "./serverPicker.css";

const NOBODY: readonly string[] = [];
/** Tags listed before "Show all", so servers stay in view. */
const TAGS_SHOWN = 6;
/** Names in the closed field before the rest becomes a number. */
const CHIPS_SHOWN = 4;
/** Longer lists are a sign to type a few letters, not to scroll. */
const SERVERS_SHOWN = 200;

/**
 * Chooses the servers an action is for: by tag, one by one, all of them, or
 * with an expression. The value is always a selector expression, and an empty
 * one means that nothing has been chosen yet. Going from the list to the
 * expression and back keeps the servers: what was typed to find them becomes
 * the expression, and the servers of any expression are ticked in the list.
 */
export function ServerPicker({
  error,
  exclude = NOBODY,
  hint,
  label = "Servers",
  onChange,
  resolution,
  single = false,
  value,
}: {
  error?: ReactNode;
  /** Ids that cannot be chosen here and are never part of the result. */
  exclude?: readonly string[];
  hint?: ReactNode;
  label?: string;
  onChange: (expression: string) => void;
  /** What `useServerResolution` says about the same value, where it is used. */
  resolution?: ServerResolution;
  /** Exactly one server; picking it closes the list. */
  single?: boolean;
  value: string;
}) {
  return (
    <Field error={error} hint={hint} label={label}>
      <PickerControl
        exclude={exclude}
        label={label}
        onChange={onChange}
        resolution={resolution}
        single={single}
        value={value}
      />
    </Field>
  );
}

type PickerControlProps = {
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  exclude: readonly string[];
  id?: string;
  label: string;
  onChange: (expression: string) => void;
  resolution: ServerResolution | undefined;
  single: boolean;
  value: string;
};

function PickerControl({
  exclude,
  id,
  label,
  onChange,
  resolution,
  single,
  value,
  ...described
}: PickerControlProps) {
  const { agents } = useConsole();
  const rules = useVpsRuleSearchContext();
  const nameMode = usePanelDisplaySettings().vpsNameDisplayMode;
  const [open, setOpen] = useState(false);
  /** The expression that a tick in the list has turned into fixed servers. */
  const [former, setFormer] = useState<string | null>(null);
  const summaryId = useId();
  const excluded = useMemo(() => new Set(exclude), [exclude]);
  const servers = useMemo(
    () => agents.filter((agent) => !excluded.has(agent.id)),
    [agents, excluded],
  );
  const choice = useMemo(() => {
    const parsed = parseServerChoice(value);
    return parsed
      ? {
          ...parsed,
          except: parsed.except.filter((server) => !excluded.has(server)),
        }
      : null;
  }, [excluded, value]);
  const parseError = value.trim()
    ? searchProblem(parseSearchExpression(value).error)
    : null;
  const uncounted = vpsRuleSearchUnavailable(value, rules);
  const chosen = useMemo(
    () =>
      !value.trim() || parseError || uncounted
        ? []
        : agentsMatchingExpression(servers, value, rules),
    [parseError, rules, servers, uncounted, value],
  );

  // The control plane knows better than the list in this browser.
  const chosenCount =
    resolution?.state === "ready" ? resolution.servers.length : chosen.length;
  // An expression that says more than the list can show still has servers.
  const listed = useMemo<ServerChoice>(
    () =>
      choice ?? { ...NO_CHOICE, servers: chosen.map((server) => server.id) },
    [choice, chosen],
  );

  function emit(next: ServerChoice) {
    if (!choice) setFormer(value);
    // An excluded server that a tag covers has to be taken out by name.
    const forced = agents
      .filter(
        (agent) => excluded.has(agent.id) && choiceCovers(next, agent.tags),
      )
      .map((agent) => agent.id);
    onChange(
      serverChoiceExpression({ ...next, except: [...next.except, ...forced] }),
    );
  }

  const chips = choice ? choiceChips(choice, servers, nameMode, emit) : [];
  const summary = !value.trim()
    ? single
      ? "Choose a server"
      : "Choose servers"
    : parseError
      ? "Expression has a mistake"
      : uncounted
        ? "Count not available"
        : single
          ? "Change"
          : serverCount(chosenCount);

  return (
    <PopoverPrimitive.Root onOpenChange={setOpen} open={open}>
      <PopoverPrimitive.Anchor asChild>
        <div
          className="serverPicker"
          data-empty={!value.trim() || undefined}
          data-invalid={described["aria-invalid"] || parseError ? "true" : undefined}
          data-open={open || undefined}
          onClick={(event) => {
            if (event.target === event.currentTarget) setOpen(true);
          }}
        >
          {chips.length > 0 && (
            <span className="serverPickerChips">
              {chips.slice(0, CHIPS_SHOWN)}
              {chips.length > CHIPS_SHOWN && (
                <span className="muted">{chips.length - CHIPS_SHOWN} more</span>
              )}
            </span>
          )}
          {!choice && value.trim() && (
            <code className="serverPickerCode">{value}</code>
          )}
          <PopoverPrimitive.Trigger asChild>
            <button
              aria-describedby={[summaryId, described["aria-describedby"]]
                .filter(Boolean)
                .join(" ")}
              aria-invalid={described["aria-invalid"]}
              className="serverPickerOpen"
              id={id}
              type="button"
            >
              <span id={summaryId}>{summary}</span>
              <ChevronsUpDown aria-hidden />
            </button>
          </PopoverPrimitive.Trigger>
        </div>
      </PopoverPrimitive.Anchor>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          aria-label={label}
          className="popover serverPickerPanel"
          collisionPadding={12}
          data-overlay-part=""
          onInteractOutside={keepOpenForOverlayParts}
          sideOffset={5}
        >
          <PickerPanel
            chosenCount={chosenCount}
            choice={listed}
            expression={value}
            former={former}
            fromExpression={
              choice
                ? null
                : parseError || uncounted
                  ? "unknown"
                  : "fixed"
            }
            matching={(expression) =>
              agentsMatchingExpression(servers, expression, rules)
            }
            onChoice={emit}
            onClose={() => setOpen(false)}
            onExpression={onChange}
            parseError={parseError}
            servers={servers}
            single={single}
          />
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

/* The open list -------------------------------------------------------------- */

type Row =
  | { count: number; key: string; kind: "all" }
  | { count: number; key: string; kind: "tag"; tag: string }
  | { key: string; kind: "server"; server: AgentView };

function PickerPanel({
  choice: current,
  chosenCount,
  expression,
  former,
  fromExpression,
  matching,
  onChoice,
  onClose,
  onExpression,
  parseError,
  servers,
  single,
}: {
  /** What the list shows as chosen. */
  choice: ServerChoice;
  chosenCount: number;
  expression: string;
  /** An expression that was replaced by picking, to take it back. */
  former: string | null;
  /**
   * The expression says more than the list can show: its servers are ticked,
   * or cannot be told ("unknown").
   */
  fromExpression: "fixed" | "unknown" | null;
  matching: (expression: string) => AgentView[];
  onChoice: (choice: ServerChoice) => void;
  onClose: () => void;
  onExpression: (expression: string) => void;
  parseError: string | null;
  servers: AgentView[];
  single: boolean;
}) {
  const nameMode = usePanelDisplaySettings().vpsNameDisplayMode;
  const [writing, setWriting] = useState(fromExpression !== null);
  const [query, setQuery] = useState("");
  const [allTags, setAllTags] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const searching = words.length > 0;

  const tags = useMemo(() => tagCounts(servers), [servers]);
  const foundTags = single
    ? []
    : tags.filter(({ tag }) => containsAll(tag, words));
  const shownTags =
    searching || allTags ? foundTags : foundTags.slice(0, TAGS_SHOWN);
  const foundServers = useMemo(
    () =>
      servers
        .filter((server) => containsAll(serverText(server), words))
        .sort((left, right) =>
          left.display_name.localeCompare(right.display_name, undefined, {
            numeric: true,
          }),
        ),
    // `words` is derived from the query on every render.
    [query, servers],
  );
  const shownServers = foundServers.slice(0, SERVERS_SHOWN);
  const tagRows: Row[] = shownTags.map(({ count, tag }) => ({
    count,
    key: `tag:${tag}`,
    kind: "tag",
    tag,
  }));
  const serverRows: Row[] = shownServers.map((server) => ({
    key: `id:${server.id}`,
    kind: "server",
    server,
  }));
  const allRow: Row[] =
    single || searching
      ? []
      : [{ count: servers.length, key: "all", kind: "all" }];
  const rows = [...allRow, ...tagRows, ...serverRows];
  const activeRow = rows[Math.min(active, rows.length - 1)];

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current
      ?.querySelector("[data-active]")
      ?.scrollIntoView({ block: "nearest" });
  }, [activeRow?.key]);

  function isChosen(row: Row): boolean {
    if (row.kind === "all") return current.all;
    if (row.kind === "tag") return current.tags.includes(row.tag);
    return choiceIncludes(current, row.server);
  }

  function toggle(row: Row) {
    if (row.kind === "all") {
      onChoice(current.all ? NO_CHOICE : { ...NO_CHOICE, all: true });
    } else if (row.kind === "tag") {
      onChoice(toggleTag(current, row.tag));
    } else if (single) {
      onChoice({ ...NO_CHOICE, servers: [row.server.id] });
      onClose();
    } else {
      onChoice(
        toggleServer(
          current,
          row.server.id,
          choiceCovers(current, row.server.tags),
        ),
      );
    }
  }

  function setAllFound(include: boolean) {
    onChoice(
      foundServers.reduce(
        (next, server) =>
          choiceIncludes(next, server) === include
            ? next
            : toggleServer(next, server.id, choiceCovers(next, server.tags)),
        current,
      ),
    );
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const step =
      event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step && rows.length > 0) {
      event.preventDefault();
      setActive(
        (index) =>
          (Math.min(index, rows.length - 1) + step + rows.length) % rows.length,
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (activeRow) toggle(activeRow);
    }
  }

  /** Typing goes on in the field of the other view. */
  function write(expressions: boolean) {
    flushSync(() => setWriting(expressions));
    fieldRef.current?.focus();
  }

  if (writing) {
    return (
      <div className="serverPickerWrite">
        <SearchExpressionInput
          agents={servers}
          ariaLabel="Server expression"
          inputRef={fieldRef}
          onChange={onExpression}
          placeholder="tag:web && country:DE"
          value={expression}
        />
        <p className="muted" aria-live="polite">
          {parseError ??
            (expression.trim()
              ? `${serverCount(chosenCount)} match now`
              : "Combine fields with &&, || and !, for example provider:hetzner && !tag:db")}
        </p>
        {former !== null && former !== expression && (
          <Button
            className="serverPickerFormer"
            onClick={() => onExpression(former)}
            size="sm"
            variant="link"
          >
            Back to {former}
          </Button>
        )}
        <div className="serverPickerFoot">
          <Button onClick={() => write(false)} size="sm" variant="quiet">
            Pick from a list
          </Button>
          <Button onClick={onClose} size="sm" variant="primary">
            Done
          </Button>
        </div>
      </div>
    );
  }

  const allFoundChosen =
    foundServers.length > 0 &&
    foundServers.every((server) => choiceIncludes(current, server));
  const rowProps = {
    activeKey: activeRow?.key,
    isChosen,
    listId,
    nameMode,
    onToggle: toggle,
    single,
  };
  return (
    <>
      <div className="serverPickerHead">
        <span className="inputShell">
          <Search aria-hidden />
          <input
            aria-activedescendant={
              activeRow ? `${listId}-${activeRow.key}` : undefined
            }
            aria-autocomplete="list"
            aria-controls={listId}
            aria-expanded
            aria-label={single ? "Find a server" : "Find servers or tags"}
            autoComplete="off"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={single ? "Name, ID or address" : "Name, tag, ID or address"}
            ref={fieldRef}
            role="combobox"
            spellCheck={false}
            type="text"
            value={query}
          />
        </span>
        {fromExpression && (
          <p className="muted">
            {fromExpression === "fixed"
              ? "Ticked are the servers of the expression. A change here makes it a fixed list."
              : "Picking here replaces the current expression."}
          </p>
        )}
        {!single && current.tags.length > 1 && (
          <Segmented
            label="How tags combine"
            onChange={(match) => onChoice({ ...current, match })}
            options={[
              { label: "Any of these tags", value: "any" },
              { label: "All of these tags", value: "all" },
            ]}
            size="sm"
            value={current.match}
          />
        )}
        {!single && searching && foundServers.length > 1 && (
          <Button
            onClick={() => setAllFound(!allFoundChosen)}
            size="sm"
            variant="link"
          >
            {allFoundChosen
              ? `Clear these ${foundServers.length} servers`
              : `Choose these ${foundServers.length} servers`}
          </Button>
        )}
      </div>
      <div
        aria-label={single ? "Servers" : "Tags and servers"}
        aria-multiselectable={!single}
        className="serverPickerList"
        id={listId}
        ref={listRef}
        role="listbox"
      >
        {allRow.map((row) => (
          <PickerRow {...rowProps} key={row.key} row={row} />
        ))}
        {tagRows.length > 0 && (
          <div aria-label="Tags" role="group">
            <span aria-hidden className="serverPickerGroup">
              Tags
            </span>
            {tagRows.map((row) => (
              <PickerRow {...rowProps} key={row.key} row={row} />
            ))}
          </div>
        )}
        {foundTags.length > shownTags.length && (
          <button
            className="serverPickerMore"
            onClick={() => setAllTags(true)}
            type="button"
          >
            Show all {foundTags.length} tags
          </button>
        )}
        {serverRows.length > 0 && (
          <div aria-label="Servers" role="group">
            {!single && (
              <span aria-hidden className="serverPickerGroup">
                Servers
              </span>
            )}
            {serverRows.map((row) => (
              <PickerRow {...rowProps} key={row.key} row={row} />
            ))}
          </div>
        )}
        {foundServers.length > shownServers.length && (
          <p className="serverPickerNote">
            {foundServers.length - shownServers.length} more. Type to narrow the
            list.
          </p>
        )}
        {rows.length === 0 && (
          <p className="serverPickerNote">
            {servers.length === 0
              ? "No servers yet"
              : `Nothing matches "${query.trim()}"`}
          </p>
        )}
      </div>
      {!single && (
        <div className="serverPickerFoot">
          <span aria-live="polite" className="muted">
            {chosenCount > 0 ? `${serverCount(chosenCount)} chosen` : ""}
          </span>
          <Button
            onClick={() => {
              if (!expression.trim() && searching) {
                onExpression(wordsAsExpression(words, foundServers, matching));
              }
              write(true);
            }}
            size="sm"
            variant="quiet"
          >
            Use an expression
          </Button>
          <Button onClick={onClose} size="sm" variant="primary">
            Done
          </Button>
        </div>
      )}
    </>
  );
}

function PickerRow({
  activeKey,
  isChosen,
  listId,
  nameMode,
  onToggle,
  row,
  single,
}: {
  activeKey: string | undefined;
  isChosen: (row: Row) => boolean;
  listId: string;
  nameMode: NameMode;
  onToggle: (row: Row) => void;
  row: Row;
  single: boolean;
}) {
  const chosen = isChosen(row);
  const state = row.kind === "server" ? reachText(row.server) : null;
  return (
    <div
      aria-selected={chosen}
      className="serverPickerRow"
      data-active={row.key === activeKey || undefined}
      id={`${listId}-${row.key}`}
      // Keep the search field focused, so typing can go on after a click.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onToggle(row)}
      role="option"
    >
      <span
        aria-hidden
        className="serverPickerTick"
        data-chosen={chosen || undefined}
        data-single={single || undefined}
      >
        {chosen && <Check />}
      </span>
      <span className="serverPickerName">
        {row.kind === "all"
          ? "All servers"
          : row.kind === "tag"
            ? row.tag
            : formatVpsName(row.server, nameMode)}
      </span>
      <span className="serverPickerMeta">
        {row.kind === "server" ? (state ?? "") : row.count}
      </span>
    </div>
  );
}

/* The closed field ------------------------------------------------------------ */

type NameMode = ReturnType<typeof usePanelDisplaySettings>["vpsNameDisplayMode"];

function choiceChips(
  choice: ServerChoice,
  servers: AgentView[],
  nameMode: NameMode,
  emit: (choice: ServerChoice) => void,
): ReactNode[] {
  const byId = new Map(servers.map((server) => [server.id, server]));
  const name = (id: string) => {
    const server = byId.get(id);
    return server ? formatVpsName(server, nameMode) : id;
  };
  const chips: ReactNode[] = [];
  if (choice.all) {
    chips.push(
      <Tag key="all" onRemove={() => emit(NO_CHOICE)}>
        All servers
      </Tag>,
    );
  }
  choice.tags.forEach((tag, index) => {
    if (index > 0 && choice.match === "all") {
      chips.push(
        <span className="muted" key={`and-${tag}`}>
          and
        </span>,
      );
    }
    chips.push(
      <Tag key={`tag:${tag}`} onRemove={() => emit(toggleTag(choice, tag))}>
        {tag}
      </Tag>,
    );
  });
  for (const id of choice.servers) {
    chips.push(
      <Tag
        key={`id:${id}`}
        onRemove={() =>
          emit({
            ...choice,
            servers: choice.servers.filter((server) => server !== id),
          })
        }
        removeLabel={`Remove ${name(id)}`}
      >
        {name(id)}
      </Tag>,
    );
  }
  for (const id of choice.except) {
    chips.push(
      <Tag
        key={`not:${id}`}
        onRemove={() =>
          emit({
            ...choice,
            except: choice.except.filter((server) => server !== id),
          })
        }
        removeLabel={`Include ${name(id)} again`}
      >
        {`not ${name(id)}`}
      </Tag>,
    );
  }
  return chips;
}

function tagCounts(servers: AgentView[]): Array<{ count: number; tag: string }> {
  const counts = new Map<string, number>();
  for (const server of servers) {
    for (const tag of server.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts]
    .map(([tag, count]) => ({ count, tag }))
    .sort(
      (left, right) =>
        right.count - left.count || left.tag.localeCompare(right.tag),
    );
}

function serverText(server: AgentView): string {
  return [
    server.display_name,
    server.id,
    server.last_ip,
    server.registration_ip,
    ...server.tags,
  ]
    .filter(Boolean)
    .join(" ");
}

function containsAll(text: string, words: readonly string[]): boolean {
  const haystack = text.toLocaleLowerCase();
  return words.every((word) => haystack.includes(word));
}

/* What will happen ------------------------------------------------------------- */

const NEED_REASON: Record<Exclude<RunNeed, "any">, string> = {
  network: "their agent cannot change the network",
  "process-limits": "their agent cannot limit processes",
  restore: "their agent may not restore files",
  "update-agent": "their agent may not update itself",
};

/**
 * Says what a job will do on the chosen servers, exceptions included. Pass the
 * servers the control plane resolved. The switches appear when a handler is
 * given; without handlers it is a plain summary for a review.
 */
export function TargetSummary({
  force = false,
  leaveOutOffline = false,
  need = "any",
  onForceChange,
  onLeaveOutOfflineChange,
  servers,
  staged = false,
  waitSecs,
}: {
  /** Try even where the agent says it may not do this. */
  force?: boolean;
  leaveOutOffline?: boolean;
  need?: RunNeed;
  onForceChange?: (force: boolean) => void;
  onLeaveOutOfflineChange?: (leaveOut: boolean) => void;
  servers: readonly AgentView[];
  staged?: boolean;
  /** The time limit, which is also how long the job waits for a server. */
  waitSecs: number;
}) {
  const plan = planRun(servers, { force, leaveOutOffline, need });
  const unable =
    need === "any"
      ? []
      : plan.submitted.filter((server) => !agentMay(server, need));
  return (
    <ul aria-label="What will happen" className="targetSummary">
      <SummaryRow
        servers={plan.now}
        text={staged ? "ready for their stage" : plan.now.length === 1 ? "starts now" : "start now"}
      />
      <SummaryRow
        action={
          onLeaveOutOfflineChange && {
            label: "Leave out",
            onClick: () => onLeaveOutOfflineChange(true),
          }
        }
        servers={plan.waiting}
        text={`offline, so the job waits up to ${durationText(waitSecs)}`}
        tone="warn"
      />
      <SummaryRow
        action={
          onLeaveOutOfflineChange && {
            label: "Include",
            onClick: () => onLeaveOutOfflineChange(false),
          }
        }
        servers={plan.offlineLeftOut}
        text="offline, left out"
      />
      {need !== "any" && (
        <SummaryRow
          action={
            onForceChange && {
              label: force ? "Skip them" : "Try anyway",
              onClick: () => onForceChange(!force),
            }
          }
          servers={unable}
          text={`${force ? "tried although" : "skipped:"} ${NEED_REASON[need]}`}
          tone="warn"
        />
      )}
      <SummaryRow servers={plan.suspended} text="suspended, left out" />
      <SummaryRow
        servers={plan.neverConnected}
        text="never connected, left out"
      />
      <SummaryRow servers={plan.revoked} text="access revoked, left out" />
    </ul>
  );
}

/** Few servers are named; more than that would push the point aside. */
const NAMED_SERVERS = 3;

function SummaryRow({
  action,
  servers,
  text,
  tone,
}: {
  action?: { label: string; onClick: () => void };
  servers: readonly AgentView[];
  text: string;
  tone?: "warn";
}) {
  const nameMode = usePanelDisplaySettings().vpsNameDisplayMode;
  if (servers.length === 0) return null;
  return (
    <li data-tone={tone}>
      {servers.length > NAMED_SERVERS ? (
        <ServerNames servers={servers}>
          {serverCount(servers.length)}
        </ServerNames>
      ) : (
        <strong>
          {servers.map((server) => formatVpsName(server, nameMode)).join(", ")}
        </strong>
      )}{" "}
      {text}
      {action && (
        <>
          {" "}
          <Button onClick={action.onClick} size="sm" variant="link">
            {action.label}
          </Button>
        </>
      )}
    </li>
  );
}

/** A count that shows which servers it stands for. */
export function ServerNames({
  children,
  servers,
}: {
  children: ReactNode;
  servers: readonly AgentView[];
}) {
  const nameMode = usePanelDisplaySettings().vpsNameDisplayMode;
  return (
    <Popover
      className="serverNames"
      label="Servers"
      trigger={
        <button className="serverNamesOpen" type="button">
          {children}
        </button>
      }
    >
      <ul>
        {servers.map((server) => (
          <li key={server.id}>
            <span>{formatVpsName(server, nameMode)}</span>
            {reachText(server) && (
              <span className="muted">{reachText(server)}</span>
            )}
          </li>
        ))}
      </ul>
    </Popover>
  );
}
