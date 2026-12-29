import type { JsonValue, RuntimeConfigBulkOverridePreview } from "../../types";

/** One effect of a change, with the servers it applies to. */
export type SettingChangeGroup = {
  after: JsonValue | null;
  before: JsonValue | null;
  clientIds: string[];
  path: string;
};

export type BulkReview = {
  /** Servers where at least one setting gets another value. */
  changing: string[];
  groups: SettingChangeGroup[];
  /** Only the stored override changes. The effective settings stay the same. */
  savedOnly: string[];
  /** Nothing changes at all, neither saved nor on the server. */
  unchanged: string[];
};

/** Turns a preview per server into "11 servers: 15 seconds to 30 seconds". */
export function bulkReview(preview: RuntimeConfigBulkOverridePreview): BulkReview {
  const groups = new Map<string, SettingChangeGroup>();
  for (const target of preview.targets) {
    for (const change of target.changes) {
      const id = JSON.stringify([change.path, change.before, change.after]);
      const group = groups.get(id);
      if (group) group.clientIds.push(target.client_id);
      else {
        groups.set(id, {
          after: change.after,
          before: change.before,
          clientIds: [target.client_id],
          path: change.path,
        });
      }
    }
  }
  const idsWhere = (
    test: (target: RuntimeConfigBulkOverridePreview["targets"][number]) => boolean,
  ) => preview.targets.filter(test).map((target) => target.client_id);
  return {
    changing: idsWhere((target) => !target.no_op && !target.storage_only),
    groups: [...groups.values()].sort(
      (left, right) =>
        left.path.localeCompare(right.path) ||
        right.clientIds.length - left.clientIds.length,
    ),
    savedOnly: idsWhere((target) => target.storage_only),
    unchanged: idsWhere((target) => target.no_op),
  };
}

/**
 * The apply works on exactly the servers and values that were shown. A second
 * preview for the same servers must therefore give the same answer.
 */
export function samePreview(
  shown: RuntimeConfigBulkOverridePreview,
  fresh: RuntimeConfigBulkOverridePreview,
): boolean {
  return (
    shown.preview_hash === fresh.preview_hash &&
    shown.target_client_ids.length === fresh.target_client_ids.length &&
    shown.target_client_ids.every(
      (clientId, index) => clientId === fresh.target_client_ids[index],
    )
  );
}
