import { useState } from "react";
import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { Button, Field, TextInput } from "../../ui/controls";
import { toast } from "../../ui/display";
import { Dialog } from "../../ui/overlays";
import { FollowUpNotice } from "./InstallStep";
import { signKeyRevocation } from "./keyActions";
import {
  followUpProblems,
  serverKeyErrorText,
  type FollowUpProblem,
} from "./serverKeys";

/** The API keeps up to this many characters of a reason. */
const REASON_LIMIT = 1024;

/**
 * Locks one server out for good, until it gets a new key. Mount it for the
 * server, unmount it on `onClose`.
 */
export function RevokeKeyDialog({
  clientId,
  onClose,
}: {
  clientId: string;
  onClose: () => void;
}) {
  const { dashboard, privilege } = useConsole();
  const name = useServers().name(clientId);
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [unfinished, setUnfinished] = useState<FollowUpProblem[]>([]);

  async function revoke() {
    setFailure(null);
    try {
      const material = await privilege.ensure(`to revoke the key of ${name}`);
      if (!material) return;
      const response = await dashboard.revokeClientKey(
        clientId,
        reason.trim() || null,
        true,
        await signKeyRevocation(clientId, material),
      );
      const problems = followUpProblems(response.post_commit);
      toast({ title: `Key of ${name} revoked` });
      if (problems.length > 0) setUnfinished(problems);
      else onClose();
    } catch (problem) {
      setFailure(serverKeyErrorText(problem));
    } finally {
      setPending(false);
    }
  }

  if (unfinished.length > 0) {
    return (
      <Dialog
        footer={<Button onClick={onClose}>Close</Button>}
        onClose={onClose}
        open
        title={`Key of ${name} revoked`}
      >
        <FollowUpNotice problems={unfinished} />
      </Dialog>
    );
  }
  return (
    <ConfirmationPrompt
      confirmLabel="Revoke key"
      detail="The server is disconnected at once and cannot connect again. Work running on it is lost. Its name, tags and history stay. To bring it back, assign a new key and install the agent again."
      error={failure}
      onCancel={onClose}
      onConfirm={() => {
        setPending(true);
        void revoke();
      }}
      open
      pending={pending}
      size="md"
      title={`Revoke the key of ${name}?`}
      tone="danger"
    >
      <Field
        hint="Kept in the activity log and with the retired key."
        label="Reason"
        optional
      >
        <TextInput
          disabled={pending}
          maxLength={REASON_LIMIT}
          onChange={(event) => setReason(event.target.value)}
          value={reason}
        />
      </Field>
    </ConfirmationPrompt>
  );
}
