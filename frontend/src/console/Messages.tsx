import { History } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useConsole } from "./ConsoleContext";
import { Button, SearchInput, Segmented, Tooltip } from "../ui/controls";
import {
  Empty,
  Notice,
  observeToasts,
  Status,
  Time,
  useCopy,
  type Tone,
} from "../ui/display";
import { Sheet } from "../ui/overlays";
import { formatFullTime } from "../utils";

type Message = {
  id: number;
  title: string;
  detail?: string;
  tone: Tone;
  at: string;
};

type Problem = {
  title: string;
  detail: string;
  retry: () => Promise<void>;
};

type RegisterProblem = (problem: Problem) => () => void;
const Problems = createContext<RegisterProblem | null>(null);
const Inbox = createContext<{ count: number; open: () => void } | null>(null);

// One standard page of messages, kept only while signed in. Never retain a
// callback from a dismissed toast. Its original record or revision may change.
const RECENT = 50;

export function ConsoleMessages({ children }: { children: ReactNode }) {
  const { dashboard } = useConsole();
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<Message[]>([]);
  const [issues, setIssues] = useState<Map<number, Problem>>(() => new Map());
  const sequence = useRef(0);

  const remember = useCallback(
    (input: Pick<Message, "title" | "detail" | "tone">) => {
      const message = {
        ...input,
        id: ++sequence.current,
        at: new Date().toISOString(),
      };
      setEntries((list) => [message, ...list.slice(0, RECENT - 1)]);
      return message.id;
    },
    [],
  );
  useEffect(() => {
    setEntries([]);
    setOpen(false);
    return observeToasts(({ title, detail, tone }) =>
      remember({ title, detail, tone: tone ?? "ok" }),
    );
  }, [dashboard.operator?.id, remember]);

  const report = useCallback<RegisterProblem>(
    (problem) => {
      const id = remember({
        title: problem.title,
        detail: problem.detail,
        tone: "bad",
      });
      setIssues((current) => new Map(current).set(id, problem));
      return () =>
        setIssues((current) => {
          const next = new Map(current);
          next.delete(id);
          return next;
        });
    },
    [remember],
  );

  return (
    <Problems.Provider value={report}>
      <Inbox.Provider value={{ count: issues.size, open: () => setOpen(true) }}>
        {children}
        {open && (
          <MessageList
            entries={entries}
            issues={issues}
            onClear={() => setEntries([])}
            onClose={() => setOpen(false)}
          />
        )}
      </Inbox.Provider>
    </Problems.Provider>
  );
}

/** Retry points exist only as long as their source is mounted and failing. */
export function useLoadIssue(
  title: string,
  detail: string | null,
  retry: () => Promise<void>,
) {
  const report = useContext(Problems);
  const action = useRef(retry);
  action.current = retry;
  useEffect(() => {
    if (detail && report)
      return report({ title, detail, retry: () => action.current() });
  }, [report, title, detail]);
}

export function useOpenMessages() {
  return useContext(Inbox)?.open;
}

export function MessagesButton({ onNavigate }: { onNavigate?: () => void }) {
  const inbox = useContext(Inbox);
  if (!inbox) return null;
  return (
    <Tooltip
      content={
        inbox.count > 0
          ? `Recent messages, ${inbox.count} to retry`
          : "Recent messages"
      }
      side="top"
    >
      <button
        aria-label={
          inbox.count > 0
            ? `Recent messages, ${inbox.count} to retry`
            : "Recent messages"
        }
        className="sideFootIcon"
        onClick={() => {
          onNavigate?.();
          inbox.open();
        }}
        type="button"
      >
        <History aria-hidden />
        {inbox.count > 0 && (
          <span aria-hidden className="navCount" data-tone="warn">
            {inbox.count}
          </span>
        )}
      </button>
    </Tooltip>
  );
}

const labels: Record<Tone, string> = {
  bad: "Failed",
  warn: "Attention",
  info: "Info",
  ok: "Done",
  off: "Info",
};

function MessageList({
  entries,
  issues,
  onClear,
  onClose,
}: {
  entries: Message[];
  issues: Map<number, Problem>;
  onClear: () => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [pending, setPending] = useState<number | null>(null);
  const [copied, copy] = useCopy();
  const shown = entries.filter(
    (entry) =>
      !issues.has(entry.id) &&
      (!problemsOnly || entry.tone === "bad" || entry.tone === "warn") &&
      [entry.title, entry.detail, labels[entry.tone]]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const copyText = [
    ...[...issues.values()].map((item) => [item.title, item.detail].join("  ")),
    ...shown.map((item) =>
      [formatFullTime(item.at), item.title, item.detail]
        .filter(Boolean)
        .join("  "),
    ),
  ].join("\n");
  async function retry(id: number, problem: Problem) {
    setPending(id);
    try {
      await problem.retry();
    } finally {
      setPending(null);
    }
  }
  return (
    <Sheet
      open
      title="Recent messages"
      size="md"
      onClose={onClose}
      description="This tab only. Cleared on reload or sign-out."
      actions={
        entries.length > 0 && (
          <Button variant="quiet" onClick={onClear}>
            Clear history
          </Button>
        )
      }
    >
      <div className="messageList">
        {[...issues].map(([id, issue]) => (
          <Notice
            title={issue.title}
            key={id}
            tone="warn"
            action={
              <Button
                busy={pending === id}
                disabled={pending !== null}
                onClick={() => void retry(id, issue)}
              >
                Try again
              </Button>
            }
          >
            {issue.detail}
          </Notice>
        ))}
        {entries.length > 0 && (
          <>
            <SearchInput
              label="Search recent messages"
              placeholder="Search messages"
              value={query}
              onChange={setQuery}
            />
            <div className="btnRow">
              <Segmented
                label="Messages"
                value={problemsOnly ? "issues" : "all"}
                onChange={(value) => setProblemsOnly(value === "issues")}
                options={[
                  { value: "all", label: "All" },
                  { value: "issues", label: "Problems" },
                ]}
              />
              <Button
                size="sm"
                disabled={!copyText}
                onClick={() => void copy(copyText)}
              >
                {copied ? "Copied" : "Copy shown"}
              </Button>
            </div>
          </>
        )}
        {shown.length > 0 ? (
          <ol>
            {shown.map((item) => (
              <li key={item.id}>
                <Status tone={item.tone}>{labels[item.tone]}</Status>
                <p>
                  <strong>{item.title}</strong>
                  {item.detail && <span>{item.detail}</span>}
                </p>
                <Time value={item.at} />
              </li>
            ))}
          </ol>
        ) : (
          !issues.size && (
            <Empty
              title={
                entries.length ? "No matching messages" : "No messages yet"
              }
              actions={
                entries.length ? (
                  <Button
                    onClick={() => {
                      setQuery("");
                      setProblemsOnly(false);
                    }}
                  >
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          )
        )}
      </div>
    </Sheet>
  );
}
