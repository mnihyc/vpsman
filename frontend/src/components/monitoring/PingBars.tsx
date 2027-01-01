import { Fragment } from "react";
import "./pingBars.css";

/** One bar: how long the answer took, and whether all of them came. */
export type PingCheck = {
  latencyMs: number | null;
  /** 0 to 1. Null when nothing was checked in that time. */
  lossRatio: number | null;
};

/** Below this share of the highest bar an answer would not be seen. */
const LOWEST_BAR = 0.25;

/**
 * The last checks side by side: taller is slower, amber lost some answers, and
 * a full red bar got none.
 */
export function PingBars({ checks }: { checks: readonly PingCheck[] }) {
  const made = checks.filter(({ lossRatio }) => lossRatio !== null);
  const slowest = Math.max(...made.map(({ latencyMs }) => latencyMs ?? 0));
  const height = ({ latencyMs, lossRatio }: PingCheck) =>
    lossRatio === 1 || latencyMs === null || slowest <= 0
      ? 1
      : Math.max(LOWEST_BAR, latencyMs / slowest);
  const lost = made.filter(({ lossRatio }) => (lossRatio ?? 0) > 0).length;
  return (
    <svg
      aria-label={
        lost > 0
          ? `Answers were lost in ${lost} of the last ${made.length} checks`
          : `All of the last ${made.length} checks were answered`
      }
      className="pingBars"
      preserveAspectRatio="none"
      role="img"
      viewBox={`0 0 ${checks.length * 4 - 1} 16`}
    >
      {checks.map((check, index) => (
        <Fragment key={index}>
          {check.lossRatio !== null && (
            <rect
              data-tone={
                check.lossRatio >= 1
                  ? "bad"
                  : check.lossRatio > 0
                    ? "warn"
                    : "ok"
              }
              height={16 * height(check)}
              width={3}
              x={index * 4}
              y={16 - 16 * height(check)}
            />
          )}
        </Fragment>
      ))}
    </svg>
  );
}
