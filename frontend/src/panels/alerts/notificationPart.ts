import type { ReactNode } from "react";
import { useCallback } from "react";
import { useNavigation } from "../../console/navigation";
import {
  notificationTab,
  type NotificationPart,
  type NotificationSheet,
} from "./notificationRoute";

export type NotificationPartProps = {
  /** Switches between webhooks, manual sends and the log. */
  parts: ReactNode;
  sheet: NotificationSheet | null;
};

/** Opens a part of the Notifications page, or a sheet on it. */
export function useOpenNotification() {
  const { go, href } = useNavigation();
  const open = useCallback(
    (
      target: NotificationPart | NotificationSheet,
      /** Leaves a form that has asked about unsaved work already. */
      options: { force?: boolean } = {},
    ) =>
      go("Observability", "webhooks", {
        ...options,
        tab: notificationTab(target),
      }),
    [go],
  );
  const link = useCallback(
    (target: NotificationPart | NotificationSheet) =>
      href("Observability", "webhooks", { tab: notificationTab(target) }),
    [href],
  );
  return { link, open };
}
