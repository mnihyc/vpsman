import {
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { CountryFlag } from "../../components/CountryFlag";
import { useNavigation } from "../../console/navigation";
import { FleetOverview } from "../../servers/FleetOverview";
import { formatShare } from "../../servers/serverWords";
import type { ServerCounts, ServerRow } from "../../servers/serverRow";
import { useServersInState } from "../../servers/useServersInState";
import { followInApp, Select } from "../../ui/controls";
import { Dot, Meter, type Tone } from "../../ui/display";
import {
  changeHomeLayout,
  useHomeLayout,
  type BoardColor,
  type BoardGroup,
} from "./homeLayout";
import { HomeBlock } from "./HomeBlock";

const GROUPS: ReadonlyArray<{ label: string; value: BoardGroup }> = [
  { label: "By country", value: "country" },
  { label: "By provider", value: "provider" },
  { label: "By state", value: "state" },
  { label: "Not grouped", value: "none" },
];

const COLORS: ReadonlyArray<{ label: string; value: BoardColor }> = [
  { label: "Problems", value: "state" },
  { label: "CPU", value: "cpu" },
  { label: "Memory", value: "memory" },
  { label: "Disk", value: "disk" },
  { label: "Traffic quota", value: "traffic" },
];

/** Up to this many servers there is room to print every name. */
const NAMED_UP_TO = 18;

/**
 * The fleet in numbers, and every server as one cell. A healthy fleet is a
 * calm field, so the few cells that need a look stand out without reading.
 */
export function FleetBoard({
  complete,
  counts,
  highlight,
  onHighlight,
  rows,
}: {
  /** Everything that can show a problem is read. */
  complete: boolean;
  counts: ServerCounts;
  highlight: string | null;
  onHighlight: (id: string | null) => void;
  rows: ServerRow[];
}) {
  const { boardColor, boardGroup } = useHomeLayout();
  const { hrefOf, open } = useServersInState();
  const groups = useMemo(() => groupRows(rows, boardGroup), [boardGroup, rows]);
  const boardRef = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const named = rows.length <= NAMED_UP_TO;
  const shown = highlight ? rows.find((row) => row.id === highlight) : null;
  const focusId = rows.some((row) => row.id === focused)
    ? focused
    : groups[0]?.rows[0]?.id;

  function point(target: EventTarget | null) {
    const cell = (target as HTMLElement | null)?.closest<HTMLElement>(
      "[data-server]",
    );
    onHighlight(cell?.dataset.server ?? null);
    setAnchor(cell && !named ? cell.getBoundingClientRect() : null);
  }

  return (
    <HomeBlock
      actions={
        <span className="boardControls">
          <Select
            aria-label="Color the board by"
            controlSize="sm"
            onChange={(event) =>
              changeHomeLayout({
                boardColor: event.target.value as BoardColor,
              })
            }
            options={COLORS}
            value={boardColor}
          />
          <Select
            aria-label="Group the board"
            controlSize="sm"
            onChange={(event) =>
              changeHomeLayout({ boardGroup: event.target.value as BoardGroup })
            }
            options={GROUPS}
            value={boardGroup}
          />
        </span>
      }
      title="Fleet"
      wide
    >
      <FleetOverview
        complete={complete}
        counts={counts}
        hrefOf={hrefOf}
        onState={open}
        rows={rows}
      />
      <div
        aria-label="Servers"
        className="board"
        data-named={named || undefined}
        onBlur={() => point(null)}
        onFocus={(event) => {
          point(event.target);
          setFocused(
            (event.target as HTMLElement).closest<HTMLElement>("[data-server]")
              ?.dataset.server ?? null,
          );
        }}
        onKeyDown={(event) => moveFocus(event, boardRef.current)}
        onMouseLeave={() => point(null)}
        onMouseOver={(event) => point(event.target)}
        ref={boardRef}
        role="group"
        style={{ "--cell": `${cellSize(rows.length)}px` } as CSSProperties}
      >
        {groups.map((group) => (
          <div
            aria-label={group.label}
            className="boardGroup"
            key={group.id}
            role="group"
          >
            {boardGroup !== "none" && (
              <span className="boardGroupLabel">
                {boardGroup === "country" && (
                  <CountryFlag country={group.id} fallback="none" />
                )}
                {group.label}
                <small className="num">{group.rows.length}</small>
              </span>
            )}
            <div className="boardCells">
              {group.rows.map((row) => (
                <BoardCell
                  color={boardColor}
                  highlighted={row.id === highlight}
                  key={row.id}
                  named={named}
                  row={row}
                  tabbable={row.id === focusId}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
      <BoardKey color={boardColor} complete={complete} rows={rows} />
      {shown && anchor && <BoardCard anchor={anchor} row={shown} />}
    </HomeBlock>
  );
}

function BoardCell({
  color,
  highlighted,
  named,
  row,
  tabbable,
}: {
  color: BoardColor;
  highlighted: boolean;
  named: boolean;
  row: ServerRow;
  tabbable: boolean;
}) {
  const { openServer, serverHref } = useNavigation();
  const share = color === "state" ? null : shareOf(row, color);
  const description =
    color === "state"
      ? (row.reasons[0]?.text ?? row.state.label)
      : `${METRIC_LABEL[color]} ${share === null ? "–" : formatShare(share)} · ${row.state.label}`;
  const label = `${row.name}: ${description}`;
  return (
    <a
      aria-label={label}
      className="boardCell"
      data-highlighted={highlighted || undefined}
      data-server={row.id}
      data-shade={
        color === "state" ? undefined : share === null ? "none" : "share"
      }
      data-tone={color === "state" ? cellTone(row) : undefined}
      href={serverHref(row.id)}
      onClick={(event) => followInApp(event, () => openServer(row.id))}
      style={
        share === null
          ? undefined
          : ({
              "--share": `${Math.min(100, Math.round(share))}%`,
            } as CSSProperties)
      }
      tabIndex={tabbable ? 0 : -1}
    >
      {named && (
        <>
          <strong>{row.name}</strong>
          <small>{description}</small>
        </>
      )}
    </a>
  );
}

/** Follows the pointer: which server this is and how it is doing. */
function BoardCard({ anchor, row }: { anchor: DOMRect; row: ServerRow }) {
  const width = 260;
  const left = Math.min(
    Math.max(8, anchor.left + anchor.width / 2 - width / 2),
    window.innerWidth - width - 8,
  );
  const below = anchor.bottom + 190 < window.innerHeight;
  return createPortal(
    <div
      aria-hidden
      className="boardCard"
      style={{
        left,
        width,
        ...(below
          ? { top: anchor.bottom + 8 }
          : { bottom: window.innerHeight - anchor.top + 8 }),
      }}
    >
      <strong>{row.name}</strong>
      <span className="boardCardState" data-tone={cellTone(row)}>
        <Dot tone={row.reasons[0]?.tone ?? row.state.tone} />
        {row.reasons[0]?.text ?? row.state.label}
      </span>
      <dl>
        {(["cpu", "memory", "disk", "traffic"] as const).map((metric) => {
          const share = shareOf(row, metric);
          return (
            <div key={metric}>
              <dt>{METRIC_LABEL[metric]}</dt>
              <dd>
                {share === null ? (
                  <span className="muted">–</span>
                ) : (
                  <>
                    <Meter
                      label={METRIC_LABEL[metric]}
                      tone={row.tones[metric]}
                      value={share}
                    />
                    <span className="num">{formatShare(share)}</span>
                  </>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>,
    document.body,
  );
}

const METRIC_LABEL = {
  cpu: "CPU",
  disk: "Disk",
  memory: "Memory",
  traffic: "Traffic",
} as const;

function BoardKey({
  color,
  complete,
  rows,
}: {
  color: BoardColor;
  complete: boolean;
  rows: ServerRow[];
}) {
  if (color !== "state") {
    return (
      <p className="boardKey">
        0%
        <i aria-hidden className="boardScale" />
        100%
        <span className="boardKeyItem">
          <i aria-hidden className="boardSwatch" data-shade="none" />
          No value
        </span>
      </p>
    );
  }
  const counts = new Map<Tone, number>();
  for (const row of rows) {
    const tone = cellTone(row);
    counts.set(tone, (counts.get(tone) ?? 0) + 1);
  }
  const entries: Array<[Tone, string]> = [
    ["bad", "down or critical"],
    ["warn", "need a look"],
    ["off", "suspended"],
    ["ok", complete ? "fine" : "online"],
  ];
  return (
    <p className="boardKey">
      {entries.map(
        ([tone, text]) =>
          counts.has(tone) && (
            <span className="boardKeyItem" key={tone}>
              <i aria-hidden className="boardSwatch" data-tone={tone} />
              {counts.get(tone)} {text}
            </span>
          ),
      )}
    </p>
  );
}

function cellTone(row: ServerRow): Tone {
  if (row.reasons[0]) return row.reasons[0].tone;
  return row.state.key === "suspended" ? "off" : "ok";
}

function shareOf(
  row: ServerRow,
  metric: Exclude<BoardColor, "state">,
): number | null {
  switch (metric) {
    case "cpu":
      return row.metrics.cpuPercent;
    case "disk":
      return row.metrics.disk?.percent ?? null;
    case "memory":
      return row.metrics.memory?.percent ?? null;
    case "traffic":
      return row.traffic.percent;
  }
}

/** Bigger cells while there is room, smaller ones for very large fleets. */
function cellSize(count: number): number {
  if (count <= 60) return 30;
  if (count <= 160) return 24;
  return count <= 500 ? 18 : 13;
}

type BoardGroupRows = { id: string; label: string; rows: ServerRow[] };

function groupRows(rows: ServerRow[], by: BoardGroup): BoardGroupRows[] {
  if (by === "none") return [{ id: "all", label: "All servers", rows }];
  const groups = new Map<string, BoardGroupRows>();
  for (const row of rows) {
    const [id, label] =
      by === "state"
        ? [row.state.key, row.state.label]
        : [row[by] ?? "", row[by] ?? `No ${by}`];
    const group = groups.get(id) ?? { id, label, rows: [] };
    group.rows.push(row);
    groups.set(id, group);
  }
  return [...groups.values()].sort(
    (left, right) =>
      Number(left.id === "") - Number(right.id === "") ||
      right.rows.length - left.rows.length ||
      left.label.localeCompare(right.label),
  );
}

/** Arrow keys move between cells the way they look on screen. */
function moveFocus(
  event: KeyboardEvent<HTMLElement>,
  board: HTMLElement | null,
) {
  const from = document.activeElement as HTMLElement | null;
  if (!board || !from?.matches("[data-server]")) return;
  const cells = [...board.querySelectorAll<HTMLElement>("[data-server]")];
  const index = cells.indexOf(from);
  let next: HTMLElement | undefined;
  if (event.key === "ArrowRight") next = cells[index + 1];
  else if (event.key === "ArrowLeft") next = cells[index - 1];
  else if (event.key === "Home") next = cells[0];
  else if (event.key === "End") next = cells[cells.length - 1];
  else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    const here = from.getBoundingClientRect();
    const down = event.key === "ArrowDown";
    let best = Number.POSITIVE_INFINITY;
    for (const cell of cells) {
      const box = cell.getBoundingClientRect();
      const rows = down ? box.top - here.top : here.top - box.top;
      if (rows < here.height / 2) continue;
      const distance = rows * 4 + Math.abs(box.left - here.left);
      if (distance < best) {
        best = distance;
        next = cell;
      }
    }
  } else return;
  if (!next) return;
  event.preventDefault();
  next.focus();
}
