import { RotateCw, SendHorizontal } from "lucide-react";
import { useMemo, useState } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { useListMemory, useTableMemory } from "../../listMemory";
import { Button, Segmented } from "../../ui/controls";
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
/** The control plane sends at most this many messages again at once. */
const MOST_REVIEWED = 200;

const resendable = (rows: Message[], status: "failed" | "queued") =>
  rows.filter(
    (message) =>
      message.state === (status === "failed" ? "retrying" : "waiting"),
  );

/** Every message that was sent, by webhooks and by hand. */
export function LogPart({ sheet }: NotificationPartProps) {
  const { dashboard, permissions } = useConsole();
  const { close, link, open } = useOpenNotification();
  const { name } = useServers();
  const mayReadWebhooks = useMayReadWebhooks();
  const words = useMessageWords();
  const [view, setView] = useListMemory<MessageView>("messages:view", "all");
  const log = useMessageLog(view);
  const table = useTableMemory("messages");
  const [resending, setResending] = useState<{
    status: "failed" | "queued";
    selected?: Message[];
  } | null>(null);
  const [cleaning, setCleaning] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const allowed = permissions.manageNotifications;
  const again = (
    status: "failed" | "queued",
    label: string,
  ): ConsoleDataGridAction<Message> => {
    const candidates = (rows: Message[]) => resendable(rows, status);
    return {
      description: (rows) => {
        const { length } = candidates(rows);
        if (!length) return "Nothing here waits for another attempt";
        return length > MOST_REVIEWED
          ? `Select up to ${MOST_REVIEWED} messages per review.`
          : `Review ${length} eligible ${length === 1 ? "message" : "messages"}`;
      },
      disabled: (rows) => {
        const { length } = candidates(rows);
        return !length || length > MOST_REVIEWED;
      },
      hidden: (rows) => !candidates(rows).length,
      label,
      onSelect: (rows) => setResending({ status, selected: candidates(rows) }),
      quick: status === "failed" ? RotateCw : SendHorizontal,
    };
  };
  const failed = messagesInView(log.messages, "failed").length;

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
        hideBelow: 1300,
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
        hideBelow: 1150,
        id: "attempts",
        sortValue: (message) => message.attempts,
        width: "fit",
      },
      {
        cell: (message) => <Time value={message.createdAt} />,
        header: "Created",
        hideBelow: 722,
        id: "created",
        mobileValue: true,
        sortValue: (message) => message.createdAt,
        tooltip: () => null,
        width: "fit",
      },
    ],
    [name, words],
  );
  const narrowed = table.search.trim() !== "" || view !== "all";
  function renderActions(matches: Message[], selection: Message[]) {
    const selecting = selection.length > 0;
    const retryable = matches.filter((row) => row.state === "retrying");
    const waiting = matches.filter((row) => row.state === "waiting");
    const tooMany = (rows: readonly Message[]) =>
      narrowed &&
      rows.length > MOST_REVIEWED &&
      `Choose up to ${MOST_REVIEWED} rows for a single review.`;
    return (
      <PageActions>
        {mayReadWebhooks && allowed && (
          <Button
            onClick={() => setCleaning(true)}
            tooltip="Deletes old webhook messages"
            variant="quiet"
          >
            Clean up
          </Button>
        )}
        {allowed && !selecting && (!narrowed || waiting.length > 0) && (
          <Button
            disabledReason={tooMany(waiting)}
            onClick={() =>
              setResending({
                status: "queued",
                selected: narrowed ? waiting : undefined,
              })
            }
            tooltip="Before the next automatic attempt"
          >
            {narrowed
              ? `Send matching (${waiting.length})`
              : "Send waiting now"}
          </Button>
        )}
        {allowed && !selecting && retryable.length > 0 && (
          <Button
            disabledReason={tooMany(retryable)}
            onClick={() =>
              setResending({
                status: "failed",
                selected: narrowed ? retryable : undefined,
              })
            }
          >
            {narrowed ? `Retry matching (${retryable.length})` : "Retry failed"}
          </Button>
        )}
      </PageActions>
    );
  }
  const known =
    dashboard.fleetAlertsEvidenceAvailable || log.messages.length > 0;

  return (
    <>
      {log.messages.length > 0 && (
        <PageSummary>
          {failed === 0
            ? log.capped
              ? "No failures in recent messages"
              : "No message failed"
            : `${failed}${log.capped ? "+" : ""} ${failed === 1 ? "message" : "messages"} not delivered`}
        </PageSummary>
      )}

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
              Messages of webhooks are not listed. They can contain job output,
              so they need the permission “Jobs, output and files”.
            </Notice>
          )}
        </div>
      )}
      <ConsoleDataGrid
        {...table}
        actions={
          allowed
            ? [
                {
                  ...again("failed", "Retry selected"),
                  // Where nothing can be sent again, it says so.
                  hidden: (rows) =>
                    !resendable(rows, "failed").length &&
                    resendable(rows, "queued").length > 0,
                  sameAs: "Retry",
                },
                { ...again("queued", "Send selected now"), sameAs: "Send now" },
              ]
            : []
        }
        rowActions={
          allowed ? [again("failed", "Retry"), again("queued", "Send now")] : []
        }
        selectable={allowed}
        renderMatchingActions={renderActions}
        columns={columns}
        empty={
          <Empty
            title={view === "all" ? "Nothing was sent yet" : EMPTY_TITLES[view]}
          >
            {view === "all" &&
              "Messages appear here as soon as a webhook sends one, or when you send alerts by hand."}
          </Empty>
        }
        fill
        getRowId={(message) => message.id}
        itemLabel="messages"
        loading={
          (!known && !dashboard.apiError) ||
          (log.loading && log.shown.length === 0)
        }
        onOpenRow={(message) => open({ id: message.id, kind: "message" })}
        pageResetKey={view}
        rowHref={(message) => link({ id: message.id, kind: "message" })}
        rows={log.shown}
        rowsTruncated={log.capped}
        storageKey="vpsman.grid.alerts.log"
        title="Messages"
        toolbarActions={
          <>
            {log.more && (
              <Button busy={log.loading} onClick={log.next}>
                Load older
              </Button>
            )}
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
        truncatedStatus={
          view === "all" && !log.additions
            ? "The newest 200 of each kind"
            : "More messages may be available"
        }
      />
      <MessageSheet
        id={sheet?.kind === "message" ? sheet.id : null}
        messages={log.messages}
        onClose={() => close("log")}
      />
      {resending && (
        <ResendDialog
          key={resending.status}
          selected={resending.selected}
          onClose={() => setResending(null)}
          onProblem={setProblem}
          status={resending.status}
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
