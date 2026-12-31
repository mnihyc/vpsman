import { useConsole } from "../../console/ConsoleContext";
import { useNavigation } from "../../console/navigation";
import { Segmented } from "../../ui/controls";
import { Empty } from "../../ui/display";
import { AlertDefinitions } from "./AlertDefinitions";
import { LogPart } from "./LogPart";
import { ManualPart } from "./ManualPart";
import { useOpenNotification } from "./notificationPart";
import {
  notificationRoute,
  readOnlySheet,
  type NotificationPart,
} from "./notificationRoute";
import { useMayReadWebhooks } from "./useMayReadWebhooks";
import { WebhooksPart } from "./WebhooksPart";

const PARTS: ReadonlyArray<{ label: string; value: NotificationPart }> = [
  { label: "Webhooks", value: "webhooks" },
  { label: "Manual sends", value: "manual" },
  { label: "Log", value: "log" },
];

/** Who gets told: by themselves, by hand, and what became of it. */
export function NotificationsPage() {
  const { permissions } = useConsole();
  const { route } = useNavigation();
  const { open } = useOpenNotification();
  const mayReadWebhooks = useMayReadWebhooks();
  const asked = notificationRoute(route.tab);
  const { part } = asked;
  const sheet = permissions.manageNotifications
    ? asked.sheet
    : readOnlySheet(asked.sheet);
  const parts = (
    <Segmented
      label="Part of notifications"
      onChange={open}
      options={PARTS}
      value={part}
    />
  );
  if (!permissions.readNotifications)
    return (
      <Empty title="Your account may not see notifications">
        That needs the permission “Alert rules and notifications”. Someone who
        manages the team can add it.
      </Empty>
    );
  if (part === "webhooks") {
    return mayReadWebhooks ? (
      <AlertDefinitions source="webhook rules" toolbar={parts}>
        <WebhooksPart parts={parts} sheet={sheet} />
      </AlertDefinitions>
    ) : (
      <>
        <div className="toolbar">{parts}</div>
        <Empty title="Your account may not see webhooks">
          Their messages can contain job output, so this also needs the
          permission “Jobs, output and files”. Someone who manages the team can
          add it.
        </Empty>
      </>
    );
  }
  if (part === "log") return <LogPart parts={parts} sheet={sheet} />;
  return (
    <AlertDefinitions source="notification channels" toolbar={parts}>
      <ManualPart parts={parts} sheet={sheet} />
    </AlertDefinitions>
  );
}
