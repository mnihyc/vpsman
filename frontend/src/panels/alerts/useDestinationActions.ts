import { useConsole } from "../../console/ConsoleContext";
import type { FleetAlertNotificationChannelRecord } from "../../types";
import { cancelWords, messageLog } from "./messages";
import { useConfigurationActions } from "./useConfigurationActions";
import { useLatestCallback } from "./useLatestCallback";

/**
 * Turning destinations on or off and deleting them. Nothing leaves the console
 * by this alone, because "Send now" shows every message first. So it only asks
 * when something is lost.
 */
export function useDestinationActions() {
  const { dashboard,permissions } = useConsole();
  const canceled = (
    destinations: readonly FleetAlertNotificationChannelRecord[],
  ) =>
    cancelWords(
      messageLog([], dashboard.fleetAlertNotifications),
      destinations,
    );
  const actions = useConfigurationActions<FleetAlertNotificationChannelRecord>({
    canManage: permissions.manageNotifications,
    deleteDetail: (destinations) =>
      [
        canceled(destinations),
        "What was already sent stays in the message log. This cannot be undone.",
      ]
        .filter(Boolean)
        .join(" "),
    items: dashboard.fleetAlertNotificationChannels,
    mutate: dashboard.bulkMutateFleetAlertNotificationChannels,
    noun: "destination",
    switchDetail: (enabled, destinations) =>
      enabled ? null : canceled(destinations),
  });
  return {
    ...actions,
    /** Settings that cannot be read can only be deleted. */
    setEnabled: useLatestCallback(
      (
        enabled: boolean,
        chosen: readonly FleetAlertNotificationChannelRecord[],
      ) =>
        actions.setEnabled(
          enabled,
          chosen.filter((destination) => !destination.configuration_error),
        ),
    ),
  };
}

export type DestinationActions = ReturnType<typeof useDestinationActions>;
