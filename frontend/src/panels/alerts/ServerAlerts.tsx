import { useMemo, useState } from "react";
import { presentFleetAlert } from "../../alertPresentation";
import { useConsole } from "../../console/ConsoleContext";
import type { FleetAlertRecord } from "../../types";
import { Button } from "../../ui/controls";
import { LoadingRows, Notice } from "../../ui/display";
import { Section } from "../../ui/page";
import "../../ui/pages/alerts.css";
import { byImportance } from "./alertList";
import { AlertRows } from "./AlertRows";
import { AlertSheet } from "./AlertSheet";
import type { HistoryFilter } from "./historyPages";
import { useAlertHistory } from "./useAlertHistory";
import { useAlertCoverage } from "./useCurrentAlerts";
import { CurrentAlertFeed } from "./CurrentAlertFeed";

const PAST_AT_FIRST = 10;

/** The alerts of one server: what is wrong now, and what was before. */
export function ServerAlerts({ clientId }: { clientId: string }) {
  return (
    <CurrentAlertFeed clientId={clientId}>
      <ServerAlertList clientId={clientId} />
    </CurrentAlertFeed>
  );
}

function ServerAlertList({ clientId }: { clientId: string }) {
  const { dashboard } = useConsole();
  const { alerts: all, complete, pending } = useAlertCoverage();
  const filter = useMemo<HistoryFilter>(
    () => ({ category: "", clientId, range: "newest", severity: "" }),
    [clientId],
  );
  const history = useAlertHistory(filter);
  const [openId, setOpenId] = useState<string | null>(null);
  const [allPast, setAllPast] = useState(false);

  const current = useMemo(
    () =>
      all
        .filter((alert) => alert.client_id === clientId && isOpen(alert))
        .sort(byImportance),
    [all, clientId],
  );
  const past = useMemo(
    () => history.alerts.filter((alert) => !isOpen(alert)),
    [history.alerts],
  );
  const shown = allPast ? past : past.slice(0, PAST_AT_FIRST);
  const known = dashboard.fleetAlertsEvidenceAvailable;
  const problem =
    (!known && dashboard.apiError) || dashboard.fleetAlertEventReviewError;

  return (
    <>
      <Section
        title={
          current.length > 0
            ? `Open (${current.length}${complete ? "" : "+"})`
            : "Open"
        }
      >
        {problem && (
          <Notice
            action={
              <Button
                onClick={() => {
                  if (!known) void dashboard.loadFleet(true);
                  void dashboard.syncFleetAlertEvents();
                }}
                size="sm"
              >
                Try again
              </Button>
            }
            title="Some alerts could not be loaded"
            tone="bad"
          >
            {problem}
          </Notice>
        )}
        {current.length > 0 ? (
          <AlertRows alerts={current} onOpen={setOpenId} showServer={false} />
        ) : (!known || pending) && !problem ? (
          <LoadingRows label="Loading alerts" rows={2} />
        ) : (
          !problem && (
            <p className="muted">
              {complete
                ? "Nothing is wrong right now."
                : "No open alerts in the loaded results."}
            </p>
          )
        )}
      </Section>
      <Section title="Past">
        {history.error && (
          <Notice
            action={
              <Button onClick={history.retry} size="sm">
                Try again
              </Button>
            }
            title="Past alerts could not be loaded"
            tone="bad"
          >
            {history.error}
          </Notice>
        )}
        {past.length > 0 ? (
          <AlertRows alerts={shown} onOpen={setOpenId} showServer={false} />
        ) : history.firstLoad ? (
          <LoadingRows label="Loading past alerts" rows={3} />
        ) : (
          !history.error && (
            <p className="muted">
              {history.capped
                ? "No past alerts in this part of history."
                : "No past alerts."}
            </p>
          )
        )}
        {shown.length < past.length ? (
          <Button onClick={() => setAllPast(true)} size="sm" variant="link">
            Show {past.length - shown.length} more
          </Button>
        ) : (
          history.capped && (
            <Button
              busy={history.loading}
              onClick={() => {
                setAllPast(true);
                history.loadOlder();
              }}
              size="sm"
              variant="link"
            >
              Load older
            </Button>
          )
        )}
      </Section>
      <AlertSheet
        id={openId}
        known={history.alerts}
        onClose={() => setOpenId(null)}
      />
    </>
  );
}

/** An alert that cannot be read stays visible here, so nothing gets lost. */
function isOpen(alert: FleetAlertRecord): boolean {
  const facts = presentFleetAlert(alert);
  return facts.malformed || facts.current;
}
