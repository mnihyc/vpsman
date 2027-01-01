import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { forgetWithAccount } from "./accountMemory";

const HISTORY_METADATA_KEY = "__vpsman_history";
const HISTORY_METADATA_VERSION = 1;
/** The slot that marks a step which was asked to show everything. */
const FRESH = "fresh";

type HistoryMetadata = {
  entryId: string;
  version: typeof HISTORY_METADATA_VERSION;
};

// Payloads stay process-local by design: Back/Forward can restore them, while a
// reload clears them. Browser history receives only the opaque entry identity.
const entryState = new Map<string, Map<string, unknown>>();
/** Steps of somebody who was signed in before. */
const foreignEntries = new Set<string>();
forgetWithAccount(() => {
  for (const entryId of entryState.keys()) foreignEntries.add(entryId);
  entryState.clear();
  leaveOutFilters();
});

/* Who is told about another step or address -------------------------------------- */

const returnListeners = new Set<() => void>();
const addressListeners = new Set<() => void>();
/** The step on screen. Back has left it by the time anybody hears of that. */
let onScreen: { state: unknown; url: string } | null = null;

/**
 * Told about every change of the address, and about Back and Forward. All are
 * told at once: the page, what it keeps and its parameters change together.
 */
export function onAddressChange(listener: () => void): () => void {
  addressListeners.add(listener);
  return () => {
    addressListeners.delete(listener);
  };
}

/** Told about Back and Forward before everybody else. It may still stay. */
export function onReturn(listener: () => void): () => void {
  returnListeners.add(listener);
  return () => {
    returnListeners.delete(listener);
  };
}

/** What was open when Back was pressed follows the step that led to. */
export function stayOnStep(): void {
  if (onScreen) window.history.pushState(onScreen.state, "", onScreen.url);
}

function tellAddress() {
  for (const listener of addressListeners) listener();
}

function rememberStep() {
  onScreen = { state: window.history.state, url: window.location.href };
}

if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    for (const listener of returnListeners) listener();
    if (foreignEntries.has(readEntryId() ?? "")) leaveOutFilters();
    rememberStep();
    tellAddress();
  });
}

/* Steps ------------------------------------------------------------------------ */

function historyRecord(): Record<string, unknown> {
  const current = window.history.state;
  if (!current || typeof current !== "object" || Array.isArray(current)) {
    return {};
  }
  return current as Record<string, unknown>;
}

function readEntryId(): string | null {
  const metadata = historyRecord()[HISTORY_METADATA_KEY];
  if (
    !metadata ||
    typeof metadata !== "object" ||
    Array.isArray(metadata)
  ) {
    return null;
  }
  const candidate = metadata as Partial<HistoryMetadata>;
  return candidate.version === HISTORY_METADATA_VERSION &&
    typeof candidate.entryId === "string" &&
    candidate.entryId
    ? candidate.entryId
    : null;
}

function writeStep(
  how: "pushState" | "replaceState",
  entryId: string,
  url: string,
) {
  const state = {
    ...historyRecord(),
    [HISTORY_METADATA_KEY]: {
      entryId,
      version: HISTORY_METADATA_VERSION,
    } satisfies HistoryMetadata,
  };
  window.history[how](state, "", url);
  rememberStep();
}

/** Whether a plain link or the address bar led here, and nothing else yet. */
export function isPlainStep(): boolean {
  return readEntryId() === null;
}

export function ensureHistoryEntryId(): string {
  const existing = readEntryId();
  if (existing) {
    return existing;
  }
  const entryId = crypto.randomUUID();
  writeStep("replaceState", entryId, window.location.href);
  return entryId;
}

type StepOptions = {
  /** Shows its lists in full, whatever narrowed them on the step before. */
  fresh?: boolean;
};

export function pushHistoryEntry(
  url: string,
  { fresh = false }: StepOptions = {},
): void {
  ensureHistoryEntryId();
  writeStep("pushState", newEntry(fresh), url);
  tellAddress();
}

export function replaceHistoryEntry(
  url: string,
  { fresh = false }: StepOptions = {},
): void {
  // To start afresh it becomes another step in the same place.
  const entryId = fresh ? newEntry(true) : ensureHistoryEntryId();
  writeStep("replaceState", entryId, url);
  tellAddress();
}

function newEntry(fresh: boolean): string {
  const entryId = crypto.randomUUID();
  if (fresh) entryState.set(entryId, new Map([[FRESH, true]]));
  return entryId;
}

/** The page stays open, without what narrowed it. */
function leaveOutFilters() {
  const { hash, pathname, search } = window.location;
  if (search) replaceHistoryEntry(`${pathname}${hash}`);
}

/* What a step keeps ------------------------------------------------------------- */

/** What the open step keeps under this name, if anything does. */
export function keptInStep(slot: string): unknown {
  return entryState.get(readEntryId() ?? "")?.get(slot);
}

export function keepInStep(slot: string, value: unknown): void {
  keep({ entryId: ensureHistoryEntryId(), slot, value });
}

type Initial<T> = T | ((shown?: T, fresh?: boolean) => T);

type Held<T> = { entryId: string | null; slot: string; value: T };

/** What a step keeps under a name. Whoever asks first decides what that is. */
function hold<T>(
  entryId: string | null,
  slot: string,
  initial: Initial<T>,
  shown?: T,
): Held<T> {
  const kept = entryId === null ? undefined : entryState.get(entryId);
  if (kept?.has(slot)) return { entryId, slot, value: kept.get(slot) as T };
  const value =
    typeof initial === "function"
      ? (initial as (shown?: T, fresh?: boolean) => T)(shown, kept?.has(FRESH))
      : initial;
  const held = { entryId, slot, value };
  keep(held);
  return held;
}

function keep({ entryId, slot, value }: Held<unknown>): void {
  if (entryId === null) return;
  const kept = entryState.get(entryId) ?? new Map<string, unknown>();
  kept.set(slot, value);
  entryState.set(entryId, kept);
}

/**
 * State that belongs to one browser history entry, so Back brings it back. A
 * function as `initial` also receives what is shown right now when the same
 * component moves on to a new entry, and can keep it, and whether that entry
 * was asked to show everything.
 */
export function useHistoryEntryState<T>(
  slot: string,
  initial: Initial<T>,
  enabled = true,
): [T, Dispatch<SetStateAction<T>>] {
  // Two steps can have the same page, or even the same address. Then nothing
  // else tells that another one is open, with what belongs to it.
  const [, notice] = useReducer((times: number) => times + 1, 0);
  useEffect(
    () => (enabled ? onAddressChange(notice) : undefined),
    [enabled],
  );
  const entryId = enabled ? ensureHistoryEntryId() : null;
  const [state, setState] = useState(() => hold(entryId, slot, initial));
  let held = state;
  if (held.entryId !== entryId || held.slot !== slot) {
    // Before anything is drawn, so that nothing is asked for with what belongs
    // to the step before.
    const shown = held.slot === slot ? held.value : undefined;
    held = hold(entryId, slot, initial, shown);
    setState(held);
  }
  const current = useRef(held);
  current.current = held;
  const change = useCallback<Dispatch<SetStateAction<T>>>((next) => {
    const before = current.current;
    const value =
      typeof next === "function"
        ? (next as (current: T) => T)(before.value)
        : next;
    if (Object.is(value, before.value)) return;
    current.current = { ...before, value };
    keep(current.current);
    setState(current.current);
  }, []);
  return [held.value, change];
}
