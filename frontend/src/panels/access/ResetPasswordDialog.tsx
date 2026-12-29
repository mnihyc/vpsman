import { useState } from "react";
import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { useConsole } from "../../console/ConsoleContext";
import { errorText } from "../../errorText";
import type { OperatorView } from "../../types";
import { toast } from "../../ui/display";
import { NewPasswordField } from "./NewPasswordField";
import { MIN_PASSWORD_LENGTH } from "./passwords";
import { signPasswordReset } from "./teamActions";

/** Mount it for the person, unmount it on `onClose`. */
export function ResetPasswordDialog({
  onClose,
  operator,
}: {
  onClose: () => void;
  operator: OperatorView;
}) {
  const { dashboard, privilege } = useConsole();
  const [password, setPassword] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const own = operator.id === dashboard.operator?.id;
  const effects = [
    "All their sessions end now, and the next sign-in needs the new password.",
    operator.totp_enabled &&
      "Two-step sign-in is turned off and has to be set up again.",
    own && "This is your own account: you will be signed out here as well.",
  ].filter(Boolean);

  async function reset() {
    setFailure(null);
    try {
      const material = await privilege.ensure(
        `to reset the password of ${operator.username}`,
      );
      if (!material) return;
      await dashboard.resetOperatorPassword(
        operator.id,
        password,
        operator.role === "admin",
        await signPasswordReset(material, operator),
      );
      onClose();
      toast({
        detail: own ? undefined : "Give them the password over a safe channel.",
        title: `Password of ${operator.username} reset`,
      });
    } catch (reason) {
      setFailure(errorText(reason));
    } finally {
      setPending(false);
    }
  }

  return (
    <ConfirmationPrompt
      confirmDisabled={password.length < MIN_PASSWORD_LENGTH}
      confirmLabel="Reset password"
      detail={effects.join(" ")}
      error={failure}
      onCancel={onClose}
      onConfirm={() => {
        setPending(true);
        void reset();
      }}
      open
      pending={pending}
      size="md"
      title={`Reset the password of ${operator.username}?`}
      tone="danger"
    >
      <NewPasswordField
        disabled={pending}
        label="New password"
        onChange={setPassword}
        value={password}
      />
    </ConfirmationPrompt>
  );
}
