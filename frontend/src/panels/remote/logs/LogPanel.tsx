import { RefreshCw } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  OutputViewer,
  type OutputView,
} from "../../../components/OutputViewer";
import { JobLink } from "../../../console/navigation";
import { errorText } from "../../../errorText";
import {
  Button,
  Field,
  IconButton,
  Select,
  TextInput,
} from "../../../ui/controls";
import { LoadingRows, Notice } from "../../../ui/display";
import { ServerJobAbandoned, ServerJobError } from "../serverJob";
import { WaitingNote } from "../WaitingNote";

/**
 * A log as the server has it now, the newest lines at the bottom. The agent
 * answers with a snapshot, so there is nothing to follow, only to read again.
 */
export function LogPanel({
  automatic,
  blocked,
  clientId,
  customLinesMax,
  describe,
  emptyText,
  label,
  load,
  sizes,
}: {
  /** Reads it at once. Off when reading would first ask for the unlock. */
  automatic: boolean;
  /** Why the log cannot be read, or null. */
  blocked: string | null;
  clientId: string;
  customLinesMax?: number;
  /** Puts a failure into words; null uses the general text. */
  describe?: (detail: string | null) => string | null;
  emptyText: string;
  label: string;
  /** Must keep its identity while it reads the same log. */
  load: (size: number, signal: AbortSignal) => Promise<OutputView[]>;
  sizes: ReadonlyArray<{ label: string; value: number }>;
}) {
  const [size, setSize] = useState(sizes[0].value);
  const [custom, setCustom] = useState(false);
  const [typed, setTyped] = useState("");
  const count = Number(typed);
  const valid =
    !!customLinesMax &&
    Number.isInteger(count) &&
    count > 0 &&
    count <= customLinesMax;
  const initialRead = useRef<number | null>(null);
  const stopInitialRead = () => {
    if (initialRead.current !== null) window.clearTimeout(initialRead.current);
    initialRead.current = null;
  };
  const [streams, setStreams] = useState<OutputView[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<{
    jobId: string | null;
    text: string;
  } | null>(null);
  const reading = useRef<AbortController | null>(null);
  const viewer = useRef<HTMLDivElement>(null);
  const describeRef = useRef(describe);
  describeRef.current = describe;
  // Unlocking while the log is open must not read it a second time.
  const automaticRef = useRef(automatic);
  automaticRef.current = automatic;

  const read = useCallback(
    async (lines: number) => {
      stopInitialRead();
      reading.current?.abort();
      const controller = new AbortController();
      reading.current = controller;
      setLoading(true);
      setProblem(null);
      try {
        const next = await load(lines, controller.signal);
        if (!controller.signal.aborted) setStreams(next);
      } catch (error) {
        if (controller.signal.aborted || error instanceof ServerJobAbandoned) {
          return;
        }
        setProblem(
          error instanceof ServerJobError
            ? {
                jobId: error.jobId,
                text:
                  describeRef.current?.(error.detail) ?? `${error.message}.`,
              }
            : { jobId: null, text: errorText(error) },
        );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [load],
  );

  useEffect(() => {
    setStreams(null);
    setProblem(null);
    setLoading(false);
    setSize(sizes[0].value);
    setCustom(false);
    if (blocked === null && automaticRef.current) {
      // Stepping through a list with "next" should not read every log.
      initialRead.current = window.setTimeout(
        () => void read(sizes[0].value),
        250,
      );
    }
    return () => {
      stopInitialRead();
      reading.current?.abort();
    };
  }, [blocked, read, sizes]);

  useLayoutEffect(() => {
    const text = viewer.current?.querySelector("pre");
    if (text) text.scrollTop = text.scrollHeight;
  }, [streams]);

  return (
    <section className="remLog">
      <div className="remLogHead">
        <h3>Log</h3>
        <Select
          aria-label="How much to read"
          controlSize="sm"
          disabled={blocked !== null}
          onChange={(event) => {
            if (event.target.value === "custom") {
              setCustom(true);
              setTyped(String(size));
              return;
            }
            setCustom(false);
            const next = Number(event.target.value);
            setSize(next);
            if (automatic || streams || problem || loading) void read(next);
          }}
          options={[
            ...sizes.map((option) => ({
              label: option.label,
              value: String(option.value),
            })),
            ...(customLinesMax
              ? [{ value: "custom", label: "Custom lines" }]
              : []),
          ]}
          value={custom ? "custom" : String(size)}
        />
        {!custom && (
          <IconButton
            busy={loading && streams !== null}
            disabledReason={blocked}
            icon={RefreshCw}
            label="Read the log again"
            onClick={() => void read(size)}
            size="sm"
          />
        )}
      </div>
      {custom && customLinesMax && (
        <form
          className="btnRow remLogCount"
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid || blocked !== null) return;
            setSize(count);
            void read(count);
          }}
        >
          <Field
            label="Last lines"
            error={valid ? null : `Enter 1 to ${customLinesMax} lines.`}
          >
            <TextInput
              value={typed}
              inputMode="numeric"
              onChange={(event) => setTyped(event.target.value)}
            />
          </Field>
          <Button
            type="submit"
            disabled={!valid || blocked !== null}
            busy={loading}
            size="sm"
          >
            Read lines
          </Button>
        </form>
      )}
      {problem && (
        <Notice
          action={
            <Button onClick={() => void read(size)} size="sm">
              Try again
            </Button>
          }
          title="Could not read the log"
          tone="bad"
        >
          {problem.text} {streams ? "The previous log is still shown. " : ""}
          {problem.jobId && <JobLink id={problem.jobId}>Show the job</JobLink>}
        </Notice>
      )}
      {blocked !== null && <p className="muted">{blocked}.</p>}
      {loading && <WaitingNote clientId={clientId} />}
      {blocked === null && !streams && !problem && (loading || automatic) && (
        <LoadingRows label="Reading the log" rows={4} />
      )}
      {blocked === null && !streams && !problem && !loading && !automatic && (
        <div>
          <Button onClick={() => void read(size)}>Read the log</Button>
        </div>
      )}
      {streams && (
        <div className="remLogText" ref={viewer}>
          <OutputViewer
            empty={emptyText}
            label={label}
            streams={streams.filter((stream) => stream.text || stream.note)}
          />
        </div>
      )}
    </section>
  );
}
