import { useId, useRef, useState, type FormEvent } from "react";
import { useConfirm } from "../../console/confirm";
import { useConsole } from "../../console/ConsoleContext";
import { useUnsavedGuard } from "../../console/navigation";
import { ApiResponseError } from "../../api";
import { errorText } from "../../errorText";
import { Button, Field, TextInput } from "../../ui/controls";
import { Notice, toast } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { showFirstMistake } from "../../ui/firstMistake";
import {
  accessChange,
  accessProblems,
  newAccessDraft,
  sameAccess,
  type AccessProblems,
} from "./accessDraft";
import { AccessEditor } from "./AccessEditor";
import { NewPasswordField } from "./NewPasswordField";
import { MIN_PASSWORD_LENGTH } from "./passwords";
import { signOperatorCreate } from "./teamActions";
import { useLateFocus } from "./useLateFocus";

export function AddOperatorSheet({
  onClose,
  open,
}: {
  onClose: () => void;
  open: boolean;
}) {
  return open ? <AddOperator onClose={onClose} /> : null;
}

function AddOperator({ onClose }: { onClose: () => void }) {
  const { dashboard, privilege } = useConsole();
  const confirm = useConfirm();
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [access, setAccess] = useState(() => newAccessDraft("operator"));
  const [problems, setProblems] = useState<
    AccessProblems & { password?: string; username?: string }
  >({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const changed =
    username.trim() !== "" ||
    password !== "" ||
    !sameAccess(access, newAccessDraft("operator"));
  useUnsavedGuard(changed, "The new operator has not been added yet.");

  const focusProblem = useLateFocus(!busy, () => {
    showFirstMistake(formRef.current);
  });

  async function add(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const name = username.trim();
    const found: typeof problems = accessProblems(access);
    if (!name) found.username = "Enter a username.";
    if (password.length < MIN_PASSWORD_LENGTH) {
      found.password = `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
    }
    setProblems(found);
    setFailure(null);
    if (Object.keys(found).length > 0) {
      focusProblem();
      return;
    }
    const change = accessChange(access);
    const material = await privilege.ensure(`to add ${name}`);
    if (!material) return;
    setBusy(true);
    try {
      await dashboard.createOperator(
        name,
        change.role,
        password,
        change.scopes,
        change.sessionRefreshTtlSecs,
        change.role === "admin",
        await signOperatorCreate(material, name, change),
      );
    } catch (reason) {
      setBusy(false);
      if (
        reason instanceof ApiResponseError &&
        reason.code === "operator_username_exists"
      ) {
        setProblems({
          username:
            "This username is taken. The names of deleted accounts stay reserved.",
        });
        focusProblem();
      } else {
        setFailure(errorText(reason));
      }
      return;
    }
    onClose();
    toast({
      detail: "Give them the password over a safe channel.",
      title: `${name} added`,
    });
  }

  async function close() {
    if (
      !changed ||
      (await confirm({
        cancelLabel: "Keep editing",
        confirmLabel: "Discard",
        detail: "The account has not been added yet.",
        run: () => undefined,
        title: "Discard this operator?",
        tone: "warning",
      }))
    ) {
      onClose();
    }
  }

  return (
    <Sheet
      closeDisabled={busy}
      footer={
        <>
          <Button disabled={busy} onClick={() => void close()}>
            Cancel
          </Button>
          <Button busy={busy} form={formId} type="submit" variant="primary">
            Add operator
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={() => void close()}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        formRef.current?.querySelector<HTMLElement>("input")?.focus();
      }}
      open
      size="lg"
      title="Add operator"
    >
      <form
        autoComplete="off"
        className="stack"
        id={formId}
        noValidate
        onSubmit={(event) => void add(event)}
        ref={formRef}
      >
        {failure && (
          <Notice title="The operator was not added" tone="bad">
            {failure}
          </Notice>
        )}
        <Field
          error={problems.username}
          hint="Used to sign in. It cannot be changed later."
          label="Username"
        >
          <TextInput
            autoComplete="off"
            disabled={busy}
            name="username"
            onChange={(event) => {
              setUsername(event.target.value);
              setProblems({ ...problems, username: undefined });
            }}
            value={username}
          />
        </Field>
        <NewPasswordField
          disabled={busy}
          error={problems.password}
          label="Password"
          onChange={(value) => {
            setPassword(value);
            setProblems({ ...problems, password: undefined });
          }}
          value={password}
        />
        <AccessEditor
          disabled={busy}
          draft={access}
          onChange={(next) => {
            setAccess(next);
            setProblems({
              password: problems.password,
              username: problems.username,
            });
          }}
          problems={problems}
        />
        {access.role === "admin" && (
          <Notice tone="warn">
            An admin can change everything here, including this team. Ask them
            to turn on two-step sign-in.
          </Notice>
        )}
      </form>
    </Sheet>
  );
}
