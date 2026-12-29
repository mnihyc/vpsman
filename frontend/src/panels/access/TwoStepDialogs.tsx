import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { renderSVG } from "uqr";
import { ApiResponseError } from "../../api";
import { useConsole } from "../../console/ConsoleContext";
import { errorText } from "../../errorText";
import type { TotpSetupResponse } from "../../types";
import { Button, Field, TextInput } from "../../ui/controls";
import { CopyValue, Notice, toast } from "../../ui/display";
import { Dialog } from "../../ui/overlays";

const CODE_LENGTH = 6;

const ERRORS: Record<string, string> = {
  invalid_totp_code: "Enter the 6 digits the app shows.",
  // Every password has at least 12 characters, so this one cannot be right.
  password_too_short: "The password is wrong.",
  totp_already_enabled: "Two-step sign-in is already on. Reload the page.",
  totp_not_configured: "This setup is no longer valid. Go back and start again.",
};

/** The control plane refuses all of it at once; `refused` says what was asked. */
function twoStepError(reason: unknown, refused: string): string {
  if (!(reason instanceof ApiResponseError)) return errorText(reason);
  return reason.code === "invalid_totp_credentials"
    ? refused
    : (ERRORS[reason.code] ?? errorText(reason));
}

/**
 * Turns on two-step sign-in for the person who is signed in: password, then
 * the QR code and the first code from the app. Mount it per account, so that
 * a change of account drops everything typed and every answer still on its way.
 */
export function TwoStepSetupDialog({ onClose }: { onClose: () => void }) {
  const { dashboard } = useConsole();
  const operator = dashboard.operator;
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const goneRef = useRef(false);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<TotpSetupResponse | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    goneRef.current = false;
    return () => {
      goneRef.current = true;
    };
  }, []);
  useEffect(() => {
    formRef.current?.querySelector<HTMLElement>("input:not([hidden])")?.focus();
  }, [setup]);

  async function next(event: FormEvent) {
    event.preventDefault();
    if (busy || !operator) return;
    setBusy(true);
    setFailure(null);
    try {
      if (!setup) {
        const started = await dashboard.setupTotp(password);
        if (goneRef.current) return;
        if (started.operator_id !== operator.id) {
          throw new Error(
            "The answer was for another account, so it was not used. Reload the page and try again.",
          );
        }
        setSetup(started);
      } else {
        await dashboard.confirmTotp(password, code);
        if (goneRef.current) return;
        onClose();
        toast({ title: "Two-step sign-in is on" });
      }
    } catch (reason) {
      if (goneRef.current) return;
      // A wrong code keeps the QR code, so the next one can be tried.
      setFailure(
        twoStepError(
          reason,
          setup
            ? "The code is wrong. Use the newest one from the app."
            : "The password is wrong.",
        ),
      );
      const field = formRef.current?.querySelector<HTMLInputElement>(
        "input:not([hidden])",
      );
      field?.focus();
      field?.select();
    } finally {
      if (!goneRef.current) setBusy(false);
    }
  }

  return (
    <Dialog
      footer={
        <>
          {setup ? (
            <Button
              disabled={busy}
              onClick={() => {
                // The QR code belongs to the password it was asked for with.
                setSetup(null);
                setCode("");
                setFailure(null);
              }}
            >
              Back
            </Button>
          ) : (
            <Button onClick={onClose}>Cancel</Button>
          )}
          <Button
            busy={busy}
            disabledReason={
              setup
                ? code.length < CODE_LENGTH && ERRORS.invalid_totp_code
                : !password && "Enter your password first."
            }
            form={formId}
            type="submit"
            variant="primary"
          >
            {setup ? "Turn on" : "Continue"}
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={onClose}
      onOpenAutoFocus={(event) => event.preventDefault()}
      open
      title="Set up two-step sign-in"
    >
      <form
        className="stack"
        id={formId}
        onSubmit={(event) => void next(event)}
        ref={formRef}
      >
        {failure && <Notice tone="bad">{failure}</Notice>}
        {setup ? (
          <>
            <p>
              Scan this with an authenticator app on your phone, then enter the
              code it shows.
            </p>
            <SetupCode setup={setup} />
            <CodeField checking={busy} onChange={setCode} value={code} />
          </>
        ) : (
          <>
            <p>
              From then on, signing in needs your password and a code from your
              phone.
            </p>
            <PasswordField
              checking={busy}
              onChange={setPassword}
              username={operator?.username ?? ""}
              value={password}
            />
          </>
        )}
      </form>
    </Dialog>
  );
}

export function TwoStepOffDialog({ onClose }: { onClose: () => void }) {
  const { dashboard } = useConsole();
  const formId = useId();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function turnOff(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      await dashboard.disableTotp(password, code);
      onClose();
      toast({ title: "Two-step sign-in is off" });
    } catch (reason) {
      setFailure(
        twoStepError(
          reason,
          "The password or the code is wrong. Each code works only once, so wait for the next one if you just used it.",
        ),
      );
      setBusy(false);
    }
  }

  return (
    <Dialog
      closeDisabled={busy}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            busy={busy}
            disabled={!password || code.length < CODE_LENGTH}
            form={formId}
            type="submit"
            variant="danger"
          >
            Turn off
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={onClose}
      open
      title="Turn off two-step sign-in?"
    >
      <form
        className="stack"
        id={formId}
        onSubmit={(event) => void turnOff(event)}
      >
        <p>Anyone who knows your password can then sign in as you.</p>
        {failure && <Notice tone="bad">{failure}</Notice>}
        <PasswordField
          checking={busy}
          onChange={setPassword}
          username={dashboard.operator?.username ?? ""}
          value={password}
        />
        <CodeField checking={busy} onChange={setCode} value={code} />
      </form>
    </Dialog>
  );
}

function PasswordField({
  checking,
  onChange,
  username,
  value,
}: {
  checking: boolean;
  onChange: (value: string) => void;
  username: string;
  value: string;
}) {
  return (
    <>
      {/* Tells password managers which account the password belongs to. */}
      <input
        autoComplete="username"
        hidden
        name="username"
        readOnly
        value={username}
      />
      <Field label="Your password">
        <TextInput
          autoComplete="current-password"
          name="password"
          onChange={(event) => onChange(event.target.value)}
          readOnly={checking}
          type="password"
          value={value}
        />
      </Field>
    </>
  );
}

function CodeField({
  checking,
  onChange,
  value,
}: {
  checking: boolean;
  onChange: (value: string) => void;
  value: string;
}) {
  return (
    <Field label="Code from the app">
      <TextInput
        autoComplete="one-time-code"
        code
        inputMode="numeric"
        name="totp_code"
        onChange={(event) =>
          // Apps show and copy it as "123 456".
          onChange(event.target.value.replace(/\D/g, "").slice(0, CODE_LENGTH))
        }
        readOnly={checking}
        value={value}
      />
    </Field>
  );
}

/** Drawn in the browser: the secret in it is never sent anywhere. */
function SetupCode({ setup }: { setup: TotpSetupResponse }) {
  const image = useMemo(() => {
    try {
      const svg = renderSVG(setup.otpauth_uri, {
        blackColor: "#17233f",
        border: 2,
        ecc: "M",
        pixelSize: 5,
        whiteColor: "#ffffff",
      });
      return `data:image/svg+xml,${encodeURIComponent(svg)}`;
    } catch {
      return null;
    }
  }, [setup.otpauth_uri]);
  return (
    <div className="accSetupCode">
      {image ? (
        <img alt="QR code for your authenticator app" src={image} />
      ) : (
        <Notice tone="warn">
          The QR code could not be drawn. Enter the key by hand.
        </Notice>
      )}
      <div className="stack" data-gap="sm">
        <span className="muted">Or enter this key by hand:</span>
        <CopyValue label="key" value={setup.secret_base32} />
        <span className="muted">
          {`Time-based, ${setup.digits} digits, every ${setup.period_secs} seconds, ${setup.algorithm}`}
        </span>
      </div>
    </div>
  );
}
