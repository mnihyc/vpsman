import { useRef, useState } from "react";
import { NumberedTextarea } from "../../../components/NumberedTextarea";
import { useConfirm } from "../../../console/confirm";
import { useConsole } from "../../../console/ConsoleContext";
import { AdapterImpact, impactSummary } from "./AdapterImpact";
import { DiffView } from "../../remote/files/DiffView";
import type { SavedChange } from "../../config/useApplyProgress";
import { errorText } from "../../../errorText";
import { useDiscard } from "../../../hooks/useDiscard";
import {
  buildPrivilegeAssertion,
  canonicalDbPrivilegeIntent,
} from "../../../privilege";
import type {
  NetworkAdapterDefinitionRecord,
  NetworkAdapterKind,
  UpsertNetworkAdapterDefinitionRequest,
} from "../../../types";
import { Button, Field, TextInput } from "../../../ui/controls";
import { CodeBlock, toast } from "../../../ui/display";
import { Sheet } from "../../../ui/overlays";
import { Disclosure } from "../../../ui/page";
import { focusFirstMistake } from "../../../ui/firstMistake";
import { FormNotice } from "../FormNotice";
import {
  ADAPTER_PURPOSES,
  argvOf,
  commandOf,
  commandProblems,
  COMMAND_FIELDS,
  COMMAND_PLACEHOLDERS,
  DEFAULT_OUTPUT_BYTES,
  DEFAULT_TIMEOUT_SECS,
  editableCommands,
  exampleCommands,
  hasCommand,
  numberOf,
  withCommandLimit,
  withCommandLines,
  type AdapterCommands,
  type CommandField,
} from "./adapterCommands";

// Normalize object keys from jsonb and the form. Argument order is significant.
function commandText(value: unknown): string {
  return JSON.stringify(
    value,
    (_, part: unknown) => {
      if (!part || typeof part !== "object" || Array.isArray(part)) return part;
      const record = part as Record<string, unknown>;
      return Object.fromEntries(
        Object.keys(record)
          .sort()
          .map((key) => [key, record[key]]),
      );
    },
    2,
  );
}

export type AdapterEdit =
  | { kind: NetworkAdapterKind; mode: "create" }
  | { adapter: NetworkAdapterDefinitionRecord; mode: "commands" | "details" };

/** Shown after commands were changed that some servers use right now. */
export type AdapterRollout = SavedChange & {
  adapterId: string;
  adapterName: string;
};

/**
 * Creates or changes an adapter. It also opens above a tunnel or a rule that
 * is being edited, so nobody loses a draft to create a script.
 */
export function AdapterEditor({
  edit,
  onClose,
  onSaved,
}: {
  edit: AdapterEdit;
  onClose: () => void;
  onSaved?: (
    adapter: NetworkAdapterDefinitionRecord,
    rollout: AdapterRollout | null,
  ) => void;
}) {
  const { dashboard, privilege } = useConsole();
  const confirm = useConfirm();
  const adapter = edit.mode === "create" ? null : edit.adapter;
  const kind = edit.mode === "create" ? edit.kind : edit.adapter.adapter_kind;
  const [name, setName] = useState(adapter?.name ?? "");
  const [description, setDescription] = useState(adapter?.description ?? "");
  const [commands, setCommands] = useState<AdapterCommands>(() =>
    edit.mode === "create"
      ? exampleCommands(edit.kind)
      : editableCommands(edit.adapter),
  );
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unchanged, setUnchanged] = useState(false);
  const [dirty, setDirty] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  // An edit while the control plane compares must win over its answer.
  const draftRevision = useRef(0);
  const discard = useDiscard({
    dirty,
    title: adapter
      ? `Discard the changes to ${adapter.name}?`
      : "Discard this adapter?",
    unsaved: adapter
      ? `Your changes to ${adapter.name} have not been saved.`
      : "The new adapter has not been saved.",
  });

  const editsCommands = edit.mode !== "details";
  const editsDetails = edit.mode !== "commands";
  const problems = editsCommands ? commandProblems(kind, commands) : {};
  const nameProblem =
    editsDetails && name.trim() === "" ? "Give the adapter a name" : null;

  function change(update: () => void) {
    draftRevision.current += 1;
    setDirty(true);
    setError(null);
    setUnchanged(false);
    update();
  }

  function close() {
    void discard(() => {
      draftRevision.current += 1;
      onClose();
    });
  }

  async function save() {
    setTried(true);
    if (nameProblem || Object.keys(problems).length > 0) {
      focusFirstMistake(form.current);
      return;
    }
    setBusy(true);
    setError(null);
    setUnchanged(false);
    try {
      if (edit.mode === "create") {
        const created = await dashboard.createNetworkAdapterDefinition({
          adapter_kind: kind,
          definition: commands,
          description: description.trim() || null,
          name: name.trim(),
        });
        finish("Adapter created", created, null);
      } else if (edit.mode === "details") {
        const updated = await dashboard.updateNetworkAdapterDetails(
          edit.adapter.id,
          {
            description: description.trim() || null,
            expected_updated_at: edit.adapter.updated_at,
            name: name.trim(),
          },
        );
        finish("Adapter saved", updated, null);
      } else {
        await reviewCommands(edit.adapter);
      }
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  async function reviewCommands(target: NetworkAdapterDefinitionRecord) {
    // Name and description may have changed elsewhere; they are not edited here.
    const latest =
      dashboard.networkAdapterDefinitions.find(
        (candidate) => candidate.id === target.id,
      ) ?? target;
    const request: UpsertNetworkAdapterDefinitionRequest = {
      adapter_kind: kind,
      definition: commands,
      description: latest.description,
      name: latest.name,
    };
    const revision = draftRevision.current;
    const preview = await dashboard.previewNetworkAdapterDefinition(
      target.id,
      request,
    );
    if (draftRevision.current !== revision) return;
    if (
      preview.current_updated_at &&
      latest.updated_at !== preview.current_updated_at
    ) {
      await dashboard.loadNetworkAdapterDefinitions();
      throw new Error(
        "Someone edited the adapter. Review your draft against the latest commands.",
      );
    }
    if (preview.change_kind !== "commands") {
      setUnchanged(true);
      return;
    }
    const reason = `to change the commands of ${latest.name}`;
    if (!(await privilege.ensure(reason))) return;
    if (draftRevision.current !== revision) return;
    await confirm({
      children: (
        <div className="stack">
          <AdapterImpact resources={preview.affected_resources} />
          <Disclosure label="Compare commands">
            <DiffView
              before={commandText(latest.definition)}
              after={commandText(request.definition)}
            />
          </Disclosure>
        </div>
      ),
      confirmLabel: "Save commands",
      detail: impactSummary(kind, preview.affected_resources),
      run: async () => {
        const material = await privilege.ensure(reason);
        if (!material) throw new Error("Unlock to save the commands.");
        const response = await dashboard.updateNetworkAdapterDefinition(
          target.id,
          {
            ...request,
            privilege_assertion: await buildPrivilegeAssertion({
              intent: canonicalDbPrivilegeIntent({
                action: "network_adapter_definition.update",
                confirmed: true,
                payloadHash: preview.review_hash,
                resolvedTargets: preview.target_client_ids,
                target: `network_adapter_definition:${target.id}`,
              }),
              privilegeMaterial: material,
            }),
            review_hash: preview.review_hash,
          },
        );
        finish(
          "Commands saved",
          response.definition,
          kind !== "routing_cost" && preview.target_client_ids.length > 0
            ? {
                adapterName: latest.name,
                adapterId: target.id,
                clientIds: preview.target_client_ids,
                outcomes: response.sync,
                savedAt: Date.now(),
              }
            : null,
        );
      },
      title: `Change the commands of ${latest.name}?`,
      tone: preview.affected_resources.length > 0 ? "warning" : "normal",
    });
  }

  function finish(
    title: string,
    saved: NetworkAdapterDefinitionRecord,
    rollout: AdapterRollout | null,
  ) {
    setDirty(false);
    if (!rollout) toast({ title });
    onSaved?.(saved, rollout);
    onClose();
  }

  return (
    <Sheet
      closeDisabled={busy}
      description={
        editsDetails && !editsCommands
          ? "Changes only the name and the description. Nothing is restarted."
          : ADAPTER_PURPOSES[kind].text
      }
      footer={
        <>
          <Button disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button busy={busy} onClick={() => void save()} variant="primary">
            {edit.mode === "create"
              ? "Create adapter"
              : edit.mode === "details"
                ? "Save"
                : "Review changes"}
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={close}
      open
      size="lg"
      title={
        edit.mode === "create"
          ? `New adapter: ${ADAPTER_PURPOSES[kind].label.toLowerCase()}`
          : edit.mode === "details"
            ? `Rename ${edit.adapter.name}`
            : `Commands of ${edit.adapter.name}`
      }
    >
      <form
        className="netForm"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          // The sheet may lie above another form, which must not be sent too.
          event.stopPropagation();
          void save();
        }}
        ref={form}
      >
        {editsDetails && (
          <>
            <Field error={tried && nameProblem} label="Name">
              <TextInput
                onChange={(event) => change(() => setName(event.target.value))}
                value={name}
              />
            </Field>
            <Field label="Description" optional>
              <TextInput
                onChange={(event) =>
                  change(() => setDescription(event.target.value))
                }
                value={description}
              />
            </Field>
          </>
        )}
        {editsCommands && (
          <>
            <p className="muted">
              Write one argument per line, the full path of the program first.
              No shell is involved, so quotes and spaces are taken as they are.
              {edit.mode === "create" &&
                " Replace these examples with your own commands."}
            </p>
            {COMMAND_FIELDS[kind].map((field) => (
              <CommandEditor
                commands={commands}
                field={field}
                key={field.id}
                onChange={(next) => change(() => setCommands(next))}
                problem={tried ? problems[field.id] : undefined}
              />
            ))}
            <Disclosure
              label="Words that vpsman fills in"
              summary={COMMAND_PLACEHOLDERS[kind].slice(0, 2).join(", ")}
            >
              <p className="muted">
                {COMMAND_PLACEHOLDERS[kind].map((word) => (
                  <code className="netWord" key={word}>
                    {word}
                  </code>
                ))}
              </p>
              {kind === "port_forward" && (
                <p className="muted">
                  Every command needs {"{rule_config_json}"}. It holds the whole
                  rule: its ports, targets, strategy and limits.{" "}
                  {"{forwarding_type}"} is port_mapping or upstream_pool.
                </p>
              )}
            </Disclosure>
            <Disclosure label="Technical details">
              <CodeBlock>{JSON.stringify(commands, null, 2)}</CodeBlock>
            </Disclosure>
          </>
        )}
        {unchanged && (
          <FormNotice title="The commands are the same as before">
            Nothing has to be saved or restarted.
          </FormNotice>
        )}
        {error && (
          <FormNotice title="Not saved" tone="bad">
            {error}
          </FormNotice>
        )}
        {/* Lets Enter in a text field save, like every other form. */}
        <button hidden type="submit" />
      </form>
    </Sheet>
  );
}

function CommandEditor({
  commands,
  field,
  onChange,
  problem,
}: {
  commands: AdapterCommands;
  field: CommandField;
  onChange: (commands: AdapterCommands) => void;
  problem: string | undefined;
}) {
  const command = commandOf(commands, field.id);
  const timeout = numberOf(command.max_timeout_secs, DEFAULT_TIMEOUT_SECS);
  const output = numberOf(command.max_output_bytes, DEFAULT_OUTPUT_BYTES);
  return (
    <div className="netCommand">
      <Field
        error={problem}
        hint={field.hint}
        label={field.label}
        optional={!field.required}
      >
        <NumberedTextarea
          onChange={(event) =>
            onChange(withCommandLines(commands, field, event.target.value))
          }
          placeholder={"/full/path/to/program\n--argument"}
          rows={Math.min(10, Math.max(3, argvOf(command).length))}
          spellCheck={false}
          value={argvOf(command).join("\n")}
        />
      </Field>
      {(field.required || hasCommand(commands, field.id)) && (
        <Disclosure
          label="Limits"
          summary={`${timeout} s, ${output.toLocaleString()} bytes of output`}
        >
          <div className="netPairFields">
            <Field label="Time limit">
              <TextInput
                max={120}
                min={1}
                onChange={(event) =>
                  onChange(
                    withCommandLimit(
                      commands,
                      field,
                      "max_timeout_secs",
                      Number(event.target.value),
                    ),
                  )
                }
                type="number"
                unit="s"
                value={timeout}
              />
            </Field>
            <Field label="Output kept">
              <TextInput
                max={65_536}
                min={1_024}
                onChange={(event) =>
                  onChange(
                    withCommandLimit(
                      commands,
                      field,
                      "max_output_bytes",
                      Number(event.target.value),
                    ),
                  )
                }
                step={1_024}
                type="number"
                unit="bytes"
                value={output}
              />
            </Field>
          </div>
        </Disclosure>
      )}
    </div>
  );
}
