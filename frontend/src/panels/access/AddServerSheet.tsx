import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ApiResponseError } from "../../api";
import { TagInput } from "../../components/TagInput";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation } from "../../console/navigation";
import { useDiscard } from "../../hooks/useDiscard";
import { NEW_SERVER_TAG_LIMITS, tagListError } from "../../tagNames";
import { Button, Checkbox, Field, TextInput } from "../../ui/controls";
import { Empty, Notice } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { Disclosure } from "../../ui/page";
import { showFirstMistake } from "../../ui/firstMistake";
import { ConnectionSettingsSheet } from "./ConnectionSettingsSheet";
import { connectionProblems, savedConnection } from "./connection";
import { InstallState, InstallStep } from "./InstallStep";
import {
  createServerKeyPair,
  isRegisteredWithKey,
  signServerIdentity,
  type ServerIdentity,
  type ServerKeyPair,
} from "./keyActions";
import {
  followUpProblems,
  isKeyHex,
  rejectedServerField,
  serverIdProblem,
  serverKeyErrorText,
} from "./serverKeys";
import { useInstallCommand, type InstallTarget } from "./useInstallCommand";
import { useLateFocus } from "./useLateFocus";

type Draft = {
  displayName: string;
  ownKey: boolean;
  publicKeyHex: string;
  /** Null until it is changed: the next free ID is used. */
  serverId: string | null;
  tags: string[];
};

type DraftProblems = Partial<
  Record<"displayName" | "publicKeyHex" | "serverId" | "tags", string>
>;

const EMPTY_DRAFT: Draft = {
  displayName: "",
  ownKey: false,
  publicKeyHex: "",
  serverId: null,
  tags: [],
};

/** Registers a server, then hands out the command that installs its agent. */
export function AddServerSheet({
  onClose,
  open,
}: {
  onClose: () => void;
  open: boolean;
}) {
  const { permissions } = useConsole();
  // Everything typed or created here, above all the private key, is gone
  // once the sheet is closed.
  if (!open) return null;
  return permissions.admin ? (
    <AddServer onClose={onClose} />
  ) : (
    <Sheet onClose={onClose} open title="Add server">
      <Empty title="Only admins can add servers">
        Ask an admin to add it, or to give your account the admin role.
      </Empty>
    </Sheet>
  );
}

function AddServer({ onClose }: { onClose: () => void }) {
  const { dashboard, privilege } = useConsole();
  const { openServer } = useNavigation();
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  /** Kept after a failed attempt, together with the ID it was sent for. */
  const keyPairRef = useRef<ServerKeyPair | null>(null);
  const sentIdRef = useRef<string | null>(null);
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [problems, setProblems] = useState<DraftProblems>({});
  /** Counts the problems in the folded part; each one opens it again. */
  const [foldedProblems, setFoldedProblems] = useState(0);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState<InstallTarget | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const install = useInstallCommand(target);
  /** The first problem, or the first field of an empty form. */
  const focusForm = useLateFocus(!busy, () => {
    if (!showFirstMistake(formRef.current)) {
      formRef.current?.querySelector<HTMLElement>("input")?.focus();
    }
  });

  const { loadServerKeyReport } = dashboard;
  useEffect(() => {
    void loadServerKeyReport();
  }, [loadServerKeyReport]);

  const suggestedId = dashboard.keyLifecycleReport?.suggested_client_id ?? "";
  const serverId = draft.serverId ?? suggestedId;
  /** Nobody has to enter an ID that is still being looked up. */
  const lookingUpId =
    draft.serverId === null &&
    suggestedId === "" &&
    dashboard.keyLifecycleReportLoading;
  const connectionMissing =
    Object.keys(
      connectionProblems(
        savedConnection(dashboard.operator?.preferences ?? null),
      ),
    ).length > 0;
  const changed =
    draft.displayName.trim() !== "" ||
    draft.tags.length > 0 ||
    draft.serverId !== null ||
    draft.publicKeyHex.trim() !== "";
  const discard = useDiscard({
    detail: "It has not been added yet.",
    dirty: changed && target === null,
    // It lies over every page and stays open when another one is shown.
    stays: () => true,
    title: "Discard this server?",
    unsaved: "The new server has not been added yet.",
  });

  function edit(change: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...change }));
    setProblems((current) => {
      const next = { ...current };
      for (const key of Object.keys(change)) {
        delete next[key as keyof DraftProblems];
      }
      return next;
    });
    setFailure(null);
  }

  function showProblems(next: DraftProblems) {
    setProblems(next);
    if (next.serverId || next.publicKeyHex) {
      setFoldedProblems((count) => count + 1);
    }
    focusForm();
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    if (busy || lookingUpId) return;
    setFailure(null);
    const displayName = draft.displayName.trim() || null;
    const clientId = serverId.trim();
    const found: DraftProblems = {};
    if (displayName !== null && displayName.length > 160) {
      found.displayName = "Use at most 160 characters.";
    }
    const tagProblem = tagListError(draft.tags, NEW_SERVER_TAG_LIMITS);
    if (tagProblem) found.tags = tagProblem;
    const idProblem = serverIdProblem(clientId);
    if (idProblem) found.serverId = idProblem;
    if (draft.ownKey && !isKeyHex(draft.publicKeyHex)) {
      found.publicKeyHex =
        "This is not a public key. It has 64 characters, 0-9 and a-f.";
    }
    if (Object.keys(found).length > 0) {
      showProblems(found);
      return;
    }
    const material = await privilege.ensure(
      `to add ${displayName ?? clientId}`,
    );
    if (!material) return;
    setBusy(true);
    try {
      // The same key is sent again after a failure, so that a registration
      // whose answer got lost can be recognized and finished.
      if (!draft.ownKey) keyPairRef.current ??= await createServerKeyPair();
      const keyPair = draft.ownKey ? null : keyPairRef.current;
      const identity: ServerIdentity = {
        clientId,
        displayName,
        publicKeyHex: (keyPair?.publicKeyHex ?? draft.publicKeyHex)
          .trim()
          .toLowerCase(),
        replaceExistingKey: false,
        tags: draft.tags,
      };
      const request = await signServerIdentity(identity, material);
      const repeated = sentIdRef.current === clientId;
      sentIdRef.current = clientId;
      const outcomes = await dashboard
        .upsertAgentIdentity(request)
        .then((response) => response.post_commit)
        .catch(async (reason: unknown) => {
          const taken =
            reason instanceof ApiResponseError &&
            reason.code === "client_id_already_registered";
          const mine =
            taken &&
            repeated &&
            (await isRegisteredWithKey(
              dashboard.apiToken,
              clientId,
              identity.publicKeyHex,
            ));
          if (!mine) throw reason;
          return [];
        });
      keyPairRef.current = null;
      sentIdRef.current = null;
      setTarget({
        clientId,
        name: displayName ?? clientId,
        previousProcess: null,
        privateKeyHex: keyPair?.privateKeyHex ?? null,
        problems: followUpProblems(outcomes),
        replacesKey: false,
      });
    } catch (reason) {
      await showRejection(reason);
    } finally {
      setBusy(false);
    }
  }

  async function showRejection(reason: unknown) {
    const field = rejectedServerField(reason);
    if (field === "serverId") {
      await loadServerKeyReport();
      if (draft.serverId === null) {
        setFailure(
          "The suggested ID was taken in the meantime. Add the server again to use the next free one.",
        );
        return;
      }
    }
    if (field === "publicKeyHex" && !draft.ownKey) {
      keyPairRef.current = null;
      setFailure("The key could not be used. Try again to get a new one.");
      return;
    }
    if (field) showProblems({ [field]: serverKeyErrorText(reason) });
    else setFailure(serverKeyErrorText(reason));
  }

  async function close() {
    if (target) {
      if (await install.confirmLeave()) onClose();
    } else await discard(onClose);
  }

  async function addAnother() {
    if (!(await install.confirmLeave())) return;
    setTarget(null);
    setProblems({});
    // Servers are usually added in batches: the tags stay, as do the install
    // mode and the connection settings.
    setDraft({ ...EMPTY_DRAFT, tags: draft.tags });
    focusForm();
  }

  async function openAddedServer(clientId: string) {
    if (!(await install.confirmLeave())) return;
    onClose();
    openServer(clientId);
  }

  return (
    <>
      <Sheet
        closeDisabled={busy}
        description={
          target && (
            <>
              Added with server ID {target.clientId}.{" "}
              <InstallState install={install} />
            </>
          )
        }
        footer={
          target ? (
            <>
              <Button data-align="start" onClick={() => void addAnother()}>
                Add another
              </Button>
              <Button
                onClick={() => void openAddedServer(target.clientId)}
                variant={install.connected ? "primary" : "default"}
              >
                Open server
              </Button>
              <Button onClick={() => void close()}>Close</Button>
            </>
          ) : (
            <>
              <Button disabled={busy} onClick={() => void close()}>
                Cancel
              </Button>
              <Button
                busy={busy || lookingUpId}
                form={formId}
                type="submit"
                variant="primary"
              >
                Add server
              </Button>
            </>
          )
        }
        keepOnOutsideClick
        onClose={() => void close()}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          formRef.current?.querySelector<HTMLElement>("input")?.focus();
        }}
        open
        title={target ? `Install ${target.name}` : "Add server"}
      >
        {target ? (
          <InstallStep install={install} target={target} />
        ) : (
          <form
            className="stack"
            id={formId}
            noValidate
            onSubmit={(event) => void add(event)}
            ref={formRef}
          >
            {failure && (
              <Notice title="The server was not added" tone="bad">
                {failure}
              </Notice>
            )}
            <Field
              error={problems.displayName}
              hint={
                serverIdProblem(serverId) === null
                  ? `Leave it empty to use ${serverId}.`
                  : lookingUpId
                    ? "Leave it empty to use the next free ID."
                    : undefined
              }
              label="Name"
              optional
            >
              <TextInput
                autoComplete="off"
                disabled={busy}
                name="display_name"
                onChange={(event) => edit({ displayName: event.target.value })}
                value={draft.displayName}
              />
            </Field>
            <Field error={problems.tags} label="Tags" optional>
              <TagInput
                disabled={busy}
                limits={NEW_SERVER_TAG_LIMITS}
                onChange={(tags) => edit({ tags })}
                value={draft.tags}
              />
            </Field>
            {connectionMissing && !draft.ownKey && (
              <Notice
                action={
                  <Button onClick={() => setSettingsOpen(true)} size="sm">
                    Enter them now
                  </Button>
                }
                title="Connection settings are missing"
                tone="info"
              >
                The install command needs the gateway's public key and address.
                You enter them once.
              </Notice>
            )}
            <Disclosure
              daily="server.identity"
              label="Server ID and key"
              needed={foldedProblems}
              summary={[
                serverId || null,
                draft.ownKey ? "your own key" : "key created automatically",
              ]
                .filter(Boolean)
                .join(", ")}
            >
              <div className="stack">
                <Field
                  // An ID that was suggested later is nobody's mistake.
                  error={
                    draft.serverId === null && suggestedId
                      ? undefined
                      : problems.serverId
                  }
                  hint="Permanent. It is never given to another server."
                  label="Server ID"
                >
                  <TextInput
                    autoComplete="off"
                    code
                    disabled={busy}
                    name="client_id"
                    onChange={(event) => edit({ serverId: event.target.value })}
                    value={serverId}
                  />
                </Field>
                <Checkbox
                  checked={draft.ownKey}
                  disabled={busy}
                  label="Use my own public key"
                  onChange={(ownKey) => edit({ ownKey })}
                />
                {draft.ownKey && (
                  <Field error={problems.publicKeyHex} label="Public key">
                    <TextInput
                      autoComplete="off"
                      code
                      disabled={busy}
                      name="client_public_key_hex"
                      onChange={(event) =>
                        edit({ publicKeyHex: event.target.value })
                      }
                      value={draft.publicKeyHex}
                    />
                  </Field>
                )}
              </div>
            </Disclosure>
          </form>
        )}
      </Sheet>
      <ConnectionSettingsSheet
        onClose={() => setSettingsOpen(false)}
        open={settingsOpen}
      />
    </>
  );
}
