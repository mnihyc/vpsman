import { JOB_COMMAND_DISPLAY_GROUP_BY_COMMAND_TYPE } from "../../generated/protocolContracts";
import { commandTypeOf, needsConfirmation } from "../../runRequest";
import { quoteSelectorValue } from "../../searchExpression";
import { exactServerExpression, parseServerChoice } from "../../serverChoice";
import type {
  CommandTemplateRecord,
  JobOperation,
  UpsertCommandTemplateRequest,
} from "../../types";

/**
 * Saved commands: an operation with a name, and the servers it is meant for.
 * The API calls them command templates and knows one by name and servers.
 */

export type SavedFor = {
  kind: "client" | "global" | "provider" | "tag";
  value: string;
};

export const FOR_ANY_SERVER: SavedFor = { kind: "global", value: "" };

type SavedScope = Pick<CommandTemplateRecord, "scope_kind" | "scope_value">;

export function savedFor(saved: SavedScope): SavedFor {
  const value = saved.scope_value?.trim() ?? "";
  switch (saved.scope_kind) {
    case "client":
      return { kind: "client", value: value.replace(/^id:/, "") };
    case "provider":
      return { kind: "provider", value: value.replace(/^provider:/, "") };
    case "tag":
      return { kind: "tag", value: value.replace(/^tag:/, "") };
    default:
      return FOR_ANY_SERVER;
  }
}

/** The servers as a selector expression; empty when it is for any server. */
export function savedForExpression(saved: SavedScope): string {
  const { kind, value } = savedFor(saved);
  if (kind === "global" || !value) return "";
  if (kind === "client") return exactServerExpression([value]);
  return `${kind}:${quoteSelectorValue(value)}`;
}

/** Suggests what a command is for from the servers chosen right now. */
export function forFromServers(expression: string): SavedFor {
  const choice = parseServerChoice(expression);
  if (!choice || choice.all || choice.except.length > 0) return FOR_ANY_SERVER;
  const picked = choice.tags.length + choice.servers.length;
  if (picked !== 1) return FOR_ANY_SERVER;
  const [server] = choice.servers;
  if (server) return { kind: "client", value: server };
  const [tag] = choice.tags;
  return tag.toLowerCase().startsWith("provider:")
    ? { kind: "provider", value: tag.slice("provider:".length) }
    : { kind: "tag", value: tag };
}

export type SavedSettings = {
  forceUnprivileged: boolean;
  maxTimeoutSecs: number | null;
};

export function savedSettings(
  saved: Pick<CommandTemplateRecord, "defaults">,
): SavedSettings {
  const defaults = saved.defaults;
  const values =
    defaults && typeof defaults === "object" && !Array.isArray(defaults)
      ? defaults
      : {};
  return {
    forceUnprivileged: values.force_unprivileged === true,
    maxTimeoutSecs:
      typeof values.max_timeout_secs === "number"
        ? values.max_timeout_secs
        : null,
  };
}

/**
 * The API finds a command by its name and the exact stored scope, so a scope
 * that did not change is sent back as it was written.
 */
export function scopeOf(target: SavedFor, stored?: SavedScope): SavedScope {
  if (stored && isSame(savedFor(stored), target)) {
    return { scope_kind: stored.scope_kind, scope_value: stored.scope_value };
  }
  return {
    scope_kind: target.kind,
    scope_value: target.kind === "global" ? null : target.value.trim(),
  };
}

function isSame(left: SavedFor, right: SavedFor): boolean {
  return left.kind === right.kind && left.value === right.value.trim();
}

export function saveCommandRequest({
  forceUnprivileged,
  maxTimeoutSecs,
  name,
  operation,
  scope,
}: SavedSettings & {
  name: string;
  operation: JobOperation;
  scope: SavedScope;
}): UpsertCommandTemplateRequest {
  const confirmed = needsConfirmation(operation);
  return {
    name: name.trim(),
    scope_kind: scope.scope_kind,
    scope_value: scope.scope_value,
    display_group:
      JOB_COMMAND_DISPLAY_GROUP_BY_COMMAND_TYPE[commandTypeOf(operation)] ??
      null,
    operation,
    defaults: {
      confirmed,
      destructive: confirmed,
      force_unprivileged: forceUnprivileged,
      ...(maxTimeoutSecs === null ? {} : { max_timeout_secs: maxTimeoutSecs }),
    },
    confirmed: true,
  };
}

/** Whether saving would change this command or create another one beside it. */
export function sameIdentity(
  saved: CommandTemplateRecord,
  name: string,
  target: SavedFor,
): boolean {
  return saved.name === name.trim() && isSame(savedFor(saved), target);
}

/** "web copy", then "web copy 2", so a copy never replaces anything. */
export function copyName(name: string, taken: ReadonlySet<string>): string {
  const base = `${name} copy`;
  if (!taken.has(base)) return base;
  let number = 2;
  while (taken.has(`${base} ${number}`)) number += 1;
  return `${base} ${number}`;
}

export function saveProblems(
  name: string,
  target: SavedFor,
): { name?: string; value?: string } {
  const bytes = (text: string) => new TextEncoder().encode(text.trim()).length;
  return {
    ...(!name.trim()
      ? { name: "Enter a name" }
      : bytes(name) > 96
        ? { name: "The name is too long" }
        : {}),
    ...(target.kind !== "global" && !target.value.trim()
      ? { value: "Choose one" }
      : bytes(target.value) > 128
        ? { value: "This is too long" }
        : {}),
  };
}
