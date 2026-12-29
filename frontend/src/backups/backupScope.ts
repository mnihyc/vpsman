import type { BackupMissingPathPolicy, JobOperation } from "../types";

/** What a backup contains: files and folders on the server, and the agent's settings. */
export type BackupScopeDraft = {
  followSymlinks: boolean;
  includeAgentSettings: boolean;
  /** One path per line. */
  paths: string;
  /** Leave out paths a server does not have, instead of failing there. */
  skipMissing: boolean;
};

type BackupPreset = {
  description: string;
  id: string;
  label: string;
  paths: readonly string[];
};

/**
 * Configuration that is worth keeping and small enough for the default limit.
 * The largest part of "System settings" is /etc/ssh/moduli with about 0.6 MiB.
 */
export const BACKUP_PRESETS: readonly BackupPreset[] = [
  {
    description:
      "Host name, SSH with the host keys, your systemd units, network. Usually about 0.7 MiB",
    id: "system",
    label: "System settings",
    paths: [
      "/etc/hostname",
      "/etc/hosts",
      "/etc/ssh",
      "/etc/systemd/system",
      "/etc/network",
      "/etc/netplan",
    ],
  },
  {
    description: "Settings of nginx and Caddy, not the sites themselves",
    id: "web",
    label: "Web server",
    paths: ["/etc/nginx", "/etc/caddy"],
  },
  {
    description: "Settings of the Docker service, no containers or volumes",
    id: "docker",
    label: "Docker",
    paths: ["/etc/docker"],
  },
];

/** Defaults of the agent (`backup.max_uncompressed_bytes`, 64 selected paths). */
export const BACKUP_SIZE_LIMIT_TEXT = "1 MiB per server by default";
const MAX_PATHS = 64;

export const NEW_BACKUP_SCOPE: BackupScopeDraft = {
  followSymlinks: false,
  includeAgentSettings: true,
  paths: BACKUP_PRESETS[0].paths.join("\n"),
  skipMissing: true,
};

export function scopeFromRecord(record: {
  follow_symlinks: boolean;
  include_config: boolean;
  missing_path_policy: BackupMissingPathPolicy;
  paths: readonly string[];
}): BackupScopeDraft {
  return {
    followSymlinks: record.follow_symlinks,
    includeAgentSettings: record.include_config,
    paths: record.paths.join("\n"),
    skipMissing: record.missing_path_policy === "skip",
  };
}

/** The paths as sent: absolute, without repeats, in the order they were typed. */
export function parsePaths(text: string): string[] {
  return Array.from(
    new Set(
      pathLines(text).filter((path) => path.startsWith("/")),
    ),
  );
}

function pathLines(text: string): string[] {
  return text
    .split(/[\n,]+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function presetIncluded(preset: BackupPreset, paths: string): boolean {
  const current = new Set(parsePaths(paths));
  return preset.paths.every((path) => current.has(path));
}

/** Adds the preset's paths, or takes them out again. Other lines stay. */
export function togglePreset(
  scope: BackupScopeDraft,
  preset: BackupPreset,
): BackupScopeDraft {
  const lines = pathLines(scope.paths);
  if (presetIncluded(preset, scope.paths)) {
    return {
      ...scope,
      paths: lines.filter((line) => !preset.paths.includes(line)).join("\n"),
    };
  }
  const missing = preset.paths.filter((path) => !lines.includes(path));
  return {
    ...scope,
    paths: [...lines, ...missing].join("\n"),
    // No server has all of these folders.
    skipMissing: true,
  };
}

export function scopeProblem(scope: BackupScopeDraft): string | null {
  const lines = pathLines(scope.paths);
  const relative = lines.find((line) => !line.startsWith("/"));
  if (relative) return `"${relative}" must start with /`;
  const dotted = lines.find((line) =>
    line.split("/").some((part) => part === "." || part === ".."),
  );
  if (dotted) return `"${dotted}" may not contain . or ..`;
  if (parsePaths(scope.paths).length > MAX_PATHS) {
    return `Choose at most ${MAX_PATHS} paths. A folder counts as one`;
  }
  if (lines.length === 0 && !scope.includeAgentSettings) {
    return "Choose what to back up";
  }
  return null;
}

export function backupOperation(
  scope: BackupScopeDraft,
): Extract<JobOperation, { type: "backup" }> {
  return {
    type: "backup",
    paths: parsePaths(scope.paths),
    include_config: scope.includeAgentSettings,
    follow_symlinks: scope.followSymlinks,
    missing_path_policy: scope.skipMissing ? "skip" : "fail",
  };
}
