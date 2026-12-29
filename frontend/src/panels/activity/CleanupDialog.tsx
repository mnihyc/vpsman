import { useCallback, useEffect, useRef, useState } from "react";
import { ApiResponseError } from "../../api";
import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { useConsole } from "../../console/ConsoleContext";
import { errorText } from "../../errorText";
import type {
  HistoryRetentionPolicyRecord,
  HistoryRetentionPruneDomainRecord,
} from "../../types";
import { Button } from "../../ui/controls";
import {
  CodeBlock,
  CopyValue,
  Facts,
  LoadingRows,
  Notice,
  toast,
} from "../../ui/display";
import { Disclosure } from "../../ui/page";
import {
  cleanupPreviewRequest,
  cleanupReview,
  cleanupWords,
  countOf,
  keptFor,
  type CleanupReview,
  type HistoryKind,
} from "./historyKinds";

export type CleanupTarget = {
  kind: HistoryKind;
  policy: HistoryRetentionPolicyRecord;
};
export type CleanupResult = CleanupTarget & {
  result: HistoryRetentionPruneDomainRecord;
};

type Line = CleanupTarget &
  (
    | { state: "review"; review: CleanupReview; changed?: boolean }
    | { state: "failed"; reason: string }
    | { state: "finished"; result: HistoryRetentionPruneDomainRecord }
  );
type Ready = Extract<Line, { state: "review" }>;
const ready = (line: Line): line is Ready =>
  line.state === "review" && line.review.preview.matched_rows > 0;

/** One confirmation, independently bound to each selected retention policy.
 * A rejected or completed batch never borrows another batch's consent. */
export function CleanupDialog({
  targets,
  onEmpty,
  omitted,
  onClose,
  onResult,
}: {
  targets: CleanupTarget[];
  onEmpty: (domain: string) => void;
  omitted: string[];
  onClose: () => void;
  onResult: (result: CleanupResult) => void;
}) {
  const { pruneHistoryRetention } = useConsole().dashboard;
  const [lines, setLines] = useState<Line[]>([]);
  const [checking, setChecking] = useState(true);
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);
  const emptyRef = useRef(onEmpty);
  emptyRef.current = onEmpty;
  const revision = useRef(0);

  const preview = useCallback(
    async ({ kind, policy }: CleanupTarget, changed = false): Promise<Line> => {
      try {
        const request = cleanupPreviewRequest(policy);
        const review = cleanupReview(
          request,
          await pruneHistoryRetention(request),
        );
        if (!review)
          throw new Error(
            "The control plane did not confirm the requested preview.",
          );
        if (!review.preview.enabled) throw new Error(CLEANUP_OFF);
        return { kind, policy, state: "review", review, changed };
      } catch (error) {
        return {
          kind,
          policy,
          state: "failed",
          reason: cleanupErrorText(error),
        };
      }
    },
    [pruneHistoryRetention],
  );

  const check = useCallback(
    async (items: CleanupTarget[]) => {
      const run = ++revision.current;
      setChecking(true);
      const next = await Promise.all(items.map((item) => preview(item)));
      if (run !== revision.current) return;
      for (const line of next) {
        if (line.state === "review" && line.review.preview.matched_rows === 0)
          emptyRef.current(line.kind.domain);
      }
      setLines((previous) =>
        previous.length
          ? previous.map(
              (line) =>
                next.find((item) => item.kind.domain === line.kind.domain) ??
                line,
            )
          : next,
      );
      setChecking(false);
    },
    [preview],
  );
  useEffect(() => {
    void check(targets);
    return () => {
      revision.current += 1;
    };
  }, [check, targets]);

  async function apply(line: Ready): Promise<Line> {
    const { kind, policy, review } = line;
    try {
      const reply = await pruneHistoryRetention(review.request);
      const result = reply.domains.find(
        (item) => item.domain === policy.domain,
      );
      if (
        !result ||
        reply.dry_run ||
        reply.preview_hash !== review.request.preview_hash ||
        !["pruned", "disabled", "partial_error", "no_matches"].includes(
          result.status,
        )
      ) {
        throw new Error(
          "No matching cleanup receipt arrived. Check what remains before trying again.",
        );
      }
      onResult({ policy, kind, result });
      return { kind, policy, state: "finished", result };
    } catch (reason) {
      if (
        reason instanceof ApiResponseError &&
        reason.code === "history_retention_prune_preview_hash_mismatch"
      ) {
        return preview(line, true);
      }
      return {
        kind,
        policy,
        state: "failed",
        reason: cleanupErrorText(reason),
      };
    }
  }

  const due = lines.filter(ready);
  const count = due.reduce(
    (sum, line) => sum + line.review.preview.matched_rows,
    0,
  );
  const failures = lines.filter((line) => line.state === "failed");
  const nothing = !checking && !count && !failures.length;
  const single = targets.length === 1;
  const first = lines[0];
  async function cleanUp() {
    if (submitting.current || checking || !count) return;
    submitting.current = true;
    setPending(true);
    try {
      const results = await Promise.all(
        lines.map((line) => (ready(line) ? apply(line) : line)),
      );
      setLines(results);
      if (results.some((line) => line.state === "failed" || ready(line)))
        return;
      const done = results.flatMap((line) =>
        line.state === "finished" ? [line.result] : [],
      );
      if (
        done.every(
          (item) => item.status === "pruned" || item.status === "no_matches",
        )
      ) {
        const removed = done.reduce((sum, item) => sum + item.pruned_rows, 0);
        toast({
          title: removed
            ? `${countOf(removed, "entry")} deleted`
            : "There was nothing left to delete",
        });
      }
      onClose();
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }
  const title = nothing
    ? "Nothing to clean up"
    : count
      ? `Delete ${countOf(count, "entry")} ${single ? "of " + targets[0].kind.phrase : "across the reviewed history"}?`
      : single
        ? `Clean up ${targets[0].kind.phrase}?`
        : "Review cleanup";
  const one = single && first?.state === "review" ? first : null;
  return (
    <ConfirmationPrompt
      open
      pending={pending}
      size={single ? "md" : "lg"}
      title={title}
      tone="danger"
      confirmDisabled={checking || count === 0}
      cancelLabel={nothing ? "Close" : undefined}
      confirmLabel={count ? `Delete ${countOf(count, "entry")}` : "Delete"}
      detail={
        one
          ? nothing
            ? `No entry is older than ${keptFor(one.review.preview.retention_days)}.`
            : cleanupWords(one.review, one.policy.prune_limit).join(" ")
          : nothing
            ? "No reviewed records remain to delete."
            : undefined
      }
      onConfirm={() => void cleanUp()}
      onCancel={onClose}
    >
      <div className="stack">
        {omitted.length > 0 && (
          <Notice tone="info">
            Left out of this cleanup · {omitted.join(", ")}
          </Notice>
        )}
        {checking && (
          <LoadingRows label="Checking what would be deleted" rows={2} />
        )}
        {!checking &&
          lines.map((line) => (
            <section key={line.kind.domain} className="stack" data-gap="sm">
              {!single && <h3>{line.kind.label}</h3>}
              {line.state === "failed" ? (
                <Notice
                  tone="bad"
                  action={
                    <Button
                      size="sm"
                      disabled={pending}
                      onClick={() => void check([line])}
                    >
                      Check again
                    </Button>
                  }
                >
                  {line.reason}
                </Notice>
              ) : line.state === "finished" ? (
                <p>
                  {countOf(line.result.pruned_rows, "entry")} deleted. This
                  batch will not be sent again.
                </p>
              ) : (
                <>
                  {line.changed && (
                    <Notice tone="warn">
                      The entries changed while this was open. These are the new
                      numbers.
                    </Notice>
                  )}
                  {!single && (
                    <p>
                      {line.review.preview.matched_rows === 0
                        ? "Nothing to delete."
                        : `${countOf(line.review.preview.matched_rows, "entry")}. ${cleanupWords(line.review, line.policy.prune_limit).join(" ")}`}
                    </p>
                  )}
                  {line.review.preview.matched_rows > 0 && (
                    <Disclosure label="Technical details">
                      <Facts
                        items={[
                          {
                            label: "Review hash",
                            value: (
                              <CopyValue
                                label="review hash"
                                value={line.review.request.preview_hash ?? ""}
                              />
                            ),
                          },
                          {
                            label: "Older than",
                            value: new Date(
                              line.review.preview.cutoff_unix * 1000,
                            ).toISOString(),
                          },
                        ]}
                      />
                      {!!line.review.preview.object_keys.length && (
                        <CodeBlock wrap copyLabel="Copy stored file keys">
                          {line.review.preview.object_keys.join("\n")}
                        </CodeBlock>
                      )}
                    </Disclosure>
                  )}
                </>
              )}
            </section>
          ))}
      </div>
    </ConfirmationPrompt>
  );
}

export const CLEANUP_OFF =
  "Manual cleanup is off. Open the policy and enable it under Advanced.";

export function CleanupNotice({
  cleanup: { kind, result },
  onDismiss,
  onContinue,
}: {
  cleanup: CleanupResult;
  onDismiss: () => void;
  onContinue: () => void;
}) {
  const partial = result.status === "partial_error";
  const disabled = result.status === "disabled";
  return (
    <Notice
      onDismiss={onDismiss}
      tone={partial || disabled ? "warn" : "info"}
      title={
        disabled
          ? `${kind.label}: nothing was deleted`
          : partial
            ? `${kind.label}: cleanup stopped after ${countOf(result.pruned_rows, "entry")}`
            : `${kind.label} · ${countOf(result.pruned_rows, "entry")} deleted`
      }
      action={
        <Button onClick={onContinue} size="sm">
          {disabled
            ? "Open policy"
            : partial
              ? "Review remaining"
              : "Check next batch"}
        </Button>
      }
    >
      {disabled ? (
        CLEANUP_OFF
      ) : partial ? (
        <>
          <p>
            A stored file could not be deleted. The control plane will retry it.
            Review the remaining records separately.
          </p>
          <Disclosure label="Technical details">
            <CodeBlock wrap>{result.object_delete_errors.join("\n")}</CodeBlock>
          </Disclosure>
        </>
      ) : (
        <p>The batch reached its limit. Older records may remain.</p>
      )}
    </Notice>
  );
}

function cleanupErrorText(reason: unknown) {
  if (
    reason instanceof ApiResponseError &&
    reason.code === "history_retention_object_store_required"
  ) {
    return "Storage for result files is unavailable. To delete only the entries, choose “Keep the stored files” under Advanced.";
  }
  return errorText(reason);
}
