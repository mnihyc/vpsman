import { ChevronRight, Ellipsis } from "lucide-react";
import { useMemo, useState, type KeyboardEvent } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import type { ResultGroup } from "../../jobResults";
import { serverCount } from "../../runTargets";
import { ResultTable } from "./ResultTable";
import type {
  JobTargetRecord,
  JobOutputComparisonRecord,
  JobOutputCompareMode,
} from "../../types";
import { Button, IconButton, Menu, SearchInput } from "../../ui/controls";
import { Dot } from "../../ui/display";

/** Groups up to this size are open, so the common case needs no click. */
const OPEN_UP_TO = 5;
/** A page of names; more are shown on request. */
const NAMES_SHOWN = 200;

/**
 * Every server of a job, grouped by how it ended and by what it wrote, so
 * "90 the same, 2 different, 1 failed" is visible without opening anything.
 */
export function JobResults({
  jobId,
  targets,
  comparison,
  compare,
  comparing,
  comparisonMode,
  groups,
  onSelect,
  selected,
}: {
  jobId: string;
  targets: JobTargetRecord[];
  comparison: JobOutputComparisonRecord | null;
  /** Null while the output cannot be compared yet. */
  compare: ((mode: JobOutputCompareMode) => void) | null;
  comparing: boolean;
  comparisonMode: JobOutputCompareMode;
  groups: readonly ResultGroup[];
  onSelect: (clientId: string) => void;
  selected: string | null;
}) {
  const { name } = useServers();
  const { readJobDetails } = useConsole().permissions;
  const [query, setQuery] = useState("");
  const [table, setTable] = useState(false);
  const targetText = useMemo(() => {
    const previews = new Map<string, string>();
    for (const group of comparison?.groups ?? []) {
      for (const id of group.client_ids)
        previews.set(id, group.preview + " " + group.output_digest_hex);
    }
    return new Map(
      targets.map((target) => [
        target.client_id,
        [
          target.status,
          target.message,
          target.exit_code,
          target.started_at,
          target.completed_at,
          previews.get(target.client_id),
        ].join(" "),
      ]),
    );
  }, [comparison, targets]);
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const shown = useMemo(() => {
    if (words.length === 0) return groups;
    return groups.flatMap((group) => {
      const clientIds = group.clientIds.filter((id) => {
        const text = [
          name(id),
          id,
          group.look.label,
          group.reason,
          group.preview,
          targetText.get(id),
        ]
          .join(" ")
          .toLocaleLowerCase();
        return words.every((word) => text.includes(word));
      });
      return clientIds.length > 0 ? [{ ...group, clientIds }] : [];
    });
    // `words` is derived from the query on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, name, query, targetText]);

  function moveBy(event: KeyboardEvent<HTMLElement>) {
    const step =
      event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    const rows = [
      ...event.currentTarget.querySelectorAll<HTMLElement>("[data-server]"),
    ];
    const from = rows.findIndex((row) => row.contains(document.activeElement));
    const next = rows[from < 0 ? 0 : from + step];
    if (!next?.dataset.server) return;
    event.preventDefault();
    next.focus();
    onSelect(next.dataset.server);
  }

  return (
    <div className="jobResults">
      <div className="jobResultsHead">
        <SearchInput
          label={
            readJobDetails
              ? "Find a server or output"
              : "Find a server or status"
          }
          onChange={setQuery}
          value={query}
        />
        {compare && (
          <Menu
            header="Group servers whose output is"
            items={[
              {
                checked: comparisonMode === "binary",
                label: "Exactly the same",
                onSelect: () => compare("binary"),
              },
              {
                checked: comparisonMode === "text",
                description: "Ignores line endings and spaces at the end",
                label: "The same text",
                onSelect: () => compare("text"),
              },
              {
                label: "Compare again",
                onSelect: () => compare(comparisonMode),
                separatorBefore: true,
              },
            ]}
            label="How output is compared"
            trigger={
              <IconButton
                busy={comparing}
                icon={Ellipsis}
                label="How output is compared"
              />
            }
          />
        )}
      </div>
      <Button size="sm" variant="link" onClick={() => setTable(true)}>
        {comparison
          ? `Compare results · ${comparison.group_count} ${comparison.group_count === 1 ? "group" : "groups"}`
          : "Results table"}
      </Button>
      {table && (
        <ResultTable
          jobId={jobId}
          targets={targets}
          comparison={comparison}
          onClose={() => setTable(false)}
          onOpen={(id) => {
            setTable(false);
            onSelect(id);
          }}
        />
      )}
      <div
        aria-label="Results by server"
        className="jobResultsList"
        onKeyDown={moveBy}
        role="group"
      >
        {sectionsOf(shown).map(({ count, groups: inside, look }) => (
          <section aria-label={look.label} key={look.label}>
            <h2>
              <Dot pulse={look.active} tone={look.tone} />
              {look.label}
              <span>{count}</span>
            </h2>
            {inside.map((group) => (
              <ResultRows
                group={group}
                key={group.key}
                onSelect={onSelect}
                open={
                  words.length > 0 ||
                  look.tone === "bad" ||
                  group.clientIds.length <= OPEN_UP_TO
                }
                selected={selected}
              />
            ))}
          </section>
        ))}
        {shown.length === 0 && (
          <p className="jobResultsNone">
            {words.length > 0 ? "Nothing matches" : "No servers"}
          </p>
        )}
      </div>
    </div>
  );
}

type Section = {
  count: number;
  groups: ResultGroup[];
  look: ResultGroup["look"];
};

/** The groups come sorted, so those with the same outcome stand together. */
function sectionsOf(groups: readonly ResultGroup[]): Section[] {
  const sections: Section[] = [];
  for (const group of groups) {
    const last = sections[sections.length - 1];
    if (last?.look.label === group.look.label) {
      last.count += group.clientIds.length;
      last.groups.push(group);
    } else {
      sections.push({
        count: group.clientIds.length,
        groups: [group],
        look: group.look,
      });
    }
  }
  return sections;
}

function ResultRows({
  group,
  onSelect,
  open: startOpen,
  selected,
}: {
  group: ResultGroup;
  onSelect: (clientId: string) => void;
  open: boolean;
  selected: string | null;
}) {
  const { name } = useServers();
  const [toggled, setToggled] = useState<boolean | null>(null);
  const [all, setAll] = useState(false);
  const { clientIds, preview, reason } = group;
  const told = Boolean(preview || reason);
  if (clientIds.length === 1) {
    return (
      <ServerRow
        group={group}
        id={clientIds[0]}
        name={name(clientIds[0])}
        onSelect={onSelect}
        selected={selected === clientIds[0]}
      />
    );
  }
  const open = toggled ?? startOpen;
  const sorted = [...clientIds].sort((left, right) =>
    name(left).localeCompare(name(right), undefined, { numeric: true }),
  );
  return (
    <>
      {(told || !open) && (
        <button
          aria-expanded={open}
          className="jobGroupRow"
          onClick={() => {
            setToggled(!open);
            if (!open) onSelect(sorted[0]);
          }}
          type="button"
        >
          <ChevronRight aria-hidden data-open={open || undefined} />
          <strong>{serverCount(clientIds.length)}</strong>
          <ResultText group={group} />
        </button>
      )}
      {open &&
        sorted
          .slice(0, all ? undefined : NAMES_SHOWN)
          .map((id) => (
            <ServerRow
              id={id}
              key={id}
              name={name(id)}
              nested={told}
              onSelect={onSelect}
              selected={selected === id}
            />
          ))}
      {open && !all && sorted.length > NAMES_SHOWN && (
        <button
          className="jobResultsMore"
          onClick={() => setAll(true)}
          type="button"
        >
          Show all {sorted.length}
        </button>
      )}
    </>
  );
}

/** What went wrong gets a line of its own, the rest stays on one line. */
function ResultText({
  group: { look, preview, reason },
}: {
  group: ResultGroup;
}) {
  const problem = look.tone === "bad";
  return (
    <>
      <span className="jobRowText">
        {reason}
        {reason && preview && " "}
        {!problem && preview && <code>{preview}</code>}
      </span>
      {problem && preview && <code className="jobRowError">{preview}</code>}
    </>
  );
}

function ServerRow({
  group,
  id,
  name,
  nested,
  onSelect,
  selected,
}: {
  /** Given when the row stands for the whole group. */
  group?: ResultGroup;
  id: string;
  name: string;
  nested?: boolean;
  onSelect: (clientId: string) => void;
  selected: boolean;
}) {
  return (
    <button
      aria-current={selected || undefined}
      className="jobServerRow"
      data-nested={nested || undefined}
      data-server={id}
      onClick={() => onSelect(id)}
      type="button"
    >
      <span>{name}</span>
      {group && <ResultText group={group} />}
    </button>
  );
}
