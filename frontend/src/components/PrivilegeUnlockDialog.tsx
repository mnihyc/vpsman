import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { errorText } from "../errorText";
import { onReturn } from "../historyEntryState";
import {
  EMPTY_UNLOCK_DRAFT,
  readSalt,
  savedUnlockProblem,
  unlockProblems,
  type UnlockDraft,
  type UnlockField,
  type UnlockMethod,
} from "../panels/access/unlockInput";
import type { EnteredPrivilegeMaterial, PrivilegeMaterial } from "../privilege";
import { Button, Checkbox, Field, TextInput } from "../ui/controls";
import { Notice, toast } from "../ui/display";
import { Dialog } from "../ui/overlays";
import {
  clearPrivilegeVault,
  hasPrivilegeVault,
  loadPrivilegeVault,
  MIN_VAULT_PASSPHRASE_LENGTH,
  savePrivilegeVault,
} from "../vault";
import { ConfirmationPrompt } from "./ConfirmationPrompt";
import "../ui/pages/access.css";

type UnlockDialogProps = {
  /** Why an earlier unlock could not be restored. */
  error: string | null;
  onClose: () => void;
  /** Verifies the entered material with the gateway; null locks again. */
  onPrivilegeMaterialChange: (
    material: PrivilegeMaterial | null,
  ) => Promise<void>;
  /** Completes "Needed ...", e.g. "to restart 3 agents". */
  reason: string | null;
};

const ANY_REASON = "to run jobs and to change servers, keys or the team";

/** Unlocks sensitive actions in this browser, over whatever page is open. */
export function PrivilegeUnlockDialog({
  open,
  ...props
}: UnlockDialogProps & { open: boolean }) {
  // The form exists only while it is shown, so typed secrets never outlive it.
  return open ? <UnlockForm {...props} /> : null;
}

function UnlockForm({
  error,
  onClose,
  onPrivilegeMaterialChange,
  reason,
}: UnlockDialogProps) {
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const abandonedRef = useRef(false);
  const [saved, setSaved] = useState(hasPrivilegeVault);
  const [method, setMethod] = useState<UnlockMethod>(
    saved ? "passphrase" : "password",
  );
  const [draft, setDraft] = useState(EMPTY_UNLOCK_DRAFT);
  const [problems, setProblems] = useState<
    Partial<Record<UnlockField, string>>
  >({});
  const [failure, setFailure] = useState<{
    text: string;
    title?: string;
  } | null>(null);
  const [step, setStep] = useState<"checking" | "idle" | "saving">("idle");
  const [removal, setRemoval] = useState<{ error: string | null } | null>(null);
  const busy = step !== "idle";

  useEffect(() => {
    abandonedRef.current = false;
    return () => {
      abandonedRef.current = true;
    };
  }, []);
  // Back leaves what it was asked for.
  useEffect(() => onReturn(onClose), [onClose]);

  function edit(change: Partial<UnlockDraft>) {
    setDraft((current) => ({ ...current, ...change }));
    setProblems({});
    setFailure(null);
  }

  function focusField(name?: UnlockField) {
    const field = formRef.current?.querySelector<HTMLInputElement>(
      name ? `input[name="${name}"]` : "input",
    );
    field?.focus();
    field?.select();
  }

  function switchTo(next: UnlockMethod) {
    setMethod(next);
    setDraft(EMPTY_UNLOCK_DRAFT);
    setProblems({});
    setFailure(null);
    // The other fields exist after this render.
    window.requestAnimationFrame(() => focusField());
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const missing = unlockProblems(method, draft);
    setFailure(null);
    setProblems(Object.fromEntries(missing));
    if (missing.length > 0) {
      focusField(missing[0][0]);
      return;
    }
    setStep("checking");
    let opened: EnteredPrivilegeMaterial;
    if (method === "passphrase") {
      try {
        opened = await loadPrivilegeVault(draft.passphrase);
      } catch (reasonNotOpened) {
        fail(savedUnlockProblem(reasonNotOpened));
        return;
      }
    } else {
      opened = {
        superPassword: draft.superPassword,
        superSaltHex: readSalt(draft.salt) ?? "",
      };
    }
    try {
      await onPrivilegeMaterialChange(opened);
    } catch (reasonNotAccepted) {
      fail(
        errorText(reasonNotAccepted),
        method === "passphrase"
          ? "The passphrase is right, but the unlock was not accepted"
          : undefined,
      );
      return;
    }
    if (abandonedRef.current) {
      // Cancelled while the gateway was still checking: stay locked.
      await onPrivilegeMaterialChange(null);
      return;
    }
    if (method === "password" && draft.remember) {
      setStep("saving");
      try {
        await savePrivilegeVault(opened, draft.newPassphrase);
      } catch (reasonNotSaved) {
        await onPrivilegeMaterialChange(null);
        fail(
          errorText(reasonNotSaved),
          "This browser could not save the unlock, so it is locked again",
        );
        return;
      }
    }
    onClose();
  }

  function fail(text: string, title?: string) {
    if (abandonedRef.current) return;
    setStep("idle");
    setFailure({ text, title });
    focusField();
  }

  async function removeSavedUnlock() {
    try {
      clearPrivilegeVault();
      await onPrivilegeMaterialChange(null);
    } catch (reasonNotRemoved) {
      setRemoval({ error: errorText(reasonNotRemoved) });
      return;
    }
    setRemoval(null);
    setSaved(false);
    switchTo("password");
    toast({ title: "Saved unlock removed" });
  }

  const secret = { autoComplete: "off", readOnly: busy };
  return (
    <>
      <Dialog
        closeDisabled={step === "saving"}
        description={`Needed ${reason ?? ANY_REASON}. Stays unlocked on this browser until you lock it or sign out.`}
        footer={
          <>
            <Button disabled={step === "saving"} onClick={onClose}>
              Cancel
            </Button>
            <Button busy={busy} form={formId} type="submit" variant="primary">
              Unlock
            </Button>
          </>
        }
        keepOnOutsideClick
        onClose={onClose}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          focusField();
        }}
        open
        title="Unlock"
      >
        <form
          autoComplete="off"
          className="stack"
          id={formId}
          noValidate
          onSubmit={(event) => void submit(event)}
          ref={formRef}
        >
          {error && !failure && <Notice tone="warn">{error}</Notice>}
          {failure && (
            <Notice title={failure.title} tone="bad">
              {failure.text}
            </Notice>
          )}
          {method === "passphrase" ? (
            <>
              <Field error={problems.passphrase} label="Passphrase">
                <TextInput
                  {...secret}
                  name="passphrase"
                  onChange={(event) => edit({ passphrase: event.target.value })}
                  type="password"
                  value={draft.passphrase}
                />
              </Field>
              <div className="accLinks">
                <Button
                  disabled={busy}
                  onClick={() => switchTo("password")}
                  variant="link"
                >
                  Use the super password instead
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => setRemoval({ error: null })}
                  variant="link"
                >
                  Remove saved unlock
                </Button>
              </div>
            </>
          ) : (
            <>
              <Field error={problems.superPassword} label="Super password">
                <TextInput
                  {...secret}
                  name="superPassword"
                  onChange={(event) =>
                    edit({ superPassword: event.target.value })
                  }
                  type="password"
                  value={draft.superPassword}
                />
              </Field>
              <Field
                error={problems.salt}
                hint={
                  <>
                    Printed when the control plane first started, and kept there
                    in <code>config/secrets/operator-privilege.env</code>.
                  </>
                }
                label="Salt"
              >
                <TextInput
                  {...secret}
                  code
                  name="salt"
                  onChange={(event) => edit({ salt: event.target.value })}
                  value={draft.salt}
                />
              </Field>
              <Checkbox
                checked={draft.remember}
                disabled={busy}
                label="Remember on this browser with a passphrase"
                onChange={(remember) => edit({ newPassphrase: "", remember })}
              />
              {draft.remember && (
                <Field
                  error={problems.newPassphrase}
                  hint={
                    problems.newPassphrase
                      ? undefined
                      : `At least ${MIN_VAULT_PASSPHRASE_LENGTH} characters. Next time this passphrase is enough.`
                  }
                  label="New passphrase"
                >
                  <TextInput
                    {...secret}
                    name="newPassphrase"
                    onChange={(event) =>
                      edit({ newPassphrase: event.target.value })
                    }
                    type="password"
                    value={draft.newPassphrase}
                  />
                </Field>
              )}
              {saved && (
                <div className="accLinks">
                  <Button
                    disabled={busy}
                    onClick={() => switchTo("passphrase")}
                    variant="link"
                  >
                    Use the saved passphrase instead
                  </Button>
                </div>
              )}
            </>
          )}
        </form>
      </Dialog>
      <ConfirmationPrompt
        confirmLabel="Remove saved unlock"
        detail="Unlocking on this browser then needs the super password and salt again."
        error={removal?.error}
        onCancel={() => setRemoval(null)}
        onConfirm={() => void removeSavedUnlock()}
        open={removal !== null}
        title="Remove the saved unlock from this browser?"
        tone="danger"
      />
    </>
  );
}
