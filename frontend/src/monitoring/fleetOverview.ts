import type { ChartRange } from "../components/charts/range";
import { parseServerChoice } from "../serverChoice";
import type { AgentView, DashboardResourceMetric } from "../types";
import { requestPoints } from "./historyQuery";

/** The servers the control plane can add up or rank for us. */
export type OverviewScope =
  | { kind: "all" }
  | { kind: "client" | "tag"; value: string };

/** It accepts longer histories only by name, such as "all". */
export const OVERVIEW_MAX_DAYS = 365;

/**
 * The console can be narrowed by any expression; the control plane only knows
 * all servers, one tag or one server. Null when it cannot answer for it.
 */
export function overviewScope(
  expression: string,
  servers: ReadonlyArray<Pick<AgentView, "tags">>,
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
    return { kind: "client", value: choice.servers[0] };
  }
  return null;
}

/** Path of GET /api/v1/dashboard/overview. */
export function overviewPath({
  maxPoints,
  metric,
  range,
  scope,
}: {
  maxPoints: number;
  metric: DashboardResourceMetric;
  range: ChartRange;
  scope: OverviewScope;
}): string {
  const params = new URLSearchParams({
    chart_points: String(requestPoints(range, maxPoints)),
    // The answer always has groups; providers are the fewest.
    group_by: "providers",
    resource_metric: metric,
    scope_kind: scope.kind,
  });
  if (scope.kind !== "all") params.set("scope_value", scope.value);
  if (range.window === "custom") {
    params.set("start_at", new Date(range.startUnix * 1000).toISOString());
    params.set("end_at", new Date(range.endUnix * 1000).toISOString());
  } else {
    params.set("window", range.window);
  }
  return `/api/v1/dashboard/overview?${params.toString()}`;
}
