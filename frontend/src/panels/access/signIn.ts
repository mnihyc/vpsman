import { ApiResponseError } from "../../api";
import { errorText } from "../../errorText";
import { MIN_PASSWORD_LENGTH } from "./passwords";

/** Decided by the control plane, never by the person. */
export type SignInMode = "first-run" | "sign-in";

export type SignInDraft = {
  code: string;
  password: string;
  username: string;
};

export type SignInProblems = Partial<Record<keyof SignInDraft, string>>;

/** What would be refused anyway, found before anything is sent. */
export function signInProblems(
  draft: SignInDraft,
  mode: SignInMode,
): SignInProblems {
  const problems: SignInProblems = {};
  if (!draft.username) problems.username = "Enter your username.";
  if (draft.password.length < MIN_PASSWORD_LENGTH) {
    problems.password =
      mode === "first-run"
        ? `Use at least ${MIN_PASSWORD_LENGTH} characters.`
        : draft.password
          ? `Passwords have at least ${MIN_PASSWORD_LENGTH} characters.`
          : "Enter your password.";
  }
  if (draft.code && !/^\d{6}$/.test(draft.code)) {
    problems.code = "The code has 6 digits.";
  }
  return problems;
}

export function signInRequest(
  draft: SignInDraft,
  mode: SignInMode,
): { body: Record<string, string>; path: string } {
  const body: Record<string, string> = {
    password: draft.password,
    username: draft.username,
  };
  if (mode === "sign-in" && draft.code) body.totp_code = draft.code;
  return {
    body,
    path: mode === "sign-in" ? "/api/v1/auth/login" : "/api/v1/auth/bootstrap",
  };
}

/** Why the control plane refused. It never says which of the three is wrong. */
export function signInErrorText(error: unknown): string {
  if (error instanceof ApiResponseError) {
    if (error.status === 401) {
      return "Username, password or code is wrong. With two-step sign-in, enter the newest code; each one works only once.";
    }
    if (error.status === 429) {
      return "Too many attempts. Wait a few minutes before you try again.";
    }
  }
  return errorText(error);
}

/** Somebody else was faster while the first account was being typed in. */
export function accountExists(error: unknown, mode: SignInMode): boolean {
  return (
    mode === "first-run" &&
    error instanceof ApiResponseError &&
    error.status === 409
  );
}
