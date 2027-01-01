import { withOwnEnd } from "./checkSwitches";
import { newCheck, type CheckDraft } from "./ruleDraft";

/**
 * Starting points for a new rule: one common problem each, complete enough to
 * be saved as it is.
 */
export type StarterId =
  | "backup"
  | "blank"
  | "cpu"
  | "disk"
  | "job"
  | "memory"
  | "offline"
  | "traffic"
  | "tunnel";

export type Starter = {
  check: () => CheckDraft;
  /** What it watches, in one short line. */
  description: string;
  id: StarterId;
  /** Also the suggested name of the rule. */
  label: string;
};

export const STARTERS: readonly Starter[] = [
  {
    check: () => newCheck("connection"),
    description: "Offline for 2 min",
    id: "offline",
    label: "Server offline",
  },
  {
    check: () => newCheck("cpu"),
    description: "At least 90% for 5 min",
    id: "cpu",
    label: "High CPU use",
  },
  {
    check: () => newCheck("memory"),
    description: "At most 10% free for 5 min",
    id: "memory",
    label: "Low memory",
  },
  {
    check: () => newCheck("disk"),
    description: "At most 10% free for 5 min",
    id: "disk",
    label: "Disk almost full",
  },
  {
    check: () => newCheck("traffic_quota"),
    description: "80% of the quota used",
    id: "traffic",
    label: "Traffic quota nearly used",
  },
  {
    check: () => newCheck("tunnel_check"),
    description: "Check fails for 2 min",
    id: "tunnel",
    label: "Tunnel down",
  },
  {
    check: () => newCheck("job"),
    description: "Fails, times out or gives no answer",
    id: "job",
    label: "Job failed",
  },
  {
    check: () => newCheck("backup"),
    description: "Any backup that fails",
    id: "backup",
    label: "Backup failed",
  },
  {
    // The usual first condition, but nothing that suggests it is a good one.
    check: () => ({
      ...withOwnEnd(newCheck("cpu"), false),
      clearHold: { kind: "now" },
      name: "",
    }),
    description: "Choose everything yourself",
    id: "blank",
    label: "Blank rule",
  },
];
