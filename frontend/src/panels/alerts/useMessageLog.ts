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
  messagesInView,
  storedStates,
  webhookMessage,
  type Message,
  type MessageView,
} from "./messages";
import { useMayReadWebhooks } from "./useMayReadWebhooks";

// Match the live fleet projection. Each delivery source and status has an
// independent offset so a quiet destination can still reach older results.
const PAGE = 200;
type Part = { source: Message["kind"]; status: string | null; offset: number };
type Results = {
  next: Part[];
  failed: Part[];
  extra: Message[];
  error: string | null;
};
const EMPTY: Results = { next: [], failed: [], extra: [], error: null };

export function useMessageLog(view: MessageView) {
  const { dashboard } = useConsole();
  const webhooks = useMayReadWebhooks();
  const {
    apiToken,
    fleetAlertNotifications,
    webhookRuleDeliveries,
    fleetAlertNotificationsTruncated,
    webhookRuleDeliveriesTruncated,
  } = dashboard;
  const withWebhooks = webhooks && webhookRuleDeliveriesTruncated;
  const withManual = fleetAlertNotificationsTruncated;
  const [result, setResult] = useState(EMPTY);
  const [loading, setLoading] = useState(false);
  const version = useRef(0);

  const request = useCallback(
    async (wanted: Part[], replace = false) => {
      const current = ++version.current;
      setLoading(true);
      const answers = await Promise.allSettled(
        wanted.map(async ({ source, status, offset }) => {
          const query = new URLSearchParams();
          if (status) query.set("status", status);
          query.set("limit", String(PAGE));
          if (offset) query.set("offset", String(offset));
          return source === "webhook"
            ? (
                await apiGet<WebhookRuleDeliveryRecord[]>(
                  "/api/v1/webhook-deliveries?" + query,
                  apiToken,
                )
              ).map(webhookMessage)
            : (
                await apiGet<FleetAlertNotificationDeliveryRecord[]>(
                  "/api/v1/fleet-alert-notifications?" + query,
                  apiToken,
                )
              ).map(manualMessage);
        }),
      );
      if (version.current !== current) return;
      setResult((previous) => {
        const extra = replace ? [] : [...previous.extra];
        const next = replace
          ? []
          : previous.next.filter((part) => !wanted.includes(part));
        const failed: Part[] = [];
        const errors = new Set<string>();
        answers.forEach((answer, i) => {
          const part = wanted[i];
          if (answer.status === "rejected") {
            failed.push(part);
            errors.add(alertErrorText(answer.reason));
            return;
          }
          extra.push(...answer.value);
          if (answer.value.length === PAGE)
            next.push({ ...part, offset: part.offset + PAGE });
        });
        return { extra, next, failed, error: [...errors].join(" ") || null };
      });
      setLoading(false);
    },
    [apiToken],
  );

  useEffect(() => {
    ++version.current;
    setLoading(false);
    const sources: Part["source"][] = [];
    if (withManual) sources.push("manual");
    if (withWebhooks) sources.push("webhook");
    if (view === "all") {
      setResult({
        ...EMPTY,
        next: sources.map((source) => ({ source, status: null, offset: PAGE })),
      });
    } else {
      setResult(EMPTY);
      if (sources.length)
        void request(
          sources.flatMap((source) =>
            storedStates(view).map((status) => ({ source, status, offset: 0 })),
          ),
          true,
        );
    }
    return () => {
      ++version.current;
    };
  }, [view, request, withManual, withWebhooks]);
  const messages = useMemo(() => {
    const recent = messageLog(
      webhooks ? webhookRuleDeliveries : [],
      fleetAlertNotifications,
    );
    // A concurrent arrival can shift offset boundaries. Keep one current
    // version of a message wherever its ID was seen.
    const byId = new Map<string, Message>();
    for (const row of [...result.extra, ...recent]) {
      if (webhooks || row.kind === "manual") byId.set(row.id, row);
    }
    return [...byId.values()].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
    );
  }, [webhooks, webhookRuleDeliveries, fleetAlertNotifications, result.extra]);
  return {
    messages,
    loading,
    error: result.error,
    shown: useMemo(() => messagesInView(messages, view), [messages, view]),
    capped: result.next.length > 0 || result.failed.length > 0,
    additions: result.extra.length,
    more: result.next.length > 0 && !result.failed.length,
    retry: () => void request(result.failed),
    next: () => void request(result.next),
  };
}
