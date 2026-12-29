import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { LatestReadConsumer } from "../api";
import type { AuthSession } from "../authSession";
import { useConsole } from "../console/ConsoleContext";
import { errorText } from "../errorText";

export type ReadResult = {
  /** The answer is on screen. False when it failed or is no longer needed. */
  accepted: boolean;
  /** Why it failed. */
  error: string | null;
};

export type OwnedList<T> = {
  /**
   * Call it when a change was answered. Lists that were asked for earlier are
   * ignored from then on. True when one was on its way, so a new read is due.
   */
  claim: () => boolean;
  error: string | null;
  /** The answer, or null when somebody else has signed in meanwhile. */
  forSession: <R>(request: Promise<R>) => Promise<R | null>;
  /** When the shown list was read, in milliseconds. */
  loadedAt: number | null;
  loading: boolean;
  /** `quiet` leaves the report of a failure to the caller. */
  refresh: (options?: { quiet?: boolean }) => Promise<ReadResult>;
  rows: T[];
  setRows: Dispatch<SetStateAction<T[]>>;
};

const NOT_NEEDED: ReadResult = { accepted: false, error: null };

/**
 * A list that is read as a whole and changed in place. The answer to a change
 * owns the rows it brings: a list that was asked for before it never replaces
 * them. Only one read runs at a time, and no answer outlives its session.
 */
export function useOwnedList<T>({
  accept,
  onSession,
  read,
}: {
  /** Has the last word on an answer before it is shown. */
  accept?: (rows: T[]) => T[];
  /** Somebody signed in: forget everything about the previous account. */
  onSession?: () => void;
  read: (session: AuthSession, wanted: () => boolean) => Promise<T[]>;
}): OwnedList<T> {
  const { apiToken, documentVisible } = useConsole().dashboard;
  const [rows, setRows] = useState<T[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const session = useRef(apiToken);
  session.current = apiToken;
  const handlers = useRef({ accept, onSession, read });
  handlers.current = { accept, onSession, read };
  const generation = useRef(0);
  const running = useRef(0);
  const reads = useRef(new LatestReadConsumer<T[]>());
  const loadedFor = useRef<AuthSession | null>(null);

  const refresh = useCallback(
    async ({
      quiet = false,
    }: { quiet?: boolean } = {}): Promise<ReadResult> => {
      const reader = apiToken;
      if (!reader || session.current !== reader) return NOT_NEEDED;
      const own = ++generation.current;
      const wanted = () =>
        session.current === reader && generation.current === own;
      running.current += 1;
      setLoading(true);
      try {
        const loaded = await reads.current.enqueue(() =>
          handlers.current.read(reader, () => session.current === reader),
        );
        if (!wanted()) return NOT_NEEDED;
        setRows(handlers.current.accept?.(loaded) ?? loaded);
        setLoadedAt(Date.now());
        setError(null);
        return { accepted: true, error: null };
      } catch (cause) {
        if (!wanted()) return NOT_NEEDED;
        const message = errorText(cause);
        if (!quiet) setError(message);
        return { accepted: false, error: message };
      } finally {
        running.current -= 1;
        if (wanted()) setLoading(false);
      }
    },
    [apiToken],
  );

  useEffect(() => {
    if (!documentVisible || loadedFor.current === apiToken) return;
    loadedFor.current = apiToken;
    generation.current += 1;
    reads.current.discardPending([]);
    setRows([]);
    setError(null);
    setLoadedAt(null);
    setLoading(false);
    handlers.current.onSession?.();
    void refresh();
  }, [apiToken, documentVisible, refresh]);

  const claim = useCallback(() => {
    generation.current += 1;
    // The read that was running no longer reports back.
    setLoading(false);
    return running.current > 0;
  }, []);

  const forSession = useCallback(
    async <R>(request: Promise<R>): Promise<R | null> => {
      try {
        const answer = await request;
        return session.current === apiToken ? answer : null;
      } catch (cause) {
        if (session.current !== apiToken) return null;
        throw cause;
      }
    },
    [apiToken],
  );

  return {
    claim,
    error,
    forSession,
    loadedAt,
    loading,
    refresh,
    rows,
    setRows,
  };
}
