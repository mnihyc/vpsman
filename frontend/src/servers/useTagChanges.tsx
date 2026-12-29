import { useCallback, useMemo, useRef } from "react";
import { useConfirm } from "../console/confirm";
import { useConsole } from "../console/ConsoleContext";
import { RouteLink, useServers } from "../console/navigation";
import { errorText } from "../errorText";
import { serverCount } from "../runTargets";
import type { AgentView, ScheduleImpactRecord } from "../types";
import { toast } from "../ui/display";
import { ServerNames } from "./ServerNames";
import { useSigningKey } from "./useSigningKey";
import {
  freezeTagChange,
  serversToChange,
  signTagChange,
  signTagCreation,
  signTagDeletion,
  tagPreviewRequest,
} from "./tagChanges";

type TagAction = "add" | "remove";

const CHANGE = "to change tags";

/**
 * Changes to tags. Each call is one change: preview, signature, request. A
 * failure is thrown for the caller to show; false means it was cancelled.
 */
export function useTagChanges() {
  const { dashboard, privilege } = useConsole();
  const { bulkMutateTags, createTag, deleteTag } = dashboard;
  const { ensure } = privilege;
  const signingKey = useSigningKey();
  const { name } = useServers();
  const confirm = useConfirm();
  const undoRef = useRef<(change: Change) => Promise<void>>(async () => {});

  const apply = useCallback(
    async (
      { action, servers, tag }: Change,
      ask: boolean,
    ): Promise<boolean> => {
      if (!(await ensure(CHANGE))) return false;
      const changed = serversToChange(action, tag, servers);
      const change = freezeTagChange(action, tag, servers);
      const preview = await bulkMutateTags(tagPreviewRequest(change));
      const send = async () =>
        bulkMutateTags(
          await signTagChange(
            change,
            preview.preview_hash,
            await signingKey(CHANGE),
          ),
        );
      const where =
        changed.length === 1
          ? name(changed[0].id)
          : serverCount(changed.length);
      const impacts = preview.schedule_impacts;
      // The editor already names the selection, and a tag can be undone.
      // Show a review when the preview reveals a change to saved work.
      if (ask && impacts.length > 0) {
        const confirmed = await confirm({
          children: (
            <>
              {changed.length > 1 && (
                <dl className="facts">
                  <dt>Servers</dt>
                  <dd>
                    <ServerNames ids={changed.map(({ id }) => id)} />
                  </dd>
                </dl>
              )}
              <ScheduleImpacts impacts={impacts} />
            </>
          ),
          confirmLabel: action === "add" ? "Add tag" : "Remove tag",
          run: send,
          size: "md",
          title:
            action === "add"
              ? `Add ${tag} to ${where}?`
              : `Remove ${tag} from ${where}?`,
        });
        if (!confirmed) return false;
      } else {
        await send();
      }
      const same = servers.length - changed.length;
      toast({
        action:
          changed.length > 0
            ? {
                label: "Undo",
                onClick: () =>
                  void undoRef.current({
                    action: action === "add" ? "remove" : "add",
                    servers: changed.map((server) => ({
                      ...server,
                      tags:
                        action === "add"
                          ? [...server.tags, tag]
                          : server.tags.filter((own) => own !== tag),
                    })),
                    tag,
                  }),
              }
            : undefined,
        detail:
          same > 0 && changed.length > 0
            ? `${serverCount(same)} ${action === "add" ? "already had it" : "did not have it"}`
            : undefined,
        title:
          changed.length === 0
            ? `${tag} was already ${action === "add" ? "there" : "gone"}`
            : action === "add"
              ? `${tag} added to ${where}`
              : `${tag} removed from ${where}`,
        tone: "ok",
      });
      return true;
    },
    [bulkMutateTags, confirm, ensure, name, signingKey],
  );
  undoRef.current = async (change) => {
    try {
      await apply(change, false);
    } catch (failure) {
      toast({
        detail: errorText(failure),
        title: "The tag change could not be undone",
        tone: "bad",
      });
    }
  };

  const change = useCallback(
    (action: TagAction, tag: string, servers: readonly AgentView[]) =>
      apply({ action, servers, tag }, true),
    [apply],
  );

  const create = useCallback(
    async (tag: string): Promise<boolean> => {
      const material = await ensure("to create a tag");
      if (!material) return false;
      await createTag(tag, await signTagCreation(tag, material));
      toast({ title: `${tag} created`, tone: "ok" });
      return true;
    },
    [createTag, ensure],
  );

  const remove = useCallback(
    async (tag: string): Promise<boolean> => {
      const reason = `to delete ${tag}`;
      if (!(await ensure(reason))) return false;
      const preview = await deleteTag(tag, false, null);
      const affected = preview.affected.map((server) => server.id);
      return confirm({
        children: (
          <>
            {affected.length > 0 && (
              <dl className="facts">
                <dt>Servers</dt>
                <dd>
                  <ServerNames ids={affected} />
                </dd>
              </dl>
            )}
            <ScheduleImpacts impacts={preview.schedule_impacts} />
          </>
        ),
        confirmLabel: "Delete tag",
        detail:
          affected.length === 0
            ? "No server has it."
            : `It is removed from ${serverCount(affected.length)}. The servers themselves stay as they are.`,
        run: async () => {
          await deleteTag(
            tag,
            true,
            await signTagDeletion(tag, affected, await signingKey(reason)),
            preview.preview_hash,
          );
          toast({ title: `${tag} deleted`, tone: "ok" });
        },
        size: "md",
        title: `Delete ${tag}?`,
        tone: "danger",
      });
    },
    [confirm, deleteTag, ensure, signingKey],
  );

  return useMemo(() => ({ change, create, remove }), [change, create, remove]);
}

type Change = { action: TagAction; servers: readonly AgentView[]; tag: string };

/** Schedules pick servers when they are saved, so a tag never moves a run. */
function ScheduleImpacts({
  impacts,
}: {
  impacts: readonly ScheduleImpactRecord[];
}) {
  if (impacts.length === 0) return null;
  return (
    <div className="srvImpacts">
      <p>
        {impacts.length === 1
          ? "One schedule chooses"
          : `${impacts.length} schedules choose`}{" "}
        servers by this tag. {impacts.length === 1 ? "It keeps" : "They keep"}{" "}
        the current servers until you update{" "}
        {impacts.length === 1 ? "it" : "them"}.
      </p>
      <ul>
        {impacts.map((impact) => (
          <li key={impact.schedule_id}>
            <RouteLink
              item={impact.schedule_id}
              subpage="schedules"
              view="Automation"
            >
              {impact.name}
            </RouteLink>{" "}
            <span className="muted">
              {impact.after_target_count === impact.before_target_count
                ? `${serverCount(impact.after_target_count)} match`
                : `${impact.before_target_count} match now, ${impact.after_target_count} after this`}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
