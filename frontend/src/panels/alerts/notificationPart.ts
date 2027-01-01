import { useCallback } from "react";
import { useNavigation } from "../../console/navigation";
import {
  notificationTab,
  type NotificationPart,
  type NotificationSheet,
} from "./notificationRoute";

export type NotificationPartProps = {
  sheet: NotificationSheet | null;
};

/** Opens the webhooks, the manual sends or the message log, or a sheet there. */
export function useOpenNotification() {
  const { go, href, leave } = useNavigation();
  const open = useCallback(
    (
      target: NotificationPart | NotificationSheet,
      /** In place of the form that made it. */
      options: { force?: boolean; replace?: boolean } = {},
    ) =>
      go("Observability", "webhooks", {
        ...options,
        tab: notificationTab(target),
      }),
    [go],
  );
  /** Closes a sheet, back to where it was opened, else to the one named. */
  const close = useCallback(
    (target: NotificationPart | NotificationSheet) =>
      leave("Observability", "webhooks", { tab: notificationTab(target) }),
    [leave],
  );
  const link = useCallback(
    (target: NotificationPart | NotificationSheet) =>
      href("Observability", "webhooks", { tab: notificationTab(target) }),
    [href],
  );
  return { close, link, open };
}
