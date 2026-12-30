import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation } from "../../console/navigation";
import { pageForRoute } from "../../console/routes";
import { useJobTargets } from "../../hooks/useJobTargets";
import type { FleetAlertRecord } from "../../types";
import { Button } from "../../ui/controls";
import { Notice } from "../../ui/display";
import { alertErrorText } from "./alertErrors";
import { mergeAlerts, narrowFromTab } from "./alertList";
import { alertPage } from "./historyPages";
import {
  AlertCoverage,
  useSnapshotAlerts,
  useOneTimeAlertFeed,
} from "./useCurrentAlerts";

type Answer = {
  key: string;
  source: FleetAlertRecord[];
  rows: FleetAlertRecord[];
  error: string | null;
};

/** The snapshot only ranks the first 200. Finish reading conditions when
 * necessary. A server or rule cannot infer its open incidents from a partial
 * fleet event feed, so ask for the relevant current set in that case. */
export function CurrentAlertFeed({
  children,
  clientId,
}: {
  children: ReactNode;
  clientId?: string;
}) {
  useOneTimeAlertFeed();
  const { dashboard, scope } = useConsole();
  const { route } = useNavigation();
  const snapshot = useSnapshotAlerts();
  const {
    apiToken,
    documentVisible,
    fleetAlerts,
    fleetAlertsEvidenceAvailable,
    fleetAlertsTruncated,
    fleetAlertEventReviewVerified: verified,
    fleetAlertEventReviewHasMore: more,
  } = dashboard;
  // Detail and edit routes include the rule ID in their subpage key.
  const pageId = pageForRoute(route).id;
  const rules = pageId === "alerts.rules";
  const list = pageId === "alerts";
  const narrow = list ? narrowFromTab(route.tab) : null;
  const server =
    clientId ?? (narrow?.kind === "server" ? narrow.id : undefined);
  const targets = useJobTargets(
    server
      ? [server]
      : list && scope.active
        ? scope.agents.map((s) => s.id)
        : undefined,
  );
  const allCurrent = verified && more && (rules || !!narrow || !!targets.ids);
  const view = allCurrent
    ? "current"
    : fleetAlertsTruncated
      ? "conditions"
      : null;
  const needed =
    fleetAlertsEvidenceAvailable && !!view && (list || rules || !!clientId);
  const key = JSON.stringify([apiToken?.epoch, targets.key, view]);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!needed || !view || !documentVisible || !apiToken) return;
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      const rows: FleetAlertRecord[] = [];
      let cursor: string | null = null;
      do {
        const page = await alertPage(
          apiToken,
          { view, client_ids: targets.ids },
          cursor,
          signal,
        );
        if (signal.aborted) return;
        rows.push(...page.items);
        cursor = page.next_cursor;
      } while (cursor);
      setAnswer({ key, source: fleetAlerts, rows, error: null });
    })().catch((error) => {
      if (!signal.aborted)
        setAnswer({
          key,
          source: fleetAlerts,
          rows: [],
          error: alertErrorText(error),
        });
    });
    return () => controller.abort();
  }, [
    needed,
    view,
    targets,
    apiToken,
    fleetAlerts,
    documentVisible,
    key,
    revision,
  ]);

  const result = needed && answer?.key === key ? answer : null;
  const ready = result?.source === fleetAlerts && !result?.error;
  const pending =
    (needed && result?.source !== fleetAlerts) ||
    (!verified && dashboard.fleetAlertEventReviewLoading);
  const issue = result?.error;
  const alerts = useMemo(() => {
    if (!result || issue) return snapshot;
    // Keep an open detail mounted through a refresh. Newer triage from a
    // mutation on this page is reflected in the snapshot immediately.
    if (!ready) return mergeAlerts(result.rows, snapshot);
    const selected = targets.ids && new Set(targets.ids);
    return mergeAlerts(
      snapshot.filter(
        (row) =>
          (!allCurrent && row.record_kind === "event") ||
          (selected && (!row.client_id || !selected.has(row.client_id))),
      ),
      result.rows,
    );
  }, [allCurrent, issue, ready, result, snapshot, targets]);
  const eventsPaged = more && !(ready && allCurrent);
  const complete =
    fleetAlertsEvidenceAvailable &&
    verified &&
    !eventsPaged &&
    (!fleetAlertsTruncated || ready);

  function retry() {
    if (!fleetAlertsEvidenceAvailable) void dashboard.loadFleet(true);
    if (!verified) void dashboard.syncFleetAlertEvents();
    if (issue) {
      setAnswer(null);
      setRevision((n) => n + 1);
    }
  }

  return (
    <AlertCoverage.Provider
      value={{ alerts, complete, eventsPaged, pending, retry }}
    >
      {issue && (
        <div className="pageNotice">
          <Notice
            title="Some open alerts could not be checked"
            tone="warn"
            action={
              <Button size="sm" onClick={retry}>
                Try again
              </Button>
            }
          >
            {issue} Counts include only the alerts shown.
          </Notice>
        </div>
      )}
      {children}
    </AlertCoverage.Provider>
  );
}
