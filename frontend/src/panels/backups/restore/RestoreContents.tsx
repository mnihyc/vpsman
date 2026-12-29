import { contentsText } from "../../../backups/backupRows";
import { copyPath } from "../../../backups/restore";
import {
  useLocalTransfers,
  useTransferLook,
} from "../../remote/transfers/useTransfers";
import { isMoving } from "../../remote/transfers/transferManager";
import { useRemoteBackground } from "../../remote/background";
import { RouteLink, useServers } from "../../../console/navigation";
import type { BackupArtifactRecord, BackupRequestRecord } from "../../../types";
import { Button, Checkbox, Field, TextInput } from "../../../ui/controls";
import { CopyValue, Facts, Notice } from "../../../ui/display";
import { Disclosure } from "../../../ui/page";
import { useBackupDownload } from "../BackupSheet";

export function RestoreContents({
  backup,
  original,
  disabled,
  folderText,
  defaultFolder,
  folderError,
  scopeError,
  onFolderChange,
  onPathsChange,
  onConfigChange,
}: {
  backup: BackupRequestRecord;
  original: BackupRequestRecord;
  disabled: boolean;
  folderText: string;
  defaultFolder: string;
  folderError: string | null;
  scopeError: string | null;
  onFolderChange: (path: string) => void;
  onPathsChange: (paths: string[]) => void;
  onConfigChange: (enabled: boolean) => void;
}) {
  const { paths, include_config: includeConfig } = backup;
  const customDestination = folderText !== defaultFolder;
  return (
    <Disclosure
      label="Contents and destination"
      needed={scopeError}
      summary={contentsText(backup)}
    >
      <div className="autoForm">
        <Field
          label="Destination folder"
          error={folderError}
          hint="The original paths are recreated inside this folder."
        >
          <TextInput
            code
            disabled={disabled}
            value={folderText}
            onChange={(event) => onFolderChange(event.target.value)}
          />
        </Field>
        {customDestination && !folderError && (
          <Notice
            tone="warn"
            action={
              <Button
                disabled={disabled}
                onClick={() => onFolderChange(defaultFolder)}
              >
                Use separate folder
              </Button>
            }
          >
            Existing files at the destination can be replaced.
          </Notice>
        )}
        {original.paths.map((path) => (
          <Checkbox
            key={path}
            label={path}
            checked={paths.includes(path)}
            disabled={disabled}
            onChange={(checked) => {
              onPathsChange(
                original.paths.filter((p) =>
                  p === path ? checked : paths.includes(p),
                ),
              );
            }}
          />
        ))}
        {original.include_config && (
          <Checkbox
            label="Agent settings"
            checked={includeConfig}
            disabled={disabled}
            onChange={onConfigChange}
          />
        )}
        {scopeError && !folderError && <Notice tone="bad">{scopeError}</Notice>}
      </div>
    </Disclosure>
  );
}

/** For a browser that cannot pass the file on, or a file that is there anyway. */
export function CopyByHand({
  backup,
  file,
  serverId,
}: {
  backup: BackupRequestRecord;
  file: BackupArtifactRecord;
  serverId: string;
}) {
  const { name } = useServers();
  const download = useBackupDownload();
  return (
    <Disclosure label="Copy the file yourself" summary="Not needed">
      <div className="autoForm">
        <p>
          Download the backup and upload it to {name(serverId)} in{" "}
          <RouteLink item={serverId} subpage="files" view="Remote Operations">
            Remote, Files
          </RouteLink>
          . It is recognized here by its contents, whatever its name is.
        </p>
        <Facts
          items={[
            {
              label: "Usual path",
              value: <CopyValue label="path" value={copyPath(backup.id)} />,
            },
          ]}
        />
        {download.problem && <Notice tone="bad">{download.problem}</Notice>}
        <span>
          <Button
            busy={download.running !== null}
            onClick={() => void download.start({ backup, file })}
          >
            Download the backup
          </Button>
        </span>
      </div>
    </Disclosure>
  );
}

/** A direct restore can spend most of its time moving the archive. Keep
 * progress and Stop in reach inside the pending confirmation. */
export function RestoreCopyProgress({
  backupId,
  serverId,
}: {
  backupId: string;
  serverId: string;
}) {
  const { transfers } = useRemoteBackground();
  const look = useTransferLook();
  const sending = useLocalTransfers(serverId).find(
    (transfer) => transfer.path === copyPath(backupId) && isMoving(transfer),
  );
  return sending ? (
    <Notice
      tone="info"
      title="Copying the archive"
      action={
        <Button size="sm" onClick={() => transfers.stop(sending.id)}>
          Stop copying
        </Button>
      }
    >
      {look(sending).detail}
    </Notice>
  ) : null;
}
