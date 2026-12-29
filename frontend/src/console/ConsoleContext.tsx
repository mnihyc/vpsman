import { createContext, useContext } from "react";
import type { JobDispatchPreset, JobDispatchPresetInput } from "../jobDispatchPreset";
import type { DerivedPrivilegeMaterial, PrivilegeMaterial } from "../privilege";
import type { useDashboardData } from "../hooks/useDashboardData";
import type { useFleetViews } from "../hooks/useFleetViews";
import type { AgentView, OperatorPreferences } from "../types";
import type { Permissions } from "./permissions";

/** Everything the signed-in console shares with its pages. */
export type ConsoleContextValue = {
  /** Every server the operator may see, whatever the current scope. */
  agents: AgentView[];
  dashboard: ReturnType<typeof useDashboardData>;
  /** Opens "Run" with the form filled in. */
  openRun: (preset?: JobDispatchPresetInput) => void;
  permissions: Permissions;
  preferences: OperatorPreferences;
  /** Opens the "Add server" sheet over the current page. */
  addServer: () => void;
  privilege: {
    /**
     * Returns the signing key, unlocking first when needed. Null: cancelled.
     * The reason completes "Needed ...", e.g. "to restart 3 agents".
     */
    ensure: (reason?: string) => Promise<DerivedPrivilegeMaterial | null>;
    lock: () => void;
    material: DerivedPrivilegeMaterial | null;
    openUnlock: () => void;
    setMaterial: (material: PrivilegeMaterial | null) => Promise<void>;
  };
  runPreset: JobDispatchPreset | null;
  clearRunPreset: () => void;
  /** The servers currently chosen in the sidebar; everything when no scope is set. */
  scope: ReturnType<typeof useFleetViews> & {
    active: boolean;
    agents: AgentView[];
  };
  signOut: () => void;
};

const ConsoleContext = createContext<ConsoleContextValue | null>(null);

export const ConsoleProvider = ConsoleContext.Provider;

export function useConsole(): ConsoleContextValue {
  const value = useContext(ConsoleContext);
  if (!value) throw new Error("useConsole needs a ConsoleProvider");
  return value;
}
