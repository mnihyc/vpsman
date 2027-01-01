import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConsole } from "../../../console/ConsoleContext";
import { useServers } from "../../../console/navigation";
import { buildTunnelAllocationRequest } from "../../../topologyRuntime";
import { otherSide, TUNNEL_SIDES } from "../../../tunnelEnds";
import { tunnelEdges } from "../../../tunnelStatus";
import { isFolded, rememberFolded } from "../../../ui/folds";
import type {
  CreateTunnelPlanRequest,
  TunnelPlanMutationResponse,
  TunnelPlanRecord,
} from "../../../types";
import { movedServers, pathOfForm, type MovedServer } from "../movedServers";
import {
  allocationRefusal,
  tunnelSaveRefusal,
  type AllocationRefusal,
} from "../tunnelErrors";
import {
  AGENT_TUNNEL_KINDS,
  buildTunnelPlanRequest,
  tunnelPlanFormMatchesInitial,
  tunnelPlanPreviewRequest,
  type TunnelPlanForm,
} from "../tunnelForm";
import { commandCounts } from "./commandCounts";
import { adapterProblems, conflictProblems } from "./tunnelConflicts";
import {
  draftOfTunnel,
  editDraft,
  lastTunnelKind,
  newTunnelDraft,
  rememberTunnelKind,
  wantsAddresses,
  withoutPickedAddresses,
  withPickedAddresses,
  withSuggestedBandwidth,
  type DraftWorld,
  type TunnelDraft,
} from "./tunnelDraft";
import {
  formProblems,
  type EditorSection,
  type TunnelProblem,
} from "./tunnelProblems";
import { useBandwidthSuggestion } from "./usePortSpeeds";

/** The exact request that was shown. Nothing is built again when it is sent. */
export type TunnelReviewState = {
  request: CreateTunnelPlanRequest;
};

const FIRST_QUESTIONS: ReadonlySet<string> = new Set([
  "leftClientId",
  "rightClientId",
  "runtimeManager",
]);

export const fieldId = (field: string) => `tunnel-${field.replace(/\./g, "-")}`;

/** What people set for a tunnel. Commands and extra routes are rare. */
const DAILY: readonly EditorSection[] = [
  "path",
  "addresses",
  "type",
  "run",
  "speed",
  "routing",
];

const foldName = (section: EditorSection) => `tunnel.${section}`;

/**
 * State of the tunnel editor. `plan` is the tunnel as it was when the editor
 * opened: saving is refused if somebody changed it since, and the draft stays.
 */
export function useTunnelEditor({
  firstServer,
  onSaved,
  plan,
}: {
  firstServer: string | null;
  onSaved: (response: TunnelPlanMutationResponse) => void;
  plan: TunnelPlanRecord | null;
}) {
  const { agents, dashboard } = useConsole();
  const { name } = useServers();
  const {
    allocateTunnelEndpoints,
    createTunnelPlan,
    networkAdapterDefinitions: adapters,
    telemetryNetworkRates,
    telemetryTunnels,
    tunnelPlans,
    updateTunnelPlan,
  } = dashboard;

  // Suggestions look at the newest state, but only when a choice is made.
  const world = useRef<DraftWorld>(null as never);
  world.current = {
    agents,
    interfacesOn: (clientId) =>
      [...telemetryTunnels, ...telemetryNetworkRates]
        .filter((record) => record.client_id === clientId)
        .map((record) => record.interface),
    plans: tunnelPlans,
  };

  const [draft, setDraft] = useState<TunnelDraft>(() =>
    plan
      ? draftOfTunnel(plan)
      : newTunnelDraft(
          lastTunnelKind(AGENT_TUNNEL_KINDS),
          firstServer,
          world.current,
        ),
  );
  const { form } = draft;
  const latest = useRef(draft);
  latest.current = draft;
  const [touched, setTouched] = useState(false);
  const [tried, setTried] = useState(false);
  const moved = useMovedServers(plan, form);
  const [open, setOpen] = useState<ReadonlySet<EditorSection>>(
    () =>
      new Set([
        ...DAILY.filter((section) => !isFolded(foldName(section))),
        ...(moved.length > 0 ? (["path"] as const) : []),
        ...(commandCounts(form).total > 0 ? (["commands"] as const) : []),
      ]),
  );
  const [review, setReview] = useState<TunnelReviewState | null>(null);
  const [saving, setSaving] = useState(false);
  // From the first moment of saving the list can hold what is being saved. It
  // must not count as a tunnel in the way, nor as a change by someone else.
  const [frozenPlans, setFrozenPlans] = useState<TunnelPlanRecord[] | null>(
    null,
  );
  const others = frozenPlans ?? tunnelPlans;
  const [refusal, setRefusal] = useState<ReturnType<
    typeof tunnelSaveRefusal
  > | null>(null);

  const openSection = useCallback((section: EditorSection, shown: boolean) => {
    setOpen((current) => {
      if (current.has(section) === shown) return current;
      const next = new Set(current);
      if (shown) next.add(section);
      else next.delete(section);
      return next;
    });
  }, []);

  /** Only by hand: a part that opened to show a problem is not remembered. */
  const rememberFold = (section: EditorSection, folded: boolean) => {
    if (DAILY.includes(section)) rememberFolded(foldName(section), folded);
  };

  function change(patch: Partial<TunnelPlanForm>) {
    setReview(null);
    setRefusal(null);
    setTouched(true);
    setDraft((current) => editDraft(current, patch, world.current));
  }

  /* Suggestions that need an answer from the control plane ------------------ */

  const bandwidth = useBandwidthSuggestion(
    form.leftClientId,
    form.rightClientId,
    draft.isNew,
  );
  useEffect(() => {
    setDraft((current) => withSuggestedBandwidth(current, bandwidth.value));
  }, [bandwidth.value]);

  const [picking, setPicking] = useState(false);
  const [pickRefusal, setPickRefusal] = useState<AllocationRefusal | null>(null);
  const pickAddresses = useCallback(async () => {
    setPicking(true);
    setPickRefusal(null);
    const planId = plan?.id;
    const requestOf = (current: TunnelDraft) =>
      buildTunnelAllocationRequest(withoutPickedAddresses(current), planId);
    try {
      const request = requestOf(latest.current);
      const response = await allocateTunnelEndpoints(request);
      // The answer belongs to the addresses that were asked for. Whoever
      // typed something else meanwhile keeps what they typed.
      let now: ReturnType<typeof requestOf>;
      try {
        now = requestOf(latest.current);
      } catch {
        return;
      }
      if (JSON.stringify(now) !== JSON.stringify(request)) return;
      setReview(null);
      setDraft((current) => withPickedAddresses(current, response));
    } catch (error) {
      const reason = allocationRefusal(error);
      setPickRefusal(reason);
      openSection("addresses", true);
    } finally {
      setPicking(false);
    }
  }, [allocateTunnelEndpoints, openSection, plan?.id]);

  // Asked once per situation: a refusal is shown, not repeated in a loop.
  const wantedFor = wantsAddresses(draft)
    ? `${form.includeIpv4}:${form.includeIpv6}`
    : null;
  const askedFor = useRef<string | null>(null);
  useEffect(() => {
    if (wantedFor === null || askedFor.current === wantedFor) return;
    askedFor.current = wantedFor;
    void pickAddresses();
  }, [pickAddresses, wantedFor]);

  /* Problems ----------------------------------------------------------------- */

  const names = useMemo(
    () => ({
      left: form.leftClientId ? name(form.leftClientId) : "the first server",
      right: form.rightClientId ? name(form.rightClientId) : "the second server",
    }),
    [form.leftClientId, form.rightClientId, name],
  );
  const inForm = useMemo(() => {
    const problems = formProblems(form, names);
    // Nearly everything else is filled in once both servers are known.
    return form.leftClientId && form.rightClientId
      ? problems
      : problems.filter(({ field }) => FIRST_QUESTIONS.has(field));
  }, [form, names]);
  const collisions = useMemo(
    () => [
      ...conflictProblems(form, names, others, plan?.id),
      ...adapterProblems(form, adapters),
    ],
    [adapters, form, names, others, plan?.id],
  );
  // A missing value is only pointed out after the first try to save. A
  // collision is worth knowing at once, while the hand is still on the field.
  const shown = useMemo<TunnelProblem[]>(() => {
    const visible = tried
      ? [...inForm, ...collisions]
      : [
          ...inForm.filter((problem) => problem.field === "runtimeManager"),
          ...collisions,
        ];
    return refusal?.field && refusal.section
      ? [
          { field: refusal.field, message: refusal.message, section: refusal.section },
          ...visible,
        ]
      : visible;
  }, [collisions, inForm, refusal, tried]);
  const problemAt = useCallback(
    (field: string) =>
      shown.find((problem) => problem.field === field)?.message,
    [shown],
  );
  // Normally the last connection supplies both addresses. If either is
  // missing, expose the required fields as soon as the pair is chosen.
  // Leave them open while typing and respect a manual collapse.
  const pathRequired =
    !!(form.leftClientId && form.rightClientId) &&
    inForm.some((problem) => problem.section === "path");
  useEffect(() => {
    if (pathRequired) openSection("path", true);
  }, [pathRequired, form.leftClientId, form.rightClientId, form.kind, openSection]);

  const unsupportedKind = inForm.some(
    (problem) => problem.field === "runtimeManager",
  );
  useEffect(() => {
    if (unsupportedKind) openSection("run", true);
  }, [openSection, unsupportedKind]);

  const reveal = useCallback(
    (problems: readonly TunnelProblem[]) => {
      for (const { section } of problems) {
        if (section !== "start") openSection(section, true);
      }
      const first = problems[0];
      if (!first) return;
      // The section has to be open before its field can take the focus.
      window.requestAnimationFrame(() =>
        window.requestAnimationFrame(() => {
          const field = document.getElementById(fieldId(first.field));
          field?.scrollIntoView({ block: "center" });
          field?.focus({ preventScroll: true });
        }),
      );
    },
    [openSection],
  );

  /* Review and save ----------------------------------------------------------- */

  const unchanged = (enabled: boolean) =>
    plan !== null &&
    inForm.length === 0 &&
    tunnelPlanFormMatchesInitial({ ...form, enabled }, plan);

  function startReview(enabled: boolean) {
    setTried(true);
    setRefusal(null);
    const problems = [...inForm, ...collisions];
    if (problems.length > 0) {
      reveal(problems);
      return;
    }
    setReview({ request: buildTunnelPlanRequest({ ...form, enabled }) });
  }

  async function save() {
    if (!review || saving) return;
    setSaving(true);
    setFrozenPlans(tunnelPlans);
    setRefusal(null);
    try {
      const response = plan
        ? await updateTunnelPlan(plan.id, {
            ...review.request,
            expected_revision: plan.revision,
          })
        : await createTunnelPlan(review.request);
      if (!plan) rememberTunnelKind(review.request.kind);
      setTouched(false);
      setReview(null);
      onSaved(response);
    } catch (error) {
      setFrozenPlans(null);
      setRefusal(tunnelSaveRefusal(error));
    } finally {
      setSaving(false);
    }
  }

  return {
    adapters,
    bandwidthHint: draft.isNew ? bandwidth.detail : null,
    change,
    /** Closes the review. A refusal then shows at the field it is about. */
    closeReview: () => {
      setReview(null);
      if (refusal?.section) {
        reveal([
          {
            field: refusal.field ?? "",
            message: refusal.message,
            section: refusal.section,
          },
        ]);
      }
    },
    dirty:
      touched && !(plan && unchanged(plan.enabled)),
    draft,
    form,
    moved,
    names,
    open,
    openSection,
    pickAddresses: () => void pickAddresses(),
    picking,
    pickRefusal,
    plan,
    /** Somebody saved the tunnel after this editor was opened. */
    outdated:
      plan !== null &&
      others.some(({ id, revision }) => id === plan.id && revision !== plan.revision),
    /** What the servers would get, once the form is complete. */
    previewRequest: inForm.length === 0 ? tunnelPlanPreviewRequest(form) : null,
    problemAt,
    problems: shown,
    refusal,
    rememberFold,
    review,
    save: () => void save(),
    saving,
    sectionHasProblem: (section: EditorSection) =>
      shown.some((problem) => problem.section === section),
    startReview,
    /** The address a server connects from now, for both ends of the path. */
    takeAddress: ({ from, side, to }: MovedServer) =>
      change({
        [`${otherSide(side)}RemoteUnderlay`]: to,
        ...(form[`${side}LocalUnderlay`].trim() === from
          ? { [`${side}LocalUnderlay`]: to }
          : {}),
      }),
    unchanged,
  };
}

export type TunnelEditorState = ReturnType<typeof useTunnelEditor>;

/**
 * Servers that connect from another address than a saved tunnel has for them.
 * Pings that get through prove that the other address is meant.
 */
function useMovedServers(
  plan: TunnelPlanRecord | null,
  form: TunnelPlanForm,
): MovedServer[] {
  const { agents, dashboard } = useConsole();
  const { topologyGraph } = dashboard;
  const wanted = useMemo(() => {
    if (!plan) return false;
    const edge = tunnelEdges(topologyGraph).get(plan.id);
    return !TUNNEL_SIDES.some(
      (side) => edge?.[`${side}_reachability_state`] === "reachable",
    );
  }, [plan, topologyGraph]);
  return useMemo(
    () => (wanted ? movedServers(pathOfForm(form), agents) : []),
    [agents, form, wanted],
  );
}
