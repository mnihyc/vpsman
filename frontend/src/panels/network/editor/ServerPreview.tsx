import { ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useConsole } from "../../../console/ConsoleContext";
import { errorText } from "../../../errorText";
import { TUNNEL_SIDES } from "../../../tunnelEnds";
import type {
  TunnelEndpointSide,
  TunnelPlanPreviewResponse,
} from "../../../types";
import { Button, Segmented } from "../../../ui/controls";
import { CodeBlock, LoadingRows, Notice } from "../../../ui/display";
import { asLabel } from "../networkText";
import type { TunnelEditorState } from "./useTunnelEditor";

/**
 * What each server would get from this draft. Nothing runs and nothing is
 * saved; keys and paths of the server appear as placeholders.
 */
export function ServerPreview({ editor }: { editor: TunnelEditorState }) {
  const { dashboard } = useConsole();
  const { form, names, plan, previewRequest } = editor;
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<TunnelEndpointSide>("left");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    of: string;
    result: TunnelPlanPreviewResponse;
  } | null>(null);
  const draftKey = JSON.stringify(previewRequest);
  const currentKey = useRef(draftKey);
  currentKey.current = draftKey;
  const flight = useRef<AbortController | null>(null);
  useEffect(() => {
    setError(null);
    // An answer about an older draft would only confuse.
    flight.current?.abort();
  }, [draftKey]);
  useEffect(() => () => flight.current?.abort(), []);

  async function load() {
    if (flight.current || !previewRequest) return;
    const controller = new AbortController();
    flight.current = controller;
    const of = draftKey;
    setBusy(true);
    setError(null);
    const isCurrent = () =>
      !controller.signal.aborted && currentKey.current === of;
    try {
      const result = await dashboard.previewTunnelPlan(
        previewRequest,
        controller.signal,
        plan?.id,
      );
      if (isCurrent()) setPreview({ of, result });
    } catch (failure) {
      if (isCurrent()) setError(errorText(failure));
    } finally {
      if (flight.current === controller) {
        flight.current = null;
        setBusy(false);
      }
    }
  }

  // Only vpsman itself knows beforehand what it will do.
  if (form.runtimeManager !== "agent_builtin") return null;
  const outdated = preview !== null && preview.of !== draftKey;
  const end = preview?.result.endpoints.find(
    (endpoint) => endpoint.side === side,
  );
  const text = end
    ? [
        ...end.artifacts.map((item) => `# ${item.label}\n${item.content}`),
        ...end.commands.map(
          (item) => `# ${item.phase}: ${item.label}\n${JSON.stringify(item.argv)}`,
        ),
      ].join("\n\n")
    : "";
  return (
    <details
      className="netFold"
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
        if (event.currentTarget.open && !preview) void load();
      }}
      open={open}
    >
      <summary>
        <ChevronRight aria-hidden />
        <strong>What the servers get</strong>
        <span className="netFoldSummary">Files and commands, for a look</span>
      </summary>
      <div className="netFoldBody netForm">
        {!previewRequest ? (
          <p className="muted">
            Fill in the rest first. Then this shows the files and commands for
            each server.
          </p>
        ) : (
          <>
            <div className="netEditorLine">
              <Segmented
                label="Show for"
                onChange={setSide}
                options={TUNNEL_SIDES.map((option) => ({
                  label: asLabel(names[option]),
                  value: option,
                }))}
                value={side}
              />
              <Button busy={busy} onClick={() => void load()}>
                {preview ? "Update" : "Show"}
              </Button>
            </div>
            {outdated && (
              <Notice tone="warn">
                You changed something since. Update to see it here.
              </Notice>
            )}
            {error && (
              <Notice title="No preview" tone="bad">
                {error}
              </Notice>
            )}
            {busy && !preview && (
              <LoadingRows label="Preparing the preview" rows={3} />
            )}
            {end && (
              // An outdated text must not be copied by accident.
              <CodeBlock copyLabel={outdated ? null : "Copy"} wrap>
                {text || "Nothing for this server."}
              </CodeBlock>
            )}
          </>
        )}
      </div>
    </details>
  );
}
