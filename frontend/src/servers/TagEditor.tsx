import { Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { TagCombobox } from "../components/TagCombobox";
import { useServers } from "../console/navigation";
import { errorText } from "../errorText";
import { TAG_LIMITS, tagNameError } from "../tagNames";
import type { AgentView } from "../types";
import { Button } from "../ui/controls";
import { Notice, Tag, toast } from "../ui/display";
import { Dialog } from "../ui/overlays";
import { sharedTags, type SharedTag } from "./tagChanges";
import { useServerAccess } from "./useServerAccess";
import { useTagChanges } from "./useTagChanges";

/** Rows shown before the rest has to be asked for. */
const TAGS_SHOWN = 12;

/** Tags of one or several servers. Each click is one change, with Undo. */
export function TagDialog({
  onClose,
  serverIds,
}: {
  onClose: () => void;
  /** Fixed while it is open, whatever happens to the selection behind it. */
  serverIds: readonly string[] | null;
}) {
  const { byId, name } = useServers();
  const there = serverIds?.filter((id) => byId.has(id)).length ?? 0;
  return (
    <Dialog
      onClose={onClose}
      open={serverIds !== null}
      title={
        serverIds?.length === 1
          ? `Tags of ${name(serverIds[0])}`
          : `Tags of ${there} servers`
      }
    >
      {serverIds && <TagEditor serverIds={serverIds} />}
    </Dialog>
  );
}

function TagEditor({ serverIds }: { serverIds: readonly string[] }) {
  const { byId } = useServers();
  const { writeReason } = useServerAccess();
  const servers = useMemo(
    () => serverIds.flatMap((id) => byId.get(id) ?? []),
    [byId, serverIds],
  );
  const { problems, run, waiting } = useTagQueue(servers);
  const tags = useMemo(() => sharedTags(servers), [servers]);
  const onEvery = tags.filter((tag) => tag.count === servers.length);
  const busy = waiting.length > 0;
  const added = waiting.flatMap((step) =>
    step.action === "add" && !tags.some((tag) => tag.name === step.tag)
      ? step.tag
      : [],
  );
  const locked = busy || writeReason !== null;
  const what =
    servers.length === 1
      ? "Add a tag"
      : `Add a tag to all ${servers.length} servers`;
  const form = writeReason ? (
    <p className="muted">{writeReason}</p>
  ) : (
    <>
      <span className="inputShell srvTagField">
        <Plus aria-hidden />
        <TagCombobox
          autoFocus
          commitOnBlur={false}
          exclude={[...onEvery.map((tag) => tag.name), ...added]}
          label={what}
          limits={TAG_LIMITS}
          onPick={(names) => run("add", names)}
          placeholder={
            servers.length === 1 ? "Add a tag, for example role:edge" : what
          }
        />
      </span>
      {problems.length > 0 && (
        <Notice tone="bad">
          {problems.map((problem) => (
            <p key={problem}>{problem}</p>
          ))}
        </Notice>
      )}
    </>
  );

  if (servers.length === 0) {
    return (
      <p className="muted">Deleted meanwhile, so there is nothing to change.</p>
    );
  }
  return (
    <div aria-busy={busy} className="srvTagEditor">
      {servers.length === 1 ? (
        <>
          <SingleServerTags
            added={added}
            onRemove={locked ? undefined : (tag) => run("remove", [tag])}
            server={servers[0]}
          />
          {form}
        </>
      ) : (
        <>
          {form}
          <SharedTagRows
            added={added}
            busy={busy}
            onChange={(action, tag) => run(action, [tag])}
            tags={tags}
            total={servers.length}
          />
        </>
      )}
    </div>
  );
}

/** Tags of several servers, and how many of them have each. */
function SharedTagRows({
  added,
  busy,
  onChange,
  tags,
  total,
}: {
  /** On their way to the servers. */
  added: readonly string[];
  busy: boolean;
  onChange: (action: Step["action"], tag: string) => void;
  tags: readonly SharedTag[];
  total: number;
}) {
  const { writeReason } = useServerAccess();
  const [all, setAll] = useState(false);
  return (
    <>
      <ul className="srvTagRows">
        {added.map((tag) => (
          <li key={tag}>
            <Tag>{tag}</Tag>
            <span className="muted">adding…</span>
          </li>
        ))}
        {(all ? tags : tags.slice(0, TAGS_SHOWN)).map((tag) => (
          <li key={tag.name}>
            <Tag>{tag.name}</Tag>
            <span className="muted num">
              {tag.count === total ? "all" : `${tag.count} of ${total}`}
            </span>
            {tag.count < total && (
              <Button
                aria-label={`Add ${tag.name} to all ${total}`}
                disabled={busy}
                disabledReason={writeReason}
                onClick={() => onChange("add", tag.name)}
                size="sm"
                variant="quiet"
              >
                Add to all
              </Button>
            )}
            <Button
              aria-label={`Remove ${tag.name}`}
              disabled={busy}
              disabledReason={writeReason}
              onClick={() => onChange("remove", tag.name)}
              size="sm"
              variant="quiet"
            >
              Remove
            </Button>
          </li>
        ))}
        {tags.length === 0 && added.length === 0 && (
          <li className="muted">None of them has a tag yet</li>
        )}
      </ul>
      {!all && tags.length > TAGS_SHOWN && (
        <Button onClick={() => setAll(true)} variant="link">
          Show all {tags.length} tags
        </Button>
      )}
    </>
  );
}

type Step = { action: "add" | "remove"; tag: string };

/**
 * One change after another, in the order they were asked for. Typing goes on
 * while a tag is on its way, and closing the dialog does not lose an answer.
 */
function useTagQueue(servers: readonly AgentView[]) {
  const { change } = useTagChanges();
  const [waiting, setWaiting] = useState<Step[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const latest = useRef({ change, servers });
  latest.current = { change, servers };
  const last = useRef<Promise<void>>(Promise.resolve());
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  function run(action: Step["action"], names: readonly string[]) {
    const steps: Step[] = [];
    // What was wrong a moment ago stays until all of this round is done.
    const wrong = waiting.length > 0 ? [...problems] : [];
    for (const tag of names) {
      const problem = action === "add" ? tagNameError(tag) : null;
      if (problem) wrong.push(`${tag}: ${problem}`);
      else steps.push({ action, tag });
    }
    setProblems(wrong);
    setWaiting((current) => [...current, ...steps]);
    last.current = last.current.then(async () => {
      for (const step of steps) {
        let done = true;
        try {
          done = await latest.current.change(
            action,
            step.tag,
            latest.current.servers,
          );
        } catch (failure) {
          report(step, errorText(failure));
        }
        // Whoever cancels one of several is not asked about the rest.
        const over = done ? [step] : steps;
        setWaiting((current) =>
          current.filter((entry) => !over.includes(entry)),
        );
        if (!done) return;
      }
    });
  }

  function report({ action, tag }: Step, problem: string) {
    if (open.current) {
      setProblems((current) => [...current, `${tag}: ${problem}`]);
    } else {
      toast({
        detail: problem,
        title: `${tag} was not ${action === "add" ? "added" : "removed"}`,
        tone: "bad",
      });
    }
  }

  return { problems, run, waiting };
}

function SingleServerTags({
  added,
  onRemove,
  server,
}: {
  /** On their way to the server. */
  added: readonly string[];
  onRemove: ((tag: string) => void) | undefined;
  server: AgentView;
}) {
  if (server.tags.length + added.length === 0) {
    return <p className="muted">No tags yet</p>;
  }
  return (
    <div className="srvTags">
      {[...server.tags].sort().map((tag) => (
        <Tag key={tag} onRemove={onRemove && (() => onRemove(tag))}>
          {tag}
        </Tag>
      ))}
      {added.map((tag) => (
        <span className="srvTagAdded" key={tag}>
          <Tag>{tag}</Tag>
        </span>
      ))}
    </div>
  );
}
