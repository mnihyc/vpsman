import "./diff.css";
import { useMemo } from "react";
import { counted } from "../text";
import { diffLines, type DiffLine } from "./lineDiff";

/** Beyond this nobody reads on, and the browser would slow down. */
const LINES_SHOWN = 3_000;

const SIGN: Record<DiffLine["kind"], string> = {
  added: "+",
  removed: "-",
  same: " ",
};

/** What changes from one text to another, line by line. */
export function DiffView({ after, before }: { after: string; before: string }) {
  const diff = useMemo(() => diffLines(before, after), [after, before]);
  const lines = diff.hunks.reduce((sum, hunk) => sum + hunk.length, 0);
  let left = LINES_SHOWN;
  return (
    <div className="remDiff">
      <p className="muted">{summary(diff)}</p>
      {diff.hunks.length > 0 && (
        <div aria-label="Changes" className="remDiffLines" role="group" tabIndex={0}>
          {diff.hunks.map((hunk, index) => {
            const shown = hunk.slice(0, Math.max(0, left));
            left -= shown.length;
            return shown.length === 0 ? null : (
              <div className="remDiffHunk" key={index}>
                {shown.map((line) => (
                  <div
                    data-kind={line.kind}
                    key={`${line.kind}${line.before ?? ""}:${line.after ?? ""}`}
                  >
                    <span aria-hidden className="num">
                      {line.after ?? line.before}
                    </span>
                    <span aria-hidden>{SIGN[line.kind]}</span>
                    <code>
                      {line.kind !== "same" && (
                        <span className="srOnly">
                          {line.kind === "added" ? "Added: " : "Removed: "}
                        </span>
                      )}
                      {line.text.replace(/\r$/, "␍") || " "}
                    </code>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}
      {lines > LINES_SHOWN && (
        <p className="muted">
          {counted(lines - LINES_SHOWN, "more line")} not shown.
        </p>
      )}
    </div>
  );
}

function summary({
  added,
  finalLineBreak,
  removed,
}: ReturnType<typeof diffLines>): string {
  const parts = [
    added > 0 && `${counted(added, "line")} added`,
    removed > 0 && `${counted(removed, "line")} removed`,
    finalLineBreak && `line break at the end ${finalLineBreak}`,
  ].filter(Boolean);
  return parts.length > 0 ? `${parts.join(", ")}.` : "No difference.";
}
