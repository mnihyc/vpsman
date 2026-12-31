import { useCallback, useEffect, useRef, useState } from "react";
import { LatestReadConsumer } from "../api";
import { MONITORING_REFRESH_INTERVAL_MS } from "../constants";
import { errorText } from "../errorText";
import type {
  PublicMonitoringCardView,
  PublicMonitoringDataView,
  PublicMonitoringShareView,
} from "../types";
import {
  openSharedPage,
  readShared,
  readSharedServers,
  SharedPageEndedError,
  SharedPageChangedError,
  samePublication,
  sharedServersPage,
  type SharedLink,
} from "./requests";

export type SharedPageState = {
  /** The link does not work, or not any more. */
  ended: boolean;
  error: string | null;
  /** When the complete list arrived, in milliseconds. */
  loadedAt: number | null;
  servers: PublicMonitoringCardView[];
  share: PublicMonitoringShareView | null;
  /** How many servers there are, before all of them are here. */
  total: number;
  visitorId: string | null;
};

const NOTHING: SharedPageState = {
  ended: false,
  error: null,
  loadedAt: null,
  servers: [],
  share: null,
  total: 0,
  visitorId: null,
};

/**
 * The first read and every refresh use one reader, also across mounts, so a
 * browser never asks for the list twice at a time. It keeps no link or key.
 */
const reads = new LatestReadConsumer<void>();

/** Opens a shared page and keeps it fresh while somebody can see it. */
export function useSharedPage({ secret, shareId }: SharedLink): {
  page: SharedPageState;
  /** Reads again, and opens the page again when it could not be opened. */
  retry: () => void;
} {
  const [page, setPage] = useState(NOTHING);
  const [attempt, setAttempt] = useState(0);
  const refresh = useRef<(() => void) | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setPage(NOTHING);
    refresh.current = null;

    function fail(cause: unknown) {
      if (!active) return;
      if (cause instanceof SharedPageEndedError) {
        // Access has ended, so what was shown goes away as well.
        stop();
        setPage({ ...NOTHING, ended: true });
      } else if (cause instanceof SharedPageChangedError) {
        // Some of what was shown may not be shared any more: start over.
        setPage((current) => ({ ...NOTHING, visitorId: current.visitorId }));
        refresh.current?.();
      } else {
        setPage((current) => ({ ...current, error: errorText(cause) }));
      }
    }

    function read(visitorId: string) {
      reads
        .enqueue(async () => {
          if (!active) return;
          const complete = await readSharedServers(
            (offset) =>
              readShared<PublicMonitoringDataView>(
                sharedServersPage(shareId, offset),
                secret,
                visitorId,
                controller.signal,
              ).then((result) => {
                if (result.share.id !== shareId)
                  throw new SharedPageEndedError();
                return result;
              }),
            // Keep the last complete list through a transient outage, unless
            // the new publication changes which fields or servers are shared.
            (part) => {
              if (!active) return;
              setPage((current) =>
                current.loadedAt !== null &&
                current.share &&
                samePublication(current.share, part.share)
                  ? current
                  : { ...current, ...part, loadedAt: null },
              );
            },
          );
          if (!active) return;
          setPage((current) => ({
            ...current,
            ...complete,
            error: null,
            loadedAt: Date.now(),
          }));
        })
        .catch(fail);
    }

    let timer: number | null = null;
    let missed = false;
    function catchUp() {
      if (!document.hidden && missed) refresh.current?.();
    }
    function stop() {
      if (timer !== null) window.clearInterval(timer);
      timer = null;
      document.removeEventListener("visibilitychange", catchUp);
    }

    openSharedPage({ secret, shareId })
      .then((opened) => {
        if (!active) return;
        if (opened.share.id !== shareId) throw new SharedPageEndedError();
        setPage({
          ...NOTHING,
          share: opened.share,
          visitorId: opened.visitor_id,
        });
        refresh.current = () => {
          missed = document.hidden;
          if (!missed) read(opened.visitor_id);
        };
        read(opened.visitor_id);
        timer = window.setInterval(
          () => refresh.current?.(),
          MONITORING_REFRESH_INTERVAL_MS,
        );
        document.addEventListener("visibilitychange", catchUp);
      })
      .catch(fail);

    return () => {
      active = false;
      controller.abort();
      stop();
    };
  }, [attempt, secret, shareId]);

  const { share } = page;
  const retry = useCallback(() => {
    if (share && refresh.current) refresh.current();
    else setAttempt((count) => count + 1);
  }, [share]);
  return { page, retry };
}
