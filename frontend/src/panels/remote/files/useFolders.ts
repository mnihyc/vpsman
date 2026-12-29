import { useCallback, useEffect, useRef, useState } from "react";
import { useConsole } from "../../../console/ConsoleContext";
import type { FileListStatus } from "../../../fileBrowser";
import { ServerJobError } from "../serverJob";
import { describeTransferError } from "../transfers/transferErrors";
import { listFolder } from "./fileActions";
import { readFolderPage, type FileJobs } from "./fileJobs";
import {
  addPage,
  CAREFUL_LISTING_PAGE,
  followingPages,
  hasMoreEntries,
  LISTING_PAGE,
  LISTING_STEP,
  startListing,
  type FolderListing,
  type ListingPage,
} from "./listing";

export type FolderProblem = {
  detail: string | null;
  jobId: string | null;
  text: string;
};

export type FolderState = {
  listing: FolderListing | null;
  loading: boolean;
  problem: FolderProblem | null;
};

const NOTHING: FolderState = { listing: null, loading: false, problem: null };
/** Pages of one folder that are read side by side. */
const PAGES_AT_ONCE = 3;
/** Going back and forth does not read a folder again within this time. */
const FRESH_MS = 15_000;

/**
 * The folders of one server that have been opened. A folder that is known is
 * shown at once and read again behind it.
 */
export function useFolders({
  clientId,
  serverName,
  showHidden,
}: {
  clientId: string;
  serverName: string;
  showHidden: boolean;
}) {
  const { dashboard, privilege } = useConsole();
  const [folders, setFolders] = useState<ReadonlyMap<string, FolderState>>(
    new Map(),
  );
  const latest = useRef({ dashboard, ensure: privilege.ensure, folders });
  latest.current.dashboard = dashboard;
  latest.current.ensure = privilege.ensure;
  const loadedAt = useRef(new Map<string, number>());
  const requests = useRef(new Map<string, number>());
  const opening = useRef(new Map<string, Promise<FolderListing | null>>());
  // Answers for another server, or for another choice of hidden files, are
  // thrown away when they arrive.
  const generation = useRef(0);

  const change = useCallback(
    (path: string, next: (state: FolderState) => FolderState) => {
      const known = new Map(latest.current.folders);
      known.set(path, next(known.get(path) ?? NOTHING));
      latest.current.folders = known;
      setFolders(known);
    },
    [],
  );

  useEffect(
    () => () => {
      generation.current += 1;
      latest.current.folders = new Map();
      loadedAt.current.clear();
      opening.current.clear();
      requests.current.clear();
      setFolders(latest.current.folders);
    },
    [clientId, showHidden],
  );

  const load = useCallback(
    async (path: string, { more = false }: { more?: boolean } = {}) => {
      const material = await latest.current.ensure(
        `to see the files of ${serverName}`,
      );
      if (!material) return null;
      const started = generation.current;
      const request = (requests.current.get(path) ?? 0) + 1;
      requests.current.set(path, request);
      const isCurrent = () =>
        generation.current === started &&
        requests.current.get(path) === request;
      const jobs: FileJobs = {
        clientId,
        dashboard: latest.current.dashboard,
        material,
      };
      const readPage = (page: ListingPage) =>
        readFolderPage(jobs, listFolder(path, page, showHidden));
      const known = latest.current.folders.get(path)?.listing ?? null;
      change(path, (state) => ({ ...state, loading: true, problem: null }));
      try {
        let listing =
          more && known ? known : startListing(await readFirstPage(readPage));
        const show = () => {
          // A refresh replaces the list at the end, not page by page.
          if (isCurrent() && (more || !known)) {
            const shown = listing;
            change(path, (state) => ({ ...state, listing: shown }));
          }
        };
        show();
        const wanted = more
          ? LISTING_STEP
          : Math.max(LISTING_STEP, known?.entries.length ?? 0);
        const pages = hasMoreEntries(listing)
          ? followingPages(listing, wanted)
          : [];
        for (let next = 0; next < pages.length; next += PAGES_AT_ONCE) {
          const read = await Promise.all(
            pages
              .slice(next, next + PAGES_AT_ONCE)
              .map((page) => readRange(readPage, page, isCurrent)),
          );
          if (!isCurrent()) return null;
          listing = read.flat().reduce(addPage, listing);
          show();
        }
        if (!isCurrent()) return null;
        loadedAt.current.set(path, Date.now());
        change(path, () => ({ listing, loading: false, problem: null }));
        return listing;
      } catch (error) {
        if (isCurrent()) {
          const { detail, text } = describeFolderError(error);
          change(path, (state) => ({
            ...state,
            loading: false,
            problem: {
              detail,
              jobId: error instanceof ServerJobError ? error.jobId : null,
              text,
            },
          }));
        }
        return null;
      }
    },
    [change, clientId, serverName, showHidden],
  );

  return {
    folders,
    load,
    /** Reads a folder unless it has just been read, or is being read. */
    open: useCallback(
      (path: string): Promise<FolderListing | null> => {
        const running = opening.current.get(path);
        if (running) return running;
        const age = Date.now() - (loadedAt.current.get(path) ?? 0);
        const state = latest.current.folders.get(path);
        if (state?.listing && !state.problem && age < FRESH_MS) {
          return Promise.resolve(state.listing);
        }
        const reading = load(path).finally(() => {
          if (opening.current.get(path) === reading) {
            opening.current.delete(path);
          }
        });
        opening.current.set(path, reading);
        return reading;
      },
      [load],
    ),
    /** Applies a change that has been made, without reading again. */
    update: useCallback(
      (path: string, next: (listing: FolderListing) => FolderListing) =>
        change(path, (state) => ({
          ...state,
          listing: state.listing && next(state.listing),
        })),
      [change],
    ),
  };
}

function describeFolderError(error: unknown) {
  const described = describeTransferError(error);
  return /os error 2\)/.test(described.detail ?? "")
    ? { ...described, text: "This folder does not exist on the server." }
    : described;
}

type ReadPage = (page: ListingPage) => Promise<FileListStatus>;

function tooLarge(error: unknown): boolean {
  return (
    error instanceof ServerJobError &&
    !!error.detail?.startsWith("job_status_output_too_large:")
  );
}

/** The first result determines where parallel reads begin. Older agents
 * time out on oversized results, so give those one smaller probe too. */
async function readFirstPage(
  read: ReadPage,
  limit = LISTING_PAGE,
): Promise<FileListStatus> {
  try {
    return await read({ limit, offset: 0 });
  } catch (error) {
    const legacy =
      limit === LISTING_PAGE &&
      error instanceof ServerJobError &&
      ["agent_timeout", "control_timeout", "no_answer"].includes(error.status);
    if (limit === 1 || !(legacy || tooLarge(error))) throw error;
    return readFirstPage(
      read,
      Math.min(CAREFUL_LISTING_PAGE, Math.floor(limit / 2)),
    );
  }
}

/** Later names may be much longer. Cover exactly the range already allocated
 * to this reader, without jumping over entries or multiplying concurrency. */
async function readRange(
  read: ReadPage,
  { offset, limit }: ListingPage,
  current: () => boolean,
): Promise<FileListStatus[]> {
  if (!current()) return [];
  try {
    return [await read({ offset, limit })];
  } catch (error) {
    if (limit <= 1 || !tooLarge(error)) throw error;
    const left = Math.floor(limit / 2);
    const first = await readRange(read, { offset, limit: left }, current);
    const rest = await readRange(
      read,
      { offset: offset + left, limit: limit - left },
      current,
    );
    return [...first, ...rest];
  }
}
