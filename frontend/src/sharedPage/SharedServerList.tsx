import { ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { CountryFlag } from "../components/CountryFlag";
import {
  Button,
  followInApp,
  SearchInput,
  Segmented,
  Select,
} from "../ui/controls";
import { Empty, Stat, Stats } from "../ui/display";
import { useByteCountFormatter, useByteRateFormatter } from "../panelDisplay";
import {
  compareSharedServers,
  SHARED_SORTS,
  sharedTotals,
  type ServerGroup,
  type SharedSees,
  type SharedServer,
  type SharedSort,
} from "./sharedServer";
import { SharedComparison } from "./SharedComparison";
import { SharedServerCard, SharedStatus } from "./SharedServerCard";

/** What a visitor chose to see. */
export type SharedView = {
  compare?: boolean;
  columns?: string[];
  detailed: boolean;
  group: ServerGroup | "all";
  /** "country:DE" or "region:Virginia". */
  location: string | null;
  provider: string | null;
  search: string;
  sort: SharedSort;
};

export const FIRST_VIEW: SharedView = {
  detailed: false,
  group: "all",
  location: null,
  provider: null,
  search: "",
  sort: "problems",
};

/** Countries listed by name below their number. */
const COUNTRIES_NAMED = 8;

/** Cards drawn at first, and again whenever the end comes near. */
const CARDS_PER_STEP = 100;

export function SharedServerList({
  loadedAt,
  hrefFor,
  limit,
  onChange,
  onLimit,
  onOpen,
  sees,
  servers,
  total,
  view,
}: {
  /** All servers are here, so numbers are not partial any more. */
  loadedAt: number | null;
  hrefFor: (serverKey: string) => string;
  /** Cards drawn so far. */
  limit: number;
  onChange: (patch: Partial<SharedView>) => void;
  onLimit: (limit: number) => void;
  /** Missing when the page does not show any history. */
  onOpen?: (serverKey: string) => void;
  sees: SharedSees;
  servers: readonly SharedServer[];
  total: number;
  view: SharedView;
}) {
  const complete = loadedAt !== null;
  const choices = useMemo(() => sharedChoices(servers), [servers]);
  // A choice that is gone, or not shared any more, must not hide servers.
  const provider = choices.providers.includes(view.provider ?? "")
    ? view.provider
    : null;
  const location = choices.locations.some(
    ({ value }) => value === view.location,
  )
    ? view.location
    : null;
  const sorts = SHARED_SORTS.filter(({ needs }) => !needs || sees[needs]);
  const sort = sorts.some(({ value }) => value === view.sort)
    ? view.sort
    : FIRST_VIEW.sort;
  const found = useMemo(
    () =>
      servers
        .filter(
          (server) =>
            matches(server, view.search) &&
            (!provider || server.providers.includes(provider)) &&
            (!location || locationsOf(server).includes(location)),
        )
        .sort((left, right) => compareSharedServers(left, right, sort)),
    [location, provider, servers, sort, view.search],
  );
  const shown =
    view.group === "all"
      ? found
      : found.filter((server) => server.group === view.group);
  const drawn = shown.slice(0, Math.max(CARDS_PER_STEP, limit));
  const moreRef = useMore(drawn.length < shown.length, () =>
    onLimit(drawn.length + CARDS_PER_STEP),
  );
  const count = (group: ServerGroup) =>
    found.filter((server) => server.group === group).length;

  return (
    <>
      <Totals complete={complete} sees={sees} servers={shown} />
      <div aria-label="Filters" className="shareTools" role="group">
        <Segmented
          label="Show"
          onChange={(group) => onChange({ group })}
          options={[
            { count: found.length, label: "All", value: "all" },
            { count: count("online"), label: "Online", value: "online" },
            {
              count: count("attention"),
              label: "Needs attention",
              value: "attention",
            },
            { count: count("offline"), label: "Offline", value: "offline" },
          ]}
          value={view.group}
        />
        <SearchInput
          label="Search servers"
          onChange={(search) => onChange({ search })}
          placeholder={
            sees.identity_context ? "Name, product or location" : "Name"
          }
          value={view.search}
        />
        {choices.locations.length > 1 && (
          <Select
            aria-label="Location"
            onChange={(event) =>
              onChange({ location: event.target.value || null })
            }
            options={[
              { label: "All locations", value: "" },
              ...choices.locations,
            ]}
            value={location ?? ""}
          />
        )}
        {choices.providers.length > 1 && (
          <Select
            aria-label="Provider"
            onChange={(event) =>
              onChange({ provider: event.target.value || null })
            }
            options={[
              { label: "All providers", value: "" },
              ...choices.providers.map((value) => ({ label: value, value })),
            ]}
            value={provider ?? ""}
          />
        )}
        <Select
          aria-label="Sort by"
          onChange={(event) => {
            const next = sorts.find(
              ({ value }) => value === event.target.value,
            );
            if (next) onChange({ sort: next.value });
          }}
          options={sorts}
          value={sort}
        />
        <Segmented
          label="View"
          onChange={(size) =>
            onChange(
              size === "compare"
                ? { compare: true }
                : { compare: false, detailed: size === "detailed" },
            )
          }
          options={[
            { label: "Compact", value: "compact" },
            { label: "Detailed", value: "detailed" },
            { label: "Compare", value: "compare" },
          ]}
          value={
            view.compare ? "compare" : view.detailed ? "detailed" : "compact"
          }
        />
      </div>
      {complete && shown.length > 0 && shown.length !== servers.length && (
        <div className="btnRow">
          <span className="muted" role="status">
            Showing {shown.length.toLocaleString()} of{" "}
            {servers.length.toLocaleString()} servers
          </span>
          <Button
            size="sm"
            variant="quiet"
            onClick={() =>
              onChange({
                group: "all",
                location: null,
                provider: null,
                search: "",
              })
            }
          >
            Clear filters
          </Button>
        </div>
      )}
      {!complete && (
        <p className="muted" role="status">
          {servers.length.toLocaleString()} of {total.toLocaleString()} servers
          loaded
        </p>
      )}
      {drawn.length > 0 && view.compare ? (
        <SharedComparison
          rows={drawn}
          matches={shown}
          columns={view.columns}
          onColumns={(columns) => onChange({ columns })}
          sees={sees}
          loadedAt={loadedAt}
          hrefFor={hrefFor}
          onOpen={onOpen}
        />
      ) : drawn.length > 0 ? (
        <ul
          aria-label="Servers"
          className="shareCards"
          data-detailed={view.detailed || undefined}
        >
          {drawn.map((server) => (
            <li key={server.key}>
              <ServerCard
                detailed={view.detailed}
                href={hrefFor(server.key)}
                onOpen={onOpen}
                sees={sees}
                server={server}
              />
            </li>
          ))}
        </ul>
      ) : (
        complete && (
          <Empty
            actions={
              servers.length > 0 && (
                <Button
                  onClick={() =>
                    onChange({
                      group: "all",
                      location: null,
                      provider: null,
                      search: "",
                    })
                  }
                >
                  Show all servers
                </Button>
              )
            }
            title={
              servers.length > 0
                ? "No server matches"
                : "No servers on this page"
            }
          />
        )
      )}
      {drawn.length < shown.length && (
        <p className="shareMore muted" ref={moreRef} role="status">
          Showing {drawn.length.toLocaleString()} of{" "}
          {shown.length.toLocaleString()} servers
        </p>
      )}
    </>
  );
}

/** Only the name links to history so the readings remain independent
 * text and meters. Its pointer target covers the whole card. */
function ServerCard({
  detailed,
  href,
  onOpen,
  sees,
  server,
}: {
  detailed: boolean;
  href: string;
  onOpen?: (serverKey: string) => void;
  sees: SharedSees;
  server: SharedServer;
}) {
  const label = [server.name, server.state.label, ...server.problems].join(
    ", ",
  );
  return (
    <article aria-label={label} className="shareCard">
      <SharedServerCard
        curves={detailed}
        detailed={detailed}
        heading={
          <>
            <CountryFlag country={server.country} decorative fallback="none" />
            {onOpen ? (
              <a
                aria-label={`${label}. Show history`}
                className="shareHistory"
                data-server={server.key}
                href={href}
                onClick={(event) =>
                  followInApp(event, () => onOpen(server.key))
                }
              >
                {server.name}
                <ChevronRight aria-hidden />
              </a>
            ) : (
              server.name
            )}
          </>
        }
        sees={sees}
        server={server}
        status={<SharedStatus server={server} />}
      />
    </article>
  );
}

function Totals({
  complete,
  sees,
  servers,
}: {
  complete: boolean;
  sees: SharedSees;
  servers: readonly SharedServer[];
}) {
  const bytes = useByteCountFormatter();
  const rate = useByteRateFormatter();
  const { countries, received, sent, traffic } = sharedTotals(servers, sees);
  const scope = (sources: number) =>
    sources === servers.length
      ? undefined
      : `${sources} of ${servers.length} servers reporting`;
  // Half a list would give totals that jump while the rest arrives.
  if (!complete || servers.length < 2) return null;
  if (!received && !sent && traffic === null && !countries?.length) return null;
  return (
    <Stats>
      {received && (
        <Stat
          label="Receiving now"
          value={rate(received.total)}
          detail={scope(received.servers)}
        />
      )}
      {sent && (
        <Stat
          label="Sending now"
          value={rate(sent.total)}
          detail={scope(sent.servers)}
        />
      )}
      {traffic && (
        <Stat
          label="Traffic used"
          value={bytes(traffic.total)}
          detail={scope(traffic.servers) ?? "Each server’s current period"}
        />
      )}
      {countries && countries.length > 0 && (
        <Stat
          detail={
            countries.length > COUNTRIES_NAMED
              ? `${countries.slice(0, COUNTRIES_NAMED).join(", ")} and ${countries.length - COUNTRIES_NAMED} more`
              : countries.join(", ")
          }
          label={countries.length === 1 ? "Country" : "Countries"}
          value={countries.length}
        />
      )}
    </Stats>
  );
}

function useMore(more: boolean, onNear: () => void) {
  const ref = useRef<HTMLParagraphElement>(null);
  const latest = useRef(onNear);
  latest.current = onNear;
  useEffect(() => {
    const node = ref.current;
    if (!more || !node) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) latest.current();
      },
      { rootMargin: "800px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  });
  return ref;
}

function matches(server: SharedServer, search: string): boolean {
  const words = search.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const text = [
    server.name,
    server.card.product_name,
    ...(server.card.tags ?? []),
  ]
    .join(" ")
    .toLocaleLowerCase();
  return words.every((word) => text.includes(word));
}

function locationsOf(server: SharedServer): string[] {
  return [
    ...(server.country ? [`country:${server.country}`] : []),
    ...server.regions.map((region) => `region:${region}`),
  ];
}

function sharedChoices(servers: readonly SharedServer[]) {
  const values = (read: (server: SharedServer) => string[]) =>
    [...new Set(servers.flatMap(read))].sort((left, right) =>
      left.localeCompare(right),
    );
  return {
    locations: values(locationsOf).map((value) => ({
      label: value.slice(value.indexOf(":") + 1),
      value,
    })),
    providers: values((server) => server.providers),
  };
}
