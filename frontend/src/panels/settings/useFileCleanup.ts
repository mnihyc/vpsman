import { useEffect, useRef, useState } from "react";
import { useConfirm } from "../../console/confirm";
import { useConsole } from "../../console/ConsoleContext";
import type { ArtifactCleanupPreviewRecord } from "../../types";
import { saveBlob } from "../../saveBlob";
import { toast } from "../../ui/display";
import {
  answersQuestion,
  cleanupCount,
  cleanupExpression,
  cleanupRefusal,
  fileCount,
  fileTypeLabels,
  FIRST_CHOICE,
  storedBetween,
  type CleanupChoice,
} from "./fileCleanup";

/** Chooses files, asks the control plane which ones that are, deletes those. */
export function useFileCleanup() {
  const { dashboard } = useConsole();
  const confirm = useConfirm();
  const [choice, setChoice] = useState<CleanupChoice>(FIRST_CHOICE);
  const [preview, setPreview] = useState<ArtifactCleanupPreviewRecord | null>(
    null,
  );
  const [checking, setChecking] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useRef(0);
  useEffect(
    () => () => {
      run.current += 1;
    },
    [],
  );

  /** What is shown or on its way was about the former choice. */
  function forget() {
    run.current += 1;
    setChecking(false);
    setExporting(false);
    setPreview(null);
    setError(null);
  }

  function change(next: Partial<CleanupChoice>) {
    forget();
    setChoice((current) => ({ ...current, ...next }));
  }

  async function check() {
    forget();
    const current = run.current;
    const expression = cleanupExpression(choice, Date.now());
    setChecking(true);
    try {
      const answer = await dashboard.previewArtifactCleanup(expression, [
        ...choice.types,
      ]);
      if (current !== run.current) return;
      if (!answersQuestion(answer, expression, choice.types)) {
        throw new Error(
          "The control plane answered another question. Check again.",
        );
      }
      setPreview(answer);
    } catch (failure) {
      if (current === run.current) setError(cleanupRefusal(failure));
    } finally {
      if (current === run.current) setChecking(false);
    }
  }

  async function exportReview() {
    if (!preview || exporting) return;
    const current = run.current;
    setExporting(true);
    setError(null);
    try {
      const review =
        preview.representative_objects?.length === preview.matched_count
          ? preview
          : await dashboard.previewArtifactCleanup(
              preview.expression,
              preview.domains,
              true,
            );
      if (current !== run.current) return;
      if (
        review.preview_hash !== preview.preview_hash ||
        !answersQuestion(review, preview.expression, preview.domains)
      ) {
        setPreview(null);
        throw new Error(
          "The matching files changed. Check again before downloading the list.",
        );
      }
      if (review.representative_objects?.length !== preview.matched_count)
        throw new Error("The control plane did not return the full file list.");
      saveBlob(
        new Blob([JSON.stringify(review, null, 2)], {
          type: "application/json",
        }),
        `cleanup-${preview.preview_hash.slice(0, 12)}.json`,
      );
    } catch (failure) {
      if (current === run.current) setError(cleanupRefusal(failure));
    } finally {
      if (current === run.current) setExporting(false);
    }
  }

  async function remove() {
    const count = preview && cleanupCount(preview);
    if (!preview || !count || count.deleted === 0) return;
    const what = fileCount(count.deleted);
    const deleted = await confirm({
      confirmLabel: `Delete ${what}`,
      detail: "Deleted files cannot be restored.",
      items: [
        { label: "Kinds", value: fileTypeLabels(preview.domains) },
        { label: "Stored", value: storedBetween(preview) },
      ],
      run: () =>
        dashboard
          .createArtifactCleanupJob(
            preview.expression,
            preview.domains,
            preview.preview_hash,
          )
          .catch((failure: unknown) => {
            throw new Error(cleanupRefusal(failure));
          }),
      title: `Delete ${what}?`,
      tone: "danger",
      typedConfirmationText: "DELETE",
    });
    if (!deleted) return;
    forget();
    toast({
      detail: "Follow progress below.",
      title: `Clean-up queued for ${what}`,
    });
  }

  return {
    change,
    check: () => void check(),
    checking,
    choice,
    error,
    exporting,
    exportReview: () => void exportReview(),
    preview,
    remove: () => void remove(),
  };
}

export type FileCleanup = ReturnType<typeof useFileCleanup>;
