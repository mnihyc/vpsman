import { Plus, Send } from "lucide-react";
import { useMemo } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import type { FleetAlertNotificationChannelRecord } from "../../types";
import { Button } from "../../ui/controls";
import { Empty, Status, Time } from "../../ui/display";
import { PageActions, PageSummary } from "../../ui/page";
import { timeWords } from "./checkWords";
import { DestinationEditor } from "./DestinationEditor";
import { DestinationSheet } from "./DestinationSheet";
import { destinationWords } from "./destinationWords";
import { messageLog, type Message } from "./messages";
import { LatestMessage, latestWords } from "./MessageState";
import { Nothing } from "./Nothing";
import {
  useOpenNotification,
  type NotificationPartProps,
} from "./notificationPart";
import { RowSwitch } from "./RowSwitch";
import { SendNowSheet } from "./SendNowSheet";
import { configurationGridActions } from "./useConfigurationActions";
import { useDestinationActions } from "./useDestinationActions";
import { addressHost } from "./webhookDraft";

const HIDDEN_AT_FIRST = { again: false, notes: false, updated: false };

/** Destinations that get alerts only when someone presses "Send now". */
export function ManualPart({ parts, sheet: asked }: NotificationPartProps) {
  const { dashboard } = useConsole();
  const { link, open } = useOpenNotification();
  const { name } = useServers();
  const actions = useDestinationActions();
  const { allowed, busy, setEnabled } = actions;
  const destinations = dashboard.fleetAlertNotificationChannels;
  const { fleetAlertNotifications } = dashboard;
  const latest = useMemo(() => {
    const byDestination = new Map<string, Message>();
    for (const message of messageLog([], fleetAlertNotifications)) {
      if (!byDestination.has(message.via.id)) {
        byDestination.set(message.via.id, message);
      }
    }
    return byDestination;
  }, [fleetAlertNotifications]);
  const add = () => open({ kind: "destination-new" });
  // Settings that cannot be read cannot be edited, whatever the address says.
  const broken = destinations.filter((destination) =>
    Boolean(destination.configuration_error),
  );
  const sheet =
    asked?.kind === "destination-edit" &&
    broken.some(({ id }) => id === asked.id)
      ? { id: asked.id, kind: "destination" as const }
      : asked;

  const columns = useMemo<
    ConsoleDataGridColumn<FleetAlertNotificationChannelRecord>[]
  >(
    () => [
      {
        cell: (destination) => destination.name,
        header: "Destination",
        id: "name",
        searchValue: (destination) =>
          [destination.name, destination.notes].filter(Boolean).join(" "),
        sortValue: (destination) => destination.name,
        width: "fit",
      },
      {
        cell: (destination) =>
          destination.configuration_error ? (
            <Status tone="bad">Broken</Status>
          ) : (
            <RowSwitch
              checked={destination.enabled}
              disabled={!allowed || busy}
              name={destination.name}
              onChange={(enabled) => setEnabled(enabled, [destination])}
            />
          ),
        header: "On",
        id: "enabled",
        mobileState: true,
        searchValue: (destination) =>
          destination.configuration_error
            ? "broken"
            : destination.enabled
              ? "on"
              : "off",
        sortValue: (destination) =>
          destination.configuration_error ? 0 : destination.enabled ? 1 : 2,
        tooltip: () => null,
        width: "fit",
      },
      {
        cell: (destination) =>
          destination.configuration_error ? (
            <span className="muted">
              The settings cannot be read, so nothing is sent
            </span>
          ) : (
            <span className={destination.enabled ? undefined : "muted"}>
              {destinationWords(destination, name)}
            </span>
          ),
        header: "Gets",
        id: "gets",
        minSize: 200,
        searchValue: (destination) =>
          `${destinationWords(destination, name)} ${destination.scope_value ?? ""}`,
        size: 420,
        width: "grow",
      },
      {
        cell: (destination) => addressHost(destination.target),
        header: "To",
        id: "target",
        searchValue: (destination) => destination.target,
        sortValue: (destination) => addressHost(destination.target),
        tooltip: (destination) => destination.target,
        width: "fit",
      },
      {
        cell: (destination) => (
          <LatestMessage message={latest.get(destination.id)} />
        ),
        header: "Last message",
        id: "latest",
        searchValue: (destination) => latestWords(latest.get(destination.id)),
        sortValue: (destination) => latest.get(destination.id)?.createdAt ?? "",
        tooltip: (destination) => latest.get(destination.id)?.error,
        width: "fit",
      },
      {
        cell: (destination) =>
          destination.cooldown_secs > 0
            ? timeWords(destination.cooldown_secs)
            : "every time",
        header: "Same alert again after",
        id: "again",
        sortValue: (destination) => destination.cooldown_secs,
        width: "fit",
      },
      {
        cell: (destination) => destination.notes || <Nothing />,
        header: "Notes",
        id: "notes",
        size: 200,
        sortValue: (destination) => destination.notes,
        width: "grow",
      },
      {
        cell: (destination) => <Time value={destination.updated_at} />,
        header: "Changed",
        id: "updated",
        sortValue: (destination) => destination.updated_at,
        tooltip: () => null,
        width: "fit",
      },
    ],
    [allowed, busy, latest, name, setEnabled],
  );
  // The settings of a broken one cannot be read, so it can only be deleted.
  const gridActions = configurationGridActions(actions).map((action) =>
    action.tone === "danger"
      ? action
      : {
          ...action,
          hidden: (chosen: readonly FleetAlertNotificationChannelRecord[]) =>
            Boolean(action.hidden?.([...chosen])) ||
            chosen.every(({ configuration_error }) => configuration_error),
        },
  );
  const loaded =
    destinations.length > 0 || dashboard.fleetAlertsEvidenceAvailable;

  return (
    <>
      <PageSummary>Sent only when you press Send now</PageSummary>
      <PageActions>
        {allowed && destinations.length > 0 && (
          <>
            <Button icon={Plus} onClick={add}>
              Add destination
            </Button>
            <Button
              icon={Send}
              onClick={() => open({ kind: "send" })}
              variant="primary"
            >
              Send now…
            </Button>
          </>
        )}
      </PageActions>
      {!sheet && actions.failure && (
        <div className="pageNotice alertNotices">{actions.failure}</div>
      )}
      <ConsoleDataGrid
        actions={gridActions}
        columns={columns}
        defaultColumnVisibility={HIDDEN_AT_FIRST}
        empty={
          <Empty
            actions={
              <>
                <Button onClick={() => open("webhooks")}>Open webhooks</Button>
                {allowed && (
                  <Button onClick={add} variant="primary">
                    Add destination
                  </Button>
                )}
              </>
            }
            title="No destinations yet"
          >
            A destination gets the current alerts when you press Send now. To be
            told by itself when something happens, use a webhook.
          </Empty>
        }
        fill
        getRowId={(destination) => destination.id}
        itemLabel="destinations"
        loading={!loaded && !dashboard.apiError}
        onOpenRow={(destination) =>
          open({ id: destination.id, kind: "destination" })
        }
        rowActions={[
          {
            hidden: ([destination]) =>
              !allowed || Boolean(destination.configuration_error),
            label: "Edit",
            onSelect: ([destination]) =>
              open({ id: destination.id, kind: "destination-edit" }),
          },
          ...gridActions,
        ]}
        rowHref={(destination) =>
          link({ id: destination.id, kind: "destination" })
        }
        rows={destinations}
        storageKey="vpsman.grid.alerts.destinations"
        title="Destinations"
        toolbarActions={parts}
      />
      <DestinationSheet
        actions={actions}
        id={sheet?.kind === "destination" ? sheet.id : null}
        onClose={() => open("manual")}
      />
      {sheet?.kind === "send" && (
        <SendNowSheet onClose={() => open("manual")} />
      )}
      {(sheet?.kind === "destination-new" ||
        sheet?.kind === "destination-edit") && (
        <DestinationEditor
          id={sheet.kind === "destination-edit" ? sheet.id : null}
          key={sheet.kind === "destination-edit" ? sheet.id : "new"}
          onClose={() =>
            open(
              sheet.kind === "destination-edit" &&
                destinations.some(({ id }) => id === sheet.id)
                ? { id: sheet.id, kind: "destination" }
                : "manual",
              { force: true },
            )
          }
          onSaved={(destination) =>
            open({ id: destination.id, kind: "destination" }, { force: true })
          }
        />
      )}
    </>
  );
}
