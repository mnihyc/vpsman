import { Check, Copy, Download, WrapText } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useBrowserFlag } from "../hooks/useBrowserFlag";
import { IconButton, Tabs } from "../ui/controls";
import { Notice, useCopy } from "../ui/display";
import "../ui/pages/jobs.css";

export type OutputView = {
  /** Shown instead of the text, which is still what is copied. */
  content?: ReactNode;
  id: string;
  label: string;
  /** Says that the text is cut, too large or gone. */
  note?: string | null;
  /** Fetches the complete text. Rejections are the caller's to report. */
  onDownload?: () => Promise<void>;
  text: string;
};

/**
 * Text that a command or a log produced: one tab per stream that has content,
 * wrapping, copying and downloading. It fills its container and scrolls inside.
 */
export function OutputViewer({
  empty = "No output",
  first,
  label,
  streams,
}: {
  empty?: ReactNode;
  /** Shown until a person picks another one, when it has content. */
  first?: string;
  /** What is shown, for people who cannot see where it stands. */
  label: string;
  streams: readonly OutputView[];
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [wrap, setWrap] = useBrowserFlag("vpsman.output.wrap", true);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [copied, copy] = useCopy();
  const stream =
    streams.find(({ id }) => id === chosen) ??
    streams.find(({ id }) => id === first) ??
    streams[0];
  if (!stream) {
    return (
      <div aria-label={label} className="outputViewer" role="region">
        <div className="outputEmpty">{empty}</div>
      </div>
    );
  }
  const { onDownload } = stream;
  return (
    <div aria-label={label} className="outputViewer" role="region">
      <div className="outputBar">
        {streams.length > 1 ? (
          <Tabs
            items={streams.map(({ id, label: name }) => ({ id, label: name }))}
            label="Streams"
            onChange={setChosen}
            value={stream.id}
          />
        ) : (
          <span>{stream.label}</span>
        )}
        {!stream.content && (
          <IconButton
            icon={WrapText}
            label={wrap ? "Do not wrap long lines" : "Wrap long lines"}
            onClick={() => setWrap(!wrap)}
            pressed={wrap}
            size="sm"
          />
        )}
        <IconButton
          disabled={!stream.text}
          icon={copied ? Check : Copy}
          label={copied ? "Copied" : "Copy"}
          onClick={() => void copy(stream.text)}
          size="sm"
        />
        {onDownload && (
          <IconButton
            busy={downloading === stream.id}
            icon={Download}
            label="Download"
            onClick={() => {
              setDownloading(stream.id);
              void onDownload().finally(() => setDownloading(null));
            }}
            size="sm"
          />
        )}
      </div>
      {stream.note && <Notice>{stream.note}</Notice>}
      {stream.content ??
        (stream.text && (
          <pre data-wrap={wrap || undefined} tabIndex={0}>
            {stream.text}
          </pre>
        ))}
    </div>
  );
}
