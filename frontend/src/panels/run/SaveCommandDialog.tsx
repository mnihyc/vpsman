import { useMemo, useState } from "react";
import { apiPost, ApiResponseError } from "../../api";
import { VpsCombobox } from "../../components/VpsCombobox";
import { useConsole } from "../../console/ConsoleContext";
import { errorText } from "../../errorText";
import { useOneAtATime } from "../../hooks/useOneAtATime";
import { operationTitle } from "../../operationText";
import type { CommandTemplateRecord } from "../../types";
import { Button, Field, Select, TextInput } from "../../ui/controls";
import { Notice } from "../../ui/display";
import { Dialog } from "../../ui/overlays";
import {
  sameIdentity,
  saveProblems,
  scopeOf,
  type SavedFor,
} from "./savedCommand";

export type SaveCommandTask = {
  /** Left out of the search for a command with the same name. */
  itself: CommandTemplateRecord | null;
  name: string;
  save: (
    name: string,
    target: SavedFor,
    replace?: CommandTemplateRecord,
  ) => Promise<void>;
  target: SavedFor;
  title: string;
};

/** Asks for a name and what a command is for. Mount it once per task. */
export function SaveCommandDialog({
  onClose,
  task,
}: {
  onClose: () => void;
  task: SaveCommandTask;
}) {
  const { agents, dashboard, permissions } = useConsole();
  const [destination, setDestination] = useState<CommandTemplateRecord>();
  const [name, setName] = useState(task.name);
  const [target, setTarget] = useState<SavedFor>(task.target);
  const [showProblems, setShowProblems] = useState(false);
  const [saving, setSaving] = useState(false);
  const once = useOneAtATime();
  const [error, setError] = useState<string | null>(null);
  const tags = useMemo(
    () =>
      [
        ...new Set([
          ...agents.flatMap((agent) => agent.tags),
          ...(target.kind === "tag" && target.value ? [target.value] : []),
          ...(target.kind === "provider" && target.value
            ? [`provider:${target.value}`]
            : []),
        ]),
      ].sort((left, right) => left.localeCompare(right)),
    [agents, target],
  );
  const existing =
    destination && sameIdentity(destination, name, target)
      ? destination
      : dashboard.commandTemplates.find(
          (command) =>
            command.id !== task.itself?.id &&
            sameIdentity(command, name, target),
        );
  const problems = saveProblems(name, target);
  const nameProblem = existing?.built_in
    ? "A built-in command has this name. Choose another."
    : showProblems
      ? problems.name
      : undefined;

  async function save() {
    if (Object.keys(problems).length > 0 || existing?.built_in) {
      setShowProblems(true);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await task.save(name.trim(), target, existing);
      onClose();
    } catch (failure) {
      // A destination outside the recent list or changed since it loaded.
      // Show its current contents and leave the next decision to the operator.
      if (
        failure instanceof ApiResponseError &&
        failure.code === "command_template_review_stale" &&
        permissions.readTemplates
      ) {
        const [current] = await apiPost<CommandTemplateRecord[]>(
          "/api/v1/command-templates/search",
          dashboard.apiToken,
          {
            name: name.trim(),
            ...scopeOf(target, existing ?? task.itself ?? undefined),
            limit: 1,
          },
        ).catch(() => []);
        if (
          current &&
          current.id !== task.itself?.id &&
          sameIdentity(current, name, target) &&
          (current.id !== existing?.id ||
            current.updated_at !== existing.updated_at)
        ) {
          setDestination(current);
          setSaving(false);
          return;
        }
      }
      setError(errorText(failure));
      setSaving(false);
    }
  }

  const choice =
    target.kind === "client"
      ? "server"
      : target.kind === "global"
        ? "any"
        : "tag";
  return (
    <Dialog
      closeDisabled={saving}
      footer={
        <>
          <Button disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button
            busy={saving}
            onClick={() => void once(save)}
            variant="primary"
          >
            {existing ? "Replace" : "Save"}
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={onClose}
      open
      title={task.title}
    >
      <form
        className="runSaveForm"
        onSubmit={(event) => {
          event.preventDefault();
          void once(save);
        }}
      >
        <Field
          error={nameProblem}
          hint={
            existing ? (
              <>
                Replace the saved command{" "}
                <code>{operationTitle(existing.operation)}</code> or choose
                another name.
              </>
            ) : undefined
          }
          label="Name"
        >
          <TextInput
            autoComplete="off"
            autoFocus
            onChange={(event) => setName(event.target.value)}
            placeholder="Restart web servers"
            value={name}
          />
        </Field>
        <Field
          hint="Filled in as the servers whenever the command is used"
          label="For"
        >
          <Select
            onChange={(event) =>
              setTarget(
                event.target.value === "any"
                  ? { kind: "global", value: "" }
                  : event.target.value === "tag"
                    ? { kind: "tag", value: "" }
                    : { kind: "client", value: "" },
              )
            }
            options={[
              { label: "Any servers", value: "any" },
              { label: "Servers with a tag", value: "tag" },
              { label: "One server", value: "server" },
            ]}
            value={choice}
          />
        </Field>
        {choice === "tag" && (
          <Field error={showProblems && problems.value} label="Tag">
            <Select
              onChange={(event) => setTarget(tagTarget(event.target.value))}
              value={
                target.kind === "provider"
                  ? `provider:${target.value}`
                  : target.value
              }
            >
              <option disabled value="">
                Choose a tag
              </option>
              {tags.map((tag) => (
                <option key={tag} value={tag}>
                  {tag}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {choice === "server" && (
          <div className="field">
            <span className="fieldLabel">Server</span>
            <VpsCombobox
              agents={agents}
              ariaLabel="Server"
              onChange={(value) => setTarget({ kind: "client", value })}
              value={target.value}
            />
            {showProblems && problems.value && (
              <span className="fieldError" role="alert">
                {problems.value}
              </span>
            )}
          </div>
        )}
        {error && <Notice tone="bad">{error}</Notice>}
        {/* Lets Enter save from any field. */}
        <button aria-hidden className="srOnly" tabIndex={-1} type="submit" />
      </form>
    </Dialog>
  );
}

/** The API keeps providers apart from other tags. */
function tagTarget(tag: string): SavedFor {
  return tag.toLowerCase().startsWith("provider:")
    ? { kind: "provider", value: tag.slice("provider:".length) }
    : { kind: "tag", value: tag };
}
