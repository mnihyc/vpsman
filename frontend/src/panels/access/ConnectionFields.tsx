import { Field, TextArea, TextInput } from "../../ui/controls";
import type { Connection, ConnectionProblems } from "./connection";

export function ConnectionFields({
  connection,
  disabled,
  onChange,
  problems,
}: {
  connection: Connection;
  disabled?: boolean;
  onChange: (connection: Connection) => void;
  problems: ConnectionProblems;
}) {
  return (
    <>
      <Field
        error={problems.publicKeyHex}
        hint={
          <>
            Printed when the control plane first started, and kept there in{" "}
            <code>config/secrets/vpsman_gateway_public_key_hex</code>.
          </>
        }
        label="Gateway public key"
      >
        <TextInput
          autoComplete="off"
          code
          disabled={disabled}
          name="gateway_server_public_key_hex"
          onChange={(event) =>
            onChange({ ...connection, publicKeyHex: event.target.value })
          }
          value={connection.publicKeyHex}
        />
      </Field>
      <Field
        error={problems.addresses}
        hint="Host and port, one address per line. Agents try the first one first."
        label="Gateway addresses"
      >
        <TextArea
          code
          disabled={disabled}
          name="gateway_endpoints"
          onChange={(event) =>
            onChange({ ...connection, addresses: event.target.value })
          }
          placeholder="gw.example.com:9443"
          rows={2}
          value={connection.addresses}
        />
      </Field>
    </>
  );
}
