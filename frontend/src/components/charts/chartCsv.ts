import type { ChartFrame } from "./frame";

/**
 * Visible series with ISO times and the stored numbers, so a spreadsheet gets
 * exact values. Column names carry the stored unit where it differs.
 */
export function chartCsv(
  frame: ChartFrame,
  columns: ReadonlyArray<{ column: number; name: string }>,
): string {
  const rows = [
    ["timestamp", ...columns.map((column) => column.name)],
    ...frame.times.flatMap((unix, index) =>
      frame.sampled[index]
        ? [
            [
              new Date(unix * 1000).toISOString(),
              ...columns.map(
                (column) => frame.columns[column.column][index] ?? "",
              ),
            ],
          ]
        : [],
    ),
  ];
  return rows.map((row) => row.map(csvCell).join(",")).join("\n");
}

function csvCell(value: number | string): string {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function downloadText(
  fileName: string,
  text: string,
  type: string,
): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.download = fileName;
  link.href = url;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
