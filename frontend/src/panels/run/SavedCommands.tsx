import { Bookmark, CalendarClock, Ellipsis } from "lucide-react";
import { useMemo, useState } from "react";
import { scopeFromRecord } from "../../backups/backupScope";
import { useConfirm } from "../../console/confirm";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation, useServers } from "../../console/navigation";
import { errorText } from "../../errorText";
import { useCommandLibrary } from "../../hooks/useCommandLibrary";
import { useOneAtATime } from "../../hooks/useOneAtATime";
import { durationText, jobTypeLabel } from "../../jobLabels";
import { useListMemory } from "../../listMemory";
import { operationTitle } from "../../operationText";
import type { CommandTemplateRecord, CommandTemplateReview } from "../../types";
import {
  Button,
  IconButton,
  Menu,
  SearchInput,
  Segmented,
} from "../../ui/controls";
import { Empty, LoadingRows, Notice, Time, toast } from "../../ui/display";
import { PlanEditor } from "../backups/PlanEditor";
import { jsonEqual } from "../config/jsonPaths";
import { ScheduleEditor } from "../automation/ScheduleEditor";
import {
  buildOperation,
  emptyRunForm,
  formWithOperation,
  runFormProblems,
} from "./runForm";
import {
  chosenTimeLimit,
  needOfForm,
  withSavedCommand,
  type RunState,
} from "./runState";
import {
  copyName,
  forFromServers,
  saveCommandRequest,
  savedFor,
  savedForExpression,
  savedSettings,
  scopeOf,
  type SavedFor,
} from "./savedCommand";
import { SaveCommandDialog, type SaveCommandTask } from "./SaveCommandDialog";

/* Saving what is on the page ---------------------------------------------------- */

function commandReview(
  replace?: CommandTemplateRecord,
  rename?: CommandTemplateRecord,
): CommandTemplateReview {
  return {
    ...(replace && {
      replace: { id: replace.id, updated_at: replace.updated_at },
    }),
    ...(rename && { rename: { id: rename.id, updated_at: rename.updated_at } }),
  };
}

export function SaveCommandButton({
  onProblems,
  onSaved,
  saved,
  state,
}: {
  /** The form has to be completed first. */
  onProblems: () => void;
  onSaved: (command: CommandTemplateRecord) => void;
  /** The command the form was loaded from. */
  saved: CommandTemplateRecord | null;
  state: RunState;
}) {
  const { dashboard } = useConsole();
  const [task, setTask] = useState<SaveCommandTask | null>(null);
  const [saving, setSaving] = useState(false);
  const once = useOneAtATime();
  const own = saved && !saved.built_in ? saved : null;
  const complete = Object.keys(runFormProblems(state.form)).length === 0;

  function request(
    name: string,
    target: SavedFor,
    replace?: CommandTemplateRecord,
    from = state,
  ) {
    return saveCommandRequest({
      forceUnprivileged: from.force && needOfForm(from.form) !== "any",
      maxTimeoutSecs: chosenTimeLimit(from.timeLimitSecs),
      name,
      operation: buildOperation(from.form),
      scope: scopeOf(target, replace ?? own ?? undefined),
    });
  }

  /** The page would save the command as the page was filled with it. */
  function isUnchanged(command: CommandTemplateRecord): boolean {
    const filled = withSavedCommand(state, command);
    const asSaved = (from: RunState) =>
      request(command.name, savedFor(command), command, from);
    return (
      complete && filled !== null && jsonEqual(asSaved(state), asSaved(filled))
    );
  }

  function saveAsNew() {
    if (!complete) {
      onProblems();
      return;
    }
    const names = new Set(dashboard.commandTemplates.map(({ name }) => name));
    setTask({
      itself: null,
      name: saved ? copyName(saved.name, names) : "",
      save: async (name, target, replace) => {
        const command = await dashboard.upsertCommandTemplate({
          ...request(name, target, replace),
          review: commandReview(replace),
        });
        toast({ title: `Saved "${command.name}"` });
        onSaved(command);
      },
      target: saved ? savedFor(saved) : forFromServers(state.servers),
      title: "Save command",
    });
  }

  async function saveChanges(command: CommandTemplateRecord) {
    if (!complete) {
      onProblems();
      return;
    }
    setSaving(true);
    try {
      const updated = await dashboard.upsertCommandTemplate({
        ...request(command.name, savedFor(command)),
        review: commandReview(command),
      });
      onSaved(updated);
      toast({ title: `Saved "${command.name}"` });
    } catch (error) {
      toast({
        detail: errorText(error),
        title: `Could not save "${command.name}"`,
        tone: "bad",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {own ? (
        <>
          <Button onClick={saveAsNew}>Save as new</Button>
          <Button
            busy={saving}
            disabledReason={isUnchanged(own) ? "Nothing has changed" : null}
            onClick={() => void once(() => saveChanges(own))}
          >
            Save changes
          </Button>
        </>
      ) : (
        <Button onClick={saveAsNew}>Save</Button>
      )}
      {task && <SaveCommandDialog onClose={() => setTask(null)} task={task} />}
    </>
  );
}

/* A first step on a small screen ------------------------------------------------------- */

const PICKS_SHOWN = 6;

/** Names only, where the whole list has no room beside the form. */
export function SavedCommandPicks({
  onShowAll,
  onUse,
}: {
  onShowAll: () => void;
  onUse: (command: CommandTemplateRecord) => void;
}) {
  const { commandTemplates } = useConsole().dashboard;
  const usable = useMemo(() => {
    const form = emptyRunForm();
    return commandTemplates
      .filter((command) => formWithOperation(form, command.operation) !== null)
      .sort(byOwnThenName);
  }, [commandTemplates]);
  if (usable.length === 0) return null;
  return (
    <div aria-label="Saved commands" className="runPicks" role="group">
      <span className="muted">Or start from</span>
      {usable.slice(0, PICKS_SHOWN).map((command) => (
        <Button key={command.id} onClick={() => onUse(command)} size="sm">
          {command.name}
        </Button>
      ))}
      {usable.length > PICKS_SHOWN && (
        <Button onClick={onShowAll} size="sm" variant="quiet">
          {usable.length - PICKS_SHOWN} more
        </Button>
      )}
    </div>
  );
}

function byOwnThenName(
  left: CommandTemplateRecord,
  right: CommandTemplateRecord,
): number {
  return (
    Number(left.built_in) - Number(right.built_in) ||
    left.name.localeCompare(right.name)
  );
}

/* The list ------------------------------------------------------------------------- */

/** What is done with a saved command other than putting it into the form. */
export type SavedTask =
  | { command: CommandTemplateRecord; kind: "plan" | "schedule" }
  | { kind: "save"; save: SaveCommandTask };

const KINDS = [
  { label: "All", value: "all" },
  { label: "Own", value: "own" },
  { label: "Built in", value: "built-in" },
] as const;

type Kind = (typeof KINDS)[number]["value"];

const isKind = (command: CommandTemplateRecord, kind: Kind) =>
  kind === "all" || command.built_in === (kind === "built-in");

/** All saved commands: find one, use it, or change what is kept. */
export function SavedCommandList({
  heading,
  onPage = false,
  onTask,
  onUse,
  used,
}: {
  /** The title of the list, where nothing around it says what it is. */
  heading?: string;
  /** It is what the page is about, so everything about a command is said. */
  onPage?: boolean;
  /** Opens a form of its own, which has no place inside the one on the page. */
  onTask: (task: SavedTask) => void;
  onUse: (command: CommandTemplateRecord) => void;
  /** The one that is in the form right now. */
  used: CommandTemplateRecord | null;
}) {
  const { dashboard, permissions } = useConsole();
  // The list beside the form and the one on its own page are the same list.
  const library = useCommandLibrary(
    permissions.readTemplates,
    useListMemory("saved-commands:search", ""),
  );
  const { query, setQuery } = library;
  const [picked, setKind] = useListMemory<Kind>("saved-commands:kind", "all");
  const kind = onPage ? picked : "all";
  const shown = useMemo(
    () =>
      library.commands
        .filter((command) => isKind(command, kind))
        .sort(byOwnThenName),
    [kind, library.commands],
  );
  const loading =
    dashboard.jobSourcesLoading(["commandTemplates"]) &&
    !dashboard.commandTemplates.length;
  const error = dashboard.jobSourcesError(["commandTemplates"]);
  if (!permissions.readTemplates)
    return dashboard.operator ? (
      <Empty title="Your account may not read saved commands" />
    ) : null;
  return (
    <div className="savedCommands">
      {(heading || dashboard.commandTemplates.length > 0 || query) && (
        <div
          className="savedHead"
          data-page-search={onPage || undefined}
          onKeyDown={(event) => {
            // Enter in the search must not run what is in the form.
            if (
              event.key === "Enter" &&
              event.target instanceof HTMLInputElement
            ) {
              event.preventDefault();
            }
          }}
        >
          {heading && <h2>{heading}</h2>}
          {(dashboard.commandTemplates.length > 0 || query) && (
            <SearchInput
              label="Find a saved command"
              onChange={setQuery}
              placeholder="Name, command or server"
              value={query}
            />
          )}
          {onPage && dashboard.commandTemplates.length > 0 && (
            <Segmented
              label="Show"
              onChange={setKind}
              options={KINDS.map((option) => ({
                ...option,
                // Of more than were read, only the control plane knows.
                count: dashboard.commandTemplatesTruncated
                  ? undefined
                  : library.commands.filter((command) =>
                      isKind(command, option.value),
                    ).length,
              }))}
              value={kind}
            />
          )}
        </div>
      )}
      {error && (
        <Notice
          action={
            <Button
              onClick={() => void dashboard.loadCommandTemplates()}
              size="sm"
            >
              Try again
            </Button>
          }
          tone="bad"
        >
          {error}
        </Notice>
      )}
      {library.error && (
        <Notice
          tone="bad"
          action={
            <Button onClick={library.loadMore} size="sm">
              Try again
            </Button>
          }
        >
          {library.error}
        </Notice>
      )}
      {loading || (library.pending && !shown.length) ? (
        <LoadingRows label="Loading saved commands" />
      ) : shown.length > 0 ? (
        <ul data-on-page={onPage || undefined}>
          {shown.map((command) => (
            <SavedRow
              command={command}
              inUse={command.id === used?.id}
              key={command.id}
              onPage={onPage}
              onTask={onTask}
              onUse={onUse}
            />
          ))}
        </ul>
      ) : library.error ? null : !query && library.commands.length > 0 ? (
        <Empty
          actions={<Button onClick={() => setKind("all")}>Show all</Button>}
          compact
          title={
            kind === "own"
              ? "You have not saved a command yet"
              : "No built-in commands"
          }
        />
      ) : query ? (
        <Empty
          actions={<Button onClick={() => setQuery("")}>Clear search</Button>}
          compact
          title={`Nothing matches "${query.trim()}"`}
        />
      ) : (
        !error && (
          <Empty compact icon={Bookmark} title="No saved commands yet">
            Enter a command and choose Save to keep it here.
          </Empty>
        )
      )}
      {library.more && !library.error && (
        <Button busy={library.pending} onClick={library.loadMore}>
          Load more saved commands
        </Button>
      )}
    </div>
  );
}

/** The form for what was chosen in a row's menu. */
export function SavedCommandTask({
  onClose,
  task,
}: {
  onClose: () => void;
  /** Null while nothing is being done. */
  task: SavedTask | null;
}) {
  if (!task) return null;
  if (task.kind === "save") {
    return <SaveCommandDialog onClose={onClose} task={task.save} />;
  }
  const { command } = task;
  const servers = savedForExpression(command);
  if (task.kind === "schedule") {
    return (
      <ScheduleEditor
        initial={{
          name: command.name,
          servers,
          template: command,
          templateId: command.id,
          timeLimitSecs: savedSettings(command).maxTimeoutSecs,
          what: "template",
        }}
        onClose={onClose}
      />
    );
  }
  return command.operation.type === "backup" ? (
    <PlanEditor
      initial={{
        name: command.name,
        scope: scopeFromRecord(command.operation),
      }}
      onClose={onClose}
      servers={servers}
    />
  ) : null;
}

/** The control plane refuses to run these by itself. */
const NEVER_SCHEDULED: ReadonlySet<string> = new Set([
  "agent_restart",
  "agent_stop",
  "runtime_config_sync",
]);

/** Where the kinds of jobs are started that have no form in Run. */
function ownPage(type: string): { subpage: string; text: string } | null {
  if (type === "terminal_open") {
    return { subpage: "terminal", text: "Opens the terminal page" };
  }
  return type.startsWith("file_")
    ? { subpage: "bulk_files", text: "Opens the files page" }
    : null;
}

function SavedRow({
  command,
  inUse,
  onPage,
  onTask,
  onUse,
}: {
  command: CommandTemplateRecord;
  inUse: boolean;
  onPage: boolean;
  onTask: (task: SavedTask) => void;
  onUse: (command: CommandTemplateRecord) => void;
}) {
  const { dashboard, permissions } = useConsole();
  const { go } = useNavigation();
  const { name: serverName } = useServers();
  const confirm = useConfirm();
  const target = savedFor(command);
  const usable = formWithOperation(emptyRunForm(), command.operation) !== null;
  const page = usable ? null : ownPage(command.operation.type);
  const schedulable =
    permissions.manageSchedules && !NEVER_SCHEDULED.has(command.operation.type);
  const { maxTimeoutSecs } = savedSettings(command);

  /** The same operation and settings under another name or for others. */
  const requestFor = (
    name: string,
    scope: SavedFor,
    replace?: CommandTemplateRecord,
  ) =>
    saveCommandRequest({
      ...savedSettings(command),
      name,
      operation: command.operation,
      scope: scopeOf(scope, replace ?? command),
    });

  const save = (task: SaveCommandTask) => onTask({ kind: "save", save: task });

  function rename() {
    save({
      itself: command,
      name: command.name,
      save: async (name, scope, replace) => {
        const renamed = await dashboard.upsertCommandTemplate({
          ...requestFor(name, scope, replace),
          review: commandReview(replace, command),
        });
        toast({ title: `Renamed to "${renamed.name}"` });
      },
      target,
      title: `Rename ${command.name}`,
    });
  }

  function duplicate() {
    const names = new Set(dashboard.commandTemplates.map(({ name }) => name));
    save({
      itself: null,
      name: copyName(command.name, names),
      save: async (name, scope, replace) => {
        await dashboard.upsertCommandTemplate({
          ...requestFor(name, scope, replace),
          review: commandReview(replace),
        });
        toast({ title: `Saved "${name}"` });
      },
      target,
      title: `Duplicate ${command.name}`,
    });
  }

  function remove({ id, name, updated_at }: CommandTemplateRecord) {
    return dashboard.deleteCommandTemplate(id, {
      confirmed: true,
      reviewed_name: name,
      reviewed_updated_at: updated_at,
    });
  }

  function askToDelete() {
    void confirm({
      confirmLabel: "Delete saved command",
      detail: "Schedules made from it keep working. Jobs stay in the history.",
      run: () => remove(command),
      title: `Delete ${command.name}?`,
      tone: "danger",
    }).then((deleted) => {
      if (deleted) toast({ title: `Deleted "${command.name}"` });
    });
  }

  return (
    <li data-used={inUse || undefined}>
      <button
        aria-current={inUse || undefined}
        disabled={!usable && !page}
        onClick={() =>
          page ? go("Remote Operations", page.subpage) : onUse(command)
        }
        type="button"
      >
        <strong>{command.name}</strong>
        <small>
          {target.kind === "global"
            ? "Any servers"
            : target.kind === "client"
              ? serverName(target.value)
              : target.kind === "provider"
                ? `provider:${target.value}`
                : target.value}
          {command.built_in && ", built in"}
        </small>
        <code>{operationTitle(command.operation)}</code>
        {onPage && (
          <small className="savedFacts">
            {jobTypeLabel(command.command_type)}
            {maxTimeoutSecs !== null &&
              `, at most ${durationText(maxTimeoutSecs)}`}
            {!command.built_in && (
              <>
                , changed <Time value={command.updated_at} />
              </>
            )}
          </small>
        )}
        {!usable && (
          <small className="savedElsewhere">
            {page?.text ?? "This kind of job cannot be run from here"}
          </small>
        )}
      </button>
      {onPage && schedulable && (
        <IconButton
          icon={CalendarClock}
          label={`Schedule ${command.name}`}
          onClick={() => onTask({ command, kind: "schedule" })}
        />
      )}
      {(permissions.manageTemplates || schedulable) && (
        <Menu
          items={[
            schedulable && {
              description:
                command.operation.type === "backup"
                  ? "At set times, without retention rules"
                  : command.operation.type === "shell" && !command.operation.pty
                    ? "Run it at set times or on an alert"
                    : "Run it at set times",
              label: "Schedule",
              onSelect: () => onTask({ command, kind: "schedule" }),
            },
            permissions.manageBackupPlans &&
              command.operation.type === "backup" && {
                label: "Create backup plan",
                description: "Choose what to keep and when to back up",
                onSelect: () => onTask({ command, kind: "plan" }),
              },
            permissions.manageTemplates &&
              !command.built_in && { label: "Rename", onSelect: rename },
            permissions.manageTemplates && {
              label: "Duplicate",
              onSelect: duplicate,
            },
            permissions.manageTemplates &&
              !command.built_in && {
                label: "Delete",
                onSelect: askToDelete,
                separatorBefore: true,
                tone: "danger",
              },
          ]}
          label={`Actions for ${command.name}`}
          trigger={
            <IconButton icon={Ellipsis} label={`Actions for ${command.name}`} />
          }
        />
      )}
    </li>
  );
}
