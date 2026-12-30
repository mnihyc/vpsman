import { useCallback, useEffect, useRef, useState } from "react";
import { apiGet, isApiUnauthorized } from "../api";
import { permissionsOf } from "../console/permissions";
import {
  AuthRenewalUnavailableError,
  getCurrentAuthSession, getSessionOperator, hasStoredAuthSession,
  initializeAuthSession, installAuthSession, logoutAuthSession,
  readCurrentSessionCredentials, readSessionCredentials, renewAuthSession, subscribeAuthSession,
  subscribeAuthRefreshError, subscribeSessionAuthority,
  subscribeSessionCredentials, type AuthSession,
} from "../authSession";
import {
  HOME_SNAPSHOT_PATH,
  type HomeSnapshotRecord,
  unavailableSnapshotSource,
} from "../homeSnapshot";
import { portForwardsAreSettling } from "../portForwardStatus";
import { tunnelsAreSettling } from "../tunnelStatus";
import type {
  ActiveView,
  AuthResponse,
  JobDetailsInvalidationSignal,
  JobHistoryRecord,
  JobStatus,
} from "../types";
import { parseWsEvent } from "../utils";
import { type AccessProjection, useAccessData } from "./useAccessData";
import { useAuditData } from "./useAuditData";
import { type BackupProjection, useBackupsData } from "./useBackupsData";
import { useFleetData } from "./useFleetData";
import { useInventoryData } from "./useInventoryData";
import { type JobProjectionSource, useJobsData } from "./useJobsData";
import { usePortForwardingData } from "./usePortForwardingData";
import { useSchedulesData } from "./useSchedulesData";
import { useSystemData } from "./useSystemData";
import {
  type TopologySource,
  useTopologyData,
} from "./useTopologyData";

const FLEET_FALLBACK_REFRESH_MS = 15_000;
const FLEET_FULL_RECONCILE_MS = 60_000;

function documentIsHidden(): boolean {
  return typeof document !== "undefined" && document.hidden;
}

function routeOwnsLiveJobHistory(view: ActiveView, subpage: string): boolean {
  return jobProjectionSourcesForRoute(view, subpage).includes("jobHistory");
}

function viewNeedsFinishedJobClassification(
  view: ActiveView,
  subpage: string,
): boolean {
  return (
    (view === "Fleet" &&
      (subpage === "instances" || subpage.startsWith("instance_detail"))) ||
    configShowsSyncState(view, subpage) ||
    (view === "Backups" &&
      backupProjectionSourcesForRoute(view, subpage).includes("requests")) ||
    Object.values(networkDataOnPage(view, subpage)).some(Boolean)
  );
}

/** Every configuration page but Traffic & billing, which no server receives. */
function configShowsSyncState(view: ActiveView, subpage: string): boolean {
  return view === "Config" && !subpage.startsWith("rules");
}

/** Which live network data a page shows. Adapters only change when somebody edits them. */
function networkDataOnPage(
  view: ActiveView,
  subpage: string,
  serverShowsNetwork = false,
): { forwarding: boolean; tunnels: boolean } {
  const server = serverShowsNetwork && view === "Fleet";
  return {
    forwarding: server || (view === "Network" && subpage === "port_forwards"),
    tunnels:
      server ||
      (view === "Network" &&
        (subpage === "graph" || subpage === "tunnel_plans")),
  };
}

function backupArtifactProjectionSourcesForRoute(
  view: ActiveView,
  subpage: string,
): BackupProjection[] {
  return backupProjectionSourcesForRoute(view, subpage).filter(
    (source) => source === "requests" || source === "artifacts",
  );
}

function jobProjectionSourcesForRoute(
  view: ActiveView,
  subpage: string,
): JobProjectionSource[] {
  if (view === "Home") {
    return ["jobHistory", "fileTransfers", "terminalSessions"];
  }
  if (view === "Fleet") {
    // Activity of a server names the jobs its entries are about.
    return subpage.startsWith("instance_detail") ? ["jobHistory"] : [];
  }
  if (view === "Remote Operations") {
    // The other tools also live on the Server page and load for themselves.
    return subpage === "transfers"
      ? ["fileTransfers", "fileTransferSources"]
      : [];
  }
  if (view === "Jobs") {
    // Approvals and stages are read and reported by the page that shows them.
    return subpage === "dispatch" ? ["commandTemplates"] : ["jobHistory"];
  }
  if (view === "Automation") {
    if (subpage === "schedules") return ["commandTemplates"];
    return subpage === "agent_updates" ? ["agentUpdateReleases"] : [];
  }
  if (view === "Backups") {
    // Restoring looks for the backup among the files already sent there.
    return subpage === "restore" ? ["fileTransfers"] : [];
  }
  if (view === "Audit") {
    // Activity names the jobs and terminals its events are about.
    return subpage === "events" ? ["jobHistory", "terminalSessions"] : [];
  }
  return [];
}

function backupProjectionSourcesForRoute(
  view: ActiveView,
  subpage: string,
): BackupProjection[] {
  if (view === "Home") return ["requests", "artifacts"];
  if (view === "Fleet") {
    // A failed backup is one of the reasons a server needs attention.
    return subpage === "instances" || subpage.startsWith("instance_detail")
      ? ["requests"]
      : [];
  }
  if (view !== "Backups") return [];
  if (subpage === "policies") return ["policies"];
  if (subpage === "restore") {
    return ["requests", "artifacts", "restorePlans", "migrationLinks"];
  }
  return ["requests", "policies", "artifacts"];
}

function accessProjectionSourcesForRoute(
  view: ActiveView,
  subpage: string,
): AccessProjection[] {
  if (view === "Home" || view === "System") return ["profile"];
  if (view !== "Access") return [];
  if (subpage === "operators") {
    return ["profile", "operators", "operatorSessions", "operatorAuthEvents"];
  }
  if (subpage === "vps_identities") {
    return [
      "profile",
      "operators",
      "clientKeyRevocations",
      "keyLifecycleReport",
      "gatewaySessions",
    ];
  }
  // "account" is open to everyone; the hook asks for sessions as admin only.
  return ["profile", "operatorSessions", "operatorAuthEvents"];
}

function topologyProjectionSourcesForRoute(
  view: ActiveView,
  subpage: string,
): TopologySource[] {
  // The comparison of tunnels reads its measurements for its own range.
  if (view === "Observability" && subpage === "network_metrics") {
    return ["tunnelPlans"];
  }
  if (view !== "Network") return [];
  if (subpage === "graph") {
    return ["tunnelPlans", "topologyGraph", "ospfUpdatePlans"];
  }
  if (subpage === "tunnel_plans") {
    return [
      "tunnelPlans",
      "topologyGraph",
      "ospfUpdatePlans",
      "networkAdapterDefinitions",
    ];
  }
  if (subpage === "port_forwards") return ["networkAdapterDefinitions"];
  if (subpage === "adapters") {
    return ["networkAdapterDefinitions", "tunnelPlans"];
  }
  return [];
}

export function useDashboardData(activeView: ActiveView, routeSubpage: string) {
  // One event open over the activity log needs nothing the log does not have.
  const activeSubpage =
    activeView === "Audit" ? routeSubpage.split(":")[0] : routeSubpage;
  const [apiToken, setApiToken] = useState<AuthSession | null>(() => getCurrentAuthSession());
  const activeSessionRef = useRef(apiToken);
  /** This tab is signing out, so the end of its session is no surprise. */
  const signingOutRef = useRef(false);
  const [authRequired, setAuthRequired] = useState(
    () => !hasStoredAuthSession(),
  );
  const [wsState, setWsState] = useState("connecting");
  const [jobDetailsInvalidation, setJobDetailsInvalidation] =
    useState<JobDetailsInvalidationSignal | null>(null);
  const [authRefreshError, setAuthRefreshError] = useState<string | null>(null);
  const [logoutWarning, setLogoutWarning] = useState<string | null>(null);
  const [documentVisible, setDocumentVisible] = useState(
    () => !documentIsHidden(),
  );
  const fleetReloadTimer = useRef<number | null>(null);
  const networkEvidenceReloadTimer = useRef<number | null>(null);
  const networkEvidenceReloadedAt = useRef(0);
  const hasEnabledTunnelPlansRef = useRef(false);
  /** True while a server has been sent a change and its answer is awaited. */
  const networkSettlingRef = useRef(false);
  const networkReloadDueAtRef = useRef(0);
  const serverNetworkViewersRef = useRef(0);
  const terminalViewersRef = useRef(0);
  const refreshAuthRef = useRef<Promise<void> | null>(null);
  const authGenerationRef = useRef(0);
  const jobDetailsInvalidationGenerationRef = useRef(0);
  const homeSnapshotGenerationRef = useRef(0);
  const homeSnapshotStartedKeyRef = useRef("");
  const homeSnapshotAuthFailure = useRef<{ visit: string; revision: number } | null>(null);
  const [homeSnapshotRetry, setHomeSnapshotRetry] = useState(0);
  const homeVisitRef = useRef<{ token: AuthSession | null; active: boolean; sequence: number }>({ token: null, active: false, sequence: 0 });
  const routeVisitRef = useRef<{ token: AuthSession | null; route: string; sequence: number }>({ token: null, route: "", sequence: 0 });
  const [homeSnapshotSettledKey, setHomeSnapshotSettledKey] = useState("");
  const [homeSnapshotPendingKey, setHomeSnapshotPendingKey] = useState("");
  const [homeSnapshotPausedKey, setHomeSnapshotPausedKey] = useState("");
  const [homeMonitoringCards, setHomeMonitoringCards] = useState<
    HomeSnapshotRecord["monitoring_cards"] | null
  >(null);
  const clearDashboardDataRef = useRef<() => void>(() => undefined);
  const setAuthenticatedOperatorRef = useRef<
    (operator: AuthResponse["operator"]) => void
  >(() => undefined);
  const activeViewRef = useRef(activeView);
  const activeSubpageRef = useRef(activeSubpage);
  const hiddenFleetRefreshPendingRef = useRef(false);
  const hiddenNetworkEvidenceRefreshPendingRef = useRef(false);
  // Only passive visits use this lifetime. Explicit refreshes and the
  // follow-up to a saved change have independent owners.
  const networkVisit = useRef<AbortController | null>(null);
  const hiddenBackupRefreshPendingRef = useRef(false);
  const hiddenAuditRefreshPendingRef = useRef(false);
  const hiddenTerminalRefreshPendingRef = useRef(false);
  const hiddenOperatorProfileRefreshPendingRef = useRef(false);
  const routeHydrationKeyRef = useRef("");
  const suiteConfigHydrationKeyRef = useRef("");
  const globalProfileHydrationTokenRef = useRef<AuthSession | null>(null);
  const currentOperatorRef = useRef<AuthResponse["operator"] | null>(null);
  const hiddenJobDetailIdsRef = useRef(new Set<string>());
  const hiddenJobHistoryEventsRef = useRef(
    new Map<
      string,
      { refreshRenderedEffects: boolean; status: JobStatus }
    >(),
  );
  const hiddenResolvedJobEffectsRef = useRef(
    new Map<string, JobHistoryRecord>(),
  );

  if (homeVisitRef.current.token !== apiToken) {
    homeVisitRef.current = { token: apiToken, active: false, sequence: 0 };
  }
  if (activeView === "Home" && !homeVisitRef.current.active) {
    homeVisitRef.current.active = true;
    homeVisitRef.current.sequence += 1;
  } else if (activeView !== "Home") {
    homeVisitRef.current.active = false;
  }
  const homeVisitKey =
    apiToken && activeView === "Home"
      ? `${apiToken.epoch}:${homeVisitRef.current.sequence}`
      : "";
  const homeSnapshotOwnsVisit = Boolean(homeVisitKey);
  const activeRouteKey = `${activeView}\u0000${activeSubpage}`;
  if (
    routeVisitRef.current.token !== apiToken ||
    routeVisitRef.current.route !== activeRouteKey
  ) {
    routeVisitRef.current = {
      token: apiToken,
      route: activeRouteKey,
      sequence: routeVisitRef.current.sequence + 1,
    };
  }
  const routeVisitKey = apiToken
    ? `${apiToken.epoch}\u0000${routeVisitRef.current.sequence}`
    : "";

  useEffect(() => {
    activeViewRef.current = activeView;
    activeSubpageRef.current = activeSubpage;
  }, [activeSubpage, activeView]);

  const adoptSession = useCallback((session: AuthSession | null) => {
    if (activeSessionRef.current === session) return;
    const ended =
      activeSessionRef.current !== null && !session && !signingOutRef.current;
    activeSessionRef.current = session;
    authGenerationRef.current += 1;
    refreshAuthRef.current = null;
    clearDashboardDataRef.current();
    setAuthRefreshError(null);
    setLogoutWarning(
      ended
        ? "Your session has ended. Sign in again to continue where you left off."
        : null,
    );
    setWsState(session ? "connecting" : "auth required");
    setApiToken(session);
    setAuthRequired(!session);
    const operator = session ? getSessionOperator(session) : null;
    if (operator) setAuthenticatedOperatorRef.current(operator);
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeAuthSession(adoptSession);
    const unsubscribeError = subscribeAuthRefreshError(setAuthRefreshError);
    let disposed = false;
    void initializeAuthSession().then(() => {
      if (!disposed) {
        const session = getCurrentAuthSession();
        adoptSession(session);
        // An asynchronous empty store must also settle the null -> null case.
        setAuthRequired(!session);
      }
    }).catch((error) => {
      if (!disposed) {
        setAuthRefreshError(error instanceof Error ? error.message : "The saved session could not be read.");
        if (!getCurrentAuthSession()) setAuthRequired(true);
      }
    });
    return () => { disposed = true; unsubscribe(); unsubscribeError(); };
  }, [adoptSession]);

  useEffect(() => {
    if (!apiToken) return;
    return subscribeSessionAuthority(apiToken, () => {
      const operator = getSessionOperator(apiToken);
      const previous = currentOperatorRef.current;
      if (operator && (!previous || previous.id !== operator.id || previous.role !== operator.role ||
          previous.status !== operator.status ||
          [...previous.scopes].sort().join("\0") !== [...operator.scopes].sort().join("\0"))) {
        setAuthenticatedOperatorRef.current(operator);
      }
    });
  }, [apiToken]);

  useEffect(() => {
    if (!apiToken) return;
    return subscribeSessionCredentials(apiToken, () => {
      if (getCurrentAuthSession() === apiToken && homeSnapshotAuthFailure.current) {
        setHomeSnapshotRetry(value => value + 1);
      }
    });
  }, [apiToken]);

  const refreshStoredAuth = useCallback(() => {
    if (refreshAuthRef.current) {
      return refreshAuthRef.current;
    }
    const session = getCurrentAuthSession();
    const credentials = session ? readSessionCredentials(session) : null;
    if (!session || !credentials) {
      adoptSession(session);
      return Promise.resolve();
    }
    const authGeneration = authGenerationRef.current;
    // Keep the notice until the manager publishes recovery. Joining an
    // unsettled failed attempt must not hide the only available Retry action.
    const request = renewAuthSession(session, credentials.revision, credentials.attempt, true)
      .catch((error) => {
        if (authGeneration !== authGenerationRef.current) {
          return;
        }
        if (getCurrentAuthSession() !== session) {
          adoptSession(getCurrentAuthSession());
          return;
        }
        // The manager has already published this attempt's outcome. A delayed
        // UI callback must not replace a newer cross-tab success or failure.
        if (error instanceof AuthRenewalUnavailableError && error.credentialRevision !== null) return;
        if (readSessionCredentials(session)?.revision !== credentials.revision) return;
        setAuthRefreshError(
          error instanceof Error
            ? error.message
            : "The control plane gave no answer.",
        );
      })
      .finally(() => {
        if (refreshAuthRef.current === trackedRequest) {
          refreshAuthRef.current = null;
        }
      });
    const trackedRequest = request;
    refreshAuthRef.current = trackedRequest;
    return trackedRequest;
  }, [adoptSession]);

  const requireAuth = useCallback(() => {
    adoptSession(getCurrentAuthSession());
  }, [adoptSession]);
  const access = useAccessData(apiToken, requireAuth);
  currentOperatorRef.current = access.operator;
  setAuthenticatedOperatorRef.current = access.setAuthenticatedOperator;
  const activeAccessProjectionSources = accessProjectionSourcesForRoute(
    activeView,
    activeSubpage,
  );
  const activeAccessError = access.accessSourcesError(
    activeAccessProjectionSources,
  );
  const activeAccessLoading =
    (activeView === "Home" && access.accessLoading) ||
    access.accessSourcesLoading(activeAccessProjectionSources);
  const fleet = useFleetData(apiToken, requireAuth);
  const audit = useAuditData(apiToken, requireAuth);
  const inventory = useInventoryData(
    apiToken,
    requireAuth,
    fleet.reconcileAgentTagMutation,
  );
  const jobs = useJobsData(
    apiToken,
    requireAuth,
    fleet.loadFleet,
    audit.loadAuditLogs,
  );
  const activeJobProjectionSources = jobProjectionSourcesForRoute(
    activeView,
    activeSubpage,
  );
  const activeJobsError = jobs.jobSourcesError(activeJobProjectionSources);
  const activeJobsLoading =
    (activeView === "Home" && jobs.jobsLoading) ||
    jobs.jobSourcesLoading(activeJobProjectionSources);
  const backups = useBackupsData(apiToken, requireAuth, audit.loadAuditLogs);
  const { readTemplates, readSchedules, readReleases, readJobDetails } =
    permissionsOf(access.operator);
  const schedules = useSchedulesData(
    apiToken,
    requireAuth,
    audit.loadAuditLogs,
    readSchedules,
    backups.reconcilePlanSchedules,
  );
  const system = useSystemData(apiToken, requireAuth);
  const topology = useTopologyData(
    apiToken,
    requireAuth,
    audit.loadAuditLogs,
    inventory.loadRuntimeConfigApplyStates,
  );
  const activeTopologyProjectionSources = topologyProjectionSourcesForRoute(
    activeView,
    activeSubpage,
  );
  const activeTopologyError = topology.topologySourcesError(
    activeTopologyProjectionSources,
  );
  const activeTopologyLoading = topology.topologySourcesLoading(
    activeTopologyProjectionSources,
  );
  useEffect(() => {
    hasEnabledTunnelPlansRef.current = topology.tunnelPlans.some(
      (plan) => plan.enabled && !plan.deleted_at,
    );
  }, [topology.tunnelPlans]);
  const portForwarding = usePortForwardingData(
    apiToken,
    requireAuth,
    audit.loadAuditLogs,
    topology.loadNetworkAdapterDefinitions,
  );
  useEffect(() => {
    networkSettlingRef.current =
      tunnelsAreSettling(topology.tunnelPlans, topology.topologyGraph) ||
      portForwardsAreSettling(portForwarding.portForwardRules);
  }, [
    portForwarding.portForwardRules,
    topology.topologyGraph,
    topology.tunnelPlans,
  ]);
  const activeBackupProjectionSources = backupProjectionSourcesForRoute(
    activeView,
    activeSubpage,
  );
  const activeBackupsError = backups.backupSourcesError(
    activeBackupProjectionSources,
  );
  const clearDashboardData = useCallback(() => {
    homeSnapshotGenerationRef.current += 1;
    homeSnapshotStartedKeyRef.current = "";
    homeSnapshotAuthFailure.current = null;
    homeVisitRef.current = { token: null, active: false, sequence: 0 };
    routeVisitRef.current = { token: null, route: "", sequence: 0 };
    setHomeSnapshotSettledKey("");
    setHomeSnapshotPendingKey("");
    setHomeSnapshotPausedKey("");
    setHomeMonitoringCards(null);
    hiddenFleetRefreshPendingRef.current = false;
    hiddenNetworkEvidenceRefreshPendingRef.current = false;
    networkVisit.current?.abort();
    networkVisit.current = null;
    hiddenBackupRefreshPendingRef.current = false;
    hiddenAuditRefreshPendingRef.current = false;
    hiddenTerminalRefreshPendingRef.current = false;
    hiddenOperatorProfileRefreshPendingRef.current = false;
    routeHydrationKeyRef.current = "";
    suiteConfigHydrationKeyRef.current = "";
    globalProfileHydrationTokenRef.current = null;
    hiddenJobDetailIdsRef.current.clear();
    hiddenJobHistoryEventsRef.current.clear();
    hiddenResolvedJobEffectsRef.current.clear();
    for (const timer of [fleetReloadTimer, networkEvidenceReloadTimer]) {
      if (timer.current !== null) {
        window.clearTimeout(timer.current);
        timer.current = null;
      }
    }
    setJobDetailsInvalidation(null);
    access.clearAccess();
    fleet.clearFleet();
    audit.clearAudits();
    inventory.clearInventory();
    jobs.clearJobs();
    schedules.clearSchedules();
    system.clearSystem();
    topology.clearTopology();
    portForwarding.clearPortForwarding();
    backups.clearBackups();
  }, [
    access.clearAccess,
    audit.clearAudits,
    backups.clearBackups,
    fleet.clearFleet,
    inventory.clearInventory,
    jobs.clearJobs,
    portForwarding.clearPortForwarding,
    schedules.clearSchedules,
    system.clearSystem,
    topology.clearTopology,
  ]);
  clearDashboardDataRef.current = clearDashboardData;

  const scheduleFleetReload = useCallback(() => {
    if (documentIsHidden()) {
      hiddenFleetRefreshPendingRef.current = true;
      return;
    }
    if (fleetReloadTimer.current !== null) {
      return;
    }
    fleetReloadTimer.current = window.setTimeout(() => {
      fleetReloadTimer.current = null;
      if (documentIsHidden()) {
        hiddenFleetRefreshPendingRef.current = true;
        return;
      }
      void fleet.loadFleet(true);
    }, 750);
  }, [fleet.loadFleet]);
  const refreshNetworkOnPage = useCallback(() => {
    const shown = networkDataOnPage(
      activeViewRef.current,
      activeSubpageRef.current,
      serverNetworkViewersRef.current > 0,
    );
    networkEvidenceReloadedAt.current = Date.now();
    if (shown.tunnels && hasEnabledTunnelPlansRef.current) {
      void topology.refreshTunnelResults();
    }
    if (shown.forwarding) void portForwarding.loadPortForwardRules();
  }, [
    portForwarding.loadPortForwardRules,
    topology.refreshTunnelResults,
  ]);
  const scheduleNetworkEvidenceReload = useCallback(() => {
    const shown = networkDataOnPage(
      activeViewRef.current,
      activeSubpageRef.current,
      serverNetworkViewersRef.current > 0,
    );
    if (
      !shown.forwarding &&
      !(shown.tunnels && hasEnabledTunnelPlansRef.current)
    ) {
      return;
    }
    if (documentIsHidden()) {
      hiddenNetworkEvidenceRefreshPendingRef.current = true;
      return;
    }
    // Once a minute is enough for measurements. While a change is on its way
    // to a server, the person is waiting for exactly this answer.
    const dueAt = Math.max(
      Date.now(),
      networkEvidenceReloadedAt.current +
        (networkSettlingRef.current ? 8_000 : 60_000),
    );
    if (networkEvidenceReloadTimer.current !== null) {
      if (networkReloadDueAtRef.current <= dueAt) return;
      window.clearTimeout(networkEvidenceReloadTimer.current);
    }
    networkReloadDueAtRef.current = dueAt;
    networkEvidenceReloadTimer.current = window.setTimeout(() => {
      networkEvidenceReloadTimer.current = null;
      if (documentIsHidden()) {
        hiddenNetworkEvidenceRefreshPendingRef.current = true;
        return;
      }
      refreshNetworkOnPage();
    }, dueAt - Date.now());
  }, [refreshNetworkOnPage]);
  /** Loads tunnels and forwarding rules and keeps them fresh until released. */
  const watchServerNetwork = useCallback(() => {
    serverNetworkViewersRef.current += 1;
    if (documentIsHidden()) {
      hiddenNetworkEvidenceRefreshPendingRef.current = true;
    } else {
      void topology.loadTunnelNetwork();
      void portForwarding.loadPortForwardRules();
    }
    return () => {
      serverNetworkViewersRef.current -= 1;
    };
  }, [portForwarding.loadPortForwardRules, topology.loadTunnelNetwork]);
  /** Loads the terminals and keeps their list live until released. */
  const watchTerminalSessions = useCallback(() => {
    terminalViewersRef.current += 1;
    if (documentIsHidden()) {
      hiddenTerminalRefreshPendingRef.current = true;
    } else {
      void jobs.loadTerminalSessions();
    }
    return () => {
      terminalViewersRef.current -= 1;
    };
  }, [jobs.loadTerminalSessions]);

  const refreshBackupArtifactProjectionsForRoute = useCallback(
    (view: ActiveView, subpage: string) => {
      if (view === "Backups" || view === "Fleet") backups.refreshBackupHistory();
      if (view === "Backups") return;
      const sources = backupArtifactProjectionSourcesForRoute(view, subpage);
      const ownsRequests = sources.includes("requests");
      const ownsArtifacts = sources.includes("artifacts");
      if (ownsRequests && ownsArtifacts) {
        void backups.loadBackupRequestArtifactProjections();
      } else if (ownsRequests) {
        void backups.loadBackupRequests();
      } else if (ownsArtifacts) {
        void backups.loadBackupArtifacts();
      }
    },
    [
      backups.loadBackupArtifacts,
      backups.refreshBackupHistory,
      backups.loadBackupRequestArtifactProjections,
      backups.loadBackupRequests,
    ],
  );

  const refreshRenderedJobEffects = useCallback(
    (job: JobHistoryRecord) => {
      const currentView = activeViewRef.current;
      const currentSubpage = activeSubpageRef.current;
      if (
        job.command_type === "runtime_config_sync" &&
        (configShowsSyncState(currentView, currentSubpage) ||
          (currentView === "Fleet" &&
            currentSubpage.startsWith("instance_detail")))
      ) {
        void inventory.loadRuntimeConfigApplyStates();
      }
      if (
        ["backup", "scheduled_backup"].includes(job.command_type) &&
        [
          "completed",
          "partial_success",
          "rejected",
          "failed",
          "agent_timeout",
          "control_timeout",
          "canceled",
        ].includes(job.status) &&
        backupProjectionSourcesForRoute(
          currentView,
          currentSubpage,
        ).includes("requests")
      ) {
        backups.refreshBackupHistory();
        if (currentView !== "Backups") void backups.loadBackupRequests();
      }
      const shown = networkDataOnPage(
        currentView,
        currentSubpage,
        serverNetworkViewersRef.current > 0,
      );
      if (shown.tunnels) {
        void topology.refreshAfterNetworkJob(job.command_type);
      }
      if (shown.forwarding && job.command_type === "runtime_config_sync") {
        void portForwarding.loadPortForwardRules();
      }
    },
    [
      backups.loadBackupRequests,
      backups.refreshBackupHistory,
      inventory.loadRuntimeConfigApplyStates,
      portForwarding.loadPortForwardRules,
      topology.refreshAfterNetworkJob,
    ],
  );

  useEffect(
    () => () => {
      if (fleetReloadTimer.current !== null) {
        window.clearTimeout(fleetReloadTimer.current);
      }
      if (networkEvidenceReloadTimer.current !== null) {
        window.clearTimeout(networkEvidenceReloadTimer.current);
      }
    },
    [],
  );

  useEffect(() => {
    const handleVisibilityChange = () => {
      const visible = !documentIsHidden();
      setDocumentVisible(visible);
      if (!visible) {
        if (networkVisit.current) {
          networkVisit.current.abort();
          networkVisit.current = null;
          // A partial visit must be loaded on return even if the address
          // stayed the same. The current route will choose its sources.
          routeHydrationKeyRef.current = "";
        }
        const homeSnapshotDeferred = Boolean(
          homeVisitKey && homeSnapshotStartedKeyRef.current !== homeVisitKey,
        );
        // The Home module can still be downloading. Its first cards need a
        // catch-up if their request started before the tab went into hiding.
        if (homeVisitKey && !homeSnapshotDeferred) {
          setHomeSnapshotPausedKey(homeVisitKey);
        }
        hiddenFleetRefreshPendingRef.current = Boolean(
          apiToken && !homeSnapshotDeferred,
        );
        for (const timer of [fleetReloadTimer, networkEvidenceReloadTimer]) {
          if (timer.current !== null) {
            if (timer === networkEvidenceReloadTimer) {
              hiddenNetworkEvidenceRefreshPendingRef.current = true;
            }
            window.clearTimeout(timer.current);
            timer.current = null;
          }
        }
        return;
      }
      const homeSnapshotInFlight = Boolean(
        homeVisitKey &&
        homeSnapshotStartedKeyRef.current === homeVisitKey &&
        homeSnapshotSettledKey !== homeVisitKey,
      );
      if (
        !homeSnapshotInFlight &&
        hiddenFleetRefreshPendingRef.current &&
        apiToken
      ) {
        hiddenFleetRefreshPendingRef.current = false;
        void fleet.loadFleet(true);
      }
      const currentView = activeViewRef.current;
      const currentSubpage = activeSubpageRef.current;
      const currentVisitWasHydrated =
        routeHydrationKeyRef.current === routeVisitKey;
      if (hiddenTerminalRefreshPendingRef.current && apiToken) {
        hiddenTerminalRefreshPendingRef.current = false;
        if (
          terminalViewersRef.current > 0 ||
          (currentVisitWasHydrated &&
            jobProjectionSourcesForRoute(currentView, currentSubpage).includes(
              "terminalSessions",
            ))
        ) {
          void jobs.loadTerminalSessions();
        }
      }
      if (hiddenNetworkEvidenceRefreshPendingRef.current && apiToken) {
        hiddenNetworkEvidenceRefreshPendingRef.current = false;
        if (currentVisitWasHydrated) refreshNetworkOnPage();
      }
      if (hiddenBackupRefreshPendingRef.current && apiToken) {
        hiddenBackupRefreshPendingRef.current = false;
        if (currentVisitWasHydrated) {
          refreshBackupArtifactProjectionsForRoute(
            currentView,
            currentSubpage,
          );
        }
      }
      if (hiddenAuditRefreshPendingRef.current && apiToken) {
        hiddenAuditRefreshPendingRef.current = false;
        if (currentVisitWasHydrated && currentView === "Audit") {
          void audit.loadAuditLogs();
        }
      }
      if (hiddenOperatorProfileRefreshPendingRef.current && apiToken) {
        hiddenOperatorProfileRefreshPendingRef.current = false;
        const newVisitHydratesProfile =
          !currentVisitWasHydrated &&
          (currentView === "Access" || currentView === "System");
        if (!newVisitHydratesProfile) {
          void access.loadCurrentOperatorProfile();
        }
      }
      if (hiddenJobDetailIdsRef.current.size > 0) {
        const jobIds = [...hiddenJobDetailIdsRef.current];
        hiddenJobDetailIdsRef.current.clear();
        if (currentView === "Jobs") {
          jobDetailsInvalidationGenerationRef.current += 1;
          setJobDetailsInvalidation({
            generation: jobDetailsInvalidationGenerationRef.current,
            job_ids: jobIds,
          });
        }
      }
      const jobEvents = [...hiddenJobHistoryEventsRef.current];
      hiddenJobHistoryEventsRef.current.clear();
      const resolvedJobEffects = [
        ...hiddenResolvedJobEffectsRef.current.values(),
      ];
      hiddenResolvedJobEffectsRef.current.clear();
      if (currentVisitWasHydrated) {
        for (const job of resolvedJobEffects) {
          refreshRenderedJobEffects(job);
        }
        for (const [jobId, event] of jobEvents) {
          void jobs
            .refreshJobHistoryAfterEvent(jobId, event.status)
            .then((job) => {
              if (job && event.refreshRenderedEffects) {
                refreshRenderedJobEffects(job);
              }
            });
        }
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    handleVisibilityChange();
    return () =>
      document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, [
    apiToken,
    access.loadCurrentOperatorProfile,
    audit.loadAuditLogs,
    backups.loadBackupRequests,
    fleet.loadFleet,
    homeSnapshotSettledKey,
    homeVisitKey,
    jobs.refreshJobHistoryAfterEvent,
    jobs.loadTerminalSessions,
    refreshNetworkOnPage,
    refreshRenderedJobEffects,
    refreshBackupArtifactProjectionsForRoute,
    routeVisitKey,
  ]);

  useEffect(() => {
    const failure = homeSnapshotAuthFailure.current;
    const credentials = apiToken ? readSessionCredentials(apiToken) : null;
    const retryRecoveredSnapshot = failure?.visit === homeVisitKey && credentials &&
      credentials.revision > failure.revision;
    if (
      !apiToken ||
      !documentVisible ||
      documentIsHidden() ||
      !homeSnapshotOwnsVisit ||
      (homeSnapshotStartedKeyRef.current === homeVisitKey && !retryRecoveredSnapshot)
    ) {
      return;
    }
    homeSnapshotAuthFailure.current = null;
    homeSnapshotStartedKeyRef.current = homeVisitKey;
    setHomeSnapshotPendingKey(homeVisitKey);
    setHomeSnapshotPausedKey("");
    const generation = homeSnapshotGenerationRef.current + 1;
    homeSnapshotGenerationRef.current = generation;
    setHomeMonitoringCards(null);
    const hydrationFences = {
      access: access.beginHomeOperatorHydration(),
      audit: audit.beginHomeAuditHydration(),
      backups: backups.beginHomeBackupsHydration(),
      fleet: fleet.beginHomeFleetHydration(),
      jobs: jobs.beginHomeJobsHydration(),
      schedules: schedules.beginHomeSchedulesHydration(),
      system: system.beginHomeSystemDashboardHydration(),
    };
    const requestIsCurrent = () => {
      return (
        generation === homeSnapshotGenerationRef.current &&
        getCurrentAuthSession() === apiToken &&
        activeViewRef.current === "Home" &&
        homeVisitRef.current.token === apiToken &&
        `${apiToken.epoch}:${homeVisitRef.current.sequence}` === homeVisitKey
      );
    };
    void apiGet<HomeSnapshotRecord>(HOME_SNAPSHOT_PATH, apiToken)
      .then((snapshot) => {
        if (!requestIsCurrent()) {
          return;
        }
        setHomeMonitoringCards(snapshot.monitoring_cards);
        access.hydrateHomeOperator(hydrationFences.access, snapshot.operator);
        fleet.hydrateHomeFleet(hydrationFences.fleet, snapshot);
        jobs.hydrateHomeJobs(
          hydrationFences.jobs,
          snapshot.jobs,
          snapshot.file_transfers,
          snapshot.terminal_sessions,
        );
        backups.hydrateHomeBackups(
          hydrationFences.backups,
          snapshot.backups,
          snapshot.backup_artifacts,
        );
        audit.hydrateHomeAudit(hydrationFences.audit, snapshot.audit);
        schedules.hydrateHomeSchedules(
          hydrationFences.schedules,
          snapshot.schedules,
        );
        system.hydrateHomeSystemDashboard(
          hydrationFences.system,
          snapshot.system_dashboard,
        );
        setHomeSnapshotSettledKey(homeVisitKey);
      })
      .catch((error) => {
        if (!requestIsCurrent()) {
          return;
        }
        if (isApiUnauthorized(error)) {
          requireAuth();
          return;
        }
        if (error instanceof AuthRenewalUnavailableError && error.credentialRevision !== null) {
          homeSnapshotAuthFailure.current = { visit: homeVisitKey, revision: error.credentialRevision };
          // Also recheck when recovery completed before this rejection arrived.
          // Only this failed read is retried; a normal rotation is not a visit.
          setHomeSnapshotRetry(value => value + 1);
        }
        const message =
          error instanceof Error
            ? `Home snapshot: ${error.message}`
            : "Home snapshot unavailable";
        setHomeMonitoringCards(unavailableSnapshotSource(message));
        access.hydrateHomeOperator(hydrationFences.access, null, message);
        fleet.hydrateHomeFleet(hydrationFences.fleet, {
          summary: unavailableSnapshotSource(message),
          agents: unavailableSnapshotSource(message),
          telemetry_rollups: unavailableSnapshotSource(message),
          telemetry_network_rates: unavailableSnapshotSource(message),
          fleet_alerts: unavailableSnapshotSource(message),
        });
        jobs.hydrateHomeJobs(
          hydrationFences.jobs,
          unavailableSnapshotSource(message),
          unavailableSnapshotSource(message),
          unavailableSnapshotSource(message),
        );
        backups.hydrateHomeBackups(
          hydrationFences.backups,
          unavailableSnapshotSource(message),
          unavailableSnapshotSource(message),
        );
        audit.hydrateHomeAudit(
          hydrationFences.audit,
          unavailableSnapshotSource(message),
        );
        schedules.hydrateHomeSchedules(
          hydrationFences.schedules,
          unavailableSnapshotSource(message),
        );
        system.hydrateHomeSystemDashboard(
          hydrationFences.system,
          unavailableSnapshotSource(message),
        );
        setHomeSnapshotSettledKey(homeVisitKey);
      })
      .finally(() => {
        if (generation === homeSnapshotGenerationRef.current) {
          setHomeSnapshotPendingKey((current) =>
            current === homeVisitKey ? "" : current,
          );
        }
      });
  }, [
    access.beginHomeOperatorHydration,
    access.hydrateHomeOperator,
    apiToken,
    audit.beginHomeAuditHydration,
    audit.hydrateHomeAudit,
    backups.beginHomeBackupsHydration,
    backups.hydrateHomeBackups,
    documentVisible,
    fleet.beginHomeFleetHydration,
    fleet.hydrateHomeFleet,
    homeSnapshotOwnsVisit,
    homeSnapshotRetry,
    homeVisitKey,
    jobs.beginHomeJobsHydration,
    jobs.hydrateHomeJobs,
    requireAuth,
    schedules.beginHomeSchedulesHydration,
    schedules.hydrateHomeSchedules,
    system.beginHomeSystemDashboardHydration,
    system.hydrateHomeSystemDashboard,
  ]);

  useEffect(() => {
    const routeOwnsProfile =
      activeView === "Access" || activeView === "System";
    if (!apiToken) {
      globalProfileHydrationTokenRef.current = null;
      return;
    }
    if (access.operator) {
      globalProfileHydrationTokenRef.current = apiToken;
      return;
    }
    if (
      !documentVisible ||
      homeSnapshotOwnsVisit ||
      routeOwnsProfile ||
      globalProfileHydrationTokenRef.current === apiToken
    ) {
      return;
    }
    globalProfileHydrationTokenRef.current = apiToken;
    void access.loadCurrentOperatorProfile();
  }, [
    access.loadCurrentOperatorProfile,
    access.operator,
    activeSubpage,
    activeView,
    apiToken,
    documentVisible,
    homeSnapshotOwnsVisit,
  ]);

  useEffect(() => {
    if (!apiToken || !documentVisible || homeSnapshotOwnsVisit) {
      return;
    }
    void fleet.loadFleet();
  }, [apiToken, documentVisible, fleet.loadFleet, homeSnapshotOwnsVisit]);

  useEffect(() => {
    if (!apiToken || wsState !== "connected" || !documentVisible) {
      return;
    }
    const timer = window.setInterval(() => {
      if (documentIsHidden()) {
        hiddenFleetRefreshPendingRef.current = true;
        return;
      }
      void fleet.loadFleet();
    }, FLEET_FULL_RECONCILE_MS);
    return () => window.clearInterval(timer);
  }, [apiToken, documentVisible, fleet.loadFleet, wsState]);

  useEffect(() => {
    if (!apiToken || wsState === "connected" || !documentVisible) {
      return;
    }
    let disposed = false;
    let tick = 1;
    let refreshInFlight = false;

    async function loadFallbackSnapshot() {
      if (disposed || refreshInFlight) {
        return;
      }
      if (documentIsHidden()) {
        hiddenFleetRefreshPendingRef.current = true;
        return;
      }
      refreshInFlight = true;
      try {
        if (tick % 4 === 0) {
          await fleet.loadFleet();
        } else {
          await fleet.loadFleetTelemetry();
        }
        tick += 1;
      } finally {
        refreshInFlight = false;
      }
    }

    const timer = window.setInterval(
      loadFallbackSnapshot,
      FLEET_FALLBACK_REFRESH_MS,
    );
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [
    apiToken,
    documentVisible,
    fleet.loadFleet,
    fleet.loadFleetTelemetry,
    wsState,
  ]);

  // Schedule impact is used for tag edits, closing alerts and plan status.
  // Wait for this separate grant so a backup-only reader can use plans
  // without failing a request for the entire schedule list.
  useEffect(() => {
    if (!apiToken || !documentVisible || !readSchedules) return;
    if (
      (activeView === "Automation" && activeSubpage === "schedules") ||
      (activeView === "Backups" && activeSubpage !== "restore") ||
      (activeView === "Fleet" &&
        ["alerts", "alert_history", "groups"].includes(activeSubpage)) ||
      (activeView === "Observability" &&
        (activeSubpage.startsWith("alerts") || activeSubpage === "webhooks"))
    ) {
      void schedules.loadSchedules();
    }
  }, [
    activeView,
    activeSubpage,
    apiToken,
    documentVisible,
    readSchedules,
    schedules.loadSchedules,
  ]);

  useEffect(() => {
    if (!apiToken || !documentVisible || !readReleases) return;
    if (activeView === "Automation" && activeSubpage === "agent_updates") {
      void jobs.loadAgentUpdateReleases();
    }
  }, [
    activeView,
    activeSubpage,
    apiToken,
    documentVisible,
    readReleases,
    jobs.loadAgentUpdateReleases,
  ]);

  useEffect(() => {
    if (!apiToken || !documentVisible || !readJobDetails) return;
    if (activeView === "Remote Operations" && activeSubpage === "transfers") {
      void jobs.loadFileTransfers();
    }
  }, [
    activeView,
    activeSubpage,
    apiToken,
    documentVisible,
    readJobDetails,
    jobs.loadFileTransfers,
  ]);

  // A restored session can arrive before the account. The editor does not
  // depend on the command library, so wait only for this optional source.
  useEffect(() => {
    if (!apiToken || !documentVisible || !readTemplates) return;
    if (
      (activeView === "Jobs" && activeSubpage === "dispatch") ||
      (activeView === "Automation" && activeSubpage === "schedules")
    ) {
      void jobs.loadCommandTemplates();
    }
  }, [
    activeView,
    activeSubpage,
    apiToken,
    documentVisible,
    readTemplates,
    jobs.loadCommandTemplates,
  ]);

  useEffect(() => {
    if (!apiToken || !documentVisible || documentIsHidden()) {
      return;
    }
    if (routeHydrationKeyRef.current === routeVisitKey) {
      return;
    }
    networkVisit.current?.abort();
    networkVisit.current = null;
    routeHydrationKeyRef.current = routeVisitKey;
    if (activeView === "Home") {
      // The generation-fenced aggregate snapshot owns every Home activation.
    } else if (activeView === "Fleet") {
      if (activeSubpage === "instances") {
        void inventory.loadTagOrder();
        void backups.loadBackupRequests();
      } else if (activeSubpage === "groups") {
        void inventory.loadTagOrder();
      } else if (activeSubpage.startsWith("instance_detail")) {
        // Its tabs read the rest themselves, about this server only.
        void inventory.loadRuntimeConfigApplyStates();
        void jobs.loadJobHistory();
        void backups.loadBackupRequests();
      }
    } else if (activeView === "Config") {
      if (configShowsSyncState(activeView, activeSubpage)) {
        void inventory.loadRuntimeConfigApplyStates();
      }
      if (activeSubpage === "overview") {
        void inventory.loadConfigurationSources();
      } else if (activeSubpage === "sources") {
        void inventory.loadConfigurationInventory();
      } else if (activeSubpage === "bulk_patch") {
        void inventory.loadConfigurationPresets();
        void inventory.loadRuntimeConfigPatchGenerators();
      }
    } else if (activeView === "Jobs") {
      if (activeSubpage !== "dispatch") void jobs.loadJobHistory();
    } else if (activeView === "Network") {
      networkEvidenceReloadedAt.current = Date.now();
      const visit = new AbortController();
      networkVisit.current = visit;
      const pending: Promise<unknown>[] = [];
      if (activeSubpage === "graph") {
        pending.push(topology.loadTunnelNetwork(visit.signal));
      } else if (activeSubpage === "tunnel_plans") {
        pending.push(topology.loadTunnelNetwork(visit.signal));
        pending.push(topology.loadNetworkAdapterDefinitions(visit.signal));
      } else if (activeSubpage === "port_forwards") {
        pending.push(portForwarding.loadPortForwardRules(visit.signal));
        pending.push(topology.loadNetworkAdapterDefinitions(visit.signal));
      } else if (activeSubpage === "adapters") {
        pending.push(topology.loadNetworkAdapterDefinitions(visit.signal));
        pending.push(topology.loadTunnelPlans(visit.signal));
        pending.push(portForwarding.loadPortForwardRules(visit.signal));
      }
      void Promise.allSettled(pending).then(() => {
        if (networkVisit.current === visit) networkVisit.current = null;
      });
    } else if (activeView === "Backups") {
      // Restore requests drafts and transfers only for a destination or
      // the prepared list. A visit to history needs neither.
      if (activeSubpage !== "restore") void backups.loadBackupPolicies();
    } else if (activeView === "Observability") {
      if (activeSubpage === "network_metrics") {
        void topology.loadTunnelPlans();
      }
    } else if (activeView === "Audit") {
      if (activeSubpage === "retention_export") {
        void audit.loadRetentionPolicies();
      } else {
        void audit.loadAuditLogs();
        void jobs.loadJobHistory();
        void jobs.loadTerminalSessions();
      }
    } else if (activeView === "Access") {
      if (activeSubpage === "operators") {
        void access.loadTeam();
      } else if (activeSubpage === "vps_identities") {
        void access.loadServerKeys();
      } else {
        void access.loadAccount();
      }
    } else if (activeView === "System") {
      void access.loadCurrentOperatorProfile();
      if (activeSubpage === "overview" || activeSubpage === "capacity") {
        void system.loadSystemDashboard();
      }
    }
  }, [
    access.loadAccount,
    access.loadServerKeys,
    access.loadTeam,
    access.loadCurrentOperatorProfile,
    activeSubpage,
    activeView,
    apiToken,
    documentVisible,
    audit.loadAuditLogs,
    audit.loadRetentionPolicies,
    backups.loadBackupArtifacts,
    backups.loadBackupPolicies,
    backups.loadBackupRequestArtifactProjections,
    backups.loadBackupRequests,
    inventory.loadTagOrder,
    inventory.loadConfigurationInventory,
    inventory.loadConfigurationPresets,
    inventory.loadConfigurationSources,
    inventory.loadRuntimeConfigApplyStates,
    inventory.loadRuntimeConfigPatchGenerators,
    jobs.loadJobHistory,
    jobs.loadTerminalSessions,
    portForwarding.loadPortForwardRules,
    system.loadSystemDashboard,
    topology.loadNetworkAdapterDefinitions,
    topology.loadTunnelNetwork,
    topology.loadTunnelPlans,
    routeVisitKey,
  ]);

  useEffect(() => {
    if (
      !apiToken ||
      !documentVisible ||
      access.operator?.role !== "admin" ||
      !(
        (activeView === "Automation" && activeSubpage === "agent_updates") ||
        (activeView === "System" && activeSubpage === "suite_config")
      )
    ) {
      return;
    }
    if (suiteConfigHydrationKeyRef.current === routeVisitKey) {
      return;
    }
    suiteConfigHydrationKeyRef.current = routeVisitKey;
    void system.loadSuiteConfig();
  }, [
    access.operator?.role,
    activeSubpage,
    activeView,
    apiToken,
    documentVisible,
    routeVisitKey,
    system.loadSuiteConfig,
  ]);

  useEffect(() => {
    if (!apiToken) {
      setWsState("auth required");
      return;
    }
    let disposed = false;
    let reconnectAttempt = 0;
    let reconnectTimer: number | null = null;
    let socket: WebSocket | null = null;
    let hasConnected = false;
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const connect = () => {
      const credentials = readSessionCredentials(apiToken);
      if (disposed || !credentials?.accessToken) {
        return;
      }
      setWsState(reconnectAttempt === 0 ? "connecting" : "reconnecting");
      const connection = new WebSocket(`${protocol}//${window.location.host}/ws`);
      socket = connection;
      socket.addEventListener("open", async () => {
        try {
          const credentials = await readCurrentSessionCredentials(apiToken);
          if (disposed || socket !== connection) {
            connection.close();
            return;
          }
          const recovering = hasConnected;
          hasConnected = true;
          reconnectAttempt = 0;
          connection.send(JSON.stringify({ type: "auth", access_token: credentials.accessToken }));
          setWsState("connected");
          if (recovering) {
            if (documentIsHidden()) {
              hiddenFleetRefreshPendingRef.current = true;
              hiddenTerminalRefreshPendingRef.current = true;
            } else {
              void fleet.loadFleetTelemetry(true);
              if (
                terminalViewersRef.current > 0 ||
                jobProjectionSourcesForRoute(
                  activeViewRef.current,
                  activeSubpageRef.current,
                ).includes("terminalSessions")
              ) {
                void jobs.loadTerminalSessions();
              }
            }
          }
        } catch {
          if (!disposed && socket === connection) connection.close();
        }
      });
      socket.addEventListener("close", () => {
        if (disposed || socket !== connection) {
          return;
        }
        setWsState("reconnecting");
        if (documentIsHidden()) {
          hiddenOperatorProfileRefreshPendingRef.current = true;
        } else {
          void access.loadCurrentOperatorProfile();
        }
        const delay = Math.min(1_000 * 2 ** reconnectAttempt, 15_000);
        reconnectAttempt += 1;
        reconnectTimer = window.setTimeout(connect, delay);
      });
      socket.addEventListener("error", () => {
        if (!disposed && socket === connection) {
          setWsState("reconnecting");
        }
      });
      socket.addEventListener("message", (message) => {
        if (disposed || socket !== connection) {
          return;
        }
        const event = parseWsEvent(message.data);
        if (!event) {
          return;
        }
        const currentView = activeViewRef.current;
        if (
          event.type === "terminal_output_recorded" &&
          event.terminal_seq === null &&
          (terminalViewersRef.current > 0 ||
            jobProjectionSourcesForRoute(
              currentView,
              activeSubpageRef.current,
            ).includes("terminalSessions"))
        ) {
          if (documentIsHidden()) {
            hiddenTerminalRefreshPendingRef.current = true;
          } else {
            void jobs.refreshTerminalSessionAfterEvent(event);
          }
        }
        if (event.type === "fleet_snapshot") {
          fleet.replaceFleetSnapshot(event.summary, event.agents);
          return;
        }
        if (event.type === "fleet_telemetry_invalidated") {
          if (documentIsHidden()) {
            hiddenFleetRefreshPendingRef.current = true;
          } else {
            void fleet.loadFleetTelemetry(true);
          }
          scheduleNetworkEvidenceReload();
        } else if (event.type === "fleet_state_invalidated") {
          // Suspension and deletion responses update the initiating view
          // immediately. They also change dependent alert/job state, so this
          // typed event owns one coalesced authoritative full reconciliation
          // for every browser, without separate tag-order, runtime-apply, or
          // patch-generator reads or an independent overview refresh.
          scheduleFleetReload();
        } else if (
          event.type === "agent_updated" ||
          event.type === "job_rejected"
        ) {
          scheduleFleetReload();
        }
        if (event.type === "job_rejected") {
          jobs.reconcileJobStatusEvent(
            event.job_id,
            event.status,
          );
          if (documentIsHidden()) {
            if (
              routeOwnsLiveJobHistory(
                currentView,
                activeSubpageRef.current,
              )
            ) {
              hiddenJobHistoryEventsRef.current.set(
                event.job_id,
                { refreshRenderedEffects: false, status: event.status },
              );
            }
          } else if (
            routeOwnsLiveJobHistory(
              currentView,
              activeSubpageRef.current,
            )
          ) {
            void jobs.refreshJobHistoryAfterEvent(
              event.job_id,
              event.status,
            );
          }
          if (currentView === "Audit") {
            if (documentIsHidden()) {
              hiddenAuditRefreshPendingRef.current = true;
            } else {
              void audit.loadAuditLogs();
            }
          }
        }
        if (event.type === "job_details_invalidated") {
          if (documentIsHidden()) {
            if (currentView === "Jobs") {
              for (const jobId of event.job_ids) {
                hiddenJobDetailIdsRef.current.add(jobId);
              }
            }
          } else if (currentView === "Jobs") {
            jobDetailsInvalidationGenerationRef.current += 1;
            setJobDetailsInvalidation({
              generation: jobDetailsInvalidationGenerationRef.current,
              job_ids: event.job_ids,
            });
          }
        }
        if (event.type === "job_finished") {
          scheduleFleetReload();
          const eventVisible = !documentIsHidden();
          const loadedJob = jobs.reconcileJobStatusEvent(
            event.job_id,
            event.status,
          );
          const refreshHistory =
            eventVisible &&
            (routeOwnsLiveJobHistory(
              currentView,
              activeSubpageRef.current,
            ) ||
              (!loadedJob &&
                viewNeedsFinishedJobClassification(
                  currentView,
                  activeSubpageRef.current,
                )));
          if (
            !eventVisible &&
            (routeOwnsLiveJobHistory(
              currentView,
              activeSubpageRef.current,
            ) ||
              viewNeedsFinishedJobClassification(
                currentView,
                activeSubpageRef.current,
              ))
          ) {
            hiddenJobHistoryEventsRef.current.set(event.job_id, {
              refreshRenderedEffects: true,
              status: event.status,
            });
          }
          const refreshedJob = refreshHistory
            ? jobs.refreshJobHistoryAfterEvent(event.job_id, event.status)
            : Promise.resolve(loadedJob);
          void refreshedJob.then((job) => {
            if (!job) {
              return;
            }
            if (!eventVisible) {
              return;
            }
            if (documentIsHidden()) {
              hiddenResolvedJobEffectsRef.current.set(job.id, job);
              return;
            }
            refreshRenderedJobEffects(job);
          });
          if (currentView === "Audit") {
            if (documentIsHidden()) {
              hiddenAuditRefreshPendingRef.current = true;
            } else {
              void audit.loadAuditLogs();
            }
          }
        }
        if (event.type === "backup_artifact_recorded") {
          const currentSubpage = activeSubpageRef.current;
          const artifactSources = backupArtifactProjectionSourcesForRoute(
            currentView,
            currentSubpage,
          );
          if (artifactSources.length > 0) {
            if (documentIsHidden()) {
              hiddenBackupRefreshPendingRef.current = true;
            } else {
              refreshBackupArtifactProjectionsForRoute(
                currentView,
                currentSubpage,
              );
            }
          }
          if (currentView === "Audit") {
            if (documentIsHidden()) {
              hiddenAuditRefreshPendingRef.current = true;
            } else {
              void audit.loadAuditLogs();
            }
          }
        }
      });
    };
    connect();
    const unsubscribeCredentials = subscribeSessionCredentials(apiToken, () => {
      const previous = socket;
      socket = null;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      previous?.close();
      connect();
    });
    return () => {
      disposed = true;
      unsubscribeCredentials();
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (socket?.readyState === WebSocket.OPEN || socket?.readyState === WebSocket.CONNECTING) {
        socket.close();
      }
    };
  }, [
    apiToken,
    access.loadCurrentOperatorProfile,
    audit.loadAuditLogs,
    fleet.replaceFleetSnapshot,
    fleet.loadFleetTelemetry,
    jobs.reconcileJobStatusEvent,
    jobs.refreshJobHistoryAfterEvent,
    jobs.refreshTerminalSessionAfterEvent,
    jobs.loadTerminalSessions,
    refreshRenderedJobEffects,
    refreshBackupArtifactProjectionsForRoute,
    scheduleFleetReload,
    scheduleNetworkEvidenceReload,
  ]);

  const handleAuth = useCallback(
    async (auth: AuthResponse, expectedBoundary?: string) => {
      const session = await installAuthSession(auth, expectedBoundary);
      adoptSession(session);
    },
    [adoptSession],
  );

  const clearSession = useCallback(() => {
    if (apiToken) {
      signingOutRef.current = true;
      void logoutAuthSession(apiToken)
        .catch(() => {
          if (!getCurrentAuthSession()) {
            setLogoutWarning(
              "You are signed out here, but the control plane did not confirm it. The session may stay valid until it expires. Once the connection is back, an admin can end it under Settings, Team.",
            );
          }
        })
        .finally(() => {
          signingOutRef.current = false;
        });
    }
  }, [apiToken]);

  return {
    accessError: activeAccessError,
    accessLoading: activeAccessLoading,
    agents: fleet.agents,
    apiError: fleet.apiError,
    apiToken,
    applyConfigurationSourceOverride:
      inventory.applyConfigurationSourceOverride,
    bulkMutateTags: inventory.bulkMutateTags,
    auditError: audit.auditError,
    auditLoading: audit.auditLoading,
    audits: audit.audits,
    auditsTruncated: audit.auditsTruncated,
    historyRetentionPolicies: audit.historyRetentionPolicies,
    authRequired,
    authRefreshError,
    backupHistoryRevision: backups.backupHistoryRevision,
    refreshBackupHistory: backups.refreshBackupHistory,
    backupPolicies: backups.backupPolicies,
    backupPoliciesEvidenceAvailable: backups.backupPoliciesEvidenceAvailable,
    backups: backups.backups,
    migrationLinks: backups.migrationLinks,
    migrationLinksKnown: backups.migrationLinksKnown,
    restorePlans: backups.restorePlans,
    restorePlansKnown: backups.restorePlansKnown,
    backupsError: activeBackupsError,
    backupSourcesError: backups.backupSourcesError,
    clearSession,
    clearTunnelPlanEvidence: topology.clearTunnelPlanEvidence,
    clientKeyRevocations: access.clientKeyRevocations,
    clearOperatorTotps: access.clearOperatorTotps,
    cloneConfigurationPreset: inventory.cloneConfigurationPreset,
    configurationPresets: inventory.configurationPresets,
    configurationPresetsError: inventory.configurationPresetsError,
    configurationPresetsLoadedAt: inventory.configurationPresetsLoadedAt,
    configurationPresetsLoading: inventory.configurationPresetsLoading,
    configurationSourcesEvidenceAvailable:
      inventory.configurationSourcesEvidenceAvailable,
    configurationSourcesError: inventory.configurationSourcesError,
    configurationSourcesLoadedAt: inventory.configurationSourcesLoadedAt,
    configurationSourcesLoading: inventory.configurationSourcesLoading,
    configurationSources: inventory.configurationSources,
    confirmTotp: access.confirmTotp,
    documentVisible,
    createOperator: access.createOperator,
    updateAgentAlias: fleet.updateAgentAlias,
    upsertAgentIdentity: access.upsertAgentIdentity,
    createBackupPolicy: backups.createBackupPolicy,
    updateBackupPolicy: backups.updateBackupPolicy,
    createFileTransferHandoff: jobs.createFileTransferHandoff,
    createMigrationLink: backups.createMigrationLink,
    createMigrationRun: backups.createMigrationRun,
    createRestorePlan: backups.createRestorePlan,
    downloadBackupArtifact: backups.downloadBackupArtifact,
    handoffBackupArtifact: backups.handoffBackupArtifact,
    pruneBackupPolicies: backups.pruneBackupPolicies,
    uploadBackupArtifact: backups.uploadBackupArtifact,
    uploadBackupArtifactChunked: backups.uploadBackupArtifactChunked,
    createJob: jobs.createJob,
    approveJobApproval: jobs.approveJobApproval,
    rejectJobApproval: jobs.rejectJobApproval,
    retryAuthRefresh: refreshStoredAuth,
    createArtifactCleanupJob: jobs.createArtifactCleanupJob,
    createAgentUpdateRelease: jobs.createAgentUpdateRelease,
    createConfigurationPreset: inventory.createConfigurationPreset,
    createSchedule: schedules.createSchedule,
    previewEventScheduleTemplate: schedules.previewEventScheduleTemplate,
    updateSchedule: schedules.updateSchedule,
    bulkUpdateScheduleTargets: schedules.bulkUpdateScheduleTargets,
    enableSchedule: schedules.enableSchedule,
    disableSchedule: schedules.disableSchedule,
    deferSchedule: schedules.deferSchedule,
    applyScheduleNow: schedules.applyScheduleNow,
    deleteSchedule: schedules.deleteSchedule,
    createTag: inventory.createTag,
    updateTagOrder: inventory.updateTagOrder,
    allocateTunnelEndpoints: topology.allocateTunnelEndpoints,
    createTunnelPlan: topology.createTunnelPlan,
    previewTunnelPlan: topology.previewTunnelPlan,
    createNetworkAdapterDefinition: topology.createNetworkAdapterDefinition,
    createPortForwardRule: portForwarding.createPortForwardRule,
    updatePortForwardRule: portForwarding.updatePortForwardRule,
    mutatePortForwardRule: portForwarding.mutatePortForwardRule,
    bulkMutatePortForwardRules: portForwarding.bulkMutatePortForwardRules,
    resolvePortForwardHostname: portForwarding.resolvePortForwardHostname,
    deleteTunnelPlan: topology.deleteTunnelPlan,
    deleteNetworkAdapterDefinition: topology.deleteNetworkAdapterDefinition,
    exportTunnelPlan: topology.exportTunnelPlan,
    refreshTunnelPlanOspfStatus: topology.refreshTunnelPlanOspfStatus,
    rotateTunnelPlanCredentials: topology.rotateTunnelPlanCredentials,
    disableTotp: access.disableTotp,
    handleAuth,
    initialHomeMonitoringCards: homeSnapshotOwnsVisit
      ? homeSnapshotSettledKey === homeVisitKey
        ? homeMonitoringCards
        : null
      : undefined,
    refreshInitialHomeCards:
      homeSnapshotOwnsVisit && homeSnapshotPausedKey === homeVisitKey,
    initialHomeSnapshotPending:
      homeSnapshotOwnsVisit && homeSnapshotPendingKey === homeVisitKey,
    jobs: jobs.jobs,
    commandTemplates: jobs.commandTemplates,
    commandTemplatesTruncated: jobs.commandTemplatesTruncated,
    deleteCommandTemplate: jobs.deleteCommandTemplate,
    agentUpdateReleases: jobs.agentUpdateReleases,
    agentUpdateReleasesKnown: jobs.agentUpdateReleasesKnown,
    /** For parts of a page that load more than the route itself. */
    jobSourcesError: jobs.jobSourcesError,
    jobSourcesLoading: jobs.jobSourcesLoading,
    jobsError: activeJobsError,
    jobsEvidenceAvailable: jobs.jobsEvidenceAvailable,
    jobsLoading: activeJobsLoading,
    keyLifecycleReport: access.keyLifecycleReport,
    /** Also on pages that do not show the keys themselves. */
    keyLifecycleReportLoading: access.accessSourcesLoading([
      "keyLifecycleReport",
    ]),
    serverJobs: jobs.serverJobs,
    serverJobsError: jobs.serverJobsError,
    fileTransfers: jobs.fileTransfers,
    fileTransfersTruncated: jobs.fileTransfersTruncated,
    fileTransferSources: jobs.fileTransferSources,
    terminalSessions: jobs.terminalSessions,
    terminalSessionsTruncated: jobs.terminalSessionsTruncated,
    gatewaySessions: access.gatewaySessions,
    deleteAgents: fleet.deleteAgents,
    mutateAgentSuspensions: fleet.mutateAgentSuspensions,
    fleetAlertsEvidenceAvailable: fleet.fleetAlertsEvidenceAvailable,
    fleetAlerts: fleet.fleetAlerts,
    fleetAlertsTruncated: fleet.fleetAlertsTruncated,
    fleetAlertHistory: fleet.fleetAlertHistory,
    fleetAlertHistoryTruncated: fleet.fleetAlertHistoryTruncated,
    fleetAlertHistoryEvidenceAvailable:
      fleet.fleetAlertHistoryEvidenceAvailable,
    fleetAlertEventReviewItems: fleet.fleetAlertEventReviewItems,
    fleetAlertEventReviewHasMore: fleet.fleetAlertEventReviewHasMore,
    fleetAlertEventReviewLoading: fleet.fleetAlertEventReviewLoading,
    fleetAlertEventReviewError: fleet.fleetAlertEventReviewError,
    fleetAlertEventReviewLimitNotice: fleet.fleetAlertEventReviewLimitNotice,
    fleetAlertEventReviewVerified: fleet.fleetAlertEventReviewVerified,
    fleetAlertEventSearchHasMore: fleet.fleetAlertEventSearchHasMore,
    fleetAlertEventSearchQuery: fleet.fleetAlertEventSearchQuery,
    fleetAlertEventSearchScannedCount: fleet.fleetAlertEventSearchScannedCount,
    fleetAlertEventSearchItems: fleet.fleetAlertEventSearchItems,
    activateFleetAlertEventReview: fleet.activateFleetAlertEventReview,
    deactivateFleetAlertEventReview: fleet.deactivateFleetAlertEventReview,
    loadOlderFleetAlertEvents: fleet.loadOlderFleetAlertEvents,
    searchOlderFleetAlertEvents: fleet.searchOlderFleetAlertEvents,
    syncFleetAlertEvents: fleet.syncFleetAlertEvents,
    fleetListReads: fleet.fleetListReads,
    fleetAlertPolicies: fleet.fleetAlertPolicies,
    vpsRuleEvidenceAvailable: fleet.vpsRuleEvidenceAvailable,
    fleetCoreEvidenceAvailable: fleet.fleetCoreEvidenceAvailable,
    registeredUpdatesRequired: fleet.registeredUpdatesRequired ??
      system.suiteConfig?.effective_require_registered_agent_updates,
    fleetMetricsKnown: fleet.fleetMetricsKnown,
    vpsRuleValues: fleet.vpsRuleValues,
    trafficAccounting: fleet.trafficAccounting,
    fleetAlertNotificationChannels: fleet.fleetAlertNotificationChannels,
    fleetAlertNotifications: fleet.fleetAlertNotifications,
    fleetAlertNotificationsTruncated: fleet.fleetAlertNotificationsTruncated,
    webhookRules: fleet.webhookRules,
    webhookRuleDeliveries: fleet.webhookRuleDeliveries,
    webhookRuleDeliveriesTruncated: fleet.webhookRuleDeliveriesTruncated,
    jobDetailsInvalidation,
    loadAuditLogs: audit.loadAuditLogs,
    loadAuditEvent: audit.loadAuditEvent,
    loadHistoryExport: audit.loadHistoryExport,
    loadRetentionPolicies: audit.loadRetentionPolicies,
    queryAuditLogs: audit.queryAuditLogs,
    loadBackupPolicies: backups.loadBackupPolicies,
    loadRestorePlans: backups.loadRestorePlans,
    loadMigrationLinks: backups.loadMigrationLinks,
    loadAccount: access.loadAccount,
    loadServerKeyReport: access.loadServerKeyReport,
    loadServerKeys: access.loadServerKeys,
    loadTeam: access.loadTeam,
    downloadFileTransferSource: jobs.downloadFileTransferSource,
    downloadFileDownloadBundle: jobs.downloadFileDownloadBundle,
    downloadJobOutputChunk: jobs.downloadJobOutputChunk,
    downloadJobOutputStream: jobs.downloadJobOutputStream,
    downloadFileDownloadForClient: jobs.downloadFileDownloadForClient,
    downloadJobOutputArchive: jobs.downloadJobOutputArchive,
    downloadJobArchive: jobs.downloadJobArchive,
    downloadJobTargetStatuses: jobs.downloadJobTargetStatuses,
    saveFileTransferHandoff: jobs.saveFileTransferHandoff,
    loadJob: jobs.loadJob,
    loadJobRequest: jobs.loadJobRequest,
    loadJobApprovalRequest: jobs.loadJobApprovalRequest,
    loadJobRollout: jobs.loadJobRollout,
    loadJobOutputs: jobs.loadJobOutputs,
    loadJobOutputComparison: jobs.loadJobOutputComparison,
    loadExactJobTargetStatuses: jobs.loadExactJobTargetStatuses,
    loadCommandTemplates: jobs.loadCommandTemplates,
    loadFileTransfers: jobs.loadFileTransfers,
    loadFileTransferSources: jobs.loadFileTransferSources,
    loadServerJobs: jobs.loadServerJobs,
    loadTerminalSessions: jobs.loadTerminalSessions,
    loadAgentUpdateReleases: jobs.loadAgentUpdateReleases,
    loadJobTargets: jobs.loadJobTargets,
    loadHostProcessInventory: jobs.loadHostProcessInventory,
    loadHostPackageUpdatePlan: jobs.loadHostPackageUpdatePlan,
    loadHostPackageUpdatePlans: jobs.loadHostPackageUpdatePlans,
    loadHostServiceInventory: jobs.loadHostServiceInventory,
    loadHostStorageInventory: jobs.loadHostStorageInventory,
    updateJobRollout: jobs.updateJobRollout,
    bulkUpdateFleetAlertStates: fleet.bulkUpdateFleetAlertStates,
    resolveFleetAlert: fleet.resolveFleetAlert,
    dryRunFleetAlertPolicy: fleet.dryRunFleetAlertPolicy,
    upsertFleetAlertNotificationChannel:
      fleet.upsertFleetAlertNotificationChannel,
    bulkMutateFleetAlertNotificationChannels:
      fleet.bulkMutateFleetAlertNotificationChannels,
    dispatchFleetAlertNotifications: fleet.dispatchFleetAlertNotifications,
    processFleetAlertNotifications: fleet.processFleetAlertNotifications,
    upsertWebhookRule: fleet.upsertWebhookRule,
    bulkMutateWebhookRules: fleet.bulkMutateWebhookRules,
    dryRunWebhookRule: fleet.dryRunWebhookRule,
    dispatchWebhookRules: fleet.dispatchWebhookRules,
    processWebhookRuleDeliveries: fleet.processWebhookRuleDeliveries,
    rotateWebhookDeliveryHistory: fleet.rotateWebhookDeliveryHistory,
    uploadFileTransferSource: jobs.uploadFileTransferSource,
    cancelServerJob: jobs.cancelServerJob,
    cancelJob: jobs.cancelJob,
    previewArtifactCleanup: jobs.previewArtifactCleanup,
    loadTagOrder: inventory.loadTagOrder,
    deleteConfigurationPreset: inventory.deleteConfigurationPreset,
    loadConfigurationInventory: inventory.loadConfigurationInventory,
    loadConfigurationPresets: inventory.loadConfigurationPresets,
    loadConfigurationSources: inventory.loadConfigurationSources,
    loadServerConfigurationSources: inventory.loadServerConfigurationSources,
    loadRuntimeConfigApplyStates: inventory.loadRuntimeConfigApplyStates,
    loadRuntimeConfigPatchGenerators:
      inventory.loadRuntimeConfigPatchGenerators,
    loadFleet: fleet.loadFleet,
    loadSchedules: schedules.loadSchedules,
    queryNetworkObservations: topology.queryNetworkObservations,
    queryNetworkTrends: topology.queryNetworkTrends,
    loadNetworkAdapterDefinitions: topology.loadNetworkAdapterDefinitions,
    loadTopologyGraph: topology.loadTopologyGraph,
    loadTunnelNetwork: topology.loadTunnelNetwork,
    refreshTunnelResults: topology.refreshTunnelResults,
    loadTunnelPlans: topology.loadTunnelPlans,
    loadPortForwardRules: portForwarding.loadPortForwardRules,
    setTunnelPlanEnabled: topology.setTunnelPlanEnabled,
    updateTunnelConnectionAssessment: topology.updateTunnelConnectionAssessment,
    updateNetworkAdapterDefinition: topology.updateNetworkAdapterDefinition,
    previewNetworkAdapterDefinition: topology.previewNetworkAdapterDefinition,
    updateNetworkAdapterDetails: topology.updateNetworkAdapterDetails,
    updateTunnelPlanOspfCost: topology.updateTunnelPlanOspfCost,
    updateTunnelPlan: topology.updateTunnelPlan,
    networkAdapterDefinitions: topology.networkAdapterDefinitions,
    ospfUpdatePlans: topology.ospfUpdatePlans,
    operator: access.operator,
    operatorAuthEvents: access.operatorAuthEvents,
    operators: access.operators,
    operatorSessions: access.operatorSessions,
    operatorSessionsError: access.accessSourcesError(["operatorSessions"]),
    operatorSignInsError: access.accessSourcesError(["operatorAuthEvents"]),
    gatewaySessionsError: access.accessSourcesError(["gatewaySessions"]),
    keyHistoryError: access.accessSourcesError(["clientKeyRevocations"]),
    preferencesSaving: access.preferencesSaving,
    deleteRuntimeConfigPatchGenerator:
      inventory.deleteRuntimeConfigPatchGenerator,
    deleteTag: inventory.deleteTag,
    loadRuntimeConfigClientWorkspace:
      inventory.loadRuntimeConfigClientWorkspace,
    previewRuntimeConfigOverride: inventory.previewRuntimeConfigOverride,
    applyRuntimeConfigOverride: inventory.applyRuntimeConfigOverride,
    previewRuntimeConfigBulkOverride:
      inventory.previewRuntimeConfigBulkOverride,
    applyRuntimeConfigBulkOverride: inventory.applyRuntimeConfigBulkOverride,
    retryRuntimeConfig: inventory.retryRuntimeConfig,
    previewConfigurationPreset: inventory.previewConfigurationPreset,
    previewConfigurationSourceOverride:
      inventory.previewConfigurationSourceOverride,
    renderRuntimeConfigPatchGenerator:
      inventory.renderRuntimeConfigPatchGenerator,
    resolveBulkPreview: inventory.resolveBulkPreview,
    resolveManyJobTargets: inventory.resolveManyJobTargets,
    resolveJobTargets: inventory.resolveJobTargets,
    revokeClientKey: access.revokeClientKey,
    revokeOperatorSessions: access.revokeOperatorSessions,
    resetOperatorPassword: access.resetOperatorPassword,
    pruneHistoryRetention: audit.pruneHistoryRetention,
    setupTotp: access.setupTotp,
    schedules: schedules.schedules,
    schedulesTruncated: schedules.schedulesTruncated,
    schedulesError: schedules.schedulesError,
    schedulesEvidenceAvailable: schedules.schedulesEvidenceAvailable,
    schedulesKnown: schedules.schedulesKnown,
    schedulesLoading: schedules.schedulesLoading,
    summary: fleet.summary,
    systemDashboard: system.systemDashboard,
    systemDashboardError: system.systemDashboardError,
    systemDashboardLoading: system.systemDashboardLoading,
    systemDashboardPointDensity: system.systemDashboardPointDensity,
    systemDashboardWindow: system.systemDashboardWindow,
    logoutWarning,
    setSystemDashboardPointDensity: system.setSystemDashboardPointDensity,
    setSystemDashboardWindow: system.setSystemDashboardWindow,
    setOperatorStatuses: access.setOperatorStatuses,
    loadSystemDashboard: system.loadSystemDashboard,
    suiteConfig: system.suiteConfig,
    suiteConfigError: system.suiteConfigError,
    suiteConfigLoading: system.suiteConfigLoading,
    loadSuiteConfig: system.loadSuiteConfig,
    validateSuiteConfig: system.validateSuiteConfig,
    updateSuiteConfig: system.updateSuiteConfig,
    telemetryNetworkRates: fleet.telemetryNetworkRates,
    telemetryTunnels: fleet.telemetryTunnels,
    telemetryUptimes: fleet.telemetryUptimes,
    tags: inventory.tags,
    namespaceNaturalSortEnabled: inventory.namespaceNaturalSortEnabled,
    tagInventoryEvidenceAvailable: inventory.tagInventoryEvidenceAvailable,
    tagOrderError: inventory.tagOrderError,
    runtimeConfigApplyEvidenceAvailable:
      inventory.runtimeConfigApplyEvidenceAvailable,
    runtimeConfigApplyError: inventory.runtimeConfigApplyError,
    runtimeConfigApplyStates: inventory.runtimeConfigApplyStates,
    runtimeConfigPatchGenerators: inventory.runtimeConfigPatchGenerators,
    runtimeConfigPatchGeneratorsError:
      inventory.runtimeConfigPatchGeneratorsError,
    runtimeConfigPatchGeneratorsKnown:
      inventory.runtimeConfigPatchGeneratorsKnown,
    telemetryRollups: fleet.telemetryRollups,
    topologyError: activeTopologyError,
    topologyGraph: topology.topologyGraph,
    topologyGraphQuery: topology.topologyGraphQuery,
    topologyLoadedAt: topology.topologyLoadedAt,
    topologyLoading: activeTopologyLoading,
    tunnelPlanCorruptions: topology.tunnelPlanCorruptions,
    tunnelPlans: topology.tunnelPlans,
    portForwardRules: portForwarding.portForwardRules,
    portForwardError: portForwarding.portForwardError,
    portForwardLoadedAt: portForwarding.portForwardLoadedAt,
    portForwardLoading: portForwarding.portForwardLoading,
    watchServerNetwork,
    watchTerminalSessions,
    updateConfigurationPreset: inventory.updateConfigurationPreset,
    updateOperator: access.updateOperator,
    upsertRuntimeConfigPatchGenerator:
      inventory.upsertRuntimeConfigPatchGenerator,
    upsertCommandTemplate: jobs.upsertCommandTemplate,
    upsertHistoryRetentionPolicy: audit.upsertHistoryRetentionPolicy,
    upsertFleetAlertPolicy: fleet.upsertFleetAlertPolicy,
    loadEffectiveVpsRules: fleet.loadEffectiveVpsRules,
    dryRunVpsRules: fleet.dryRunVpsRules,
    bulkUpsertVpsRules: fleet.bulkUpsertVpsRules,
    bulkUnsetVpsRules: fleet.bulkUnsetVpsRules,
    bulkMutateFleetAlertPolicies: fleet.bulkMutateFleetAlertPolicies,
    updateOperatorPreferences: access.updateOperatorPreferences,
    wsState,
  };
}
