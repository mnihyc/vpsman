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

/** A cleanup that did not get through; there is something to read about it. */
export type UnfinishedCleanup = {
  kind: HistoryKind;
  result: HistoryRetentionPruneDomainRecord;
};

/**
 * Asks the control plane what a cleanup would delete, shows that, and deletes
 * exactly it. If the entries change in between, it asks again.
 */
export function CleanupDialog({
  kind,
  onClose,
  onUnfinished,
  policy,
}: {
  kind: HistoryKind;
  onClose: () => void;
  onUnfinished: (cleanup: UnfinishedCleanup) => void;
  policy: HistoryRetentionPolicyRecord;
}) {
  const { pruneHistoryRetention } = useConsole().dashboard;
  // The saved settings when the dialog opened: the review is about them.
  const [reviewed] = useState(policy);
  const [review, setReview] = useState<CleanupReview | null>(null);
  const [changed, setChanged] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const runRef = useRef(0);

  const check = useCallback(async () => {
    const run = (runRef.current += 1);
    setReview(null);
    setFailure(null);
    try {
      const asked = cleanupPreviewRequest(reviewed);
      const next = cleanupReview(asked, await pruneHistoryRetention(asked));
      if (runRef.current !== run) return;
      if (next) setReview(next);
      else setFailure("The control plane did not say what would be deleted.");
    } catch (reason) {
      if (runRef.current === run) setFailure(cleanupErrorText(reason));
    }
  }, [pruneHistoryRetention, reviewed]);

  useEffect(() => {
    void check();
    return () => {
      runRef.current += 1;
    };
  }, [check]);

  async function cleanUp(confirmed: CleanupReview) {
    setPending(true);
    setFailure(null);
    try {
      const response = await pruneHistoryRetention(confirmed.request);
      const result = response.domains.find(
        (domain) => domain.domain === reviewed.domain,
      );
      if (result) report(result);
      onClose();
    } catch (reason) {
      if (
        reason instanceof ApiResponseError &&
        reason.code === "history_retention_prune_preview_hash_mismatch"
      ) {
        setChanged(true);
        await check();
      } else {
        setFailure(cleanupErrorText(reason));
      }
    } finally {
      setPending(false);
    }
  }

  function report(result: HistoryRetentionPruneDomainRecord) {
    if (result.status === "partial_error" || result.status === "disabled") {
      onUnfinished({ kind, result });
    } else if (result.pruned_rows === 0) {
      toast({ title: "There was nothing left to delete" });
    } else {
      toast({
        detail:
          result.matched_rows >= reviewed.prune_limit
            ? "There may be more. Clean up again for the rest."
            : undefined,
        title: `${countOf(result.pruned_rows, "entry")} deleted`,
      });
    }
  }

  const found = review?.preview.matched_rows ?? 0;
  const nothing = review !== null && found === 0;
  return (
    <ConfirmationPrompt
      cancelLabel={nothing ? "Close" : undefined}
      confirmDisabled={found === 0}
      confirmLabel={found > 0 ? `Delete ${countOf(found, "entry")}` : "Delete"}
      detail={
        nothing
          ? `No entry is older than ${keptFor(review.preview.retention_days)}.`
          : review && cleanupWords(review, reviewed.prune_limit).join(" ")
      }
      error={review ? failure : null}
      onCancel={onClose}
      onConfirm={() => {
        if (review) void cleanUp(review);
      }}
      open
      pending={pending}
      size="md"
      title={
        nothing
          ? "Nothing to clean up"
          : review
            ? `Delete ${countOf(found, "entry")} of ${kind.phrase}?`
            : `Clean up ${kind.phrase}?`
      }
      tone="danger"
    >
      {changed && review && !nothing && (
        <Notice tone="warn">
          The entries changed while this was open. These are the new numbers.
        </Notice>
      )}
      {!review &&
        (failure ? (
          <Notice
            action={
              <Button onClick={() => void check()} size="sm">
                Check again
              </Button>
            }
            tone="bad"
          >
            {failure}
          </Notice>
        ) : (
          <LoadingRows label="Checking what would be deleted" rows={2} />
        ))}
      {review && !nothing && (
        <Disclosure label="Technical details">
          <Facts
            items={[
              {
                label: "Review hash",
                value: (
                  <CopyValue
                    label="review hash"
                    value={review.request.preview_hash ?? ""}
                  />
                ),
              },
              {
                label: "Older than",
                value: new Date(
                  review.preview.cutoff_unix * 1000,
                ).toISOString(),
              },
            ]}
          />
        </Disclosure>
      )}
    </ConfirmationPrompt>
  );
}

/** Why a cleanup stopped, on the page it was started from. */
export function CleanupNotice({
  cleanup: { kind, result },
  onDismiss,
}: {
  cleanup: UnfinishedCleanup;
  onDismiss: () => void;
}) {
  if (result.status === "disabled") {
    return (
      <Notice
        onDismiss={onDismiss}
        title={`${kind.label}: nothing was deleted`}
        tone="warn"
      >
        {CLEANUP_OFF}
      </Notice>
    );
  }
  return (
    <Notice
      onDismiss={onDismiss}
      title={`${kind.label}: cleanup stopped after ${countOf(result.pruned_rows, "entry")}`}
      tone="warn"
    >
      <p>
        A stored file could not be deleted. The control plane keeps trying that
        one by itself. Clean up again for the rest.
      </p>
      <Disclosure label="Technical details">
        <CodeBlock wrap>{result.object_delete_errors.join("\n")}</CodeBlock>
      </Disclosure>
    </Notice>
  );
}

export const CLEANUP_OFF =
  "Cleanup is turned off for this kind of history. It can be turned on with vpsctl.";

function cleanupErrorText(reason: unknown): string {
  if (
    reason instanceof ApiResponseError &&
    reason.code === "history_retention_object_store_required"
  ) {
    return "The storage for result files is not set up, so they cannot be deleted. To delete only the entries, choose “Keep the stored files” under Advanced.";
  }
  return errorText(reason);
}
