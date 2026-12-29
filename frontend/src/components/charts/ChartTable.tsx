import { ArrowDown, ArrowUp } from "lucide-react";
import { useState } from "react";
import type { ChartFrame } from "./frame";
import { formatSampleTime } from "./timeLabels";

/** The same numbers as text: for reading exact values, copying, and screen readers. */
export function ChartTable({
  columns,
  format,
  frame,
  label,
  stepSecs,
  timeZone,
}: {
  columns: ReadonlyArray<{ column: number; id: string; label: string }>;
  format: (value: number | null) => string;
  frame: ChartFrame;
  label: string;
  stepSecs?: number;
  timeZone: string | null;
}) {
  const [newestFirst, setNewestFirst] = useState(true);
  const rows = frame.times.flatMap((unix, index) =>
    frame.sampled[index] ? [{ index, unix }] : [],
  );
  if (newestFirst) rows.reverse();
  const Arrow = newestFirst ? ArrowDown : ArrowUp;
  return (
    <div className="chartTable" tabIndex={0}>
      <table>
        <caption className="srOnly">{label}</caption>
        <thead>
          <tr>
            <th
              aria-sort={newestFirst ? "descending" : "ascending"}
              scope="col"
            >
              <button
                onClick={() => setNewestFirst((current) => !current)}
                type="button"
              >
                Time
                <Arrow aria-hidden />
              </button>
            </th>
            {columns.map((column) => (
              <th key={column.id} scope="col">
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ index, unix }) => (
            <tr key={unix}>
              <th scope="row">{formatSampleTime(unix, stepSecs, timeZone)}</th>
              {columns.map((column) => (
                <td className="num" key={column.id}>
                  {format(frame.columns[column.column][index])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
