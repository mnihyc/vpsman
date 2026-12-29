import { useState } from "react";
import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { Button, Field, TextInput } from "../../ui/controls";
import { Sheet } from "../../ui/overlays";
import { Disclosure } from "../../ui/page";
import { InstallState, InstallStep } from "./InstallStep";
import { createServerKeyPair, signServerIdentity } from "./keyActions";
import { followUpProblems, isKeyHex, serverKeyErrorText } from "./serverKeys";
import { useInstallCommand, type InstallTarget } from "./useInstallCommand";

/**
 * Replaces the key of one server: one confirmation, then the new install
 * command. Mount it for the server, unmount it on `onClose`.
 */
export function AssignKeyFlow({
  clientId,
  onClose,
}: {
  clientId: string;
  onClose: () => void;
}) {
  const { agents, dashboard, privilege } = useConsole();
  const name = useServers().name(clientId);
  const [ownKey, setOwnKey] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [target, setTarget] = useState<InstallTarget | null>(null);
  const install = useInstallCommand(target);
  const server = agents.find((agent) => agent.id === clientId);
  const publicKeyHex = ownKey.trim().toLowerCase();
  const ownKeyInvalid = publicKeyHex !== "" && !isKeyHex(publicKeyHex);

  async function assign() {
    const previousProcess = server?.process_incarnation_id ?? null;
    setFailure(null);
    try {
      const material = await privilege.ensure(
        `to assign a new key to ${name}`,
      );
      if (!material) return;
      const keyPair = publicKeyHex ? null : await createServerKeyPair();
      const response = await dashboard.upsertAgentIdentity(
        await signServerIdentity(
          {
            clientId,
            displayName: null,
            publicKeyHex: keyPair?.publicKeyHex ?? publicKeyHex,
            replaceExistingKey: true,
            tags: [],
          },
          material,
        ),
      );
      setTarget({
        clientId,
        name,
        previousProcess,
        privateKeyHex: keyPair?.privateKeyHex ?? null,
        problems: followUpProblems(response.post_commit),
        replacesKey: true,
      });
    } catch (reason) {
      setFailure(serverKeyErrorText(reason));
    } finally {
      setPending(false);
    }
  }

  async function close() {
    if (await install.confirmLeave()) onClose();
  }

  if (target) {
    return (
      <Sheet
        description={
          <>
            The old key no longer works. <InstallState install={install} />
          </>
        }
        footer={<Button onClick={() => void close()}>Close</Button>}
        keepOnOutsideClick
        onClose={() => void close()}
        open
        title={`Install ${name}`}
      >
        <InstallStep install={install} target={target} />
      </Sheet>
    );
  }
  return (
    <ConfirmationPrompt
      confirmDisabled={ownKeyInvalid}
      confirmLabel="Assign new key"
      detail={
        server?.status === "online"
          ? "The current key stops working at once: the server is disconnected and work running on it is lost. Name, tags and history stay. You then get a new install command."
          : "The current key stops working at once. Name, tags and history stay. You then get a new install command."
      }
      error={failure}
      onCancel={onClose}
      onConfirm={() => {
        setPending(true);
        void assign();
      }}
      open
      pending={pending}
      size="md"
      title={`Assign a new key to ${name}?`}
      tone={server?.status === "online" ? "danger" : "normal"}
    >
      <Disclosure
        label="Use my own public key"
        summary="A key is created automatically otherwise"
      >
        <Field
          error={
            ownKeyInvalid
              ? "This is not a public key. It has 64 characters, 0-9 and a-f."
              : undefined
          }
          label="Public key"
        >
          <TextInput
            autoComplete="off"
            code
            disabled={pending}
            onChange={(event) => setOwnKey(event.target.value)}
            value={ownKey}
          />
        </Field>
      </Disclosure>
    </ConfirmationPrompt>
  );
}
