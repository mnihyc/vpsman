import { useRef, useState, type FormEvent } from "react";
import { objectKeyFor } from "../../backups/runState";
import { useConsole } from "../../console/ConsoleContext";
import { errorText } from "../../errorText";
import { bytesToBase64 } from "../../fileTransfer";
import type { BackupRequestRecord } from "../../types";
import { Button, Field, TextInput } from "../../ui/controls";
import { Notice, toast } from "../../ui/display";
import { Dialog } from "../../ui/overlays";
import { Disclosure } from "../../ui/page";
import { focusFirstMistake } from "../../ui/firstMistake";

export type StoreFileMode = "recover" | "upload";

/** Up to this size a file is sent in one request, larger ones in parts. */
const ONE_REQUEST_MAX_BYTES = 16 * 1024 * 1024;

/**
 * Gives a backup its file back: rebuilt from what the job sent to the control
 * plane, or from a copy on the operator's computer. Usually neither is needed,
 * because the control plane stores the file as soon as the job ends.
 */
export function StoreFileDialog({
  backup,
  mode,
  onStored,
  onClose,
}: {
  backup: BackupRequestRecord;
  mode: StoreFileMode;
  onStored?: () => void;
  onClose: () => void;
}) {
  const {
    handoffBackupArtifact,
    uploadBackupArtifact,
    uploadBackupArtifactChunked,
  } = useConsole().dashboard;
  const [file, setFile] = useState<File | null>(null);
  const [objectKey, setObjectKey] = useState(() => objectKeyFor(backup));
  const [jobId, setJobId] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const recover = mode === "recover";

  async function store() {
    if (recover) {
      await handoffBackupArtifact(backup.id, {
        confirmed: true,
        job_id: jobId.trim() || backup.source_job_id || null,
      });
      return;
    }
    const key = objectKey.trim();
    if (!file) return;
    if (file.size > ONE_REQUEST_MAX_BYTES) {
      await uploadBackupArtifactChunked(backup.id, key, file);
      return;
    }
    await uploadBackupArtifact(backup.id, {
      object_key: key,
      artifact_base64: bytesToBase64(new Uint8Array(await file.arrayBuffer())),
      confirmed: true,
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setAttempted(true);
    if (!recover && (!file || !objectKey.trim())) {
      focusFirstMistake(formRef.current);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await store();
      toast({ title: recover ? "File recovered" : "File uploaded" });
      onStored?.();
      onClose();
    } catch (failure) {
      setError(errorText(failure));
      setSaving(false);
    }
  }

  return (
    <Dialog
      closeDisabled={saving}
      footer={
        <>
          <Button disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button
            busy={saving}
            form="store-file-form"
            type="submit"
            variant="primary"
          >
            {recover ? "Recover file" : "Upload file"}
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={onClose}
      open
      title={recover ? "Recover the file?" : "Upload the file"}
    >
      <form
        className="autoForm"
        id="store-file-form"
        noValidate
        onSubmit={(event) => void submit(event)}
        ref={formRef}
      >
        {backup.artifact_pruned_at && (
          <Notice tone="info">
            Attaching a new copy keeps the original backup date. The same
            retention rules will apply at the next cleanup.
          </Notice>
        )}
        {recover ? (
          <>
            <p>
              The control plane rebuilds the file from what the backup job sent
              it. That works as long as the output of the job is kept.
            </p>
            <Disclosure
              label="Job to read from"
              summary={
                jobId.trim() ||
                backup.source_job_id ||
                "Newest matching job on this server"
              }
            >
              <Field
                label="Job ID"
                optional
                hint={
                  backup.source_job_id
                    ? "Leave empty to use the original job"
                    : "Leave empty for the most recent matching backup with output"
                }
              >
                <TextInput
                  autoComplete="off"
                  code
                  onChange={(event) => setJobId(event.target.value)}
                  value={jobId}
                />
              </Field>
            </Disclosure>
            {(!backup.source_job_id ||
              (jobId.trim() && jobId.trim() !== backup.source_job_id)) && (
              <Notice tone="warn">
                The same files may have different contents at another time.
                Check the job before recovering the archive.
              </Notice>
            )}
          </>
        ) : (
          <>
            <Field
              error={attempted && !file ? "Choose the file" : null}
              hint="The .tar file of exactly this backup"
              label="Backup file"
            >
              <input
                accept=".tar,application/x-tar"
                className="bakFile"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                type="file"
              />
            </Field>
            <Disclosure
              needed={attempted && !objectKey.trim()}
              label="Path in storage"
              summary={objectKey}
            >
              <Field
                error={attempted && !objectKey.trim() ? "Needed" : null}
                label="Path"
              >
                <TextInput
                  autoComplete="off"
                  code
                  onChange={(event) => setObjectKey(event.target.value)}
                  value={objectKey}
                />
              </Field>
            </Disclosure>
          </>
        )}
        {error && (
          <Notice
            title={
              recover
                ? "The file could not be recovered"
                : "The file was not uploaded"
            }
            tone="bad"
          >
            {error}
          </Notice>
        )}
      </form>
    </Dialog>
  );
}
