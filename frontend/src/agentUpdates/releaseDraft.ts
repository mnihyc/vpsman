import type {
  CreateAgentUpdateReleaseRequest,
  SuiteConfigResponse,
} from "../types";

/** The form that registers an agent build. Every field is text as typed. */
export type ReleaseDraft = {
  channel: string;
  name: string;
  notes: string;
  rollbackSha256: string;
  rollbackSize: string;
  rollbackUrl: string;
  sha256: string;
  size: string;
  url: string;
  version: string;
};

export const NEW_RELEASE: ReleaseDraft = {
  channel: "stable",
  name: "vpsman-agent",
  notes: "",
  rollbackSha256: "",
  rollbackSize: "",
  rollbackUrl: "",
  sha256: "",
  size: "",
  url: "",
  version: "",
};

type ReleaseProblems = Partial<Record<keyof ReleaseDraft, string>>;

/* Limits of the API (routes_update_releases.rs). */
const NAME_MAX_BYTES = 80;
const CHANNEL_MAX_BYTES = 32;
const NOTES_MAX_BYTES = 1024;
const URL_MAX_BYTES = 2048;
const FILE_MAX_BYTES = 16 * 1024 * 1024;

const bytes = (text: string) => new TextEncoder().encode(text).length;

function wordProblem(text: string, max: number): string | null {
  const word = text.trim();
  if (!word) return "Needed";
  if (bytes(word) > max) return `At most ${max} characters`;
  return /[/\\\p{Cc}]/u.test(word) ? "No slashes" : null;
}

function urlProblem(text: string): string | null {
  const url = text.trim();
  if (!url.startsWith("https://")) return "Has to start with https://";
  return bytes(url) > URL_MAX_BYTES ? "This address is too long" : null;
}

function hashProblem(text: string): string | null {
  return /^[0-9a-f]{64}$/i.test(text.trim())
    ? null
    : "Has to be 64 characters, 0-9 and a-f";
}

function sizeProblem(text: string): string | null {
  const size = text.trim();
  if (!size) return null;
  const value = Number(size);
  return Number.isSafeInteger(value) && value > 0 && value <= FILE_MAX_BYTES
    ? null
    : "A number of bytes, at most 16 MiB";
}

export function hasRollback(draft: ReleaseDraft): boolean {
  return Boolean(
    draft.rollbackUrl.trim() ||
      draft.rollbackSha256.trim() ||
      draft.rollbackSize.trim(),
  );
}

export function releaseProblems(draft: ReleaseDraft): ReleaseProblems {
  const found: Record<keyof ReleaseDraft, string | null> = {
    channel: draft.channel.trim()
      ? wordProblem(draft.channel, CHANNEL_MAX_BYTES)
      : null,
    name: wordProblem(draft.name, NAME_MAX_BYTES),
    notes:
      bytes(draft.notes.trim()) > NOTES_MAX_BYTES
        ? `At most ${NOTES_MAX_BYTES} characters`
        : null,
    rollbackSha256: hasRollback(draft)
      ? hashProblem(draft.rollbackSha256)
      : null,
    rollbackSize: hasRollback(draft) ? sizeProblem(draft.rollbackSize) : null,
    rollbackUrl: hasRollback(draft) ? urlProblem(draft.rollbackUrl) : null,
    sha256: hashProblem(draft.sha256),
    size: sizeProblem(draft.size),
    url: urlProblem(draft.url),
    version: wordProblem(draft.version, NAME_MAX_BYTES),
  };
  return Object.fromEntries(
    Object.entries(found).filter(([, problem]) => problem !== null),
  );
}

export function releaseRequest(
  draft: ReleaseDraft,
): CreateAgentUpdateReleaseRequest {
  const rollback = hasRollback(draft);
  const size = (text: string) => (text.trim() ? Number(text.trim()) : null);
  return {
    name: draft.name.trim(),
    version: draft.version.trim(),
    channel: draft.channel.trim() || NEW_RELEASE.channel,
    artifact_url: draft.url.trim(),
    artifact_sha256_hex: draft.sha256.trim().toLowerCase(),
    rollback_artifact_sha256_hex: rollback
      ? draft.rollbackSha256.trim().toLowerCase()
      : null,
    rollback_artifact_url: rollback ? draft.rollbackUrl.trim() : null,
    rollback_size_bytes: rollback ? size(draft.rollbackSize) : null,
    size_bytes: size(draft.size),
    notes: draft.notes.trim() || null,
    confirmed: true,
  };
}

/**
 * Whether servers may install a build that is not registered, in one
 * sentence. Only what the control plane says is stated, never a guess.
 */
export function registrationRule({
  admin,
  config,
  error,
}: {
  admin: boolean;
  config: SuiteConfigResponse | null;
  error: string | null;
}): string | null {
  if (!admin) {
    return "Only an admin can see whether other builds are allowed";
  }
  switch (config?.effective_require_registered_agent_updates) {
    case true:
      return "Servers may only install these";
    case false:
      return "Servers may also install others";
    default:
      return error ? "Whether others are allowed could not be read" : null;
  }
}
