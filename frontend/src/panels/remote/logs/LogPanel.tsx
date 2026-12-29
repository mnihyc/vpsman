import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { OutputViewer, type OutputView } from "../../../components/OutputViewer";
import { JobLink } from "../../../console/navigation";
import { errorText } from "../../../errorText";
import { Button, IconButton, Select } from "../../../ui/controls";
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
  /** Puts a failure into words; null uses the general text. */
  describe?: (detail: string | null) => string | null;
  emptyText: string;
  label: string;
  /** Must keep its identity while it reads the same log. */
  load: (size: number, signal: AbortSignal) => Promise<OutputView[]>;
  sizes: ReadonlyArray<{ label: string; value: number }>;
}) {
  const [size, setSize] = useState(sizes[0].value);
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
                text: describeRef.current?.(error.detail) ?? `${error.message}.`,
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
    if (blocked !== null || !automaticRef.current) return undefined;
    // Stepping through a list with "next" should not read every log.
    const timer = window.setTimeout(() => void read(sizes[0].value), 250);
    return () => {
      window.clearTimeout(timer);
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
            const next = Number(event.target.value);
            setSize(next);
            if (streams || problem) void read(next);
          }}
          options={sizes.map((option) => ({
            label: option.label,
            value: String(option.value),
          }))}
          value={String(size)}
        />
        <IconButton
          busy={loading && streams !== null}
          disabledReason={blocked}
          icon={RefreshCw}
          label="Read the log again"
          onClick={() => void read(size)}
          size="sm"
        />
      </div>
      {problem && (
        <Notice
          action={
            <Button onClick={() => void read(size)} size="sm">
              Retry
            </Button>
          }
          title="Could not read the log"
          tone="bad"
        >
          {problem.text}{" "}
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
