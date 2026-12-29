import { useState, type FormEvent } from "react";
import {
  Button,
  Checkbox,
  DurationInput,
  Field,
  Select,
  TextInput,
} from "../../../ui/controls";
import { Sheet } from "../../../ui/overlays";
import {
  HISTORY_CHOICES,
  SHELLS,
  terminalOptionProblems,
  type TerminalOptionField,
  type TerminalOptions,
} from "./launchOptions";

const FORM_ID = "new-terminal";

/** How the next terminals are opened. What is chosen here is remembered. */
export function NewTerminalSheet({
  initial,
  onClose,
  onOpen,
  open,
  serverName,
}: {
  initial: TerminalOptions;
  onClose: () => void;
  onOpen: (options: TerminalOptions) => void;
  open: boolean;
  serverName: string;
}) {
  return (
    <Sheet
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button form={FORM_ID} type="submit" variant="primary">
            Open terminal
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={onClose}
      open={open}
      title={`New terminal on ${serverName}`}
    >
      {/* Mounted with each opening, so that it starts from what is remembered. */}
      <OptionsForm initial={initial} onOpen={onOpen} />
    </Sheet>
  );
}

function OptionsForm({
  initial,
  onOpen,
}: {
  initial: TerminalOptions;
  onOpen: (options: TerminalOptions) => void;
}) {
  const [options, setOptions] = useState(initial);
  const [tried, setTried] = useState(false);
  const problems = terminalOptionProblems(options);
  const error = (field: TerminalOptionField) =>
    tried ? problems[field] : undefined;
  const change = (part: Partial<TerminalOptions>) =>
    setOptions((current) => ({ ...current, ...part }));

  function submit(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    if (Object.keys(problems).length === 0) onOpen(options);
  }

  return (
    <form className="remForm" id={FORM_ID} noValidate onSubmit={submit}>
      <Field label="Shell">
        <Select
          onChange={(event) =>
            change({ shell: event.target.value as TerminalOptions["shell"] })
          }
          options={[
            ...Object.entries(SHELLS).map(([value, { label }]) => ({
              label,
              value,
            })),
            { label: "Another program", value: "custom" },
          ]}
          value={options.shell}
        />
      </Field>
      {options.shell === "custom" && (
        <Field
          error={error("command")}
          hint="The full path, then its arguments."
          label="Program"
        >
          <TextInput
            autoComplete="off"
            code
            onChange={(event) => change({ command: event.target.value })}
            placeholder="/usr/bin/zsh -l"
            value={options.command}
          />
        </Field>
      )}
      <Field
        error={error("directory")}
        hint="Empty: the folder the agent is set up to start in."
        label="Start in"
        optional
      >
        <TextInput
          autoComplete="off"
          code
          onChange={(event) => change({ directory: event.target.value })}
          placeholder="/srv"
          value={options.directory}
        />
      </Field>
      <Field label="Run as">
        <Select
          onChange={(event) =>
            change({ runAs: event.target.value as TerminalOptions["runAs"] })
          }
          options={[
            { label: "The user the agent runs as", value: "agent" },
            { label: "root", value: "root" },
            { label: "root if possible", value: "root-if-possible" },
            { label: "Another user", value: "other" },
          ]}
          value={options.runAs}
        />
      </Field>
      {options.runAs === "other" && (
        <Field error={error("user")} label="User name">
          <TextInput
            autoComplete="off"
            code
            onChange={(event) => change({ user: event.target.value })}
            placeholder="deploy"
            value={options.user}
          />
        </Field>
      )}
      <Field
        error={error("idleSecs")}
        hint="An open terminal keeps running while other pages are open."
        label="Close it after no typing for"
      >
        <DurationInput
          maxUnit="hours"
          onChange={(seconds) => change({ idleSecs: seconds ?? 0 })}
          value={options.idleSecs || null}
        />
      </Field>
      <Field
        hint="Output that can be read again later. 64 KB are about 800 lines."
        label="Output to keep"
      >
        <Select
          onChange={(event) =>
            change({ historyBytes: Number(event.target.value) })
          }
          options={[
            ...new Set<number>([...HISTORY_CHOICES, options.historyBytes]),
          ]
            .sort((left, right) => left - right)
            .map((bytes) => ({
              label: bytes >= 1024 * 1024 ? "1 MB" : `${bytes / 1024} KB`,
              value: String(bytes),
            }))}
          value={String(options.historyBytes)}
        />
      </Field>
      <Checkbox
        checked={options.copyOnSelect}
        label="Copy text as soon as it is selected"
        onChange={(copyOnSelect) => change({ copyOnSelect })}
      />
    </form>
  );
}
