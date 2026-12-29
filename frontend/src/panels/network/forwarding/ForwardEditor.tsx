import { Search } from "lucide-react";
import type { FormEvent } from "react";
import { VpsCombobox } from "../../../components/VpsCombobox";
import { useConsole } from "../../../console/ConsoleContext";
import { useServers } from "../../../console/navigation";
import { useDiscard } from "../../../hooks/useDiscard";
import { literalIpFamily, poolOptions } from "../../../portForwardPools";
import {
  capabilityText,
  FORWARD_MODES,
  protocolLabel,
} from "../../../portForwardStatus";
import type {
  PortForwardAddressFamily,
  PortForwardMutationResponse,
  PortForwardProtocol,
  PortForwardRuleRecord,
} from "../../../types";
import {
  Button,
  ChoiceCards,
  Field,
  Segmented,
  TextInput,
} from "../../../ui/controls";
import { Notice } from "../../../ui/display";
import { Sheet } from "../../../ui/overlays";
import { Disclosure } from "../../../ui/page";
import { AdapterSelect } from "../adapters/AdapterSelect";
import { saveLabel } from "../editor/TunnelReview";
import { FormNotice } from "../FormNotice";
import { plural } from "../networkText";
import { useNetworkAccess } from "../useNetworkAccess";
import {
  destinationOf,
  toDestination,
  toPolicy,
  toTarget,
  usesPool,
  type ForwardDestination,
  type ForwardDraft,
} from "./forwardDraft";
import { ForwardReview } from "./ForwardReview";
import { PoolFields } from "./PoolFields";
import {
  forwardFieldId,
  useForwardEditor,
  type ForwardEditorState,
} from "./useForwardEditor";

const DESTINATIONS: ReadonlyArray<{
  description: string;
  label: string;
  value: ForwardDestination;
}> = [
  {
    description: `Port mapping with ${FORWARD_MODES.dnat.hint}`,
    label: "One address",
    value: "address",
  },
  {
    description: "Upstream pool: spreads connections over a list",
    label: "Several addresses",
    value: "addresses",
  },
  {
    description: `${FORWARD_MODES.redirect.hint}: another port, same server`,
    label: FORWARD_MODES.redirect.label,
    value: "local",
  },
  {
    description: "Your commands do the forwarding",
    label: FORWARD_MODES.custom_adapter.label,
    value: "script",
  },
];

/** Creates or changes a forwarding rule, in the order people think about it. */
export function ForwardEditor({
  editing = null,
  initial,
  onClose,
  onSaved,
}: {
  /** The rule to change, as it was when the editor opened. */
  editing?: PortForwardRuleRecord | null;
  initial: ForwardDraft;
  onClose: () => void;
  onSaved: (response: PortForwardMutationResponse) => void;
}) {
  const { writeReason } = useNetworkAccess();
  const editor = useForwardEditor({ editing, initial, onSaved });
  const { change, draft, problemAt, refusal } = editor;
  const discard = useDiscard({
    dirty: editor.dirty,
    title: editing
      ? `Discard the changes to ${editing.name}?`
      : "Discard this rule?",
    unsaved: editing
      ? `Your changes to ${editing.name} have not been saved.`
      : "The new forwarding rule has not been saved.",
  });
  const isOn = editing?.enabled ?? false;

  function close() {
    if (!editor.saving) void discard(onClose);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!writeReason && !editor.unchanged(isOn || !editing)) {
      editor.startSave(isOn || !editing);
    }
  }

  const button = (enabled: boolean, primary: boolean) => (
    <Button
      busy={editor.saving && !editor.review}
      disabledReason={
        writeReason ??
        editor.waitReason ??
        (editor.unchanged(enabled) ? "Nothing has changed" : null)
      }
      onClick={() => editor.startSave(enabled)}
      variant={primary ? "primary" : "default"}
    >
      {saveLabel(editing !== null, isOn, enabled)}
    </Button>
  );

  return (
    <>
      <Sheet
        closeDisabled={editor.saving}
        footer={
          <>
            {editor.problemCount > 0 && (
              <span className="netFootNote">
                {plural(editor.problemCount, "field")}{" "}
                {editor.problemCount === 1 ? "needs" : "need"} a look
              </span>
            )}
            <Button onClick={close}>Cancel</Button>
            {button(false, false)}
            {button(true, true)}
          </>
        }
        keepOnOutsideClick
        onClose={close}
        open
        size="lg"
        title={editing ? `Edit ${editing.name}` : "New forwarding rule"}
      >
        <form className="netForm" noValidate onSubmit={submit}>
          <ServerField editor={editor} />
          <div className="netPorts">
            <div className="field">
              <span className="fieldLabel">Protocol</span>
              <Segmented<PortForwardProtocol>
                label="Protocol"
                onChange={(protocol) => change({ protocol })}
                options={(["tcp", "udp", "both"] as const).map((protocol) => ({
                  label: protocol === "both" ? "Both" : protocolLabel(protocol),
                  value: protocol,
                }))}
                value={draft.protocol}
              />
            </div>
            <Field
              error={problemAt("incoming")}
              hint="Several ports or ranges: separate them with commas"
              label="Incoming port"
            >
              <TextInput
                autoComplete="off"
                id={forwardFieldId("incoming")}
                onChange={(event) => change({ incoming: event.target.value })}
                placeholder="80, 443, 8000-8010"
                spellCheck={false}
                value={draft.incoming}
              />
            </Field>
          </div>
          <div className="field netChoices">
            <span className="fieldLabel">Goes to</span>
            <ChoiceCards<ForwardDestination>
              label="Goes to"
              onChange={(destination) =>
                change(toDestination(draft, destination))
              }
              options={DESTINATIONS}
              value={destinationOf(draft)}
            />
          </div>
          <TargetFields editor={editor} />
          <Field error={problemAt("name")} label="Name">
            <TextInput
              id={forwardFieldId("name")}
              maxLength={128}
              onChange={(event) => change({ name: event.target.value })}
              placeholder={draft.incoming ? undefined : "Follows the port"}
              value={draft.name}
            />
          </Field>
          {refusal && !refusal.field && !editor.review && (
            <FormNotice title="Not saved" tone="bad">
              {refusal.message}
            </FormNotice>
          )}
          {/* Lets Enter in a text field go on, like every other form. */}
          <button hidden type="submit" />
        </form>
      </Sheet>
      <ForwardReview editor={editor} />
    </>
  );
}

function ServerField({ editor }: { editor: ForwardEditorState }) {
  const { agents } = useConsole();
  const { byId, name } = useServers();
  const { change, draft, editing, problemAt } = editor;
  const problem = problemAt("clientId");
  const id = forwardFieldId("clientId");
  const capability = draft.clientId
    ? capabilityText(byId.get(draft.clientId)?.capabilities.port_forwarding)
    : null;
  if (editing) {
    return (
      <div className="field">
        <span className="fieldLabel">Server</span>
        <span>{name(editing.client_id)}</span>
      </div>
    );
  }
  return (
    <div className="field">
      <span className="fieldLabel">
        <label htmlFor={id}>Server</label>
      </span>
      <VpsCombobox
        agents={agents}
        ariaLabel="Server"
        inputId={id}
        onChange={(clientId) => change({ clientId })}
        value={draft.clientId}
      />
      {/* Only a hint: the rule may be saved before the server is ready. */}
      {capability?.tone === "warn" && draft.mode !== "custom_adapter" && (
        <span className="fieldHint">
          {capability.label}. The rule waits until the server can do it.
        </span>
      )}
      {problem && (
        <span className="fieldError" role="alert">
          {problem}
        </span>
      )}
    </div>
  );
}

function TargetFields({ editor }: { editor: ForwardEditorState }) {
  const { change, draft, problemAt, setChoosing } = editor;
  const options = poolOptions(draft.mode, draft.protocol);
  return (
    <>
      {draft.mode === "custom_adapter" && (
        <>
          <AdapterSelect
            emptyLabel="Choose a script"
            error={problemAt("adapterDefinitionId")}
            id={forwardFieldId("adapterDefinitionId")}
            kind="port_forward"
            label="Script"
            onChange={(adapterDefinitionId) => change({ adapterDefinitionId })}
            value={draft.adapterDefinitionId}
          />
          <div className="field netNarrow">
            <span className="fieldLabel">Sends to</span>
            <Segmented<ForwardDraft["mappingPolicy"]>
              label="Sends to"
              onChange={(policy) => change(toPolicy(draft, policy))}
              options={[
                { label: "One address", value: "mapped" },
                { label: "Several addresses", value: "pool" },
              ]}
              value={draft.mappingPolicy}
            />
          </div>
        </>
      )}
      {usesPool(draft) && options ? (
        <PoolFields
          draft={draft.pool}
          onChange={(pool) => change({ pool })}
          onChoosing={setChoosing}
          options={options}
          problem={problemAt("pool")}
          protocol={draft.protocol}
        />
      ) : draft.mode === "redirect" ? (
        <LocalFields editor={editor} />
      ) : (
        <AddressFields editor={editor} />
      )}
      {draft.mode === "dnat" && <RepliesField editor={editor} />}
    </>
  );
}

function PortField({
  editor,
  label,
}: {
  editor: ForwardEditorState;
  label: string;
}) {
  const { change, draft, problemAt } = editor;
  const several = draft.incoming.includes(",");
  return (
    <Field
      error={problemAt("target")}
      hint={
        several ? "One port for all, or one entry for each above" : undefined
      }
      label={label}
    >
      <TextInput
        autoComplete="off"
        id={forwardFieldId("target")}
        onChange={(event) => change({ target: event.target.value })}
        placeholder="8443"
        spellCheck={false}
        value={draft.target}
      />
    </Field>
  );
}

const FAMILY_OPTIONS: ReadonlyArray<{
  label: string;
  value: PortForwardAddressFamily;
}> = [
  { label: "IPv4", value: "ipv4" },
  { label: "IPv6", value: "ipv6" },
  { label: "Both", value: "both" },
];

function LocalFields({ editor }: { editor: ForwardEditorState }) {
  const { change, draft } = editor;
  return (
    <>
      <div className="netPorts">
        <div className="field">
          <span className="fieldLabel">For</span>
          <Segmented<PortForwardAddressFamily>
            label="Kind of address"
            onChange={(addressFamily) => change({ addressFamily })}
            options={FAMILY_OPTIONS}
            value={draft.addressFamily}
          />
        </div>
        <PortField editor={editor} label="Port on this server" />
      </div>
      <p className="muted">
        A service that listens only on 127.0.0.1 or ::1 may not get the
        traffic. Use your own script for that.
      </p>
    </>
  );
}

function AddressFields({ editor }: { editor: ForwardEditorState }) {
  const { change, draft, lookup, problemAt } = editor;
  const isName =
    Boolean(draft.targetInput.trim()) && !literalIpFamily(draft.targetInput);
  return (
    <>
      <div className="netTargetFields">
        <Field
          error={problemAt("targetInput")}
          hint={
            isName && draft.targetIp && !lookup.candidates
              ? `Uses ${draft.targetIp}`
              : undefined
          }
          label="Address or name"
          optional={draft.mode === "custom_adapter"}
        >
          <TextInput
            autoComplete="off"
            id={forwardFieldId("targetInput")}
            onChange={(event) => change(toTarget(event.target.value))}
            placeholder={
              draft.mode === "custom_adapter"
                ? "127.0.0.1, or empty if the script decides"
                : "10.0.0.5 or app.internal"
            }
            spellCheck={false}
            value={draft.targetInput}
          />
        </Field>
        {isName && (
          <Button
            busy={lookup.busy}
            className="netBesideField"
            icon={Search}
            onClick={lookup.start}
          >
            {draft.targetIp ? "Look up again" : "Look up"}
          </Button>
        )}
        <PortField editor={editor} label="Port there" />
      </div>
      {lookup.error && (
        <Notice title={`${draft.targetInput.trim()} was not found`} tone="bad">
          {lookup.error}
        </Notice>
      )}
      {lookup.candidates && (
        <fieldset className="netLookup">
          <legend>Which address?</legend>
          {lookup.candidates.length === 0 && (
            <p className="muted">The name has no address.</p>
          )}
          {lookup.candidates.map((candidate) => (
            <label className="check" key={candidate.address}>
              <input
                checked={draft.targetIp === candidate.address}
                name="forward-target"
                onChange={() => change({ targetIp: candidate.address })}
                type="radio"
              />
              <span>{candidate.address}</span>
            </label>
          ))}
        </fieldset>
      )}
    </>
  );
}

function RepliesField({ editor }: { editor: ForwardEditorState }) {
  const { change, draft } = editor;
  return (
    <Disclosure
      label="Replies"
      summary={
        draft.masquerade ? "come back through this server" : "keep the client's address"
      }
    >
      <ChoiceCards<"masquerade" | "preserve">
        label="Replies"
        onChange={(value) => change({ masquerade: value === "masquerade" })}
        options={[
          {
            description:
              "Always works. The target sees this server instead of the client (masquerade).",
            label: "Come back through this server",
            value: "masquerade",
          },
          {
            description:
              "The target sees who connects. It must send its replies through this server.",
            label: "Keep the client's address",
            value: "preserve",
          },
        ]}
        value={draft.masquerade ? "masquerade" : "preserve"}
      />
    </Disclosure>
  );
}
