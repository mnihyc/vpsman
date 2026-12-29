import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import {
  buildPrivilegeAssertion,
  canonicalDbPrivilegeIntent,
} from "../../privilege";
import type {
  ApplyRuntimeConfigOverrideResponse,
  JsonValue,
  RuntimeConfigClientWorkspace,
  RuntimeConfigOverrideCandidate,
  RuntimeConfigOverridePreview,
} from "../../types";
import { toast } from "../../ui/display";
import {
  agentSettingsFor,
  combinedProblems,
  type AgentSetting,
} from "./agentSettings";
import { configErrorText, isStaleReview } from "./configErrors";
import { cloneJson, getAtPath, hasAtPath, splitPath } from "./jsonPaths";
import {
  changedPaths,
  draftCandidate,
  draftFromWorkspace,
  draftIsChanged,
  draftResult,
  draftWithoutChanges,
  draftWithoutValue,
  draftWithSavedValue,
  draftWithText,
  draftWithValue,
  type SavedChangesDraft,
} from "./savedChanges";
import { settingProblem } from "./settingValues";
import { serverIsConnected, unsentServers } from "./syncState";

export type ServerSettingsReview = {
  /** Saves the same document again, which makes the control plane send it. */
  again: boolean;
  /** Frozen when the review opened; exactly this is applied. */
  candidate: RuntimeConfigOverrideCandidate;
  preview: RuntimeConfigOverridePreview;
};

/** Reason texts the API writes itself when nobody left a note. */
const AUTOMATIC_NOTES = new Set([
  "operator_bulk_runtime_config_override",
  "operator_runtime_config_override",
]);

/**
 * The settings of one server: what is saved, the operator's draft, and the way
 * from draft to review to apply. Mount it once per server, so an answer that
 * arrives late can never land on another one.
 */
export function useServerSettings(clientId: string, onSaved: () => void) {
  const { dashboard, privilege } = useConsole();
  const { byId, name } = useServers();
  const {
    applyRuntimeConfigOverride,
    loadRuntimeConfigClientWorkspace,
    previewRuntimeConfigOverride,
  } = dashboard;
  const [workspace, setWorkspace] =
    useState<RuntimeConfigClientWorkspace | null>(null);
  const [draft, setDraft] = useState<SavedChangesDraft | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  /** Somebody else saved while this draft was open. */
  const [newer, setNewer] = useState<RuntimeConfigClientWorkspace | null>(null);
  const [review, setReview] = useState<ServerSettingsReview | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [notSent, setNotSent] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const generation = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const changed = Boolean(workspace && draft && draftIsChanged(draft, workspace));
  const changedRef = useRef(changed);
  changedRef.current = changed;
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;

  const adopt = useCallback((next: RuntimeConfigClientWorkspace) => {
    setWorkspace(next);
    setDraft(draftFromWorkspace(next));
    setNewer(null);
    setNote(savedNote(next) ?? "");
  }, []);

  /** Reads the saved state again without ever touching an open draft. */
  const refresh = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true);
    try {
      const next = await loadRuntimeConfigClientWorkspace(clientId);
      if (!mounted.current || current !== generation.current) return;
      setLoadError(null);
      if (!changedRef.current) adopt(next);
      else if (
        next.override_revision === workspaceRef.current?.override_revision
      ) {
        setWorkspace(next);
      } else setNewer(next);
    } catch (error) {
      if (mounted.current && current === generation.current) {
        setLoadError(configErrorText(error));
      }
    } finally {
      if (mounted.current && current === generation.current) setLoading(false);
    }
  }, [adopt, clientId, loadRuntimeConfigClientWorkspace]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const settings = useMemo(
    () => agentSettingsFor(workspace?.field_schema ?? []),
    [workspace?.field_schema],
  );
  const provenance = useMemo(
    () => new Map(workspace?.provenance.map((entry) => [entry.path, entry])),
    [workspace?.provenance],
  );
  /** Saved, but the control plane decides these for the server's tunnels. */
  const ignored = useMemo(
    () =>
      [...provenance.values()]
        .filter((entry) => entry.shadowed_override)
        .map((entry) => entry.path),
    [provenance],
  );
  const wanted = useMemo(
    () => (workspace && draft ? draftResult(draft, workspace, ignored) : {}),
    [draft, ignored, workspace],
  );
  const edited = useMemo(
    () =>
      new Set(workspace && draft ? changedPaths(draft, workspace) : []),
    [draft, workspace],
  );
  const problems = useMemo(() => {
    if (!draft || draft.removeAll) return {};
    // What is already saved was accepted once and is not this draft's mistake.
    const found =
      edited.size > 0
        ? combinedProblems((key) => getAtPath(wanted, splitPath(key)))
        : {};
    for (const spec of settings) {
      const path = splitPath(spec.key);
      if (!edited.has(spec.key) || !hasAtPath(draft.values, path)) continue;
      const problem = settingProblem(spec, getAtPath(draft.values, path));
      if (problem) found[spec.key] = problem;
    }
    return found;
  }, [draft, edited, settings, wanted]);

  function edit(change: (current: SavedChangesDraft) => SavedChangesDraft) {
    ++generation.current;
    setLoading(false);
    setReviewError(null);
    setNotSent(null);
    setDraft((current) => (current ? change(current) : current));
  }

  function openReview() {
    if (!workspace || !draft || !changed || draft.textError) return;
    void preview(cloneJson(draftCandidate(draft, ignored)), false);
  }

  function sendAgain() {
    if (!workspace?.saved_override.exists || !draft || changed) return;
    void preview(
      ignored.length > 0
        ? cloneJson(draftCandidate(draft, ignored))
        : { toml: workspace.saved_override.toml, type: "toml" },
      true,
    );
  }

  async function preview(
    candidate: RuntimeConfigOverrideCandidate,
    again: boolean,
  ) {
    const current = ++generation.current;
    setReviewing(true);
    setReviewError(null);
    try {
      const answer = await previewRuntimeConfigOverride(clientId, {
        candidate,
        reason: note.trim() || null,
      });
      if (!mounted.current || current !== generation.current) return;
      setApplyError(null);
      setReview({ again, candidate, preview: answer });
    } catch (error) {
      if (mounted.current && current === generation.current) {
        setReviewError(configErrorText(error));
      }
    } finally {
      if (mounted.current) setReviewing(false);
    }
  }

  async function apply() {
    if (!review) return;
    const { again, candidate, preview: reviewed } = review;
    setApplying(true);
    setApplyError(null);
    try {
      const material = await privilege.ensure(`to change ${name(clientId)}`);
      if (!material || !mounted.current) return;
      const privilegeAssertion = await buildPrivilegeAssertion({
        intent: canonicalDbPrivilegeIntent({
          action: "runtime_config.override.apply",
          confirmed: true,
          payloadHash: reviewed.preview_hash,
          resolvedTargets: [clientId],
          selectorExpression: null,
          target: `client:${clientId}`,
        }),
        privilegeMaterial: material,
      });
      const response = await applyRuntimeConfigOverride(clientId, {
        candidate,
        confirmed: true,
        expected_desired_hash: reviewed.desired_hash,
        expected_override_revision: reviewed.override_revision,
        preview_hash: reviewed.preview_hash,
        privilege_assertion: privilegeAssertion,
        reason: note.trim() || null,
      });
      if (again && !response.sync.length) {
        // Saving the same document wakes the reconciler. It can reuse
        // earlier evidence when the server already has this content.
        toast({
          detail: "Check the server status for confirmation.",
          title: `Requested another settings check for ${name(clientId)}`,
        });
      } else announce(response);
      if (!mounted.current) return;
      onSaved();
      setReview(null);
      if (workspaceRef.current) {
        adopt(workspaceAfter(workspaceRef.current, response));
        // The draft is saved now, so what is read next may replace it.
        changedRef.current = false;
      }
      void refresh();
    } catch (error) {
      if (!mounted.current) return;
      setApplyError(configErrorText(error));
      if (isStaleReview(error)) void refresh();
    } finally {
      if (mounted.current) setApplying(false);
    }
  }

  function announce(response: ApplyRuntimeConfigOverrideResponse) {
    const { changes, recovery_sync_required } = response.preview;
    const server = name(clientId);
    if (changes.length === 0 && !recovery_sync_required) {
      toast({
        detail: "The effective settings are unchanged.",
        title: `Settings of ${server} saved`,
      });
      return;
    }
    const [unsent] = unsentServers(response.sync, [clientId]);
    if (unsent) {
      toast({
        detail: unsent.reason,
        title: `Settings of ${server} saved, but not sent`,
        tone: "warn",
      });
      if (mounted.current) setNotSent(unsent.reason);
      return;
    }
    toast({
      detail: serverIsConnected(byId.get(clientId)?.status)
        ? "They are being sent to the server."
        : "They are sent when the server reconnects.",
      title: `Settings of ${server} saved`,
    });
  }

  return {
    apply,
    applyError,
    applying,
    changed,
    closeReview: () => setReview(null),
    discard: () => {
      if (newer) adopt(newer);
      else if (workspace) adopt(workspace);
      setReviewError(null);
    },
    draft,
    edited,
    ignored,
    loadError,
    loading,
    newer,
    note,
    notSent,
    openReview,
    problems,
    provenance,
    refresh,
    removeAll: () => edit(() => draftWithoutChanges()),
    review,
    reviewError,
    reviewing,
    sendAgain,
    setNote,
    settings,
    setText: (text: string) =>
      edit((current) =>
        draftWithText(current, text, workspace?.field_schema ?? []),
      ),
    setValue: (key: string, value: JsonValue | null) =>
      edit((current) => draftWithValue(current, splitPath(key), value)),
    undo: (key: string) =>
      edit((current) =>
        workspace
          ? draftWithSavedValue(current, workspace, splitPath(key))
          : current,
      ),
    useDefault: (key: string) =>
      edit((current) => draftWithoutValue(current, splitPath(key))),
    /** The value the server gets with the current draft. */
    wantedValue: (key: string) => getAtPath(wanted, splitPath(key)),
    workspace,
  };
}

export type ServerSettings = ReturnType<typeof useServerSettings>;

/** What somebody wrote about the last change of this server. */
export function savedNote({
  saved_override: { reason },
}: RuntimeConfigClientWorkspace): string | null {
  return reason && !AUTOMATIC_NOTES.has(reason) ? reason : null;
}

/** The saved state right after an apply, before it is read again. */
function workspaceAfter(
  workspace: RuntimeConfigClientWorkspace,
  response: ApplyRuntimeConfigOverrideResponse,
): RuntimeConfigClientWorkspace {
  const { override_record: record, preview } = response;
  return {
    ...workspace,
    desired: preview.desired,
    desired_toml: preview.desired_toml,
    provenance: preview.provenance,
    saved_override: {
      diagnostic: null,
      exists: Boolean(record),
      parsed: preview.candidate_override,
      reason: record?.reason ?? null,
      toml: preview.canonical_toml ?? "",
      updated_at: record?.updated_at ?? null,
      updated_by: record?.updated_by ?? null,
    },
  };
}

/** Settings that are set for this server and not only inherited. */
export function setForServer(
  settings: readonly AgentSetting[],
  draft: SavedChangesDraft | null,
): AgentSetting[] {
  if (!draft || draft.removeAll) return [];
  return settings.filter((spec) => hasAtPath(draft.values, splitPath(spec.key)));
}
