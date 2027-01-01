import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ComponentType,
  type LazyExoticComponent,
} from "react";
import { presentFleetAlert } from "./alertPresentation";
import { ConfirmationPrompt } from "./components/ConfirmationPrompt";
import { PrivilegeUnlockDialog } from "./components/PrivilegeUnlockDialog";
import { CommandHost } from "./console/CommandHost";
import { ConfirmProvider } from "./console/confirm";
import {
  ConsoleProvider,
  type ConsoleContextValue,
} from "./console/ConsoleContext";
import {
  NavigationProvider,
  ServersProvider,
  useConsoleRouter,
} from "./console/navigation";
import { PageBoundary } from "./console/PageBoundary";
import { lazyPage } from "./console/pageImport";
import { permissionsOf } from "./console/permissions";
import {
  pageById,
  pageForRoute,
  resolveRoute,
  routeForPage,
  sectionForPage,
  type ConsolePage,
} from "./console/routes";
import { Shell } from "./console/Shell";
import type { NavCount } from "./console/Sidebar";
import { usePrivilegeGrant } from "./console/usePrivilegeGrant";
import { useDashboardData } from "./hooks/useDashboardData";
import { useFleetViews } from "./hooks/useFleetViews";
import type {
  JobDispatchPreset,
  JobDispatchPresetInput,
} from "./jobDispatchPreset";
import { ListMemory } from "./listMemory";
import { PanelDisplayProvider } from "./panelDisplay";
import { AuthPanel } from "./panels/AuthPanel";
import { RemoteBackgroundProvider } from "./panels/remote/background";
import type { AgentView, FleetAlertRecord } from "./types";
import { getAppearance } from "./ui/appearance";
import { TooltipProvider } from "./ui/controls";
import { LoadingRows, Toaster } from "./ui/display";
import { sanitizeOperatorPreferences, setPreferredTimeZone } from "./utils";
import {
  createVpsRuleSearchContextValue,
  VpsRuleSearchProvider,
} from "./vpsRuleSearchContext";

type PageModule = LazyExoticComponent<ComponentType>;

const AccessPages = lazyPage(() => import("./console/pages/AccessPages"));
const ActivityPages = lazyPage(
  () => import("./console/pages/ActivityPages"),
);
const JobsPages = lazyPage(() => import("./console/pages/JobsPages"));
const RemotePages = lazyPage(() => import("./console/pages/RemotePages"));
const SystemPages = lazyPage(() => import("./console/pages/SystemPages"));

const SECTION_MODULES: Record<string, PageModule> = {
  activity: ActivityPages,
  alerts: lazyPage(() => import("./console/pages/AlertsPages")),
  automation: lazyPage(() => import("./console/pages/AutomationPages")),
  backups: lazyPage(() => import("./console/pages/BackupsPages")),
  config: lazyPage(() => import("./console/pages/ConfigPages")),
  home: lazyPage(() => import("./console/pages/HomePage")),
  jobs: JobsPages,
  monitoring: lazyPage(() => import("./console/pages/MonitoringPages")),
  network: lazyPage(() => import("./console/pages/NetworkPages")),
  remote: RemotePages,
  run: JobsPages,
  servers: lazyPage(() => import("./console/pages/ServersPages")),
  settings: SystemPages,
};

/** Pages shown in one area but built with another. */
const PAGE_MODULES: Record<string, PageModule> = {
  "run.files": RemotePages,
  "settings.account": AccessPages,
  "settings.keys": AccessPages,
  "settings.retention": ActivityPages,
  "settings.team": AccessPages,
};

function moduleOf(page: ConsolePage): PageModule {
  return PAGE_MODULES[page.id] ?? SECTION_MODULES[sectionForPage(page).id];
}

function startRoute() {
  const page = pageById(getAppearance().startPage);
  return page && !page.linkOnly ? routeForPage(page) : resolveRoute("Home");
}

export function App() {
  const { navigation, pendingLeave } = useConsoleRouter(startRoute());
  const { route } = navigation;
  const dashboard = useDashboardData(route.view, route.subpage);
  const privilege = usePrivilegeGrant(dashboard);
  const [runPreset, setRunPreset] = useState<JobDispatchPreset | null>(null);
  const [addServerOpen, setAddServerOpen] = useState(false);

  const ruleSearch = useMemo(
    () =>
      createVpsRuleSearchContextValue(
        dashboard.vpsRuleValues,
        dashboard.vpsRuleEvidenceAvailable,
      ),
    [dashboard.vpsRuleEvidenceAvailable, dashboard.vpsRuleValues],
  );
  const views = useFleetViews(dashboard.agents, ruleSearch);
  const preferences = useMemo(
    () => sanitizeOperatorPreferences(dashboard.operator?.preferences),
    [dashboard.operator?.preferences],
  );
  const permissions = useMemo(
    () => permissionsOf(dashboard.operator),
    [dashboard.operator],
  );
  const serversById = useMemo(
    () => new Map(dashboard.agents.map((agent) => [agent.id, agent])),
    [dashboard.agents],
  );
  useEffect(
    () => setPreferredTimeZone(preferences.timezone),
    [preferences.timezone],
  );

  const openRun = useCallback(
    (preset?: JobDispatchPresetInput) => {
      setRunPreset(
        preset ? { ...preset, requestId: crypto.randomUUID() } : null,
      );
      navigation.go("Jobs", "dispatch");
    },
    [navigation],
  );
  const clearRunPreset = useCallback(() => setRunPreset(null), []);
  const addServer = useCallback(() => setAddServerOpen(true), []);
  const { ensureUnlocked, lockPrivilege, openPrivilegeUnlock } = privilege;
  const signOut = useCallback(() => {
    lockPrivilege();
    dashboard.clearSession();
  }, [dashboard, lockPrivilege]);

  const scopeActive =
    views.fleetQuery.trim().length > 0 || views.activeSavedViewId !== null;
  const app = useMemo<ConsoleContextValue>(
    () => ({
      addServer,
      agents: dashboard.agents,
      clearRunPreset,
      dashboard,
      openRun,
      permissions,
      preferences,
      privilege: {
        ensure: ensureUnlocked,
        lock: lockPrivilege,
        material: privilege.privilegeMaterial,
        openUnlock: openPrivilegeUnlock,
        setMaterial: privilege.setPrivilegeMaterial,
      },
      runPreset,
      scope: { ...views, active: scopeActive, agents: views.filteredAgents },
      signOut,
    }),
    [
      addServer,
      clearRunPreset,
      dashboard,
      ensureUnlocked,
      lockPrivilege,
      openPrivilegeUnlock,
      openRun,
      permissions,
      preferences,
      privilege.privilegeMaterial,
      privilege.setPrivilegeMaterial,
      runPreset,
      scopeActive,
      signOut,
      views,
    ],
  );

  const counts = useNavCounts(
    dashboard.fleetAlertsEvidenceAvailable ? dashboard.fleetAlerts : [],
    dashboard.fleetAlertsTruncated,
    dashboard.summary.running_jobs,
    scopeActive ? views.filteredAgents : null,
  );

  if (!dashboard.apiToken) {
    // Until the stored session is read nobody knows which of the two it is.
    // Drawing the console already would drop what is typed in that moment.
    if (!dashboard.authRequired) {
      return <LoadingRows label="Loading the console" />;
    }
    return (
      <TooltipProvider>
        <AuthPanel
          apiError={dashboard.apiError}
          onAuth={dashboard.handleAuth}
          sessionNotice={dashboard.logoutWarning ?? dashboard.authRefreshError}
        />
        <Toaster />
      </TooltipProvider>
    );
  }

  const page = pageForRoute(route);
  const Page = moduleOf(page);
  return (
    <PanelDisplayProvider
      key={dashboard.apiToken.epoch}
      value={{
        preferences,
        preferencesSaving: dashboard.preferencesSaving,
        updatePreferences: dashboard.updateOperatorPreferences,
        vpsNameDisplayMode: preferences.vps_name_display_mode,
      }}
    >
      <TooltipProvider>
        <VpsRuleSearchProvider value={ruleSearch}>
          <NavigationProvider value={navigation}>
            <ServersProvider value={serversById}>
              <ConsoleProvider value={app}>
                <RemoteBackgroundProvider>
                  <ConfirmProvider>
                    <CommandHost
                      addServerOpen={addServerOpen}
                      onCloseAddServer={() => setAddServerOpen(false)}
                    >
                      <Shell counts={counts}>
                        <ListMemory key={sectionForPage(page).id}>
                          <PageBoundary resetKey={page.id}>
                            <Suspense
                              fallback={
                                <LoadingRows label="Loading the page" />
                              }
                            >
                              <Page />
                            </Suspense>
                          </PageBoundary>
                        </ListMemory>
                      </Shell>
                    </CommandHost>
                    <PrivilegeUnlockDialog
                      error={privilege.privilegeRestoreError}
                      onClose={privilege.closePrivilegeUnlock}
                      onPrivilegeMaterialChange={privilege.setPrivilegeMaterial}
                      open={privilege.privilegeUnlockOpen}
                      reason={privilege.unlockReason}
                    />
                    <ConfirmationPrompt
                      cancelLabel="Stay here"
                      confirmLabel="Leave without saving"
                      detail={pendingLeave?.message}
                      onCancel={() => {
                        // What was to be filled in on Run is given up too.
                        clearRunPreset();
                        pendingLeave?.cancel();
                      }}
                      onConfirm={() => pendingLeave?.confirm()}
                      open={pendingLeave !== null}
                      title="Leave without saving?"
                      tone="danger"
                    />
                  </ConfirmProvider>
                </RemoteBackgroundProvider>
              </ConsoleProvider>
            </ServersProvider>
          </NavigationProvider>
        </VpsRuleSearchProvider>
        <Toaster />
      </TooltipProvider>
    </PanelDisplayProvider>
  );
}

/** Numbers beside "Alerts" and "Jobs": what waits for a person, what runs. */
function useNavCounts(
  alerts: FleetAlertRecord[],
  alertsTruncated: boolean,
  runningJobs: number,
  scope: AgentView[] | null,
): Partial<Record<string, NavCount>> {
  return useMemo(() => {
    const counts: Partial<Record<string, NavCount>> = {};
    const inScope = scope && new Set(scope.map((agent) => agent.id));
    const open = alerts.filter(
      (alert) =>
        presentFleetAlert(alert).actionable &&
        (!inScope || (alert.client_id !== null && inScope.has(alert.client_id))),
    );
    if (open.length > 0) {
      const critical = open.filter(
        (alert) => alert.severity === "critical",
      ).length;
      const value = `${open.length}${alertsTruncated ? "+" : ""}`;
      counts.alerts = {
        label: `${value} open${critical > 0 ? `, ${critical} critical` : ""}`,
        tone: critical > 0 ? "bad" : "warn",
        value,
      };
    }
    if (runningJobs > 0) {
      counts.jobs = {
        label: `${runningJobs} running`,
        tone: "info",
        value: String(runningJobs),
      };
    }
    return counts;
  }, [alerts, alertsTruncated, runningJobs, scope]);
}
