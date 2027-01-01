import type { FileOwnershipPolicy } from "../../../types";
import { Field, Select, TextInput } from "../../../ui/controls";
import type { UploadOptions } from "../files/fileActions";

type Props = Pick<UploadOptions, "owner" | "group" | "ownershipPolicy"> & {
  setOwner: (value: string) => void;
  setGroup: (value: string) => void;
  setOwnershipPolicy: (value: FileOwnershipPolicy) => void;
  error: string | null;
};

export function UploadOwnershipFields({
  owner,
  group,
  ownershipPolicy,
  setOwner,
  setGroup,
  setOwnershipPolicy,
  error,
}: Props) {
  return (
    <>
      <Field
        error={error}
        help="A name or a number. Empty: the agent's user."
        label="User"
        optional
      >
        <TextInput
          autoComplete="off"
          code
          onChange={(event) => setOwner(event.target.value)}
          value={owner}
        />
      </Field>
      <Field label="Group" optional>
        <TextInput
          autoComplete="off"
          code
          onChange={(event) => setGroup(event.target.value)}
          value={group}
        />
      </Field>
      {(owner.trim() || group.trim()) && (
        <Field label="If the server does not know them">
          <Select
            onChange={(event) =>
              setOwnershipPolicy(event.target.value as FileOwnershipPolicy)
            }
            options={[
              { label: "Do not upload", value: "fail" },
              { label: "Upload without them", value: "ignore" },
            ]}
            value={ownershipPolicy}
          />
        </Field>
      )}
    </>
  );
}
