import { Pencil, Plus, Send } from "lucide-react";
import { useMemo } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { useTableMemory } from "../../listMemory";
import type { WebhookRuleRecord } from "../../types";
import { Button } from "../../ui/controls";
import { Empty, Time } from "../../ui/display";
import { PageActions, PageSummary } from "../../ui/page";
import { latestByWebhook } from "./messages";
import { LatestMessage, latestWords } from "./MessageState";
import { Nothing } from "./Nothing";
import {
  useOpenNotification,
  type NotificationPartProps,
} from "./notificationPart";
import { RowSwitch } from "./RowSwitch";
import { configurationGridActions } from "./useConfigurationActions";
import { useWebhookActions } from "./useWebhookActions";
import { useWebhookNames } from "./useWebhookNames";
import { addressHost } from "./webhookDraft";
import { WebhookEditor } from "./WebhookEditor";
import { readWebhookFilter } from "./webhookFilter";
import { WebhookSheet } from "./WebhookSheet";
import { WebhookTestSheet } from "./WebhookTestSheet";
import { webhookWords } from "./webhookWords";

/** Messages that go out by themselves when something happens. */
export function WebhooksPart({ sheet }: NotificationPartProps) {
  const { dashboard } = useConsole();
  const { close, link, open } = useOpenNotification();
  const names = useWebhookNames();
  const table = useTableMemory("webhooks");
  const actions = useWebhookActions();
  const { allowed, busy, setEnabled } = actions;
  const { webhookRuleDeliveries, webhookRules: webhooks } = dashboard;
  const latest = useMemo(
    () => latestByWebhook(webhookRuleDeliveries),
    [webhookRuleDeliveries],
  );
  const on = webhooks.filter((webhook) => webhook.enabled).length;
  const add = () => open({ id: null, kind: "webhook-new" });
  /** To the webhook itself, or to the list when it is new or gone. */
  const back = (id: string | null) => {
    const webhook = webhooks.find((candidate) => candidate.id === id);
    close(webhook ? { id: webhook.id, kind: "webhook" } : "webhooks");
  };

  const columns = useMemo<ConsoleDataGridColumn<WebhookRuleRecord>[]>(
    () => [
      {
        cell: (webhook) => webhook.name,
        header: "Webhook",
        id: "name",
        searchValue: (webhook) =>
          [webhook.name, webhook.notes].filter(Boolean).join(" "),
        sortValue: (webhook) => webhook.name,
        width: "fit",
      },
      {
        cell: (webhook) => (
          <RowSwitch
            checked={webhook.enabled}
            disabled={!allowed || busy}
            name={webhook.name}
            onChange={(enabled) => setEnabled(enabled, [webhook])}
          />
        ),
        header: "On",
        id: "enabled",
        mobileState: true,
        searchValue: (webhook) => (webhook.enabled ? "on" : "off"),
        sortValue: (webhook) => (webhook.enabled ? 0 : 1),
        tooltip: () => null,
        width: "fit",
      },
      {
        cell: (webhook) => {
          const words = webhookWords(
            readWebhookFilter(webhook.expression),
            names,
          );
          return (
            <span className={webhook.enabled ? undefined : "muted"}>
              {words ?? <code>{webhook.expression}</code>}
            </span>
          );
        },
        header: "Sends when",
        id: "when",
        minSize: 140,
        searchValue: (webhook) =>
          `${webhookWords(readWebhookFilter(webhook.expression), names) ?? ""} ${webhook.expression}`,
        size: 420,
        width: "grow",
      },
      {
        cell: (webhook) => addressHost(webhook.target),
        header: "To",
        hideBelow: 767,
        id: "target",
        mobileValue: true,
        searchValue: (webhook) => webhook.target,
        sortValue: (webhook) => addressHost(webhook.target),
        tooltip: (webhook) => webhook.target,
        width: "fit",
      },
      {
        cell: (webhook) => <LatestMessage message={latest.get(webhook.id)} />,
        header: "Last message",
        id: "latest",
        searchValue: (webhook) => latestWords(latest.get(webhook.id)),
        sortValue: (webhook) => latest.get(webhook.id)?.createdAt ?? "",
        tooltip: (webhook) => latest.get(webhook.id)?.error,
        width: "fit",
      },
      {
        cell: (webhook) =>
          webhook.signing_secret_set ? "Signed" : <Nothing />,
        header: "Signature",
        hideBelow: 1050,
        id: "signed",
        searchValue: (webhook) => (webhook.signing_secret_set ? "Signed" : ""),
        sortValue: (webhook) => (webhook.signing_secret_set ? 0 : 1),
        width: "fit",
      },
      {
        cell: (webhook) => webhook.notes || <Nothing />,
        header: "Notes",
        hideBelow: 1400,
        id: "notes",
        size: 200,
        sortValue: (webhook) => webhook.notes,
        width: "grow",
      },
      {
        cell: (webhook) => <Time value={webhook.updated_at} />,
        header: "Changed",
        hideBelow: 1200,
        id: "updated",
        sortValue: (webhook) => webhook.updated_at,
        tooltip: () => null,
        width: "fit",
      },
    ],
    [allowed, busy, latest, names, setEnabled],
  );
  const gridActions = configurationGridActions(actions);

  return (
    <>
      {webhooks.length > 0 && (
        <PageSummary>
          {on} of {webhooks.length}{" "}
          {webhooks.length === 1 ? "webhook" : "webhooks"} on
        </PageSummary>
      )}
      <PageActions>
        {allowed && (
          <Button icon={Plus} iconOnPhone onClick={add} variant="primary">
            Add webhook
          </Button>
        )}
      </PageActions>
      {!sheet && actions.failure && (
        <div className="pageNotice alertNotices">{actions.failure}</div>
      )}
      <ConsoleDataGrid
        {...table}
        actions={gridActions}
        columns={columns}
        empty={
          <Empty
            actions={
              allowed && (
                <Button onClick={add} variant="primary">
                  Add webhook
                </Button>
              )
            }
            title="No webhooks yet"
          >
            A webhook sends a message to an address, such as a chat room or your
            own service, when something happens.
          </Empty>
        }
        fill
        getRowId={(webhook) => webhook.id}
        itemLabel="webhooks"
        onOpenRow={(webhook) => open({ id: webhook.id, kind: "webhook" })}
        rowActions={[
          {
            hidden: () => !allowed,
            label: "Edit",
            onSelect: ([webhook]) =>
              open({ id: webhook.id, kind: "webhook-edit" }),
            quick: Pencil,
          },
          {
            hidden: () => !allowed,
            label: "Test",
            onSelect: ([webhook]) =>
              open({ id: webhook.id, kind: "webhook-test" }),
            quick: Send,
          },
          {
            hidden: () => !allowed,
            label: "Duplicate",
            onSelect: ([webhook]) =>
              open({ id: webhook.id, kind: "webhook-copy" }),
          },
          ...gridActions,
        ]}
        rowHref={(webhook) => link({ id: webhook.id, kind: "webhook" })}
        rows={webhooks}
        storageKey="vpsman.grid.alerts.webhooks"
        title="Webhooks"
      />
      <WebhookSheet
        actions={actions}
        id={sheet?.kind === "webhook" ? sheet.id : null}
        onClose={() => close("webhooks")}
      />
      {sheet?.kind === "webhook-test" && (
        <WebhookTestSheet
          id={sheet.id}
          key={sheet.id}
          onClose={() => back(sheet.id)}
        />
      )}
      <EditorOf
        onClose={back}
        onSaved={({ id }) =>
          sheet?.kind === "webhook-edit"
            ? back(id)
            : open({ id, kind: "webhook" }, { force: true, replace: true })
        }
        sheet={sheet}
      />
    </>
  );
}

/** The editor the address asks for: a new webhook, a copy or a change. */
function EditorOf({
  onClose,
  onSaved,
  sheet,
}: {
  onClose: (id: string | null) => void;
  onSaved: (webhook: WebhookRuleRecord) => void;
  sheet: NotificationPartProps["sheet"];
}) {
  if (
    sheet?.kind !== "webhook-new" &&
    sheet?.kind !== "webhook-copy" &&
    sheet?.kind !== "webhook-edit"
  ) {
    return null;
  }
  const mode =
    sheet.kind === "webhook-new"
      ? "new"
      : sheet.kind === "webhook-copy"
        ? "copy"
        : "edit";
  return (
    <WebhookEditor
      id={sheet.id}
      key={`${sheet.kind}:${sheet.id}`}
      mode={mode}
      onClose={() => onClose(sheet.id)}
      onSaved={onSaved}
    />
  );
}
