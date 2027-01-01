import { apiGet, LatestReadConsumer } from "../api";
import type { AuthSession } from "../authSession";
import { errorText } from "../errorText";
import type { SnapshotSource } from "../homeSnapshot";
import type { MonitoringCardsPageView, MonitoringCardView } from "../types";
import { readServerCards } from "./readServerCards";

/**
 * The one reader of `/monitoring/cards` (ping results, billing, product, OS,
 * and metrics history for the cards view). It outlives every page, so moving
 * between pages neither repeats a request nor loses what is already known.
 */
export type ServerCards = {
  cards: ReadonlyMap<string, MonitoringCardView>;
  /** Why the last read failed. Older cards stay available. */
  error: string | null;
  /** Browser time of the last good read. */
  readAt: number | null;
  /** False until the first read has ended, well or badly. */
  settled: boolean;
};

type CardsViewer = {
  refreshMs?: number;
  /** Needs the short metrics history behind the sparklines. */
  history: boolean;
  /**
   * Home brings its own cards with its first answer: null until they are
   * there, undefined for every page that does not bring any.
   */
  seed: SnapshotSource<MonitoringCardView[]> | null | undefined;
  /** The tab was hidden after Home asked for these cards. */
  refreshSeed: boolean;
};

function refreshMs() {
  return Math.min(...[...viewers].map((viewer) => viewer.refreshMs ?? 15_000));
}
const PAGE_SIZE = 1_000;

export const NO_CARDS: ServerCards = {
  cards: new Map(),
  error: null,
  readAt: null,
  settled: false,
};

let session: AuthSession | null = null;
let state: ServerCards = NO_CARDS;
let stateHasHistory = false;
let running: { history: boolean; session: AuthSession } | null = null;
let timer: number | null = null;
/** Adopted once, so an answer Home got earlier never replaces newer cards. */
let adoptedSeed: CardsViewer["seed"] = null;
/** Something should have been read while the tab was hidden. */
let missedWhileHidden = false;
const viewers = new Set<CardsViewer>();
const listeners = new Set<() => void>();
const reads = new LatestReadConsumer<void>();

export function subscribeServerCards(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function currentServerCards(): ServerCards {
  return state;
}

/** The session the current cards belong to. */
export function serverCardsSession(): AuthSession | null {
  return session;
}

/** Keeps the cards fresh while a page shows them. Returns the way to stop. */
export function watchServerCards(
  viewer: CardsViewer,
  apiToken: AuthSession,
): () => void {
  if (session !== apiToken) {
    session = apiToken;
    missedWhileHidden = false;
    publish(NO_CARDS, false);
  }
  if (viewers.size === 0) {
    document.addEventListener("visibilitychange", handleVisibility);
  }
  viewers.add(viewer);
  if (viewer.seed && viewer.seed !== adoptedSeed) {
    // Home owns visibility until we adopt this answer. A request deferred
    // until the tab came back is fresh, even if an earlier read was missed.
    missedWhileHidden = viewer.refreshSeed;
    adopt(viewer.seed);
  } else if (viewer.seed !== null) {
    if (isFresh()) schedule();
    else read();
  }
  return () => {
    viewers.delete(viewer);
    if (viewers.size > 0) return;
    document.removeEventListener("visibilitychange", handleVisibility);
    stopTimer();
  };
}

function adopt(seed: SnapshotSource<MonitoringCardView[]>) {
  adoptedSeed = seed;
  if (seed.data !== null && seed.error === null) {
    publish(
      {
        cards: byId(seed.data),
        error: null,
        readAt: Date.now(),
        settled: true,
      },
      false,
    );
  } else {
    publish(
      {
        ...state,
        error: seed.error ?? "Metrics could not be loaded.",
        settled: true,
      },
      stateHasHistory,
    );
  }
  catchUp();
}

function read() {
  const reader = session;
  if (!reader || viewers.size === 0 || isWaitingForSeed()) return;
  if (document.hidden) {
    missedWhileHidden = true;
    return;
  }
  const history = wantsHistory();
  if (running?.session === reader && (running.history || !history)) return;
  stopTimer();
  running = { history, session: reader };
  const own = running;
  const before = state;
  void reads
    .enqueue(async () => {
      // The read it waited for may have brought all that is still wanted.
      if (state !== before && isFresh()) return;
      const cards = await readServerCards(
        (offset) =>
          apiGet<MonitoringCardsPageView>(
            `/api/v1/monitoring/cards?limit=${PAGE_SIZE}&offset=${offset}${
              history
                ? "&history_mode=selected_aggregate"
                : "&include_history=false"
            }`,
            reader,
          ),
        () => session === reader && viewers.size > 0,
      );
      if (cards === null) return;
      publish(
        { cards: byId(cards), error: null, readAt: Date.now(), settled: true },
        history,
      );
    })
    .catch((error: unknown) => {
      if (session !== reader) return;
      publish(
        { ...state, error: errorText(error), settled: true },
        stateHasHistory,
      );
    })
    .finally(() => {
      if (running === own) running = null;
      schedule();
    });
}

function schedule() {
  stopTimer();
  if (viewers.size === 0 || document.hidden || isWaitingForSeed()) return;
  const age =
    state.readAt === null || state.error ? 0 : Date.now() - state.readAt;
  timer = window.setTimeout(read, Math.max(0, refreshMs() - age));
}

function stopTimer() {
  if (timer !== null) window.clearTimeout(timer);
  timer = null;
}

function handleVisibility() {
  if (document.hidden) {
    missedWhileHidden = true;
    stopTimer();
    return;
  }
  if (!isWaitingForSeed()) catchUp();
}

function catchUp() {
  if (document.hidden) {
    missedWhileHidden = true;
  } else if (missedWhileHidden) {
    missedWhileHidden = false;
    read();
  } else {
    schedule();
  }
}

function isFresh(): boolean {
  return (
    state.readAt !== null &&
    state.error === null &&
    Date.now() - state.readAt < refreshMs() &&
    (stateHasHistory || !wantsHistory())
  );
}

function wantsHistory(): boolean {
  return [...viewers].some((viewer) => viewer.history);
}

function isWaitingForSeed(): boolean {
  return [...viewers].some((viewer) => viewer.seed === null);
}

function publish(next: ServerCards, hasHistory: boolean) {
  state = next;
  stateHasHistory = hasHistory;
  listeners.forEach((notify) => notify());
}

function byId(
  cards: readonly MonitoringCardView[],
): ReadonlyMap<string, MonitoringCardView> {
  return new Map(cards.map((card) => [card.client.id, card]));
}
