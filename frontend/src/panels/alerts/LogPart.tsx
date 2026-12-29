import { Ellipsis } from "lucide-react";
import { useMemo, useState } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { Button, IconButton, Menu, Segmented } from "../../ui/controls";
import { Empty, Notice, Time } from "../../ui/display";
import { PageActions, PageSummary } from "../../ui/page";
import { CleanUpDialog } from "./CleanUpDialog";
import {
  messageError,
  messageServers,
  messagesInView,
  type Message,
  type MessageView,
} from "./messages";
import { MessageSheet } from "./MessageSheet";
import { MessageStatus } from "./MessageState";
import { Nothing } from "./Nothing";
import {
  useOpenNotification,
  type NotificationPartProps,
} from "./notificationPart";
import { ResendDialog } from "./ResendDialog";
import { useListState } from "./useListState";
import { useMayReadWebhooks } from "./useMayReadWebhooks";
import { useMessageLog } from "./useMessageLog";
import { useMessageWords } from "./useMessageWords";
import { addressHost } from "./webhookDraft";

const VIEWS: ReadonlyArray<{ label: string; value: MessageView }> = [
  { label: "All", value: "all" },
  { label: "Failed", value: "failed" },
  { label: "Waiting", value: "waiting" },
  { label: "Delivered", value: "delivered" },
  { label: "Canceled", value: "canceled" },
];
/** The host is part of the webhook or destination, so the server says more. */
const HIDDEN_AT_FIRST = { attempts: false, target: false };

/** Every message that was sent, by webhooks and by hand. */
export function LogPart({ parts, sheet }: NotificationPartProps) {
  const { dashboard, permissions } = useConsole();
  const { link, open } = useOpenNotification();
  const { name } = useServers();
  const mayReadWebhooks = useMayReadWebhooks();
  const words = useMessageWords();
  const [view, setView] = useListState<MessageView>("alerts:log", "all");
  const log = useMessageLog(view);
  const [resending, setResending] = useState<"failed" | "queued" | null>(null);
  const [cleaning, setCleaning] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const allowed = permissions.manageAlerts;
  const failed = messagesInView(log.messages, "failed").length;
  // A message that was given up is not tried again, whoever asks for it.
  const retryable = log.messages.some(({ state }) => state === "retrying");

  const columns = useMemo<ConsoleDataGridColumn<Message>[]>(
    () => [
      {
        cell: words,
        header: "Message",
        id: "message",
        searchValue: (message) =>
          [
            words(message),
            message.what,
            message.webhook?.event_kind,
            message.webhook?.event_id,
            message.webhook?.message,
          ]
            .filter(Boolean)
            .join(" "),
        sortValue: words,
        width: "fit",
      },
      {
        cell: (message) => <MessageStatus message={message} />,
        header: "State",
        id: "state",
        mobileState: true,
        searchValue: (message) =>
          `${message.state} ${message.webhook?.status ?? ""}`,
        sortValue: (message) => message.state,
        width: "fit",
      },
      {
        cell: (message) => messageServers(message, name) || <Nothing />,
        header: "Server",
        id: "servers",
        searchValue: (message) =>
          message.servers.map(({ id }) => `${name(id)} ${id}`).join(" "),
        sortValue: (message) => messageServers(message, name),
        tooltip: (message) =>
          message.servers.length > 1
            ? message.servers.map(({ id }) => name(id)).join(", ")
            : undefined,
        width: "fit",
      },
      {
        cell: (message) =>
          (message.state !== "delivered" && messageError(message.error)) || (
            <Nothing />
          ),
        header: "Problem",
        id: "problem",
        minSize: 140,
        searchValue: (message) =>
          message.state === "delivered"
            ? ""
            : `${messageError(message.error) ?? ""} ${message.error ?? ""}`,
        size: 280,
        width: "grow",
      },
      {
        cell: (message) => (
          <>
            {message.via.name}
            {message.kind === "manual" && (
              <span className="muted"> by hand</span>
            )}
          </>
        ),
        header: "Sent by",
        hideBelow: 900,
        id: "via",
        searchValue: (message) =>
          `${message.via.name} ${message.kind === "manual" ? "by hand manual" : "webhook"}`,
        sortValue: (message) => message.via.name,
        width: "fit",
      },
      {
        cell: (message) => addressHost(message.target),
        header: "To",
        id: "target",
        searchValue: (message) => message.target,
        sortValue: (message) => addressHost(message.target),
        tooltip: (message) => message.target,
        width: "fit",
      },
      {
        align: "end",
        cell: (message) => message.attempts,
        header: "Attempts",
        id: "attempts",
        sortValue: (message) => message.attempts,
        width: "fit",
      },
      {
        cell: (message) => <Time value={message.createdAt} />,
        header: "Created",
        id: "created",
        sortValue: (message) => message.createdAt,
        tooltip: () => null,
        width: "fit",
      },
    ],
    [name, words],
  );
  const known = dashboard.fleetAlertsEvidenceAvailable || log.messages.length > 0;

  return (
    <>
      {log.messages.length > 0 && (
        <PageSummary>
          {failed === 0
            ? "No message failed"
            : `${failed}${log.capped ? "+" : ""} ${failed === 1 ? "message" : "messages"} not delivered`}
        </PageSummary>
      )}
      <PageActions>
        {allowed && retryable && (
          <Button onClick={() => setResending("failed")}>Retry failed…</Button>
        )}
        {allowed && (
          <Menu
            items={[
              {
                description: "Instead of at their next turn",
                label: "Send waiting messages now…",
                onSelect: () => setResending("queued"),
              },
              mayReadWebhooks && {
                description: "Deletes old webhook messages",
                label: "Clean up…",
                onSelect: () => setCleaning(true),
              },
            ]}
            label="More actions"
            trigger={<IconButton icon={Ellipsis} label="More actions" />}
          />
        )}
      </PageActions>
      {(problem || log.error || !mayReadWebhooks) && (
        <div className="pageNotice alertNotices">
          {problem && (
            <Notice onDismiss={() => setProblem(null)} tone="warn">
              {problem}
            </Notice>
          )}
          {log.error && (
            <Notice
              action={
                <Button onClick={log.retry} size="sm">
                  Try again
                </Button>
              }
              title="Older messages could not be loaded"
              tone="bad"
            >
              {log.error}
            </Notice>
          )}
          {!mayReadWebhooks && (
            <Notice tone="info">
              Messages of webhooks are not listed. They can contain job output, so
              they need the permission jobs:read.
            </Notice>
          )}
        </div>
      )}
      <ConsoleDataGrid
        columns={columns}
        defaultColumnVisibility={HIDDEN_AT_FIRST}
        empty={
          <Empty
            title={
              view === "all"
                ? "Nothing was sent yet"
                : EMPTY_TITLES[view]
            }
          >
            {view === "all" &&
              "Messages appear here as soon as a webhook sends one, or when you send alerts by hand."}
          </Empty>
        }
        fill
        getRowId={(message) => message.id}
        itemLabel="messages"
        loading={(!known && !dashboard.apiError) || (log.loading && log.shown.length === 0)}
        onOpenRow={(message) => open({ id: message.id, kind: "message" })}
        pageResetKey={view}
        rowHref={(message) => link({ id: message.id, kind: "message" })}
        rows={log.shown}
        rowsTruncated={log.capped && view === "all"}
        storageKey="vpsman.grid.alerts.log"
        title="Messages"
        toolbarActions={
          <>
            {parts}
            <Segmented
              label="Show"
              onChange={setView}
              options={VIEWS.map((option) => ({
                ...option,
                // Neither part of a longer log nor "not here yet" is a count.
                count:
                  log.capped || !known
                    ? undefined
                    : messagesInView(log.messages, option.value).length,
              }))}
              value={view}
            />
          </>
        }
        truncatedStatus="The newest 200 of each kind"
      />
      <MessageSheet
        id={sheet?.kind === "message" ? sheet.id : null}
        messages={log.messages}
        onClose={() => open("log")}
      />
      {resending && (
        <ResendDialog
          key={resending}
          onClose={() => setResending(null)}
          onProblem={setProblem}
          status={resending}
        />
      )}
      {cleaning && <CleanUpDialog onClose={() => setCleaning(false)} />}
    </>
  );
}

const EMPTY_TITLES: Record<Exclude<MessageView, "all">, string> = {
  canceled: "No message was canceled",
  delivered: "No message was delivered yet",
  failed: "No message failed",
  waiting: "No message is waiting",
};
