import { useMemo } from "react";
import { ShellScriptField } from "../../components/ShellScriptField";
import { shellSyntaxIn } from "../../shellScript";
import { savedForExpression, savedSettings } from "../run/savedCommand";
import { commandLine } from "../../operationText";
import {
  ALERT_PLACEHOLDERS,
  ALERT_SUMMARY_COMMAND,
} from "../../schedules/alertCommand";
import type { ScheduleDraft } from "../../schedules/scheduleDraft";
import { describeOperation, parseCommand } from "../../schedules/whatRuns";
import type { CommandTemplateRecord, JobOperation } from "../../types";
import {
  Button,
  Checkbox,
  Field,
  Menu,
  Segmented,
  Select,
  TextArea,
} from "../../ui/controls";
import { Notice } from "../../ui/display";
import { Disclosure } from "../../ui/page";

type What = ScheduleDraft["what"];

/** Characters only a shell gives a meaning to. */
const SHELL_PROGRAM = /(^|\/)(ba|da|z)?sh$/;

/** Timers can run scripts or direct commands. Alerts use argument templates. */
export function CommandField({
  draft,
  error,
  kept,
  onChange,
  templates,
  templatesTruncated,
}: {
  draft: ScheduleDraft;
  error?: string;
  /** What the edited or copied schedule runs now. */
  kept: JobOperation | null;
  onChange: (change: Partial<ScheduleDraft>) => void;
  templates: readonly CommandTemplateRecord[];
  templatesTruncated: boolean;
}) {
  const event = draft.trigger === "event";
  const keepOffered =
    !event &&
    kept !== null &&
    kept.type !== "shell" &&
    kept.type !== "shell_script";
  const choices: Array<{ label: string; value: What }> = [
    ...(keepOffered
      ? [{ label: "Keep as it is", value: "keep" as const }]
      : []),
    { label: "Command", value: "command" },
    ...(!event ? [{ label: "Script", value: "script" as const }] : []),
    { label: "Saved command", value: "template" },
    ...(event ? [{ label: "Nothing (test)", value: "nothing" as const }] : []),
  ];
  return (
    <div aria-label="What to run" className="autoPart" role="group">
      <Segmented
        label="What to run"
        onChange={(what) => onChange({ what })}
        options={choices}
        value={draft.what}
      />
      {draft.what === "command" && (
        <CommandText
          alert={event}
          error={error}
          onChange={(command) => onChange({ command })}
          onScript={() => onChange({ what: "script", script: draft.command })}
          value={draft.command}
        />
      )}
      {draft.what === "command" && !event && (
        <Checkbox
          label="Use a pseudo-terminal"
          checked={draft.terminal}
          onChange={(terminal) => onChange({ terminal })}
        />
      )}
      {draft.what === "script" && !event && (
        <ShellScriptField
          error={error}
          value={draft.script}
          onChange={(script) => onChange({ script })}
        />
      )}
      {draft.what === "template" && (
        <SavedCommand
          alert={event}
          error={error}
          onChange={(template) =>
            onChange({
              name: draft.name.trim() ? draft.name : (template?.name ?? ""),
              templateId: template?.id ?? "",
              ...(template &&
                !draft.servers.trim() && {
                  servers: savedForExpression(template),
                }),
              ...(template &&
                draft.timeLimitSecs === null && {
                  timeLimitSecs: savedSettings(template).maxTimeoutSecs,
                }),
            })
          }
          templates={templates}
          truncated={templatesTruncated}
          value={draft.templateId}
        />
      )}
      {draft.what === "keep" && (
        <p className="muted">
          Runs <strong>{describeOperation(kept).text}</strong>, unchanged.
        </p>
      )}
      {draft.what === "nothing" && (
        <p className="muted">
          Starts a job that does nothing, so you can see when the alert would
          set it off.
        </p>
      )}
    </div>
  );
}

function isPlainCommand(operation: JobOperation): boolean {
  return operation.type === "shell" && !operation.pty;
}

function CommandText({
  alert,
  onScript,
  error,
  onChange,
  value,
}: {
  alert: boolean;
  error?: string;
  onChange: (value: string) => void;
  onScript: () => void;
  value: string;
}) {
  const parsed = useMemo(() => parseCommand(value), [value]);
  const [program = "", ...rest] = parsed.argv;
  const usesShell = SHELL_PROGRAM.test(program);
  const needsShell =
    !alert && !parsed.problem && !usesShell && shellSyntaxIn(value);
  const alertTextInShell =
    alert && usesShell && rest.some((part) => part.includes("{"));
  return (
    <div className="autoCommand">
      <Field
        error={error}
        hint={
          alert
            ? "A program with arguments, started without a shell. Values from the alert are safe to use as arguments"
            : "Started directly, without a shell"
        }
        label="Command"
      >
        <TextArea
          autoCapitalize="off"
          autoComplete="off"
          code
          onChange={(event) => onChange(event.target.value)}
          placeholder={
            alert ? "/usr/bin/logger '{alert.title}'" : "systemctl reload nginx"
          }
          rows={3}
          value={value}
        />
      </Field>
      {needsShell && (
        <p className="autoHint">
          Pipes, variables and wildcards need a shell.{" "}
          <Button onClick={onScript} size="sm" variant="link">
            Run as a script
          </Button>{" "}
          <Button
            onClick={() =>
              onChange(commandLine(["/bin/sh", "-c", value.trim()]))
            }
            size="sm"
            variant="link"
          >
            Run it with /bin/sh -c
          </Button>
        </p>
      )}
      {alertTextInShell && (
        <Notice tone="warn">
          Text from the alert becomes part of a shell script here. Pass it as an
          argument to a program instead.
        </Notice>
      )}
      {alert && (
        <div className="btnRow">
          <Menu
            align="start"
            items={ALERT_PLACEHOLDERS.map(({ label, token }) => ({
              description: token,
              label,
              onSelect: () =>
                onChange(
                  `${value.trim() ? value.trimEnd() : "/usr/bin/logger"} ${commandLine([token])}`,
                ),
            }))}
            label="Alert values"
            trigger={<Button size="sm">Insert alert value</Button>}
          />
          <Button
            onClick={() => onChange(ALERT_SUMMARY_COMMAND)}
            size="sm"
            variant="quiet"
          >
            Use an alert summary
          </Button>
        </div>
      )}
      {parsed.argv.length > 0 && (
        <Disclosure
          label="How it is split"
          summary={
            parsed.argv.length === 1
              ? "Program only"
              : `Program and ${parsed.argv.length - 1} ${parsed.argv.length === 2 ? "argument" : "arguments"}`
          }
        >
          <ol aria-label="Program and arguments" className="autoArguments">
            {parsed.argv.map((part, index) => (
              <li key={index}>
                <span className="muted">{index === 0 ? "Program" : index}</span>
                <code>{part || <span className="muted">(empty)</span>}</code>
              </li>
            ))}
          </ol>
        </Disclosure>
      )}
    </div>
  );
}

function SavedCommand({
  alert,
  error,
  onChange,
  templates,
  truncated,
  value,
}: {
  alert: boolean;
  error?: string;
  onChange: (template: CommandTemplateRecord | undefined) => void;
  templates: readonly CommandTemplateRecord[];
  truncated: boolean;
  value: string;
}) {
  const chosen = templates.find((template) => template.id === value);
  const group = (label: string, items: CommandTemplateRecord[]) =>
    items.length > 0 && (
      <optgroup label={label}>
        {items.map((template) => (
          <option
            disabled={alert && !isPlainCommand(template.operation)}
            key={template.id}
            value={template.id}
          >
            {template.name}
          </option>
        ))}
      </optgroup>
    );
  return (
    <>
      <Field
        error={error}
        hint={
          truncated
            ? `The ${templates.length} newest saved commands. Older ones may be missing`
            : alert
              ? "Only programs with arguments can react to an alert"
              : undefined
        }
        label="Saved command"
      >
        <Select
          onChange={(event) =>
            onChange(
              templates.find((template) => template.id === event.target.value),
            )
          }
          value={value}
        >
          <option value="">Choose a saved command</option>
          {group(
            "Yours",
            templates.filter((template) => !template.built_in),
          )}
          {group(
            "Built in",
            templates.filter((template) => template.built_in),
          )}
        </Select>
      </Field>
      {chosen && (
        <p className="autoHint">
          Runs <code>{describeOperation(chosen.operation).text}</code>. Later
          changes to the saved command do not change this schedule.
        </p>
      )}
    </>
  );
}
