/** Missing in the ES2020 types; every current browser has it. */
const zonesOf = (
  Intl as unknown as { supportedValuesOf?: (key: "timeZone") => string[] }
).supportedValuesOf;

export type TimeZoneGroup = { label: string; zones: string[] };

/** All zones by continent, with the one in use even if it is unknown here. */
export function timeZoneGroups(chosen: string | null): TimeZoneGroup[] {
  const groups = new Map<string, string[]>([["Universal", ["UTC"]]]);
  for (const zone of zonesOf?.("timeZone") ?? []) {
    const area = zone.includes("/") ? zone.split("/")[0] : "Universal";
    const zones = groups.get(area) ?? [];
    if (!zones.includes(zone)) groups.set(area, [...zones, zone]);
  }
  const known = [...groups.values()].some((zones) => zones.includes(chosen ?? ""));
  if (chosen && !known) groups.set("In use", [chosen]);
  return [...groups].map(([label, zones]) => ({ label, zones }));
}

/** "America/New_York" as people read it. */
export function timeZoneName(zone: string): string {
  return zone.replace(/_/g, " ");
}

export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/** The clock there, or null for a zone this browser cannot show. */
export function clockIn(zone: string, now: Date): string | null {
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: zone,
      weekday: "long",
    }).format(now);
  } catch {
    return null;
  }
}
