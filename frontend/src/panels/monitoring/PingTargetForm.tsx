import { useId, useRef, useState, type FormEvent } from "react";
import { ServerPicker } from "../../components/ServerPicker";
import { useConfirm } from "../../console/confirm";
import { useInitialServers } from "../../console/useScopedServers";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { useDiscard } from "../../hooks/useDiscard";
import { useReviewGenerationGuard } from "../../hooks/useReviewGenerationGuard";
import {
  needsServers,
  NEW_PING_DRAFT,
  pingAddress,
  pingDraftOf,
  pingKind,
  pingProblems,
  pingRefusal,
  pingReview,
  samePingDraft,
  type PingDraft,
  type PingProblems,
  type PingReview,
} from "../../monitoring/pingTargets";
import type { PingTargetsData } from "../../monitoring/usePingTargets";
import { vpsRuleSearchUnavailable } from "../../searchExpression";
import { ServerNames } from "../../servers/ServerNames";
import type { PingTargetDetailView } from "../../types";
import {
  Button,
  Checkbox,
  ChoiceCards,
  Field,
  TextInput,
} from "../../ui/controls";
import { Empty, LoadingRows, Notice } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { focusFirstMistake } from "../../ui/firstMistake";
import { useVpsRuleSearchContext } from "../../vpsRuleSearchContext";
import { LoadNotice } from "../network/LoadNotice";
import { ServerChanges, serverCount } from "./ServerChanges";
import { report, type PingReport } from "./usePingActions";

type FormProps = {
  data: PingTargetsData;
  onClose: () => void;
  onReport: (report: PingReport | null) => void;
};

/** Creates a ping target, or changes one. */
export function PingTargetForm({
  id,
  ...form
}: FormProps & {
  /** Null for a new one. */
  id: string | null;
}) {
  const { data, onClose } = form;
  const view = data.detail?.view ?? null;
  if (id === null || view) {
    return <OpenForm {...form} original={id === null ? null : view} />;
  }
  const gone =
    data.loadedAt !== null && !data.targets.some((target) => target.id === id);
  return (
    <Sheet onClose={onClose} open size="lg" title="Edit ping target">
      {gone ? (
        <Empty
          actions={<Button onClick={onClose}>Show all ping targets</Button>}
          title="This ping target does not exist"
        >
          It may have been deleted.
        </Empty>
      ) : data.detail?.error ? (
        <LoadNotice
          error={data.detail.error}
          loadedAt={null}
          onRetry={() => void data.refresh()}
          what="The ping target"
        />
      ) : (
        <LoadingRows label="Loading the ping target" rows={5} />
      )}
    </Sheet>
  );
}

function OpenForm({
  data,
  onClose,
  onReport,
  original: shown,
}: FormProps & { original: PingTargetDetailView | null }) {
  const { dashboard } = useConsole();
  const confirm = useConfirm();
  const { name } = useServers();
  const rules = useVpsRuleSearchContext();
  // Lists that are read again meanwhile must not move the ground under a form.
  const [original] = useState(shown);
  const servers = useInitialServers();
  const [saved] = useState(() =>
    original
      ? pingDraftOf(original.target)
      : {
          ...NEW_PING_DRAFT,
          servers: servers ?? NEW_PING_DRAFT.servers,
        },
  );
  const [draft, setDraft] = useState<PingDraft>(saved);
  const [nameTouched, setNameTouched] = useState(original !== null);
  const [problems, setProblems] = useState<PingProblems>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const {
    captureReviewGeneration,
    invalidateReviewGeneration,
    isReviewGenerationCurrent,
  } = useReviewGenerationGuard();
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const changed = !samePingDraft(draft, saved);
  const discard = useDiscard({
    detail: original ? "The saved ping target stays as it is." : undefined,
    dirty: changed,
    title: original
      ? `Discard the changes to ${original.target.name}?`
      : "Discard this ping target?",
    unsaved: original
      ? "The changes to this ping target have not been saved."
      : "The new ping target has not been saved.",
  });

  /** A review only ever covers what was on screen when it was asked for. */
  function change(patch: Partial<PingDraft>) {
    invalidateReviewGeneration();
    setPreparing(false);
    setFailure(null);
    setDraft((current) => ({ ...current, ...patch }));
    setProblems((current) =>
      Object.fromEntries(
        Object.entries(current).filter(([field]) => !(field in patch)),
      ),
    );
  }

  function showProblems(found: PingProblems) {
    setProblems(found);
    focusFirstMistake(formRef.current);
  }

  async function review(event: FormEvent) {
    event.preventDefault();
    if (preparing) return;
    const frozen = { ...draft };
    const target = original?.target ?? null;
    const resolve = needsServers(frozen, target);
    const found = pingProblems(frozen);
    if (
      !found.servers &&
      resolve &&
      vpsRuleSearchUnavailable(frozen.servers, rules)
    ) {
      found.servers =
        "The server settings this expression uses are not loaded. Reload the page.";
    }
    setFailure(null);
    if (Object.keys(found).length > 0) {
      showProblems(found);
      return;
    }
    setProblems({});
    const generation = captureReviewGeneration();
    setPreparing(true);
    try {
      const servers = resolve
        ? (
            await dashboard.resolveJobTargets({
              selector_expression: frozen.servers.trim(),
            })
          ).targets
        : (original?.assignments ?? []).map((entry) => entry.client);
      if (!isReviewGenerationCurrent(generation)) return;
      setPreparing(false);
      await ask(pingReview(frozen, target, servers));
    } catch (error) {
      if (!isReviewGenerationCurrent(generation)) return;
      setPreparing(false);
      setFailure(pingRefusal(error, name).message);
    }
  }

  async function ask(reviewed: PingReview) {
    const { request, servers, startsNewHistory } = reviewed;
    const isNew = reviewed.original === null;
    let done: Awaited<ReturnType<PingTargetsData["save"]>> = null;
    const confirmed = await confirm({
      children: (
        <ReviewServers
          before={original?.assignments.map((entry) => entry.client.id) ?? []}
          isNew={isNew}
          servers={servers.map((server) => server.id)}
        />
      ),
      confirmLabel: isNew ? "Create ping target" : "Save changes",
      detail:
        [
          servers.length === 0
            ? "No server matches your choice, so nothing checks it yet."
            : isNew && request.enabled
              ? `${servers.length === 1 ? "One server starts" : `${serverCount(servers.length)} start`} checking it every minute.`
              : null,
          startsNewHistory
            ? "Its history starts again. Results so far are no longer shown."
            : null,
        ]
          .filter(Boolean)
          .join(" ") || undefined,
      items: reviewItems(reviewed),
      run: async () => {
        onReport(null);
        try {
          done = await data.save(reviewed);
        } catch (error) {
          throw new Error(refused(error));
        }
      },
      title: isNew
        ? `Create ${request.name}?`
        : `Save changes to ${reviewed.original?.name}?`,
    });
    if (!confirmed || !done) return;
    const { outcome } = done;
    onClose();
    report(
      isNew ? `${request.name} created` : `${request.name} saved`,
      outcome,
      onReport,
    );
  }

  /** Says it in the open question and marks the field behind it. */
  function refused(error: unknown): string {
    const { field, message } = pingRefusal(error, name);
    if (field) setProblems({ [field]: message });
    return message;
  }

  const close = () =>
    void discard(() => {
      invalidateReviewGeneration();
      onClose();
    });

  return (
    <Sheet
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button
            busy={preparing}
            disabledReason={original && !changed ? "Nothing has changed" : null}
            form={formId}
            type="submit"
            variant="primary"
          >
            {original ? "Save changes" : "Create ping target"}
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={close}
      open
      size="lg"
      title={original ? `Edit ${original.target.name}` : "New ping target"}
    >
      <form
        autoComplete="off"
        className="stack"
        id={formId}
        noValidate
        onSubmit={(event) => void review(event)}
        ref={formRef}
      >
        {failure && (
          <Notice title="The servers could not be checked" tone="bad">
            {failure}
          </Notice>
        )}
        <div className="monFields">
          <Field error={problems.host} label="Host or IP address">
            <TextInput
              autoCapitalize="none"
              code
              maxLength={300}
              onChange={(event) =>
                change({
                  host: event.target.value,
                  ...(nameTouched ? {} : { name: event.target.value.trim() }),
                })
              }
              placeholder="1.1.1.1"
              value={draft.host}
            />
          </Field>
          <Field error={problems.name} label="Name">
            <TextInput
              maxLength={128}
              onChange={(event) => {
                setNameTouched(true);
                change({ name: event.target.value });
              }}
              value={draft.name}
            />
          </Field>
        </div>
        <ChoiceCards
          label="Check with"
          // The port only counts for TCP. It stays for the way back.
          onChange={(kind) => change({ kind })}
          options={[
            {
              description: "Latency and lost packets. Most hosts answer it.",
              label: "Ping (ICMP)",
              value: "icmp",
            },
            {
              description:
                "How long a connection takes. For hosts that ignore pings.",
              label: "TCP port",
              value: "tcp",
            },
          ]}
          value={draft.kind}
        />
        {draft.kind === "tcp" && (
          <Field error={problems.port} label="Port">
            <TextInput
              className="monPort"
              inputMode="numeric"
              maxLength={5}
              onChange={(event) => change({ port: event.target.value })}
              placeholder="443"
              value={draft.port}
            />
          </Field>
        )}
        <ServerPicker
          error={problems.servers}
          hint="The list is fixed when you save. You are told when other servers match later."
          onChange={(servers) => change({ servers })}
          value={draft.servers}
        />
        <Checkbox
          checked={draft.enabled}
          hint="A paused target keeps its settings and servers but is not checked."
          label="Active"
          onChange={(enabled) => change({ enabled })}
        />
        {original &&
          changed &&
          pingReview(draft, original.target, []).startsNewHistory && (
            <Notice tone="info">
              With these changes its history starts again.
            </Notice>
          )}
      </form>
    </Sheet>
  );
}

/** What is new, and for a change what it was before. */
function reviewItems({ original, request }: PingReview) {
  const address = `${pingKind(request)} ${pingAddress({ ...request, port: request.port ?? null })}`;
  const state = request.enabled ? "Active" : "Paused";
  if (!original) {
    return [
      { label: "Address", value: address },
      ...(request.enabled ? [] : [{ label: "State", value: state }]),
    ];
  }
  const before = {
    address: `${pingKind(original)} ${pingAddress(original)}`,
    state: original.enabled ? "Active" : "Paused",
  };
  return [
    {
      after: request.name,
      before: original.name,
      label: "Name",
    },
    { after: address, before: before.address, label: "Address" },
    { after: state, before: before.state, label: "State" },
  ]
    .filter((item) => item.after !== item.before)
    .map((item) => ({
      label: item.label,
      value: `${item.after} (was ${item.before})`,
    }));
}

function ReviewServers({
  before,
  isNew,
  servers,
}: {
  before: string[];
  isNew: boolean;
  servers: string[];
}) {
  if (isNew) {
    return servers.length > 0 ? (
      <p>
        <span className="muted">{serverCount(servers.length)}:</span>{" "}
        <ServerNames ids={servers} />
      </p>
    ) : null;
  }
  const added = servers.filter((id) => !before.includes(id));
  const removed = before.filter((id) => !servers.includes(id));
  return added.length + removed.length > 0 ? (
    <ServerChanges
      changes={[{ added, removed, unchanged: servers.length - added.length }]}
    />
  ) : (
    <p className="muted">Its {serverCount(servers.length)} stay the same.</p>
  );
}
