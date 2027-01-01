import { HOOK_ORDER } from "../../../tunnelAdvanced";
import { TUNNEL_SIDES } from "../../../tunnelEnds";
import type { TunnelPlanForm } from "../tunnelForm";

/** How many commands, routes and interfaces a tunnel brings along. */
export function commandCounts({
  advanced,
  desiredInterfaces,
  routes,
  staleInterfaces,
  staleRoutes,
}: TunnelPlanForm) {
  const lines = (text: string) =>
    text.split("\n").filter((line) => line.trim()).length;
  const counts = {
    hooks: TUNNEL_SIDES.flatMap((side) =>
      HOOK_ORDER.filter((hook) => advanced[side].hooks[hook].argv.trim()),
    ).length,
    interfaces: lines(desiredInterfaces) + lines(staleInterfaces),
    routes: lines(routes) + lines(staleRoutes),
  };
  return {
    ...counts,
    total: counts.hooks + counts.interfaces + counts.routes,
  };
}
