import type { ReactNode } from "react";
import { LazyDetails } from "../../components/RequestDetails";
import type { DataPart, DataValue, StructuredResult } from "../../jobData";
import { durationText } from "../../jobLabels";
import { useByteCountFormatter } from "../../panelDisplay";
import { Facts } from "../../ui/display";
import { formatTime } from "../../utils";

/** More rows than this are for a spreadsheet, not for a page. */
const ROWS_SHOWN = 500;

/** What a structured result says, with every last value behind it. */
export function ResultData({
  children,
  result: { all, main, shortened },
}: {
  /** The same in words, for the results that have them. */
  children?: ReactNode;
  result: StructuredResult;
}) {
  return (
    <div className="jobData" tabIndex={0}>
      {children || <Parts parts={main} />}
      {(children || shortened) && (
        <LazyDetails label="All values">
          {() => (
            <div className="jobDataAll">
              <Parts parts={all} />
            </div>
          )}
        </LazyDetails>
      )}
    </div>
  );
}

function Parts({ parts }: { parts: readonly DataPart[] }) {
  return (
    <>
      {parts.map((part, index) => (
        <section key={index}>
          {part.title && <h3>{part.title}</h3>}
          {part.kind === "facts" ? (
            <Facts
              items={part.facts.map(({ label, value }) => ({
                label,
                value: <Value value={value} />,
              }))}
            />
          ) : (
            <DataTable part={part} />
          )}
        </section>
      ))}
    </>
  );
}

function DataTable({ part }: { part: Extract<DataPart, { kind: "table" }> }) {
  const numeric = part.columns.map((_, column) =>
    part.rows.every((row) => {
      const kind = row[column]?.kind;
      return kind === undefined || kind === "bytes" || kind === "number";
    }),
  );
  const more = part.rows.length - ROWS_SHOWN;
  return (
    <>
      <div className="tableScroll">
        <table className="plainTable">
          <thead>
            <tr>
              {part.columns.map((column, index) => (
                <th data-align={numeric[index] ? "end" : undefined} key={column}>
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {part.rows.slice(0, ROWS_SHOWN).map((row, index) => (
              <tr key={index}>
                {row.map((value, column) => (
                  <td
                    data-align={numeric[column] ? "end" : undefined}
                    key={part.columns[column]}
                  >
                    {value ? <Value value={value} /> : "–"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {more > 0 && (
        <p className="muted">
          {more} more {more === 1 ? "row" : "rows"}. Copy or download the result
          to see all.
        </p>
      )}
    </>
  );
}

function Value({ value }: { value: DataValue }) {
  const bytes = useByteCountFormatter();
  switch (value.kind) {
    case "bytes":
      return <>{bytes(value.value)}</>;
    case "code":
      return <code>{value.value}</code>;
    case "number":
      return <>{value.value}</>;
    case "seconds":
      return <>{durationText(value.value)}</>;
    case "text":
      return <>{value.value}</>;
    case "time":
      return <>{formatTime(value.value)}</>;
  }
}
