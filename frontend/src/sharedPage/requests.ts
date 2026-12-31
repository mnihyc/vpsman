import { apiFetch, apiJsonFromResponse } from "../api";
import type {
  PublicMonitoringCardView,
  PublicMonitoringDataView,
  PublicMonitoringShareBootstrapView,
  PublicMonitoringShareView,
} from "../types";

/** What the link to a shared page says: which page, and the key to it. */
export type SharedLink = { secret: string; shareId: string };

/** The link is wrong, has run out or was revoked. */
export class SharedPageEndedError extends Error {
  constructor() {
    super("The link is wrong, has expired, or was revoked.");
    this.name = "SharedPageEndedError";
  }
}

/** Its owner changed the page while the list was read. Reading again helps. */
export class SharedPageChangedError extends Error {
  constructor() {
    super("The shared page changed while it was loading.");
  }
}

export function samePublication(
  left: PublicMonitoringShareView,
  right: PublicMonitoringShareView,
) {
  const groups = Object.keys(
    left.visibility,
  ) as (keyof PublicMonitoringShareView["visibility"])[];
  return (
    left.id === right.id &&
    left.target_count === right.target_count &&
    groups.every((key) => left.visibility[key] === right.visibility[key])
  );
}

const openings = new Map<string, Promise<PublicMonitoringShareBootstrapView>>();

/**
 * Opens the page, which counts as a visit. A second call while the first is
 * on its way joins it, so one visitor is not counted twice when React mounts
 * a page twice. The secret is forgotten as soon as the answer is there.
 */
export function openSharedPage({
  secret,
  shareId,
}: SharedLink): Promise<PublicMonitoringShareBootstrapView> {
  const key = `${shareId}\u0000${secret}`;
  const opening = openings.get(key);
  if (opening) return opening;
  const request = readShared<PublicMonitoringShareBootstrapView>(
    `/api/v1/public/monitoring-shares/${encodeURIComponent(shareId)}/bootstrap`,
    secret,
  ).finally(() => openings.delete(key));
  openings.set(key, request);
  return request;
}

/**
 * The only requests a visitor makes. The one cookie they carry tells the
 * control plane that a reload is the same visitor; the console has none.
 */
export async function readShared<T>(
  path: string,
  secret: string,
  visitorId?: string,
  signal?: AbortSignal,
): Promise<T> {
  const response = await apiFetch(path, {
    cache: "no-store",
    credentials: "same-origin",
    headers: {
      "x-vpsman-share-token": secret,
      ...(visitorId ? { "x-vpsman-share-visitor": visitorId } : {}),
    },
    signal,
  }).catch((cause: unknown) => {
    if (signal?.aborted) throw cause;
    throw new Error(
      "There is no connection to the server. Check your network and try again.",
    );
  });
  if (response.status === 404 || response.status === 410) {
    throw new SharedPageEndedError();
  }
  if (!response.ok) {
    // What the console says about errors is meant for operators.
    throw new Error("The server cannot answer right now. Try again later.");
  }
  return apiJsonFromResponse<T>(response, `GET ${path}`);
}

export function sharedDataPath(
  shareId: string,
  query: Record<string, string>,
): string {
  return `/api/v1/public/monitoring-shares/${encodeURIComponent(shareId)}/data?${new URLSearchParams(query).toString()}`;
}

const PAGE_SIZE = 1_000;

export type SharedServers = {
  servers: PublicMonitoringCardView[];
  share: PublicMonitoringShareView;
  total: number;
};

/**
 * Reads all servers of a page. A list that does not add up is an error and
 * not a shorter list: nobody should think that a server is gone.
 */
export async function readSharedServers(
  readPage: (offset: number) => Promise<PublicMonitoringDataView>,
  onPart?: (part: SharedServers) => void,
): Promise<SharedServers> {
  const known = new Set<string>();
  const servers: PublicMonitoringCardView[] = [];
  let offset = 0;
  let first: PublicMonitoringDataView | null = null;
  for (;;) {
    const page = await readPage(offset);
    first ??= page;
    if (!samePublication(page.share, first.share))
      throw new SharedPageChangedError();
    if (page.offset !== offset || page.total !== first.total)
      throw incomplete();
    for (const card of page.cards) {
      if (known.has(card.client_key)) throw incomplete();
      known.add(card.client_key);
      servers.push(card);
    }
    if (servers.length > page.total) throw incomplete();
    const part = {
      servers: [...servers],
      share: page.share,
      total: page.total,
    };
    if (page.next_offset === null) {
      if (servers.length !== page.total) throw incomplete();
      return part;
    }
    if (
      page.cards.length === 0 ||
      page.next_offset !== offset + page.cards.length ||
      page.next_offset > page.total
    ) {
      throw incomplete();
    }
    onPart?.(part);
    offset = page.next_offset;
  }
}

function incomplete(): Error {
  return new Error("The list of servers was incomplete.");
}

export function sharedServersPage(shareId: string, offset: number): string {
  return sharedDataPath(shareId, {
    limit: String(PAGE_SIZE),
    offset: String(offset),
  });
}

/* Addresses --------------------------------------------------------------------- */

/** Address of the page, or of one server on it. */
export function sharedPageHref(
  { secret, shareId }: SharedLink,
  serverKey?: string,
): string {
  const server = serverKey ? `/vps/${encodeURIComponent(serverKey)}` : "";
  return `${window.location.pathname}${window.location.search}#/share/${encodeURIComponent(shareId)}/${encodeURIComponent(secret)}${server}`;
}
