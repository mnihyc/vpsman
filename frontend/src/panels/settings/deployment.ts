import type { SuiteConfigResponse } from "../../types";
import { isReleaseTag } from "../../releaseTag";
import {
  controlPlaneSetting,
  restartNeeded,
  type ControlPlaneService,
} from "./controlPlaneSettings";

export type Restarts = ReadonlyMap<ControlPlaneService, string[]>;
const ORDER: ControlPlaneService[] = ["API", "gateway", "worker"];

/** A setting can belong to more than one process. Evidence from the API
 * says nothing about overrides on a separately deployed worker or gateway. */
export function activation(
  keys: readonly string[],
  restart: Restarts,
  config: SuiteConfigResponse | null,
) {
  const api = keys.flatMap((key) => {
    const variable = config?.api_environment?.[key];
    return variable ? [{ key, variable }] : [];
  });
  const bundled = keys.flatMap((key) => {
    const variable = controlPlaneSetting(key)?.environment;
    return variable ? [{ key, variable }] : [];
  });
  const compose = new Map<ControlPlaneService, string[]>();
  const custom = new Map<ControlPlaneService, string[]>();
  for (const service of ORDER) {
    const affected = (restart.get(service) ?? []).filter(
      (key) => service !== "API" || !config?.api_environment?.[key],
    );
    if (affected.length) custom.set(service, affected);
    const fromFile = affected.filter(
      (key) => !controlPlaneSetting(key)?.environment,
    );
    if (fromFile.length) compose.set(service, fromFile);
  }
  const services = [...compose.keys()].map((service) => service.toLowerCase());
  return {
    api,
    bundled,
    compose,
    custom,
    command: services.length
      ? "./update.sh restart " + services.join(" ")
      : null,
  };
}

export function changedAtStartup(config: SuiteConfigResponse) {
  return (
    config.keys_changed_since_api_start?.filter(
      (key) =>
        !config.api_environment?.[key] &&
        restartNeeded(key, config.validation).includes("API"),
    ) ?? []
  );
}

export function updateCommand(input: string) {
  const target = input.trim();
  return target === "latest" || isReleaseTag(target)
    ? "./update.sh " + target
    : null;
}

export type ConsoleBuild = { build_number: string; release_tag: string | null };

export function consoleBuild(value: unknown): ConsoleBuild | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Record<string, unknown>;
  if (
    data.component !== "frontend" ||
    typeof data.build_number !== "string" ||
    !/^\d+$/.test(data.build_number)
  )
    return null;
  if (
    data.release_tag !== null &&
    (typeof data.release_tag !== "string" || !isReleaseTag(data.release_tag))
  )
    return null;
  return { build_number: data.build_number, release_tag: data.release_tag };
}

/** Counter numbers can be compared only within the same component. */
export function deploymentCheck(
  api: SuiteConfigResponse["api_build"],
  served: ConsoleBuild | null,
  tab: ConsoleBuild,
) {
  const oldTab =
    served &&
    (tab.build_number !== served.build_number ||
      served.release_tag !== tab.release_tag);
  const tag = served?.release_tag;
  const drift = Boolean(tag && api?.release_tag && api.release_tag !== tag);
  return {
    oldTab: Boolean(oldTab),
    drift,
    match: Boolean(tag && api?.release_tag === tag),
  };
}
