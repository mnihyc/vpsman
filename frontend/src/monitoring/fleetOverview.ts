import { agentStatusPresentation } from "../agentDisplayState";
import type { ChartRange } from "../components/charts/range";
import { exactServerExpression, parseServerChoice } from "../serverChoice";
import { countryTagValue, providerTagValue } from "../tagDisplay";
import type {
  AgentView,
  DashboardGroupBy,
  DashboardLabelClusterRecord,
  DashboardResourceMetric,
} from "../types";
import { requestPoints } from "./historyQuery";
import { countryName } from "./ranking";

/** The servers the control plane can add up or rank for us. */
export type OverviewScope =
  | { kind: "all" }
  | { kind: "clients"; ids: string[] }
  | { kind: "client" | "tag"; value: string };

/** It accepts longer histories only by name, such as "all". */
export const OVERVIEW_MAX_DAYS = 365;

/** Freeze the IDs the fleet picker actually matched when a single tag
 * cannot express them. A zero-match filter never becomes a fleet query. */
export function selectedScope(ids: readonly string[]): OverviewScope | null {
  return ids.length ? { kind: "clients", ids: [...new Set(ids)].sort() } : null;
}

export function overviewScope(
  expression: string,
  servers: ReadonlyArray<Pick<AgentView, "tags" | "id" | "display_name">>,
  matches?: readonly Pick<AgentView, "id">[],
): OverviewScope | null {
  const single = simpleScope(expression, servers);
  if (!matches || single?.kind === "all") return single;
  if (!matches.length) return null;
  if (single?.kind === "tag") {
    const known = new Set(
      servers
        .filter((server) => server.tags.includes(single.value))
        .map((server) => server.id),
    );
    if (
      matches.length === known.size &&
      matches.every((server) => known.has(server.id))
    )
      return single;
  }
  return selectedScope(matches.map((server) => server.id));
}

/** The legacy GET scopes also accept display names and exact tag spelling. */
function simpleScope(
  expression: string,
  servers: ReadonlyArray<Pick<AgentView, "tags" | "id" | "display_name">>,
): OverviewScope | null {
  if (!expression.trim()) return { kind: "all" };
  const choice = parseServerChoice(expression);
  if (!choice || choice.except.length > 0) return null;
  if (choice.all) return { kind: "all" };
  if (choice.tags.length === 1 && choice.servers.length === 0) {
    // Expressions ignore case, the control plane does not.
    const wanted = choice.tags[0].toLowerCase();
    const spellings = new Set(
      servers.flatMap((server) =>
        server.tags.filter((tag) => tag.toLowerCase() === wanted),
      ),
    );
    const [value] = spellings;
    return spellings.size === 1 ? { kind: "tag", value } : null;
  }
  if (choice.tags.length === 0 && choice.servers.length === 1) {
    // A typed ID ignores case. A checked ID is exact. The overview API
    // also accepts display names, so decline an ambiguous aggregation.
    const wanted = choice.servers[0];
    const exact = expression.trim() === exactServerExpression([wanted]);
    const matched = servers.filter(({ id }) =>
      exact ? id === wanted : id.toLowerCase() === wanted.toLowerCase(),
    );
    if (matched.length !== 1) return null;
    const value = matched[0].id;
    if (
      servers.some(
        (server) => server.id !== value && server.display_name === value,
      )
    )
      return null;
    return { kind: "client", value };
  }
  return null;
}

/** Names a group as the server lists do. The API sends its tag or raw state. */
export function overviewGroupName(
  { kind, label }: Pick<DashboardLabelClusterRecord, "kind" | "label">,
  by: DashboardGroupBy,
): string {
  if (kind === "all") return "All servers";
  if (kind === "status") return agentStatusPresentation(label).label;
  // Among all tags, only the whole tag says what it stands for.
  if (by === "labels") return label;
  const country = kind === "country" && countryTagValue([label]);
  if (country) return countryName(country);
  return (kind === "provider" && providerTagValue([label])) || label;
}

/** Selected IDs are sent in the POST body, outside the URL. */
export function overviewPath({
  groupBy = "providers",
  allGroups = false,
  maxPoints,
  metric,
  range,
  scope,
}: {
  groupBy?: DashboardGroupBy;
  allGroups?: boolean;
  maxPoints: number;
  metric: DashboardResourceMetric;
  range: ChartRange;
  scope: OverviewScope;
}): string {
  const params = new URLSearchParams({
    chart_points: String(requestPoints(range, maxPoints)),
    group_by: groupBy,
    resource_metric: metric,
    scope_kind: scope.kind,
  });
  if ("value" in scope) params.set("scope_value", scope.value);
  if (allGroups) params.set("all_groups", "true");
  if (range.window === "custom") {
    params.set("start_at", new Date(range.startUnix * 1000).toISOString());
    params.set("end_at", new Date(range.endUnix * 1000).toISOString());
  } else {
    params.set("window", range.window);
  }
  return `/api/v1/dashboard/overview?${params.toString()}`;
}
