import { normalizeHex } from "../../privilege";
import { MIN_VAULT_PASSPHRASE_LENGTH } from "../../vault";

export type UnlockMethod = "passphrase" | "password";

export type UnlockDraft = {
  newPassphrase: string;
  passphrase: string;
  remember: boolean;
  salt: string;
  superPassword: string;
};

export type UnlockField = Exclude<keyof UnlockDraft, "remember">;

export const EMPTY_UNLOCK_DRAFT: UnlockDraft = {
  newPassphrase: "",
  passphrase: "",
  remember: false,
  salt: "",
  superPassword: "",
};

/**
 * The control plane prints and stores the salt as a whole line,
 * `export VPSMAN_SUPER_SALT_HEX=...`, so that line is accepted as well.
 */
export function readSalt(input: string): string | null {
  const value = input
    .trim()
    .replace(/^(?:export\s+)?VPSMAN_SUPER_SALT_HEX\s*=\s*/i, "")
    .replace(/^(["'])(.*)\1$/, "$2");
  try {
    return normalizeHex(value);
  } catch {
    return null;
  }
}

/** What is still missing, in the order the fields are shown. */
export function unlockProblems(
  method: UnlockMethod,
  draft: UnlockDraft,
): Array<[UnlockField, string]> {
  if (method === "passphrase") {
    return draft.passphrase ? [] : [["passphrase", "Enter the passphrase."]];
  }
  const problems: Array<[UnlockField, string]> = [];
  if (!draft.superPassword) {
    problems.push(["superPassword", "Enter the super password."]);
  }
  if (!draft.salt.trim()) {
    problems.push(["salt", "Enter the salt."]);
  } else if (readSalt(draft.salt) === null) {
    problems.push([
      "salt",
      "This is not a salt. It has only the digits 0-9 and the letters a-f.",
    ]);
  }
  if (
    draft.remember &&
    draft.newPassphrase.length < MIN_VAULT_PASSPHRASE_LENGTH
  ) {
    problems.push([
      "newPassphrase",
      `Use at least ${MIN_VAULT_PASSPHRASE_LENGTH} characters.`,
    ]);
  }
  return problems;
}

/** Why the unlock saved in this browser could not be opened. */
export function savedUnlockProblem(failure: unknown): string {
  // Browsers report a wrong passphrase as an OperationError without any text.
  if (failure instanceof Error && failure.name === "OperationError") {
    return "That passphrase does not open the saved unlock.";
  }
  if (failure instanceof Error && failure.message.startsWith("WebCrypto")) {
    return "This page needs HTTPS (or localhost) and a current browser to unlock.";
  }
  return "The saved unlock is damaged. Remove it and use the super password.";
}
