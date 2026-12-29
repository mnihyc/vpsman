import { Eye, EyeOff } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { apiErrorFromResponse, apiFetch, apiJsonFromResponse } from "../api";
import { authSessionEnvironmentError, captureAuthBoundary } from "../authSession";
import { errorText } from "../errorText";
import type { AuthResponse } from "../types";
import { Button, Field, IconButton, TextInput } from "../ui/controls";
import { LoadingRows, Notice } from "../ui/display";
import {
  accountExists,
  signInErrorText,
  signInProblems,
  signInRequest,
  type SignInDraft,
  type SignInMode,
  type SignInProblems,
} from "./access/signIn";
import { useLateFocus } from "./access/useLateFocus";
import "../ui/pages/access.css";

const EMPTY: SignInDraft = { code: "", password: "", username: "" };

/** Sign-in, or the first account of a new control plane. */
export function AuthPanel({
  apiError,
  onAuth,
  sessionNotice,
}: {
  apiError: string | null;
  onAuth: (auth: AuthResponse, expectedBoundary?: string) => Promise<void>;
  sessionNotice: string | null;
}) {
  const [mode, setMode] = useState<SignInMode | null>(null);
  /** Why it is not known whether an account exists yet. */
  const [checkFailure, setCheckFailure] = useState<string | null>(null);
  /** What happened before this page appeared. */
  const [notice, setNotice] = useState(apiError);

  const check = useCallback(async (isCurrent: () => boolean) => {
    try {
      const response = await apiFetch("/api/v1/auth/bootstrap-status", {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw await apiErrorFromResponse(response);
      const status = await apiJsonFromResponse<{ bootstrap_required: boolean }>(
        response,
        "GET /api/v1/auth/bootstrap-status",
      );
      if (!isCurrent()) return;
      setCheckFailure(null);
      setMode(status.bootstrap_required ? "first-run" : "sign-in");
    } catch (reason) {
      if (!isCurrent()) return;
      setCheckFailure(errorText(reason));
      setMode("sign-in");
    }
  }, []);

  useEffect(() => {
    document.title = "Sign in · vpsman";
  }, []);

  useEffect(() => {
    let current = true;
    void check(() => current);
    return () => {
      current = false;
    };
  }, [check]);

  return (
    <main className="accSignIn">
      <div className="accSignInCard">
        <p className="brand">
          <img alt="" src="/favicon.svg" />
          <span>vpsman</span>
        </p>
        {mode === null ? (
          <LoadingRows label="Connecting to the control plane" rows={3} />
        ) : (
          <SignInForm
            checkFailure={checkFailure}
            key={mode}
            mode={mode}
            notice={sessionNotice ?? notice}
            onAccountExists={(message) => {
              setNotice(message);
              setMode("sign-in");
            }}
            onAuth={onAuth}
            onCheckAgain={() => check(() => true)}
          />
        )}
      </div>
    </main>
  );
}

function SignInForm({
  checkFailure,
  mode,
  notice,
  onAccountExists,
  onAuth,
  onCheckAgain,
}: {
  checkFailure: string | null;
  mode: SignInMode;
  notice: string | null;
  onAccountExists: (message: string) => void;
  onAuth: (auth: AuthResponse, expectedBoundary?: string) => Promise<void>;
  onCheckAgain: () => Promise<void>;
}) {
  const firstRun = mode === "first-run";
  const [draft, setDraft] = useState(EMPTY);
  const [problems, setProblems] = useState<SignInProblems>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [shown, setShown] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const busyRef = useRef(false);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const unsuitable = authSessionEnvironmentError();

  useEffect(() => usernameRef.current?.focus(), []);
  const focusPassword = useLateFocus(!busy, () => {
    passwordRef.current?.focus();
    passwordRef.current?.select();
  });

  const set = (change: Partial<SignInDraft>) => {
    setDraft({ ...draft, ...change });
    setProblems({});
  };

  function watchCapsLock(event: KeyboardEvent<HTMLInputElement>) {
    setCapsLock(event.getModifierState("CapsLock"));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (authSessionEnvironmentError() || busyRef.current) return;
    const found = signInProblems(draft, mode);
    setProblems(found);
    if (Object.keys(found).length > 0) {
      const first = found.username
        ? usernameRef
        : found.password
          ? passwordRef
          : codeRef;
      first.current?.focus();
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setFailure(null);
    // Another tab may sign in or out meanwhile; that then wins over this.
    const expectedBoundary = captureAuthBoundary();
    const { body, path } = signInRequest(draft, mode);
    try {
      const response = await apiFetch(path, {
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      if (!response.ok) throw await apiErrorFromResponse(response);
      await onAuth(
        await apiJsonFromResponse<AuthResponse>(response, `POST ${path}`),
        expectedBoundary,
      );
      setDraft(EMPTY);
    } catch (reason) {
      if (accountExists(reason, mode)) {
        onAccountExists(
          "Somebody has already created the first account. Sign in with it.",
        );
        return;
      }
      setFailure(signInErrorText(reason));
      // A code is good for half a minute; the next try needs a new one.
      setDraft((current) => ({ ...current, code: "" }));
      focusPassword();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <form
      aria-labelledby={titleId}
      className="stack"
      noValidate
      onSubmit={(event) => void submit(event)}
    >
      <div>
        <h1 id={titleId}>{firstRun ? "Create the first admin account" : "Sign in"}</h1>
        {firstRun && (
          <p className="muted">
            This control plane has no accounts yet. This one can do everything,
            including adding others.
          </p>
        )}
      </div>
      {notice && !failure && <Notice tone="warn">{notice}</Notice>}
      {unsuitable && <Notice tone="bad">{unsuitable}</Notice>}
      {failure && !unsuitable && <Notice tone="bad">{failure}</Notice>}
      {checkFailure && !failure && !unsuitable && (
        <Notice
          action={
            <Button
              busy={checking}
              onClick={() => {
                setChecking(true);
                void onCheckAgain().finally(() => setChecking(false));
              }}
              size="sm"
            >
              Try again
            </Button>
          }
          title="Signing in may not work right now"
          tone="warn"
        >
          {checkFailure}
        </Notice>
      )}
      <Field error={problems.username} label="Username">
        <TextInput
          autoCapitalize="none"
          autoComplete="username"
          disabled={busy}
          name="username"
          onChange={(event) => set({ username: event.target.value })}
          ref={usernameRef}
          spellCheck={false}
          value={draft.username}
        />
      </Field>
      <Field
        error={problems.password}
        hint={
          capsLock
            ? "Caps Lock is on."
            : firstRun && !problems.password
              ? "At least 12 characters."
              : undefined
        }
        label="Password"
      >
        <TextInput
          autoComplete={firstRun ? "new-password" : "current-password"}
          disabled={busy}
          name="password"
          onBlur={() => setCapsLock(false)}
          onChange={(event) => set({ password: event.target.value })}
          onKeyDown={watchCapsLock}
          onKeyUp={watchCapsLock}
          ref={passwordRef}
          type={shown ? "text" : "password"}
          unit={
            <IconButton
              icon={shown ? EyeOff : Eye}
              label={shown ? "Hide what I typed" : "Show what I typed"}
              onClick={() => setShown(!shown)}
              size="sm"
            />
          }
          value={draft.password}
        />
      </Field>
      {!firstRun && (
        <Field
          error={problems.code}
          hint="Only if two-step sign-in is on for your account."
          label="Authentication code"
        >
          <TextInput
            autoComplete="one-time-code"
            code
            disabled={busy}
            inputMode="numeric"
            name="totp_code"
            onChange={(event) =>
              // Apps show and copy it as "123 456".
              set({ code: event.target.value.replace(/\D/g, "").slice(0, 6) })
            }
            ref={codeRef}
            value={draft.code}
          />
        </Field>
      )}
      <Button
        busy={busy}
        disabledReason={unsuitable}
        type="submit"
        variant="primary"
        wide
      >
        {firstRun ? "Create account" : "Sign in"}
      </Button>
    </form>
  );
}
