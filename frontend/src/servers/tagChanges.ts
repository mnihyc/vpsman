import {
  buildPrivilegeAssertion,
  canonicalDbPrivilegeIntent,
  type PrivilegeAssertion,
  type PrivilegeMaterial,
} from "../privilege";
import { selectorExpressionForClientIds } from "../searchExpression";
import type {
  AgentView,
  BulkTagMutationRequest,
  FleetAlertPolicyRecord,
  ScheduleRecord,
} from "../types";

/* Requests ------------------------------------------------------------------- */

/** What preview, signature and change have in common, word for word. */
export type FrozenTagChange = Pick<
  BulkTagMutationRequest,
  "action" | "selector_expression" | "tag" | "target_client_ids"
>;

/** The servers in a fixed order, however the list on screen is sorted. */
export function freezeTagChange(
  action: "add" | "remove",
  tag: string,
  servers: ReadonlyArray<{ id: string }>,
): FrozenTagChange {
  const ids = servers.map((server) => server.id).sort();
  return {
    action,
    selector_expression: selectorExpressionForClientIds(ids),
    tag,
    target_client_ids: ids,
  };
}

export function tagPreviewRequest(
  change: FrozenTagChange,
): BulkTagMutationRequest {
  return { ...change, confirmed: false, privilege_assertion: null };
}

export async function signTagChange(
  change: FrozenTagChange,
  previewHash: string,
  privilegeMaterial: PrivilegeMaterial,
): Promise<
  BulkTagMutationRequest & { privilege_assertion: PrivilegeAssertion }
> {
  return {
    ...change,
    confirmed: true,
    preview_hash: previewHash,
    privilege_assertion: await buildPrivilegeAssertion({
      intent: canonicalDbPrivilegeIntent({
        action: change.action === "add" ? "tag.bulk_add" : "tag.bulk_remove",
        confirmed: true,
        resolvedTargets: change.target_client_ids,
        selectorExpression: change.selector_expression,
        target: change.tag,
      }),
      privilegeMaterial,
    }),
  };
}

export function signTagCreation(
  tag: string,
  privilegeMaterial: PrivilegeMaterial,
): Promise<PrivilegeAssertion> {
  return buildPrivilegeAssertion({
    intent: canonicalDbPrivilegeIntent({
      action: "tag.create",
      confirmed: true,
      resolvedTargets: [],
      target: tag,
    }),
    privilegeMaterial,
  });
}

/** Signed over the servers the control plane named in its preview. */
export function signTagDeletion(
  tag: string,
  affectedIds: string[],
  privilegeMaterial: PrivilegeMaterial,
): Promise<PrivilegeAssertion> {
  return buildPrivilegeAssertion({
    intent: canonicalDbPrivilegeIntent({
      action: "tag.delete",
      confirmed: true,
      resolvedTargets: affectedIds,
      target: tag,
    }),
    privilegeMaterial,
  });
}

/* What is there now ---------------------------------------------------------- */

/** Servers a change makes a difference to. Undo concerns only these. */
export function serversToChange(
  action: "add" | "remove",
  tag: string,
  servers: readonly AgentView[],
): AgentView[] {
  return servers.filter(
    (server) => server.tags.includes(tag) === (action === "remove"),
  );
}

export type SharedTag = { count: number; name: string };

/** Tags of several servers: those on every server first, then the common. */
export function sharedTags(servers: readonly AgentView[]): SharedTag[] {
  const counts = new Map<string, number>();
  for (const server of servers) {
    for (const tag of new Set(server.tags)) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts]
    .map(([name, count]) => ({ count, name }))
    .sort(
      (left, right) =>
        right.count - left.count || left.name.localeCompare(right.name),
    );
}

export type TagUser = { id: string; name: string };

export type TagUsage = { rules: TagUser[]; schedules: TagUser[] };

/**
 * Schedules and alert rules whose server choice names the tag. It is a search
 * in their text, so present it as a hint.
 */
export function tagUsage(
  tag: string,
  schedules: readonly ScheduleRecord[],
  rules: readonly FleetAlertPolicyRecord[],
): TagUsage {
  return {
    rules: rules.filter(
      (rule) => rule.enabled && namesTag(rule.selector_expression, tag),
    ),
    schedules: schedules.filter(
      (schedule) =>
        !schedule.deleted_at && namesTag(schedule.selector_expression, tag),
    ),
  };
}

export function namesTag(
  expression: string | null | undefined,
  tag: string,
): boolean {
  if (!expression || !tag) return false;
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `(^|[^a-z0-9_:-])(?:(?:vps\\.)?tags?:)?${escaped}($|[^a-z0-9_:-])`,
    "i",
  ).test(expression);
}

export function usageText({ rules, schedules }: TagUsage): string | null {
  const parts = [
    schedules.length > 0 &&
      `${schedules.length} ${schedules.length === 1 ? "schedule" : "schedules"}`,
    rules.length > 0 &&
      `${rules.length} alert ${rules.length === 1 ? "rule" : "rules"}`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : null;
}
