import { jobTypeLabel } from "../../jobLabels";

/**
 * Jobs as people think of them. A kind stands for every type with this in its
 * name, also for the ones that the control plane starts by itself, such as
 * "scheduled_backup".
 */
const JOB_KINDS = [
  { label: "Commands", value: "*shell_*", word: "command" },
  { label: "OS updates", value: "*package_update*", word: "OS update" },
  { label: "Backups", value: "*backup*", word: "backup" },
  { label: "Restores", value: "*restore*", word: "restore" },
  { label: "Files", value: "*file_*", word: "file" },
  { label: "Settings", value: "*config_*", word: "settings" },
  { label: "Network", value: "*network_*", word: "network" },
  { label: "Services", value: "*service_*", word: "service" },
  { label: "Processes", value: "*process_*", word: "process" },
  { label: "Terminals", value: "*terminal_*", word: "terminal" },
  { label: "Agent updates", value: "*agent_update*", word: "agent update" },
] as const;

/** In front of "jobs". A single type that a rule names has its own name. */
export function jobKindWord(name: string): string {
  const kind = JOB_KINDS.find(({ value }) => value === name);
  if (kind) return kind.word;
  const words = name.replace(/[*_]/g, " ").trim();
  if (!words) return "all";
  return name.includes("*") ? words : `"${jobTypeLabel(name)}"`;
}

/** The kinds, and whatever else a rule names. */
export function jobKindOptions(
  names: readonly string[],
): Array<{ label: string; value: string }> {
  const others = names.filter(
    (name) => !JOB_KINDS.some(({ value }) => value === name),
  );
  return [
    ...JOB_KINDS.map(({ label, value }) => ({ label, value })),
    ...others.map((name) => ({
      label: name.includes("*") ? jobKindWord(name) : jobTypeLabel(name),
      value: name,
    })),
  ];
}
