import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiGet } from "../../api";
import { useConsole } from "../../console/ConsoleContext";
import type {
  FleetAlertNotificationDeliveryRecord,
  WebhookRuleDeliveryRecord,
} from "../../types";
import { alertErrorText } from "./alertErrors";
import {
  manualMessage,
  messageLog,
  webhookMessage,
  type Message,
} from "./messages";
import { useMayReadWebhooks } from "./useMayReadWebhooks";

export type DeliverySubject = {
  kind: "webhook" | "manual" | "alert" | "message";
  id: string;
};
const PAGE = 25; // Keep the first read of payload-bearing records small.
const SOURCES = {
  manual: "/api/v1/fleet-alert-notifications",
  webhook: "/api/v1/webhook-deliveries",
};

function queryFor(source: Message["kind"], subject: DeliverySubject | null) {
  if (!subject) return null;
  if (subject.kind === "message") {
    if (!subject.id.startsWith(source + ":")) return null;
    const id = subject.id.slice(source.length + 1);
    return /^[a-f0-9-]{36}$/i.test(id) ? { delivery_id: id } : null;
  }
  if (subject.kind === "alert") return { alert_id: subject.id };
  if (subject.kind !== source) return null;
  return source === "webhook"
    ? { rule_id: subject.id }
    : { channel_id: subject.id };
}

function belongs(message: Message, subject: DeliverySubject) {
  switch (subject.kind) {
    case "alert":
      return message.alertId === subject.id;
    case "message":
      return message.id === subject.id;
    default:
      return subject.kind === message.kind && message.via.id === subject.id;
  }
}

function useDeliverySource(
  source: Message["kind"],
  subject: DeliverySubject | null,
  status?: string,
) {
  const { dashboard, permissions } = useConsole();
  const hooks = useMayReadWebhooks();
  const allowed =
    permissions.readNotifications && (source === "manual" || hooks);
  const filter = allowed ? queryFor(source, subject) : null;
  const query = filter
    ? new URLSearchParams(
        Object.entries({ ...filter, ...(status ? { status } : {}) }),
      ).toString()
    : null;
  const key = query && [dashboard.apiToken?.epoch, source, query].join("/");
  const [page, setPage] = useState<{
    key: string;
    messages: Message[];
    more: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const token = dashboard.apiToken;
  const read = useCallback(
    async (previous: Message[] = []) => {
      if (!key || !token) return;
      const run = ++generation.current;
      const exact = query?.startsWith("delivery_id=");
      const path = `${SOURCES[source]}?${query}&limit=${exact ? 1 : PAGE + 1}&offset=${previous.length}`;
      setLoading(true);
      setError(null);
      try {
        const next =
          source === "webhook"
            ? (await apiGet<WebhookRuleDeliveryRecord[]>(path, token)).map(
                webhookMessage,
              )
            : (
                await apiGet<FleetAlertNotificationDeliveryRecord[]>(
                  path,
                  token,
                )
              ).map(manualMessage);
        if (generation.current !== run) return;
        setPage({
          key,
          messages: [...previous, ...next.slice(0, PAGE)],
          more: !exact && next.length > PAGE,
        });
      } catch (cause) {
        if (generation.current === run) setError(alertErrorText(cause));
      } finally {
        if (generation.current === run) setLoading(false);
      }
    },
    [key, token, source, query],
  );
  useEffect(() => {
    setPage(null);
    setError(null);
    setLoading(false);
    void read();
    return () => {
      ++generation.current;
    };
  }, [read]);
  const current = page?.key === key ? page : null;
  return {
    loading: !!key && loading,
    error: key ? error : null,
    messages: current?.messages ?? [],
    more: !!current?.more,
    next: () => {
      if (current?.more && !loading) void read(current.messages);
    },
    refresh: () => void read(),
  };
}

/** A destination or episode can have no hits in the most recent global
 * page. Filter at the source and page older results in that same scope. */
export function useDeliveryHistory(
  subject: DeliverySubject | null,
  failedOnly = false,
) {
  const { dashboard, permissions } = useConsole();
  const hooks = useMayReadWebhooks();
  const { webhookRuleDeliveries, fleetAlertNotifications } = dashboard;
  const recent = useMemo(
    () =>
      messageLog(
        hooks ? webhookRuleDeliveries : [],
        permissions.readNotifications ? fleetAlertNotifications : [],
      ),
    [
      hooks,
      permissions.readNotifications,
      webhookRuleDeliveries,
      fleetAlertNotifications,
    ],
  );
  const status = failedOnly ? "failed" : undefined;
  const sources = [
    useDeliverySource("webhook", subject, status),
    useDeliverySource("manual", subject, status),
    useDeliverySource(
      "webhook",
      failedOnly ? subject : null,
      "permanently_failed",
    ),
    useDeliverySource(
      "manual",
      failedOnly ? subject : null,
      "permanently_failed",
    ),
  ];
  const byId = new Map<string, Message>();
  if (subject) {
    for (const message of [
      ...recent,
      ...sources.flatMap((source) => source.messages),
    ]) {
      if (!belongs(message, subject)) continue;
      const old = byId.get(message.id);
      // A refreshed list must not regress a confirmed delivery.
      if (
        !old ||
        message.attempts > old.attempts ||
        (message.attempts === old.attempts &&
          !["delivered", "gave_up", "canceled"].includes(old.state))
      ) {
        byId.set(message.id, message);
      }
    }
  }
  return {
    messages: [...byId.values()].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
    ),
    loading: sources.some((source) => source.loading),
    error: [
      ...new Set(sources.map((source) => source.error).filter(Boolean)),
    ].join(" "),
    more: sources.some((source) => source.more),
    next: () => sources.forEach((source) => source.next()),
    refresh: () => sources.forEach((source) => source.refresh()),
    permitted: permissions.readNotifications,
    hooks,
  };
}
