import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAgentUpdate } from "../agentUpdates/useAgentUpdate";
import { useConfirm, type ConfirmRequest } from "../console/confirm";
import { useConsole } from "../console/ConsoleContext";
import { useServers } from "../console/navigation";
import { signJob } from "../frozenJob";
import { useBackUpNow } from "../panels/backups/useBackUpNow";
import { sendPatiently, SHORT_PATIENCE_MS } from "../patientRequest";
import { wasRefused } from "../runRequest";
import type { AgentView, CreateJobResponse } from "../types";
import { Field, TextInput } from "../ui/controls";
import { toast } from "../ui/display";
import { actionWords, groupProblems } from "./actionWords";
import {
  agentOrder,
  deletionResult,
  planAction,
  signDeletions,
  SUSPENSION_REASON_LIMIT,
  suspensionReasonError,
  suspensionRequests,
  suspensionResult,
  type ActionPlan,
  type ActionProblem,
  type ActionResult,
  type ServerAction,
} from "./serverActions";
import { LeftOutNames, ServerNames } from "./ServerNames";
import { useSigningKey } from "./useSigningKey";

/** An answer that has to be read, shown until it is closed. */
export type ServerOutcome =
  | {
      id: number;
      jobId: string;
      kind: "job";
      label: string;
      serverIds: string[];
      targetCount: number;
    }
  | {
      action: "delete" | "lift" | "suspend";
      id: number;
      kind: "result";
      /** Names of deleted servers would be lost otherwise. */
      names: ReadonlyMap<string, string>;
      result: ActionResult;
      /** Frozen copies of the servers that were not changed. */
      retry: AgentView[];
      serverIds: string[];
    };

export type ServerActions = {
  updateAgents: (servers: readonly AgentView[]) => void;
  /** Opens the form for a backup of these servers, given as an expression. */
  backUp: (servers: string) => void;
  /** Backups that were started here and still run, or failed. */
  backups: ReactNode;
  dismiss: (id: number) => void;
  outcomes: ServerOutcome[];
  /** What had failed was repeated. What is left to do by hand stays. */
  repeated: (id: number) => void;
  /**
   * Asks and then acts on the servers that can take part. Resolves with the
   * ids that were changed, or null when nothing was sent.
   */
  start: (
    action: ServerAction,
    servers: readonly AgentView[],
  ) => Promise<string[] | null>;
};

/** Older answers make room; the job pages and the activity log keep them. */
const OUTCOMES_KEPT = 3;

const ServerActionsContext = createContext<ServerActions | null>(null);

export function useServerActions(): ServerActions {
  const value = useContext(ServerActionsContext);
  if (!value) throw new Error("useServerActions needs a ServerActionsProvider");
  return value;
}

export function ServerActionsProvider({ children }: { children: ReactNode }) {
  const { dashboard, privilege } = useConsole();
  const { createJob, deleteAgents, mutateAgentSuspensions } = dashboard;
  const { ensure } = privilege;
  const signingKey = useSigningKey();
  const { name } = useServers();
  const confirm = useConfirm();
  const [outcomes, setOutcomes] = useState<ServerOutcome[]>([]);
  const nextId = useRef(0);
  // An unlock that took long must not open a question nobody waits for.
  const attempt = useRef(0);

  const add = useCallback((outcome: ServerOutcome) => {
    setOutcomes((current) => [outcome, ...current].slice(0, OUTCOMES_KEPT));
  }, []);
  const dismiss = useCallback((id: number) => {
    setOutcomes((current) => current.filter((outcome) => outcome.id !== id));
  }, []);

  const repeated = useCallback((id: number) => {
    setOutcomes((current) =>
      current.flatMap((outcome) => {
        if (outcome.id !== id || outcome.kind !== "result") return [outcome];
        const { followUps } = outcome.result;
        return followUps.length > 0
          ? [
              {
                ...outcome,
                result: { ...outcome.result, failed: [] },
                retry: [],
              },
            ]
          : [];
      }),
    );
  }, []);

  const start = useCallback<ServerActions["start"]>(
    async (action, servers) => {
      const plan = planAction(action, servers);
      const { targets } = plan;
      if (targets.length === 0) return null;
      const generation = (attempt.current += 1);
      const names = new Map(targets.map(({ id }) => [id, name(id)]));
      const [first] = targets;
      const words = actionWords(
        action,
        targets.length,
        targets.length === 1 ? name(first.id) : null,
      );
      const review: Omit<ConfirmRequest, "run"> = {
        children: planFacts(plan),
        confirmLabel: words.confirmLabel,
        detail: words.detail,
        size: "md",
        title: words.title,
        tone: words.tone,
      };
      const finish = (
        kind: "delete" | "lift" | "suspend",
        result: ActionResult,
      ) => {
        if (result.failed.length + result.followUps.length > 0) {
          const failed = new Set(result.failed.map(({ clientId }) => clientId));
          add({
            action: kind,
            id: (nextId.current += 1),
            kind: "result",
            names,
            result,
            retry: targets.filter((server) => failed.has(server.id)),
            serverIds: [...names.keys()],
          });
        } else {
          toast({
            detail: result.notes.join(", ") || undefined,
            title: words.done,
            tone: "ok",
          });
        }
        return result.done;
      };

      // One question at a time: the unlock comes before what it is for.
      if (words.unlockReason !== null) {
        const material = await ensure(words.unlockReason);
        if (!material || attempt.current !== generation) return null;
      }
      if (action === "restart" || action === "stop") {
        const answer: { job: CreateJobResponse | null } = { job: null };
        let order = agentOrder(action, targets);
        const confirmed = await confirm({
          ...review,
          run: async () => {
            const material = await signingKey(words.unlockReason);
            try {
              answer.job = await sendPatiently(
                async () => createJob(await signJob(order, material)),
                SHORT_PATIENCE_MS,
              );
            } catch (failure) {
              // A refused job has used up its id. Without a clear answer it may
              // have started: the same id cannot start it a second time.
              if (wasRefused(failure)) order = agentOrder(action, targets);
              throw failure;
            }
          },
        });
        if (!confirmed || !answer.job) return null;
        const serverIds = targets.map(({ id }) => id);
        add({
          id: (nextId.current += 1),
          jobId: answer.job.job_id,
          kind: "job",
          label: words.done,
          serverIds,
          targetCount: answer.job.target_count,
        });
        return serverIds;
      }

      const answer: { result: ActionResult | null } = { result: null };
      const accept = (result: ActionResult) => {
        // Nothing has changed, so the same question can simply be repeated.
        if (result.done.length === 0) {
          throw new Error(problemText(result.failed, names));
        }
        answer.result = result;
      };
      if (action === "delete") {
        await confirm({
          ...review,
          run: async () => {
            const material = await signingKey(words.unlockReason);
            accept(
              deletionResult(
                await deleteAgents(await signDeletions(targets, material)),
              ),
            );
          },
          typedConfirmationText:
            targets.length === 1
              ? first.display_name || first.id
              : String(targets.length),
        });
      } else {
        const reason = { current: "" };
        await confirm({
          ...review,
          children: (
            <>
              {review.children}
              {action === "suspend" && (
                <SuspensionReason
                  onChange={(text) => {
                    reason.current = text;
                  }}
                />
              )}
            </>
          ),
          run: async () => {
            const problem = suspensionReasonError(reason.current);
            if (problem) throw new Error(problem);
            accept(
              suspensionResult(
                await mutateAgentSuspensions(
                  suspensionRequests(action, targets, reason.current),
                ),
              ),
            );
          },
        });
      }
      return answer.result && finish(action, answer.result);
    },
    [
      add,
      confirm,
      createJob,
      deleteAgents,
      ensure,
      mutateAgentSuspensions,
      name,
      signingKey,
    ],
  );

  const { updateAgents, dialog } = useAgentUpdate();
  const backups = useBackUpNow();
  const openBackup = useRef(backups.open);
  openBackup.current = backups.open;
  const backUp = useCallback(
    (servers: string) => openBackup.current({ servers }),
    [],
  );
  const { outcome } = backups;
  const value = useMemo(
    () => ({ backUp, backups: outcome, dismiss, outcomes, repeated, start, updateAgents }),
    [backUp, dismiss, outcome, outcomes, repeated, start, updateAgents],
  );
  return (
    <ServerActionsContext.Provider value={value}>
      {children}
      {dialog}
      {backups.sheet}
    </ServerActionsContext.Provider>
  );
}

/** Names only when the title does not say them already. */
function planFacts({ leftOut, targets }: ActionPlan): ReactNode {
  if (targets.length === 1 && leftOut.length === 0) return null;
  return (
    <dl className="facts">
      {targets.length > 1 && (
        <>
          <dt>Servers</dt>
          <dd>
            <ServerNames ids={targets.map(({ id }) => id)} />
          </dd>
        </>
      )}
      {leftOut.length > 0 && (
        <>
          <dt>Left out</dt>
          <dd>
            <LeftOutNames groups={leftOut} />
          </dd>
        </>
      )}
    </dl>
  );
}

function SuspensionReason({ onChange }: { onChange: (text: string) => void }) {
  const [text, setText] = useState("");
  return (
    <Field label="Reason" optional>
      <TextInput
        maxLength={SUSPENSION_REASON_LIMIT}
        onChange={(event) => {
          setText(event.target.value);
          onChange(event.target.value);
        }}
        placeholder="For example: powered down until the next project"
        value={text}
      />
    </Field>
  );
}

function problemText(
  problems: readonly ActionProblem[],
  names: ReadonlyMap<string, string>,
): string {
  return groupProblems(problems)
    .map(({ clientIds, detail, text }) => {
      const reason = detail ? `${text}: ${detail}` : text;
      return names.size === 1
        ? reason
        : `${clientIds.map((id) => names.get(id) ?? id).join(", ")}: ${reason}`;
    })
    .join(". ");
}
