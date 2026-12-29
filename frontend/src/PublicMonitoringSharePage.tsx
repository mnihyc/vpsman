import { useEffect, useMemo, useRef, useState } from "react";
import type { HistorySection } from "./components/charts/HistoryView";
import type { ChartRange } from "./components/charts/range";
import {
  pushHistoryEntry,
  replaceHistoryEntry,
  useHistoryEntryState,
} from "./historyEntryState";
import { parsePublicShareRouteHash } from "./publicShareRoute";
import { sharedPageHref, type SharedLink } from "./sharedPage/requests";
import { useTrafficTime } from "./servers/useTrafficTime";
import { sharedServer } from "./sharedPage/sharedServer";
import {
  FIRST_VIEW,
  SharedServerList,
  type SharedView,
} from "./sharedPage/SharedServerList";
import { SharedServerPage } from "./sharedPage/SharedServerPage";
import { useSharedPage } from "./sharedPage/useSharedPage";
import { Button, TooltipProvider } from "./ui/controls";
import { Empty, LoadingRows, Notice, Time } from "./ui/display";
import "./ui/pages/shared.css";
import { formatMoment, formatTime } from "./utils";

/** Remembered on this device, because it is a matter of taste and screen. */
const CARD_SIZE_KEY = "vpsman.monitoring.public-card-density";

type SharedPageProps = {
  initialClientKey?: string | null;
  secret: string;
  shareId: string;
};

/** The page behind a shared link: some servers, for people without an account. */
export function PublicMonitoringSharePage(props: SharedPageProps) {
  return (
    <TooltipProvider>
      <SharedPage {...props} />
    </TooltipProvider>
  );
}

function SharedPage({
  initialClientKey = null,
  secret,
  shareId,
}: SharedPageProps) {
  const link = useMemo<SharedLink>(
    () => ({ secret, shareId }),
    [secret, shareId],
  );
  const { page, retry } = useSharedPage(link);
  const { share } = page;
  const slot = `public-monitoring-share.${shareId}`;
  const [view, setView] = useHistoryEntryState<SharedView>(
    `${slot}.view`,
    (shown = { ...FIRST_VIEW, detailed: readDetailed() }) => shown,
  );
  const [range, setRange] = useHistoryEntryState<ChartRange | null>(
    `${slot}.range`,
    (shown = null) => shown,
  );
  const [section, setSection] = useHistoryEntryState<HistorySection>(
    `${slot}.section`,
    (shown = "performance") => shown,
  );
  const [limit, setLimit] = useHistoryEntryState(`${slot}.limit`, 0);
  const [scrollY, setScrollY] = useHistoryEntryState(`${slot}.scroll`, 0);
  const { close, open, openKey } = useOpenServer(link, initialClientKey, () =>
    setScrollY(window.scrollY),
  );
  const now = useTrafficTime({ cards: page.servers });
  const servers = useMemo(
    () =>
      share
        ? page.servers.map((card) => sharedServer(card, share.visibility, now))
        : [],
    [now, page.servers, share],
  );
  const opened = servers.find((server) => server.key === openKey);
  const complete = page.loadedAt !== null;

  useDocumentTitle(share?.name ?? null);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() =>
      window.scrollTo({ top: openKey ? 0 : scrollY }),
    );
    return () => window.cancelAnimationFrame(frame);
  }, [openKey, scrollY]);

  if (!share) {
    return (
      <main className="share">
        {page.ended || page.error ? (
          <div className="shareEnded" role="alert">
            <h1>
              {page.ended
                ? "This page is not available"
                : "The page could not be loaded"}
            </h1>
            <p>
              {page.ended
                ? "The link is wrong, has expired, or was revoked. Ask whoever sent it for a new one."
                : page.error}
            </p>
            <Button onClick={retry}>Try again</Button>
          </div>
        ) : (
          <LoadingRows label="Loading the page" rows={5} />
        )}
      </main>
    );
  }

  return (
    <main className="share">
      <header className="shareHead">
        <h1>{share.name}</h1>
        <p className="muted">
          {page.loadedAt !== null && (
            <>
              Updated <Time value={new Date(page.loadedAt).toISOString()} />
              {" · "}
            </>
          )}
          Available until {formatTime(share.expires_at)}
        </p>
      </header>
      {page.error && (
        <Notice
          action={
            <Button onClick={retry} size="sm">
              Try again
            </Button>
          }
          title={
            page.loadedAt === null
              ? "The servers could not be loaded"
              : `Could not refresh. Showing ${formatMoment(new Date(page.loadedAt).toISOString())}`
          }
          tone={page.loadedAt === null ? "bad" : "warn"}
        >
          {page.error}
        </Notice>
      )}
      {openKey === null ? (
        !complete && servers.length === 0 && !page.error ? (
          <LoadingRows label="Loading the servers" rows={6} />
        ) : (
          <SharedServerList
            loadedAt={page.loadedAt}
            hrefFor={(key) => sharedPageHref(link, key)}
            limit={limit}
            onChange={(patch) => {
              if (patch.detailed !== undefined) writeDetailed(patch.detailed);
              setView((current) => ({ ...current, ...patch }));
            }}
            onLimit={setLimit}
            onOpen={share.visibility.detail_history ? open : undefined}
            sees={share.visibility}
            servers={servers}
            total={page.total}
            view={view}
          />
        )
      ) : opened && share.visibility.detail_history ? (
        <SharedServerPage
          link={link}
          onClose={close}
          onRangeChange={setRange}
          onSectionChange={setSection}
          range={range}
          section={section}
          sees={share.visibility}
          server={opened}
          visitorId={page.visitorId}
        />
      ) : complete || opened ? (
        <div role="alert">
          <Empty
            actions={<Button onClick={close}>Show all servers</Button>}
            title={
              opened
                ? "This page shows no history"
                : "This server is not on the page"
            }
          />
        </div>
      ) : (
        !page.error && <LoadingRows label="Loading the server" rows={6} />
      )}
    </main>
  );
}

/** Which server is open is part of the address; Back returns to the list. */
function useOpenServer(
  link: SharedLink,
  initialKey: string | null,
  onLeaveList: () => void,
) {
  const [openKey, setOpenKey] = useState(initialKey);
  const openedHere = useRef(false);
  const lastKey = useRef<string | null>(initialKey);

  useEffect(() => {
    const follow = () => {
      const route = parsePublicShareRouteHash(window.location.hash);
      if (route?.shareId === link.shareId && route.secret === link.secret) {
        setOpenKey(route.clientKey);
      }
    };
    window.addEventListener("hashchange", follow);
    window.addEventListener("popstate", follow);
    return () => {
      window.removeEventListener("hashchange", follow);
      window.removeEventListener("popstate", follow);
    };
  }, [link]);

  // Back in the list, the keyboard goes on where it left.
  useEffect(() => {
    if (openKey) lastKey.current = openKey;
    else if (lastKey.current) {
      document
        .querySelector<HTMLElement>(
          `[data-server="${CSS.escape(lastKey.current)}"]`,
        )
        ?.focus({ preventScroll: true });
      lastKey.current = null;
    }
  }, [openKey]);

  return {
    close: () => {
      if (openedHere.current) {
        openedHere.current = false;
        window.history.back();
        return;
      }
      replaceHistoryEntry(sharedPageHref(link));
      setOpenKey(null);
    },
    open: (key: string) => {
      onLeaveList();
      pushHistoryEntry(sharedPageHref(link, key));
      openedHere.current = true;
      setOpenKey(key);
    },
    openKey,
  };
}

function useDocumentTitle(title: string | null) {
  useEffect(() => {
    if (!title) return undefined;
    const before = document.title;
    document.title = title;
    return () => {
      document.title = before;
    };
  }, [title]);
}

function readDetailed(): boolean {
  try {
    return window.localStorage.getItem(CARD_SIZE_KEY) === "comfortable";
  } catch {
    return false;
  }
}

function writeDetailed(detailed: boolean): void {
  try {
    window.localStorage.setItem(
      CARD_SIZE_KEY,
      detailed ? "comfortable" : "compact",
    );
  } catch {
    // Remembering it is a convenience.
  }
}
