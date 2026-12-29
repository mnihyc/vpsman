import { useCallback, useEffect, useRef, useState } from "react";
import {
  cleanupPreviewRequest,
  cleanupRequest,
  summarizeCleanup,
  type CleanupChoice,
  type CleanupSummary,
} from "../../backups/cleanup";
import { useConfirm } from "../../console/confirm";
import { useConsole } from "../../console/ConsoleContext";
import { errorText } from "../../errorText";
import type { BackupPolicyPruneResponse } from "../../types";
import { Button, Checkbox, Field, Select } from "../../ui/controls";
import {
  CopyValue,
  Facts,
  LoadingRows,
  Notice,
  Status,
} from "../../ui/display";
import { LazyDetails } from "../../components/RequestDetails";
import { Sheet } from "../../ui/overlays";
import { Disclosure } from "../../ui/page";
import "../../ui/pages/backups.css";

const ALL = "";

/**
 * Removes backups that are older than their plan keeps them. What is shown
 * comes from the control plane, and what gets deleted is bound to it by hash.
 */
export function CleanupSheet({
  onClose,
  planId,
}: {
  onClose: () => void;
  /** Null starts with every plan. */
  planId: string | null;
}) {
  const { backupPolicies: plans, pruneBackupPolicies } =
    useConsole().dashboard;
  const confirm = useConfirm();
  const [choice, setChoice] = useState<CleanupChoice>({
    recordsOnly: false,
    scheduleId: planId,
  });
  const [preview, setPreview] = useState<BackupPolicyPruneResponse | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [removed, setRemoved] = useState<CleanupSummary | null>(null);
  const asked = useRef(0);
  const run = useRef(pruneBackupPolicies);
  run.current = pruneBackupPolicies;

  const check = useCallback(
    async (next: CleanupChoice): Promise<BackupPolicyPruneResponse | null> => {
      asked.current += 1;
      const current = asked.current;
      setChecking(true);
      setError(null);
      try {
        const answer = await run.current(cleanupPreviewRequest(next));
        if (asked.current !== current) return null;
        setPreview(answer);
        return answer;
      } catch (failure) {
        if (asked.current === current) {
          setPreview(null);
          setError(errorText(failure));
        }
        return null;
      } finally {
        if (asked.current === current) setChecking(false);
      }
    },
    [],
  );
  useEffect(() => {
    void check(choice);
  }, [check, choice]);
  useEffect(
    () => () => {
      asked.current += 1;
    },
    [],
  );

  const summary = preview && summarizeCleanup(preview);
  const matched = summary?.matched ?? 0;

  function change(next: Partial<CleanupChoice>) {
    setRemoved(null);
    setPreview(null);
    setChoice((current) => ({ ...current, ...next }));
  }

  /** The list may have grown since it was shown, so it is read once more. */
  async function askToRemove() {
    const fresh = await check(choice);
    if (!fresh) return;
    const { matched: count } = summarizeCleanup(fresh);
    if (count === 0) return;
    const what = backups(count);
    const done = await confirm({
      confirmLabel: choice.recordsOnly
        ? `Remove ${count} ${count === 1 ? "record" : "records"}`
        : `Delete ${what}`,
      detail: choice.recordsOnly
        ? `The records of ${what} are removed. The files stay in storage, but nothing here will point to them any more.`
        : `${what} and their files are deleted. They cannot be restored afterwards.`,
      run: async () => {
        setRemoved(
          summarizeCleanup(await run.current(cleanupRequest(choice, fresh))),
        );
      },
      title: choice.recordsOnly
        ? `Remove the records of ${what}?`
        : `Delete ${what}?`,
      tone: "danger",
    });
    if (done) void check(choice);
  }

  return (
    <Sheet
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          {matched > 0 && (
            <Button
              busy={checking}
              onClick={() => void askToRemove()}
              variant="danger"
            >
              {choice.recordsOnly ? "Remove records" : "Delete"}{" "}
              {choice.recordsOnly ? `(${matched})` : backups(matched)}
            </Button>
          )}
        </>
      }
      onClose={onClose}
      open
      size="lg"
      title="Clean up old backups"
    >
      <div className="autoSheet">
        <Field label="Plan">
          <Select
            onChange={(event) =>
              change({ scheduleId: event.target.value || null })
            }
            options={[
              { label: "All plans", value: ALL },
              ...plans.map((plan) => ({
                label: plan.name,
                value: plan.schedule_id,
              })),
            ]}
            value={choice.scheduleId ?? ALL}
          />
        </Field>
        {removed && <Removed summary={removed} />}
        {error ? (
          <Notice
            action={
              <Button onClick={() => void check(choice)} size="sm">
                Try again
              </Button>
            }
            title="Cannot tell what is old enough"
            tone="bad"
          >
            {error}
          </Notice>
        ) : summary ? (
          <Preview summary={summary} />
        ) : (
          <LoadingRows label="Looking for old backups" rows={3} />
        )}
        <Disclosure
          label="Files"
          summary={choice.recordsOnly ? "Stay in storage" : "Deleted as well"}
        >
          <Checkbox
            checked={choice.recordsOnly}
            hint="Only for files that something else takes care of"
            label="Keep the files, remove only the records"
            onChange={(recordsOnly) => change({ recordsOnly })}
          />
        </Disclosure>
        {preview && (
          <LazyDetails>
            {() => (
              <Facts
                items={[
                  {
                    label: "Preview hash",
                    value: (
                      <CopyValue
                        label="preview hash"
                        value={preview.preview_hash}
                      />
                    ),
                  },
                ]}
              />
            )}
          </LazyDetails>
        )}
      </div>
    </Sheet>
  );
}

function backups(count: number): string {
  return `${count} ${count === 1 ? "backup" : "backups"}`;
}

function Preview({ summary }: { summary: CleanupSummary }) {
  if (summary.plans.length === 0) {
    return <p className="muted">There are no plans yet.</p>;
  }
  return (
    <>
      <p>
        {summary.matched === 0
          ? "Nothing is older than its plan keeps it."
          : `${backups(summary.matched)} ${summary.matched === 1 ? "is" : "are"} older than the plan keeps ${summary.matched === 1 ? "it" : "them"}.`}
      </p>
      <table className="plainTable">
        <thead>
          <tr>
            <th scope="col">Plan</th>
            <th scope="col">Keeps</th>
            <th data-align="end" scope="col">
              Old backups
            </th>
          </tr>
        </thead>
        <tbody>
          {summary.plans.map((plan) => (
            <tr key={plan.id}>
              <td>{plan.name}</td>
              <td>{plan.keeps}</td>
              <td data-align="end">
                {plan.matched || <span className="muted">None</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function Removed({ summary }: { summary: CleanupSummary }) {
  const failed = summary.errors.length > 0;
  return (
    <Notice
      title={`${backups(summary.removed)} removed`}
      tone={failed ? "bad" : "ok"}
    >
      {failed && (
        <>
          Some files could not be deleted, so their backups stay. Try again
          later.{" "}
          {summary.plans
            .filter((plan) => plan.tone === "bad")
            .map((plan) => (
              <Status key={plan.id} tone="bad">
                {plan.name}
              </Status>
            ))}
          <LazyDetails label="What storage said">
            <ul className="bakPaths">
              {summary.errors.map((text) => (
                <li key={text}>
                  <code>{text}</code>
                </li>
              ))}
            </ul>
          </LazyDetails>
        </>
      )}
    </Notice>
  );
}
