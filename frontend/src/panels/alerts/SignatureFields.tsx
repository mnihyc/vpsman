import { Field, Segmented, TextInput } from "../../ui/controls";
import { useLastOf } from "../../useLastOf";
import { FormRow } from "./FormRow";
import type { Signing } from "./webhookDraft";

const HELP =
  "Every message then carries the header X-Vpsman-Webhook-Signature. With the same key the receiver can check that it really comes from here (HMAC-SHA256 of the body).";

/** The key that signs every message. A stored key is never shown again. */
export function SignatureFields({
  onChange,
  problem,
  signed,
  signing,
}: {
  onChange: (signing: Signing) => void;
  problem: string | undefined;
  /** A key is stored already. */
  signed: boolean;
  signing: Signing;
}) {
  const lastOf = useLastOf(signing, signing.action);
  return (
    <>
      {signed && (
        <FormRow
          help={HELP}
          hint={
            signing.action === "keep" && "Signed. The stored key is not shown."
          }
          label="Signing key"
        >
          <Segmented
            label="Signing key"
            onChange={(action) =>
              onChange(
                action === "set"
                  ? (lastOf(action) ?? { action, key: "" })
                  : { action },
              )
            }
            options={[
              { label: "Keep", value: "keep" },
              { label: "Replace", value: "set" },
              { label: "Remove", value: "remove" },
            ]}
            value={signing.action}
          />
        </FormRow>
      )}
      {(!signed || signing.action === "set") && (
        <Field
          error={problem}
          help={signed ? undefined : HELP}
          hint="It is not shown again after saving, so store it with the receiver now."
          label={signed ? "New signing key" : "Signing key"}
          optional={!signed}
        >
          <TextInput
            autoComplete="new-password"
            onChange={(event) =>
              onChange(
                event.target.value || signed
                  ? { action: "set", key: event.target.value }
                  : { action: "keep" },
              )
            }
            type="password"
            value={signing.action === "set" ? signing.key : ""}
          />
        </Field>
      )}
    </>
  );
}
