/**
 * What an account may do. The control plane knows roles with default
 * permissions, and a list of permissions that replaces those defaults.
 */

export type Role = "admin" | "operator" | "viewer";

export const ROLES: ReadonlyArray<{
  description: string;
  label: string;
  value: Role;
}> = [
  {
    description: "Sees the servers and their monitoring. Changes nothing.",
    label: "Viewer",
    value: "viewer",
  },
  {
    description: "Runs the servers. Cannot manage the team or server keys.",
    label: "Operator",
    value: "operator",
  },
  {
    description: "Everything, including the team and the control plane.",
    label: "Admin",
    value: "admin",
  },
];

export function roleLabel(role: string): string {
  return ROLES.find((option) => option.value === role)?.label ?? role;
}

export const EVERYTHING = "*";

export type PermissionArea = {
  change: string | null;
  label: string;
  view: string | null;
};

export const PERMISSION_AREAS: readonly PermissionArea[] = [
  {
    change: "inventory:write",
    label: "Servers and monitoring",
    view: "fleet:read",
  },
  { change: "jobs:write", label: "Jobs, output and files", view: "jobs:read" },
  { change: "schedules:write", label: "Schedules", view: "schedules:read" },
  {
    change: "templates:write",
    label: "Saved commands",
    view: "templates:read",
  },
  { change: "backups:write", label: "Backups", view: "backups:read" },
  { change: "network:write", label: "Network", view: "network:read" },
  { change: "config:write", label: "Configuration", view: "config:read" },
  {
    change: "integrations:write",
    label: "Alert rules and notifications",
    view: "integrations:read",
  },
  { change: "sharing:write", label: "Shared pages", view: "sharing:read" },
  { change: null, label: "Terminal recordings", view: "terminal:read" },
  { change: null, label: "Activity log", view: "audit:read" },
  { change: "history:write", label: "Retention and cleanup", view: null },
];

const KNOWN = new Set([
  EVERYTHING,
  ...PERMISSION_AREAS.flatMap((area) =>
    [area.view, area.change].filter((scope) => scope !== null),
  ),
]);

/** Mirrors `default_operator_scopes` of the control plane. */
const ROLE_DEFAULTS: Record<Role, readonly string[]> = {
  admin: [EVERYTHING],
  operator: PERMISSION_AREAS.flatMap((area) =>
    [area.view, area.change].filter((scope) => scope !== null),
  ),
  viewer: ["fleet:read"],
};

export function defaultPermissions(role: string): readonly string[] {
  return ROLE_DEFAULTS[role as Role] ?? [];
}

/** Whether an account holds a permission, directly or as "everything". */
export function hasPermission(
  permissions: readonly string[],
  permission: string,
): boolean {
  return permissions.includes(EVERYTHING) || permissions.includes(permission);
}

/** The API always returns the full list, so a default has to be recognized. */
export function hasDefaultPermissions(
  role: string,
  permissions: readonly string[],
): boolean {
  const granted = new Set(permissions);
  const defaults = defaultPermissions(role);
  return (
    granted.size === defaults.length &&
    defaults.every((permission) => granted.has(permission))
  );
}

/** Permissions this console has no name for. They are kept as they are. */
export function unnamedPermissions(permissions: readonly string[]): string[] {
  return permissions.filter((permission) => !KNOWN.has(permission));
}

/**
 * Ticks or clears one permission. Changing something needs to see it, so the
 * two follow each other.
 */
export function withPermission(
  permissions: readonly string[],
  area: PermissionArea,
  kind: "change" | "view",
  granted: boolean,
): string[] {
  const next = new Set(permissions);
  const scopes = granted
    ? kind === "change"
      ? [area.view, area.change]
      : [area.view]
    : kind === "view"
      ? [area.view, area.change]
      : [area.change];
  for (const scope of scopes) {
    if (scope === null) continue;
    if (granted) next.add(scope);
    else next.delete(scope);
  }
  return [...next];
}

export function describePermissions(
  role: string,
  permissions: readonly string[],
): string {
  if (hasDefaultPermissions(role, permissions)) return "Role default";
  if (permissions.includes(EVERYTHING)) return "Everything";
  const areas = PERMISSION_AREAS.filter(
    (area) =>
      (area.view !== null && permissions.includes(area.view)) ||
      (area.change !== null && permissions.includes(area.change)),
  ).length;
  return `Chosen one by one: ${areas} of ${PERMISSION_AREAS.length} areas`;
}

const DAY_SECS = 86_400;

/** How long a new sign-in lasts, unless it is set for the account. */
export function defaultSignInDays(role: string): number {
  return role === "admin" ? 30 : 365;
}

export const SIGN_IN_DAYS_RANGE = { max: 3650, min: 1 } as const;

export function daysToSecs(days: number): number {
  return Math.round(days * DAY_SECS);
}

export function secsToDays(secs: number): number {
  return Math.max(1, Math.round(secs / DAY_SECS));
}
