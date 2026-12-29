import { useId, useState, type FormEvent } from "react";
import { useConfirm } from "../../console/confirm";
import { useConsole } from "../../console/ConsoleContext";
import { useUnsavedGuard } from "../../console/navigation";
import { errorText } from "../../errorText";
import type { HistoryRetentionPolicyRecord } from "../../types";
import { Button, Checkbox, Field, TextInput } from "../../ui/controls";
import { Notice, Time, toast } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { Disclosure } from "../../ui/page";
import { hasPermission } from "../access/permissions";
import { CLEANUP_OFF } from "./CleanupDialog";
import {
  keptFor,
  policyRequest,
  retentionDraft,
  retentionProblems,
  sameDraft,
  type HistoryKind,
  type RetentionDraft,
  type RetentionProblems,
} from "./historyKinds";

/** How long one kind of history is kept, and what else is set for it. */
export function RetentionSheet({
  kind,
  onCleanUp,
  onClose,
  onExport,
  policy,
}: {
  kind: HistoryKind;
  onCleanUp: () => void;
  onClose: () => void;
  onExport: () => void;
  policy: HistoryRetentionPolicyRecord;
}) {
  const { dashboard } = useConsole();
  const confirm = useConfirm();
  const formId = useId();
  const [original] = useState(policy);
  const [draft, setDraft] = useState(() => retentionDraft(original));
  const saved = retentionDraft(original);
  const [problems, setProblems] = useState<RetentionProblems>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const changed = !sameDraft(draft, saved);
  const mayChange = canChangeRetention(dashboard.operator, kind);
  const disabled = busy || !mayChange;
  useUnsavedGuard(changed);

  const set = (change: Partial<RetentionDraft>) => {
    setDraft({ ...draft, ...change });
    setProblems({});
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (disabled || !changed) return;
    const found = retentionProblems(draft, kind);
    setProblems(found);
    setFailure(null);
    if (Object.keys(found).length > 0) return;
    const request = policyRequest(original, draft);
    const save = () => dashboard.upsertHistoryRetentionPolicy(request);
    const days = Number(draft.days);
    const shorter = days < policy.retention_days;
    if (shorter && kind.removal === "automatic") {
      // Saving is what deletes here, so it is confirmed like a deletion.
      const kept = keptFor(days);
      if (
        !(await confirm({
          confirmLabel: `Keep ${kept} only`,
          detail: `Everything older is deleted within minutes and cannot be restored. Until now it was kept for ${keptFor(policy.retention_days)}.`,
          run: save,
          title: `Keep ${kind.phrase} for ${kept} only?`,
          tone: "danger",
        }))
      ) {
        return;
      }
    } else {
      setBusy(true);
      try {
        await save();
      } catch (reason) {
        setFailure(errorText(reason));
        setBusy(false);
        return;
      }
    }
    toast({
      action:
        shorter && draft.enabled && kind.removal === "manual"
          ? { label: "Clean up now…", onClick: onCleanUp }
          : undefined,
      title: draft.enabled
        ? `${kind.label}: kept for ${keptFor(days)}`
        : `Cleanup turned off for ${kind.phrase}`,
    });
    onClose();
  }

  async function close() {
    if (
      !changed ||
      (await confirm({
        cancelLabel: "Keep editing",
        confirmLabel: "Discard changes",
        run: () => undefined,
        title: `Discard your changes to ${kind.phrase}?`,
        tone: "warning",
      }))
    ) {
      onClose();
    }
  }

  return (
    <Sheet
      actions={
        <Button
          onClick={onExport}
          disabledReason={exportRefusal(dashboard.operator, kind, policy)}
        >
          Export…
        </Button>
      }
      closeDisabled={busy}
      description={kind.contains}
      footer={
        <>
          {kind.removal === "manual" && (
            <Button
              data-align="start"
              disabledReason={
                cleanupRefusal(dashboard.operator, kind, policy) ??
                (changed &&
                  "Save your changes first. The cleanup uses the saved settings.")
              }
              onClick={onCleanUp}
            >
              Clean up now…
            </Button>
          )}
          <Button disabled={busy} onClick={() => void close()}>
            {mayChange ? "Cancel" : "Close"}
          </Button>
          {mayChange && (
            <Button
              busy={busy}
              disabledReason={!changed && "Nothing has been changed."}
              form={formId}
              type="submit"
              variant="primary"
            >
              Save changes
            </Button>
          )}
        </>
      }
      keepOnOutsideClick={changed}
      onClose={() => void close()}
      open
      title={kind.label}
    >
      <form
        className="stack"
        id={formId}
        noValidate
        onSubmit={(event) => void submit(event)}
      >
        {!mayChange && (
          <Notice>
            Your account cannot change this. It needs the permission “Retention
            and cleanup” and the right to change this area.
          </Notice>
        )}
        {failure && (
          <Notice title="The changes were not saved" tone="bad">
            {failure}
          </Notice>
        )}
        {!policy.enabled && <Notice tone="warn">{CLEANUP_OFF}</Notice>}
        <Field
          error={problems.days}
          hint={
            kind.removal === "manual"
              ? "Older entries are deleted when you clean up, not before."
              : kind.minimumDays > 1
                ? `Older entries are deleted automatically. At least ${kind.minimumDays} days, so that a full billing month can be added up.`
                : "Older entries are deleted automatically."
          }
          label="Keep for"
        >
          <TextInput
            disabled={disabled}
            inputMode="numeric"
            onChange={(event) => set({ days: event.target.value })}
            unit="days"
            value={draft.days}
          />
        </Field>
        {kind.older && <p className="fieldHint">{kind.older}</p>}
        <Disclosure
          label="Advanced"
          needed={problems.limit || problems.note || !policy.enabled}
          summary={advancedSummary(draft, kind)}
        >
          <div className="stack">
            {kind.removal === "manual" && (
              <Checkbox
                label="Allow manual cleanup"
                disabled={disabled}
                checked={draft.enabled}
                onChange={(enabled) => set({ enabled })}
                hint="Turning this off preserves the records until cleanup is enabled again."
              />
            )}
            <Field
              error={problems.limit}
              hint={
                kind.removal === "manual"
                  ? "One cleanup deletes at most this many, the oldest first."
                  : "The control plane deletes at most this many in one step."
              }
              label="Entries at once"
            >
              <TextInput
                disabled={disabled}
                inputMode="numeric"
                onChange={(event) => set({ limit: event.target.value })}
                value={draft.limit}
              />
            </Field>
            {kind.domain === "job_outputs" && (
              <Checkbox
                checked={draft.metadataOnly}
                disabled={disabled}
                hint="A cleanup then deletes only the entries. Nothing refers to the files any more."
                label="Keep the stored files"
                onChange={(metadataOnly) => set({ metadataOnly })}
              />
            )}
            <Checkbox
              checked={draft.exportAllowed}
              disabled={disabled}
              label="Allow export"
              onChange={(exportAllowed) => set({ exportAllowed })}
            />
            <Field
              label="Policy note"
              optional
              error={problems.note}
              hint="Explain exceptions or who needs this history."
            >
              <TextInput
                value={draft.note}
                disabled={disabled}
                onChange={(event) => set({ note: event.target.value })}
              />
            </Field>
          </div>
        </Disclosure>
        {!policy.built_in_default && (
          <p className="fieldHint">
            Last changed <Time value={policy.updated_at} />
            {policy.notes && ` · ${policy.notes}`}
          </p>
        )}
      </form>
    </Sheet>
  );
}

function advancedSummary(draft: RetentionDraft, kind: HistoryKind): string {
  const limit = Number(draft.limit);
  return [
    `${Number.isFinite(limit) ? limit.toLocaleString("en") : draft.limit} entries at once`,
    kind.domain === "job_outputs" && draft.metadataOnly
      ? "stored files are kept"
      : null,
    draft.exportAllowed ? "export allowed" : "export not allowed",
    !draft.enabled && "cleanup off",
  ]
    .filter(Boolean)
    .join(", ");
}

type Account = { role: string; scopes: string[] } | null;

/** The control plane asks for both permissions, and for more than a viewer. */
function canChangeRetention(account: Account, kind: HistoryKind): boolean {
  return (
    account !== null &&
    account.role !== "viewer" &&
    hasPermission(account.scopes, "history:write") &&
    hasPermission(account.scopes, kind.changeScope)
  );
}

export function cleanupRefusal(
  account: Account,
  kind: HistoryKind,
  policy: HistoryRetentionPolicyRecord,
): string | null {
  if (!canChangeRetention(account, kind)) {
    return "Your account does not have the permission to clean this up.";
  }
  return policy.enabled ? null : CLEANUP_OFF;
}

export function exportRefusal(
  account: Account,
  kind: Pick<HistoryKind, "readScope">,
  policy: HistoryRetentionPolicyRecord | undefined,
): string | null {
  if (!account || !hasPermission(account.scopes, kind.readScope)) {
    return "Your account cannot read this.";
  }
  return policy && !policy.export_enabled
    ? "Export is not allowed. It can be allowed under Advanced."
    : null;
}
