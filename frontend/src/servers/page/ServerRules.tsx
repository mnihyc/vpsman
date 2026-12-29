import { useCallback, useMemo } from "react";
import { apiGet } from "../../api";
import { useConsole } from "../../console/ConsoleContext";
import { RouteLink, useNavigation } from "../../console/navigation";
import { usePageReads } from "../../monitoring/usePageReads";
import { ruleWatches } from "../../panels/alerts/ruleWords";
import type { FleetAlertPolicyRecord } from "../../types";
import { Button, followInApp } from "../../ui/controls";
import { LoadingRows, Notice } from "../../ui/display";
import { Section } from "../../ui/page";

/** Rules change rarely; somebody may add one while this is open. */
const REFRESH_MS = 60_000;

/** The alert rules whose choice of servers includes this one. */
export function ServerRules({ clientId }: { clientId: string }) {
  const { apiToken } = useConsole().dashboard;
  const { go, href } = useNavigation();
  const read = useCallback(
    (path: string) => apiGet<FleetAlertPolicyRecord[]>(path, apiToken),
    [apiToken],
  );
  const requests = useMemo(
    () =>
      new Map([
        [
          clientId,
          {
            path: `/api/v1/fleet-alert-policies?${new URLSearchParams({ client_id: clientId })}`,
            subject: clientId,
          },
        ],
      ]),
    [clientId],
  );
  const reads = usePageReads({
    parallel: 1,
    read,
    refreshMs: REFRESH_MS,
    requests,
  });
  const { error, view: rules } = reads.entry(clientId);
  return (
    <Section title="Rules that watch this server">
      {error && (
        <Notice
          action={
            <Button onClick={reads.refresh} size="sm">
              Try again
            </Button>
          }
          title="The rules could not be loaded"
          tone="bad"
        >
          {error}
        </Notice>
      )}
      {!rules ? (
        !error && <LoadingRows label="Loading rules" rows={2} />
      ) : rules.length === 0 ? (
        <p className="muted">
          No alert rule includes this server.{" "}
          <RouteLink subpage="alerts" view="Observability">
            Alert rules
          </RouteLink>
        </p>
      ) : (
        <div className="listRows">
          {rules.map((rule) => (
            <a
              className="listRow"
              href={href("Observability", "alerts", { item: rule.id })}
              key={rule.id}
              onClick={(event) =>
                followInApp(event, () =>
                  go("Observability", "alerts", { item: rule.id }),
                )
              }
            >
              <span className="listRowMain">
                <strong>{rule.name}</strong>
                <small>{ruleWatches(rule)}</small>
              </span>
              {!rule.enabled && <span className="listRowMeta">Off</span>}
            </a>
          ))}
        </div>
      )}
    </Section>
  );
}
