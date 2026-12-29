import { Bookmark, ChevronDown, Ellipsis } from "lucide-react";
import { useMemo, useState } from "react";
import { useConfirm } from "../../console/confirm";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation, useServers } from "../../console/navigation";
import { errorText } from "../../errorText";
import { useOneAtATime } from "../../hooks/useOneAtATime";
import { operationTitle } from "../../operationText";
import type { CommandTemplateRecord } from "../../types";
import {
  Button,
  ButtonGroup,
  IconButton,
  Menu,
  SearchInput,
} from "../../ui/controls";
import { Empty, LoadingRows, Notice, toast } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { ScheduleEditor } from "../automation/ScheduleEditor";
import {
  buildOperation,
  emptyRunForm,
  formWithOperation,
  runFormProblems,
} from "./runForm";
import { chosenTimeLimit, needOfForm, type RunState } from "./runState";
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

  function request(name: string, target: SavedFor) {
    return saveCommandRequest({
      forceUnprivileged: state.force && needOfForm(state.form) !== "any",
      maxTimeoutSecs: chosenTimeLimit(state.timeLimitSecs),
      name,
      operation: buildOperation(state.form),
      scope: scopeOf(target, own ?? undefined),
    });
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
      save: async (name, target) => {
        const command = await dashboard.upsertCommandTemplate(
          request(name, target),
        );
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
      await dashboard.upsertCommandTemplate(
        request(command.name, savedFor(command)),
      );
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
        <ButtonGroup label="Save">
          <Button
            busy={saving}
            onClick={() => void once(() => saveChanges(own))}
          >
            Save changes
          </Button>
          <Menu
            items={[{ label: "Save as new", onSelect: saveAsNew }]}
            label="More ways to save"
            trigger={
              <IconButton
                icon={ChevronDown}
                label="More ways to save"
                variant="default"
              />
            }
          />
        </ButtonGroup>
      ) : (
        <Button onClick={saveAsNew}>Save</Button>
      )}
      {task && <SaveCommandDialog onClose={() => setTask(null)} task={task} />}
    </>
  );
}

/* A first step for an empty page ------------------------------------------------------ */

const PICKS_SHOWN = 6;

/** Names only: what a saved command contains is shown once it is chosen. */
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

export function SavedCommands({
  onClose,
  onUse,
  open,
}: {
  onClose: () => void;
  onUse: (command: CommandTemplateRecord) => void;
  open: boolean;
}) {
  const { dashboard } = useConsole();
  const [query, setQuery] = useState("");
  const [task, setTask] = useState<SaveCommandTask | null>(null);
  const [scheduling, setScheduling] = useState<CommandTemplateRecord | null>(
    null,
  );
  const { commandTemplates: commands } = dashboard;
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const shown = useMemo(
    () =>
      commands
        .filter((command) => {
          const text = `${command.name} ${operationTitle(command.operation)} ${command.scope_value ?? ""}`;
          return words.every((word) => text.toLocaleLowerCase().includes(word));
        })
        .sort(byOwnThenName),
    // `words` is derived from the query on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [commands, query],
  );
  const loading = dashboard.jobsLoading && commands.length === 0;
  return (
    <>
      <Sheet onClose={onClose} open={open} size="lg" title="Saved commands">
        <div className="savedCommands">
          {commands.length > 0 && (
            <SearchInput
              label="Find a saved command"
              onChange={setQuery}
              value={query}
            />
          )}
          {dashboard.jobsError && (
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
              {dashboard.jobsError}
            </Notice>
          )}
          {loading ? (
            <LoadingRows label="Loading saved commands" />
          ) : shown.length > 0 ? (
            <ul>
              {shown.map((command) => (
                <SavedRow
                  command={command}
                  key={command.id}
                  onSchedule={setScheduling}
                  onTask={setTask}
                  onUse={onUse}
                />
              ))}
            </ul>
          ) : commands.length > 0 ? (
            <Empty
              actions={
                <Button onClick={() => setQuery("")}>Clear search</Button>
              }
              compact
              title={`Nothing matches "${query.trim()}"`}
            />
          ) : (
            !dashboard.jobsError && (
              <Empty icon={Bookmark} title="No saved commands yet">
                Enter a command and choose Save to keep it here.
              </Empty>
            )
          )}
          {dashboard.commandTemplatesTruncated && (
            <p className="muted">
              The first {commands.length} are shown. Older ones are not listed.
            </p>
          )}
        </div>
      </Sheet>
      {task && <SaveCommandDialog onClose={() => setTask(null)} task={task} />}
      {scheduling && (
        <ScheduleEditor
          initial={{
            name: scheduling.name,
            templateId: scheduling.id,
            servers: savedForExpression(scheduling),
            timeLimitSecs: savedSettings(scheduling).maxTimeoutSecs,
            what: "template",
          }}
          onClose={() => setScheduling(null)}
        />
      )}
    </>
  );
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
  onSchedule,
  onTask,
  onUse,
}: {
  command: CommandTemplateRecord;
  onSchedule: (command: CommandTemplateRecord) => void;
  onTask: (task: SaveCommandTask) => void;
  onUse: (command: CommandTemplateRecord) => void;
}) {
  const { dashboard } = useConsole();
  const { go } = useNavigation();
  const { name: serverName } = useServers();
  const confirm = useConfirm();
  const target = savedFor(command);
  const usable = formWithOperation(emptyRunForm(), command.operation) !== null;
  const page = usable ? null : ownPage(command.operation.type);

  /** The same operation and settings under another name or for others. */
  const requestFor = (name: string, scope: SavedFor) =>
    saveCommandRequest({
      ...savedSettings(command),
      name,
      operation: command.operation,
      scope: scopeOf(scope, command),
    });

  function rename() {
    onTask({
      itself: command,
      name: command.name,
      save: async (name, scope) => {
        const renamed = await dashboard.upsertCommandTemplate(
          requestFor(name, scope),
        );
        // The API knows a command by name and scope, so this made a second one.
        if (renamed.id !== command.id) await remove(command);
        toast({ title: `Renamed to "${renamed.name}"` });
      },
      target,
      title: `Rename "${command.name}"`,
    });
  }

  function duplicate() {
    const names = new Set(dashboard.commandTemplates.map(({ name }) => name));
    onTask({
      itself: null,
      name: copyName(command.name, names),
      save: async (name, scope) => {
        await dashboard.upsertCommandTemplate(requestFor(name, scope));
        toast({ title: `Saved "${name}"` });
      },
      target,
      title: `Duplicate "${command.name}"`,
    });
  }

  function remove({ id, name }: CommandTemplateRecord) {
    return dashboard.deleteCommandTemplate(id, {
      confirmed: true,
      reviewed_name: name,
    });
  }

  function askToDelete() {
    void confirm({
      confirmLabel: "Delete saved command",
      detail: "Schedules made from it keep working. Jobs stay in the history.",
      run: () => remove(command),
      title: `Delete "${command.name}"?`,
      tone: "danger",
    }).then((deleted) => {
      if (deleted) toast({ title: `Deleted "${command.name}"` });
    });
  }

  return (
    <li>
      <button
        disabled={!usable && !page}
        onClick={() =>
          page ? go("Remote Operations", page.subpage) : onUse(command)
        }
        type="button"
      >
        <span>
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
        </span>
        <code>{operationTitle(command.operation)}</code>
        {!usable && (
          <small>
            {page?.text ?? "This kind of job cannot be run from here"}
          </small>
        )}
      </button>
      <Menu
        items={[
          !NEVER_SCHEDULED.has(command.operation.type) && {
            description: "Run it at set times or on an alert",
            label: "Schedule",
            onSelect: () => onSchedule(command),
          },
          !command.built_in && { label: "Rename", onSelect: rename },
          { label: "Duplicate", onSelect: duplicate },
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
    </li>
  );
}
