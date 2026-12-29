import { useEffect, useMemo, useState } from "react";
import type { AgentView } from "../types";
import {
  agentSearchFields,
  filterBySearchExpression,
  type AgentSearchContext,
} from "../searchExpression";

const FLEET_VIEW_STORAGE_KEY = "vpsman.fleetViews";
const UNAVAILABLE_VPS_RULE_SEARCH_CONTEXT: AgentSearchContext = {
  available: false,
  rulesByClient: new Map(),
};

export type SavedFleetView = {
  id: string;
  name: string;
  query: string;
  createdAt: string;
  updatedAt: string;
};

type StoredFleetViewState = {
  activeSavedViewId?: string | null;
  query?: string;
  savedViews?: SavedFleetView[];
};

export function useFleetViews(
  agents: AgentView[],
  ruleSearchContext: AgentSearchContext = UNAVAILABLE_VPS_RULE_SEARCH_CONTEXT,
) {
  const [storedState] = useState(readFleetViewState);
  const [fleetQuery, setFleetQueryState] = useState(storedState.query ?? "");
  const [savedViews, setSavedViews] = useState<SavedFleetView[]>(
    storedState.savedViews ?? [],
  );
  const [activeSavedViewId, setActiveSavedViewId] = useState<string | null>(
    storedState.activeSavedViewId ?? null,
  );
  const activeSavedView =
    savedViews.find((view) => view.id === activeSavedViewId) ?? null;
  const filteredAgents = useMemo(
    () => filterAgents(agents, fleetQuery, ruleSearchContext),
    [agents, fleetQuery, ruleSearchContext],
  );

  useEffect(() => {
    writeFleetViewState({ activeSavedViewId, query: fleetQuery, savedViews });
  }, [activeSavedViewId, fleetQuery, savedViews]);

  function setFleetQuery(query: string) {
    setFleetQueryState(query);
    if (activeSavedView && query !== activeSavedView.query) {
      setActiveSavedViewId(null);
    }
  }

  /** Saves the current filter. A name that already exists is replaced. */
  function saveFleetView(name: string) {
    const now = new Date().toISOString();
    const query = fleetQuery.trim();
    const existing = savedViews.find(
      (view) => normalizedSavedViewName(view.name) === normalizedSavedViewName(name),
    );
    const view: SavedFleetView = {
      createdAt: existing?.createdAt ?? now,
      id: existing?.id ?? `view-${crypto.randomUUID()}`,
      name: name.trim(),
      query,
      updatedAt: now,
    };
    setSavedViews((views) =>
      sortByName([...views.filter((entry) => entry.id !== view.id), view]),
    );
    setActiveSavedViewId(view.id);
  }

  function applySavedFleetView(viewId: string) {
    const view = savedViews.find((candidate) => candidate.id === viewId);
    if (!view) return;
    setFleetQueryState(view.query);
    setActiveSavedViewId(view.id);
  }

  /** Deletes a saved filter and returns the function that brings it back. */
  function deleteSavedFleetView(viewId: string): () => void {
    const view = savedViews.find((candidate) => candidate.id === viewId);
    if (!view) return () => undefined;
    setSavedViews((views) => views.filter((entry) => entry.id !== viewId));
    if (activeSavedViewId === viewId) setActiveSavedViewId(null);
    return () => setSavedViews((views) => sortByName([...views, view]));
  }

  function clearFleetView() {
    setFleetQueryState("");
    setActiveSavedViewId(null);
  }

  return {
    activeSavedView,
    activeSavedViewId,
    clearFleetView,
    deleteSavedFleetView,
    filteredAgents,
    fleetQuery,
    savedViews,
    saveFleetView,
    setFleetQuery,
    applySavedFleetView,
  };
}

function sortByName(views: SavedFleetView[]): SavedFleetView[] {
  return [...views].sort((left, right) => left.name.localeCompare(right.name));
}

function normalizedSavedViewName(name: string): string {
  return name.trim().toLocaleLowerCase();
}

function filterAgents(
  agents: AgentView[],
  query: string,
  context: AgentSearchContext,
): AgentView[] {
  // Without rule data the filter cannot be answered. Showing every server
  // instead would let "select all" act on servers nobody asked for.
  if (/\bvps\.rules(?::|\b)/i.test(query) && !context.available) {
    return [];
  }
  return filterBySearchExpression(agents, query, (agent) =>
    agentSearchFields(agent, context),
  ).items;
}

function readFleetViewState(): StoredFleetViewState {
  if (typeof window === "undefined") {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(FLEET_VIEW_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as StoredFleetViewState;
    if (typeof parsed !== "object" || parsed === null) {
      return {};
    }
    const savedViews = Array.isArray(parsed.savedViews)
      ? parsed.savedViews
          .filter(isSavedFleetView)
          .sort((left, right) => left.name.localeCompare(right.name))
      : [];
    const activeSavedViewId =
      typeof parsed.activeSavedViewId === "string" &&
      savedViews.some((view) => view.id === parsed.activeSavedViewId)
        ? parsed.activeSavedViewId
        : null;
    return {
      activeSavedViewId,
      query: typeof parsed.query === "string" ? parsed.query : "",
      savedViews,
    };
  } catch {
    return {};
  }
}

function writeFleetViewState(state: StoredFleetViewState) {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(FLEET_VIEW_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Best-effort frequent-use preference only; local storage failures must not block the console.
  }
}

function isSavedFleetView(value: unknown): value is SavedFleetView {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Partial<SavedFleetView>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.name === "string" &&
    typeof candidate.query === "string" &&
    typeof candidate.createdAt === "string" &&
    typeof candidate.updatedAt === "string"
  );
}
