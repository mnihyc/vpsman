import { useConsole } from "../../console/ConsoleContext";
import { useNavigation } from "../../console/navigation";
import { Empty } from "../../ui/display";
import { AlertDefinitions } from "./AlertDefinitions";
import { LogPart } from "./LogPart";
import { ManualPart } from "./ManualPart";
import { notificationRoute, readOnlySheet } from "./notificationRoute";
import { useMayReadWebhooks } from "./useMayReadWebhooks";
import { WebhooksPart } from "./WebhooksPart";

/** Who gets told: by themselves, by hand, and what became of it. */
export function NotificationsPage() {
  const { permissions } = useConsole();
  const { route } = useNavigation();
  const mayReadWebhooks = useMayReadWebhooks();
  const { part, sheet: asked } = notificationRoute(route.tab);
  const sheet = permissions.manageNotifications ? asked : readOnlySheet(asked);
  if (!permissions.readNotifications)
    return (
      <Empty title="Your account may not see notifications">
        That needs the permission “Alert rules and notifications”. Someone who
        manages the team can add it.
      </Empty>
    );
  if (part === "log") return <LogPart sheet={sheet} />;
  if (part === "manual")
    return (
      <AlertDefinitions source="notification channels">
        <ManualPart sheet={sheet} />
      </AlertDefinitions>
    );
  return mayReadWebhooks ? (
    <AlertDefinitions source="webhook rules">
      <WebhooksPart sheet={sheet} />
    </AlertDefinitions>
  ) : (
    <Empty title="Your account may not see webhooks">
      Their messages can contain job output, so this also needs the permission
      “Jobs, output and files”. Someone who manages the team can add it.
    </Empty>
  );
}
