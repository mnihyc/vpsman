import { useState } from "react";
import { useServers } from "../../../console/navigation";
import { Button } from "../../../ui/controls";
import { Notice } from "../../../ui/display";
import { Sheet } from "../../../ui/overlays";
import { ServerSwitcher } from "../ServerChooser";
import {
  dropFiles,
  NEW_UPLOAD,
  UploadFields,
  useUpload,
  type UploadDraft,
} from "./UploadFields";

const FORM_ID = "upload-files";

export type UploadStart = {
  /** Null: the server is chosen in the form. */
  clientId: string | null;
  files: readonly File[];
  /** Null: the folder that was open last on the chosen server. */
  folder: string | null;
  /** Says what the upload is for, when another page asks for it. */
  note?: string;
  /** Names in that folder, where they are known. */
  taken?: ReadonlySet<string>;
};

/**
 * Sends files to a server. The form closes when they are on their way; they go
 * on in the background and are listed under Transfers.
 */
export function UploadSheet({
  onClose,
  start,
}: {
  onClose: () => void;
  start: UploadStart | null;
}) {
  return start && <UploadForm onClose={onClose} start={start} />;
}

function UploadForm({
  onClose,
  start,
}: {
  onClose: () => void;
  start: UploadStart;
}) {
  const { name: serverName } = useServers();
  const [clientId, setClientId] = useState(start.clientId);
  const [files, setFiles] = useState<readonly File[]>(start.files);
  const [draft, setDraft] = useState<UploadDraft>({
    ...NEW_UPLOAD,
    folder: start.folder,
  });
  const upload = useUpload({
    clientId,
    draft,
    files,
    known:
      start.folder !== null && start.taken
        ? { names: start.taken, path: start.folder }
        : undefined,
    onSent: onClose,
  });
  return (
    <Sheet
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            disabledReason={upload.blocked}
            form={FORM_ID}
            type="submit"
            variant="primary"
          >
            {upload.label}
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={onClose}
      open
      title={
        start.clientId
          ? `Upload to ${serverName(start.clientId)}`
          : "Upload files"
      }
    >
      <form
        className="remForm"
        id={FORM_ID}
        noValidate
        onSubmit={upload.submit}
        {...dropFiles((added) => setFiles((known) => [...known, ...added]))}
      >
        {start.note && <Notice>{start.note}</Notice>}
        {!start.clientId && (
          <div className="field">
            <span className="fieldLabel">Server</span>
            <ServerSwitcher
              allowAll={false}
              clientId={clientId}
              onChoose={setClientId}
            />
          </div>
        )}
        <UploadFields
          draft={draft}
          files={files}
          onChange={(change) => setDraft((known) => ({ ...known, ...change }))}
          onFiles={setFiles}
          upload={upload}
        />
      </form>
    </Sheet>
  );
}
