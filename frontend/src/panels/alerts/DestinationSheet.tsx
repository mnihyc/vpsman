import { Ellipsis } from "lucide-react";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import type { FleetAlertNotificationChannelRecord } from "../../types";
import { Button, IconButton, Menu, Switch } from "../../ui/controls";
import { CopyValue, Empty, Facts, LoadingRows, Notice } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { Disclosure } from "../../ui/page";
import { formatTime } from "../../utils";
import { timeWords } from "./checkWords";
import { destinationWords } from "./destinationWords";
import { MessageRows } from "./MessageRows";
import { messageLog } from "./messages";
import { useOpenNotification } from "./notificationPart";
import { SheetPart } from "./SheetPart";
import type { DestinationActions } from "./useDestinationActions";
import { WhatIsSent } from "./WhatIsSent";

const MESSAGES_SHOWN = 5;

/** One destination for manual sends. */
export function DestinationSheet({
  actions,
  id,
  onClose,
}: {
  actions: DestinationActions;
  /** Null keeps the sheet closed. */
  id: string | null;
  onClose: () => void;
}) {
  const { dashboard } = useConsole();
  const { open } = useOpenNotification();
  const destinations = dashboard.fleetAlertNotificationChannels;
  const destination =
    destinations.find((candidate) => candidate.id === id) ?? null;
  const broken = Boolean(destination?.configuration_error);
  const loaded =
    destinations.length > 0 ||
    dashboard.fleetAlertsEvidenceAvailable ||
    Boolean(dashboard.apiError);
  return (
    <Sheet
      actions={
        destination &&
        actions.allowed && (
          <Menu
            items={[
              {
                label: "Delete…",
                onSelect: () => actions.remove([destination], onClose),
                tone: "danger",
              },
            ]}
            label="More actions"
            trigger={<IconButton icon={Ellipsis} label="More actions" />}
          />
        )
      }
      footer={
        destination &&
        actions.allowed &&
        !broken && (
          <>
            <span data-align="start">
              <Switch
                checked={destination.enabled}
                disabled={actions.busy}
                label={destination.enabled ? "On" : "Off"}
                onChange={(enabled) =>
                  actions.setEnabled(enabled, [destination])
                }
              />
            </span>
            <Button
              onClick={() =>
                open({ id: destination.id, kind: "destination-edit" })
              }
              variant="primary"
            >
              Edit destination
            </Button>
          </>
        )
      }
      onClose={onClose}
      open={id !== null}
      size="lg"
      title={destination?.name ?? "Destination"}
    >
      {destination ? (
        <div className="alertDetail">
          {actions.failure}
          <DestinationDetail destination={destination} />
        </div>
      ) : loaded ? (
        <Empty
          actions={<Button onClick={onClose}>Show all destinations</Button>}
          title="This destination does not exist"
        >
          It may have been deleted. Its messages are still in the log.
        </Empty>
      ) : (
        <LoadingRows label="Loading the destination" rows={4} />
      )}
    </Sheet>
  );
}

function DestinationDetail({
  destination,
}: {
  destination: FleetAlertNotificationChannelRecord;
}) {
  const { dashboard } = useConsole();
  const { name } = useServers();
  const messages = messageLog(
    [],
    dashboard.fleetAlertNotifications.filter(
      (delivery) => delivery.channel_id === destination.id,
    ),
  ).slice(0, MESSAGES_SHOWN);
  return (
    <div className="alertDetail">
      {destination.configuration_error && (
        <Notice title="These settings cannot be read" tone="bad">
          {destination.configuration_error}. Nothing is sent here. Delete this
          destination and add it again.
        </Notice>
      )}
      <Facts
        items={[
          !destination.configuration_error && {
            label: "Gets",
            value: destinationWords(destination, name),
          },
          {
            label: "To",
            value: <CopyValue label="address" value={destination.target} />,
          },
          {
            label: "Same alert again",
            value:
              destination.cooldown_secs > 0
                ? `after ${timeWords(destination.cooldown_secs)} at the earliest`
                : "every time you send",
          },
          Boolean(destination.notes) && {
            label: "Notes",
            value: destination.notes,
          },
        ]}
      />
      <SheetPart title="Latest messages">
        {messages.length > 0 ? (
          <MessageRows messages={messages} />
        ) : (
          <p className="muted">
            {dashboard.fleetAlertNotificationsTruncated
              ? "None in the newest part of the log."
              : "Nothing was sent yet."}
          </p>
        )}
      </SheetPart>
      <WhatIsSent />
      <Disclosure label="Technical details">
        <Facts
          items={[
            {
              label: "Destination ID",
              value: <CopyValue label="destination ID" value={destination.id} />,
            },
            { label: "Created", value: formatTime(destination.created_at) },
            { label: "Changed", value: formatTime(destination.updated_at) },
          ]}
        />
      </Disclosure>
    </div>
  );
}
