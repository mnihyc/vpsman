import { useId, useRef, useState, type FormEvent } from "react";
import { ServerPicker } from "../../components/ServerPicker";
import { useConfirm } from "../../console/confirm";
import { useInitialServers } from "../../console/useScopedServers";
import { useConsole } from "../../console/ConsoleContext";
import { useUnsavedGuard } from "../../console/navigation";
import { useReviewGenerationGuard } from "../../hooks/useReviewGenerationGuard";
import {
  createShareRequest,
  editShareRequest,
  isSharePeriod,
  mayShowHistory,
  newShareDraft,
  NO_SERVERS,
  sameShareDraft,
  SHARE_FACTS,
  SHARE_METRICS,
  SHARE_PERIODS,
  shareDraftOf,
  shareProblems,
  shareRefusal,
  visibilityLabels,
  withVisibility,
  type ShareChoice,
  type ShareDraft,
  type ShareProblems,
  type ShareVisibility,
} from "../../monitoring/shares";
import type { SharedPagesData } from "../../monitoring/useSharedPages";
import { vpsRuleSearchUnavailable } from "../../searchExpression";
import { ServerNames } from "../../servers/ServerNames";
import type {
  AgentView,
  MonitoringShareDefinitionChangeView,
  MonitoringShareView,
} from "../../types";
import { Button, Checkbox, Field, TextInput } from "../../ui/controls";
import { Notice, toast } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { focusFirstMistake } from "../../ui/firstMistake";
import { formatTime } from "../../utils";
import { useVpsRuleSearchContext } from "../../vpsRuleSearchContext";
import { PeriodChoice } from "./PeriodChoice";
import { ServerChanges, serverCount } from "./ServerChanges";
import type { ShownLink } from "./useShareLinks";

/** Shares a new page, or changes what an existing one shows. */
export function SharedPageForm({
  data,
  edited,
  onClose,
  onCreated,
  template,
}: {
  data: SharedPagesData;
  /** Null for a new page. */
  edited: MonitoringShareView | null;
  onClose: () => void;
  onCreated: (link: ShownLink) => void;
  /** First values of a new page: servers chosen elsewhere, or an old page. */
  template: MonitoringShareView | string | null;
}) {
  const { dashboard } = useConsole();
  const confirm = useConfirm();
  const rules = useVpsRuleSearchContext();
  // Lists that are read again meanwhile must not move the ground under a form.
  const [original] = useState(edited);
  const servers = useInitialServers();
  const [first] = useState<ShareDraft>(() =>
    edited
      ? shareDraftOf(edited)
      : template && typeof template === "object"
        ? shareDraftOf(template)
        : newShareDraft(template ?? servers ?? null),
  );
  const [draft, setDraft] = useState(first);
  const [problems, setProblems] = useState<ShareProblems>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const {
    captureReviewGeneration,
    invalidateReviewGeneration,
    isReviewGenerationCurrent,
  } = useReviewGenerationGuard();
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const changed = !sameShareDraft(draft, first);
  useUnsavedGuard(
    changed,
    original
      ? "The changes to this shared page have not been saved."
      : "The new shared page has not been created.",
  );

  /** A review only ever covers what was on screen when it was asked for. */
  function change(patch: Partial<ShareDraft>) {
    invalidateReviewGeneration();
    setPreparing(false);
    setFailure(null);
    setDraft((current) => ({ ...current, ...patch }));
    setProblems((current) => ({
      expires: "expiresInSecs" in patch ? undefined : current.expires,
      name: "name" in patch ? undefined : current.name,
      servers: "servers" in patch ? undefined : current.servers,
    }));
  }

  function showProblems(found: ShareProblems) {
    setProblems(found);
    focusFirstMistake(formRef.current);
  }

  async function review(event: FormEvent) {
    event.preventDefault();
    if (preparing) return;
    const frozen = { ...draft, visibility: { ...draft.visibility } };
    const found = shareProblems(frozen, original === null);
    if (!found.servers && vpsRuleSearchUnavailable(frozen.servers, rules)) {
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
    const current = () => isReviewGenerationCurrent(generation);
    setPreparing(true);
    try {
      const { targets } = await dashboard.resolveBulkPreview(
        frozen.servers.trim(),
      );
      if (!current()) return;
      if (targets.length === 0) {
        setPreparing(false);
        showProblems({ servers: NO_SERVERS });
        return;
      }
      if (original) {
        const request = editShareRequest(frozen, original, targets);
        const preview = await data.previewEdit(original.id, request);
        if (!current() || !preview) return;
        setPreparing(false);
        await askEdit(original, request, preview);
      } else if (isSharePeriod(frozen.expiresInSecs)) {
        setPreparing(false);
        await askCreate(
          { ...frozen, expiresInSecs: frozen.expiresInSecs },
          targets,
        );
      }
    } catch (error) {
      if (!current()) return;
      setPreparing(false);
      const { field, message } = shareRefusal(error);
      if (field) showProblems({ [field]: message });
      else setFailure(message);
    }
  }

  async function askCreate(
    frozen: ShareDraft & { expiresInSecs: number },
    servers: AgentView[],
  ) {
    const request = createShareRequest(frozen, servers);
    let done: Awaited<ReturnType<SharedPagesData["create"]>> = null;
    const confirmed = await confirm({
      children: (
        <p>
          <span className="muted">{serverCount(servers.length)}:</span>{" "}
          <ServerNames ids={servers.map((server) => server.id)} />
        </p>
      ),
      confirmLabel: "Create page",
      detail: `Anybody with the link can open it until ${formatTime(new Date(Date.now() + frozen.expiresInSecs * 1_000).toISOString())}, without signing in.`,
      items: [{ label: "Visitors see", value: visibleText(frozen.visibility) }],
      run: async () => {
        try {
          done = await data.create(request);
        } catch (error) {
          throw new Error(refused(error));
        }
      },
      title: `Share ${request.name}?`,
    });
    if (!confirmed || !done) return;
    const { link, share } = done;
    onClose();
    onCreated({ isNew: true, link, share });
  }

  async function askEdit(
    share: MonitoringShareView,
    request: ReturnType<typeof editShareRequest>,
    preview: {
      change: MonitoringShareDefinitionChangeView;
      preview_hash: string;
    },
  ) {
    const { change: diff, preview_hash: previewHash } = preview;
    let saved: MonitoringShareView | null = null;
    const confirmed = await confirm({
      children: (
        <EditedServers
          added={diff.added_client_ids}
          removed={diff.removed_client_ids}
          unchanged={diff.unchanged_count}
        />
      ),
      confirmLabel: "Save changes",
      detail:
        "Visitors see the changes at once. The link and its end stay the same.",
      items: [
        diff.previous_name !== diff.name && {
          label: "Name",
          value: `${diff.name} (was ${diff.previous_name})`,
        },
        visibleText(diff.previous_visibility) !==
          visibleText(diff.visibility) && {
          label: "Visitors see",
          value: visibleText(diff.visibility),
        },
        visibleText(diff.previous_visibility) !==
          visibleText(diff.visibility) && {
          label: "Until now",
          value: visibleText(diff.previous_visibility),
        },
      ].filter((item) => item !== false),
      run: async () => {
        try {
          saved = await data.applyEdit(share.id, request, previewHash);
        } catch (error) {
          throw new Error(refused(error));
        }
      },
      title: `Save changes to ${share.name}?`,
    });
    if (!confirmed || !saved) return;
    onClose();
    toast({ title: `${request.name} saved`, tone: "ok" });
  }

  /** Says it in the open question and marks the field behind it. */
  function refused(error: unknown): string {
    const { field, message } = shareRefusal(error);
    if (field) setProblems({ [field]: message });
    return message;
  }

  async function close() {
    if (
      !changed ||
      (await confirm({
        cancelLabel: "Keep editing",
        confirmLabel: "Discard",
        run: () => undefined,
        title: original
          ? `Discard the changes to ${original.name}?`
          : "Discard this shared page?",
        tone: "warning",
      }))
    ) {
      invalidateReviewGeneration();
      onClose();
    }
  }

  const { visibility } = draft;
  const check = (choice: ShareChoice) => (
    <Checkbox
      checked={visibility[choice.field]}
      hint={choice.hint}
      key={choice.field}
      label={choice.label}
      onChange={(shown) =>
        change({ visibility: withVisibility(visibility, choice.field, shown) })
      }
    />
  );

  return (
    <Sheet
      footer={
        <>
          <Button onClick={() => void close()}>Cancel</Button>
          <Button
            busy={preparing}
            disabledReason={
              data.blockedReason ??
              (original && !changed ? "Nothing has been changed" : null)
            }
            form={formId}
            type="submit"
            variant="primary"
          >
            {original ? "Save changes" : "Create page"}
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={() => void close()}
      open
      size="lg"
      title={original ? `Edit ${original.name}` : "New shared page"}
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
          <Notice title="The page could not be checked" tone="bad">
            {failure}
          </Notice>
        )}
        <Field
          error={problems.name}
          hint="Visitors see it as the title of the page."
          label="Name"
        >
          <TextInput
            maxLength={128}
            onChange={(event) => change({ name: event.target.value })}
            placeholder="Customer A"
            value={draft.name}
          />
        </Field>
        <ServerPicker
          error={problems.servers}
          hint="The list is fixed when you save. You are told when other servers match later."
          onChange={(servers) => change({ servers })}
          value={draft.servers}
        />
        {!original && (
          <PeriodChoice
            error={problems.expires}
            label="The link works for"
            onChange={(expiresInSecs) => change({ expiresInSecs })}
            periods={SHARE_PERIODS}
            value={draft.expiresInSecs}
          />
        )}
        <fieldset className="monVisible">
          <legend className="fieldLabel">Visitors see</legend>
          <p className="muted">
            Always the name of each server and whether it is online. Never
            addresses, ids, settings or anything that can be run.
          </p>
          <div className="monVisibleGroups">
            <div aria-label="Metrics" role="group">
              {SHARE_METRICS.map(check)}
            </div>
            <div aria-label="About the server" role="group">
              {SHARE_FACTS.map(check)}
            </div>
          </div>
          <Checkbox
            checked={visibility.detail_history}
            disabled={!mayShowHistory(visibility)}
            hint={
              mayShowHistory(visibility)
                ? "A click on a server opens charts of all this over time"
                : "Needs at least one of the metrics or the system"
            }
            label="History"
            onChange={(shown) =>
              change({
                visibility: withVisibility(visibility, "detail_history", shown),
              })
            }
          />
        </fieldset>
        <Notice>
          Names of servers, products and ping targets appear as they are. Keep
          addresses out of them.
        </Notice>
      </form>
    </Sheet>
  );
}

function visibleText(visibility: ShareVisibility): string {
  const { shown } = visibilityLabels(visibility);
  return shown.length > 0
    ? shown.join(" · ")
    : "Only names and whether they are online";
}

function EditedServers({
  added,
  removed,
  unchanged,
}: {
  added: string[];
  removed: string[];
  unchanged: number;
}) {
  return added.length + removed.length > 0 ? (
    <ServerChanges changes={[{ added, removed, unchanged }]} />
  ) : (
    <p className="muted">Its {serverCount(unchanged)} stay the same.</p>
  );
}
