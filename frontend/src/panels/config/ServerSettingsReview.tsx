import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { useServers } from "../../console/navigation";
import { Field, TextInput } from "../../ui/controls";
import { CodeBlock, CopyValue, Facts, Notice } from "../../ui/display";
import { Disclosure } from "../../ui/page";
import { agentValueText, settingName } from "./agentSettings";
import { ChangeList } from "./ChangeList";
import { serverIsConnected } from "./syncState";
import type { ServerSettings } from "./useServerSettings";

/** Shows what the control plane will do before it does it. */
export function ServerSettingsReview({
  clientId,
  settings,
}: {
  clientId: string;
  settings: ServerSettings;
}) {
  const { byId, name } = useServers();
  const { review, workspace } = settings;
  const server = name(clientId);
  const preview = review?.preview;
  const removesAll = Boolean(
    workspace?.saved_override.exists && preview?.canonical_toml === null,
  );
  const changes = preview?.changes ?? [];
  const count =
    changes.length === 1 ? "1 setting" : `${changes.length} settings`;
  const again = review?.again ?? false;
  return (
    <ConfirmationPrompt
      confirmLabel={
        again
          ? "Send again"
          : removesAll
            ? "Remove all changes"
            : changes.length > 0
              ? `Change ${count}`
              : "Save"
      }
      detail={
        serverIsConnected(byId.get(clientId)?.status)
          ? undefined
          : `${server} is not connected. It gets the settings when it connects again.`
      }
      error={settings.applyError}
      onCancel={settings.closeReview}
      onConfirm={() => void settings.apply()}
      open={review !== null}
      pending={settings.applying}
      size="lg"
      title={
        again
          ? `Send the settings to ${server} again?`
          : removesAll
            ? `Remove all changes saved for ${server}?`
            : changes.length > 0
              ? `Change ${count} of ${server}?`
              : `Save the settings of ${server}?`
      }
      tone={removesAll ? "danger" : "normal"}
    >
      {preview && (
        <>
          {removesAll && (
            <Notice tone="warn">
              The server goes back to its presets and defaults.
            </Notice>
          )}
          {preview.recovery_sync_required && (
            <Notice tone="warn">
              The saved settings could not be read. This replaces them and sends
              the result to the server.
            </Notice>
          )}
          {changes.length > 0 ? (
            <ChangeList
              items={changes.map((change) => ({
                after: agentValueText(change.path, change.after),
                before: agentValueText(change.path, change.before),
                id: change.path,
                name: settingName(change.path),
              }))}
              label="Changes"
            />
          ) : (
            !preview.recovery_sync_required && (
              <Notice tone="info">
                {again
                  ? "The control plane checks the saved settings again and retries any failed delivery."
                  : "Only the saved document changes. The effective settings stay the same."}
              </Notice>
            )
          )}
          <Field
            hint="Shown beside the saved settings and in Activity"
            label="Note"
            optional
          >
            <TextInput
              maxLength={512}
              onChange={(event) => settings.setNote(event.target.value)}
              value={settings.note}
            />
          </Field>
          <Disclosure label="Technical details">
            <Facts
              items={[
                {
                  label: "Review",
                  value: (
                    <CopyValue label="review hash" value={preview.preview_hash} />
                  ),
                },
                {
                  label: "Based on",
                  value: (
                    <CopyValue
                      label="revision"
                      value={preview.override_revision}
                    />
                  ),
                },
              ]}
            />
            <p className="muted">
              {preview.canonical_toml === null
                ? "Nothing stays saved for this server."
                : "Saved text after this change"}
            </p>
            {preview.canonical_toml !== null && (
              <CodeBlock>{preview.canonical_toml}</CodeBlock>
            )}
          </Disclosure>
        </>
      )}
    </ConfirmationPrompt>
  );
}
