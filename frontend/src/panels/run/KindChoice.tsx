import { useMediaQuery } from "../../components/dataGrid/gridState";
import { Segmented, Select, type Option } from "../../ui/controls";
import type { RunKind } from "./runForm";

const TYPED: ReadonlyArray<Option<RunKind>> = [
  { label: "Command", value: "command" },
  { label: "Script", value: "script" },
];

/** Every other kind of job, in the words of its button. */
const OTHER: readonly ChoiceGroup<RunKind>[] = [
  {
    label: "Server",
    options: [
      { label: "Backup", value: "backup" },
      { label: "Processes", value: "processes" },
      { label: "Users", value: "users" },
      { label: "Managed process", value: "managed-process" },
      { label: "vnStat traffic", value: "vnstat" },
    ],
  },
  {
    label: "Agent",
    options: [
      { label: "Update", value: "agent-check" },
      { label: "Download build", value: "agent-install" },
      { label: "Switch build", value: "agent-switch" },
      { label: "Roll back", value: "agent-roll-back" },
    ],
  },
];

/** Files are read on their own page; this comes from what was saved or run before. */
const READ_FILE: Option<RunKind> = { label: "Read a file", value: "read-file" };

/** What kind of job to run: all of them in sight, or in one list on a phone. */
export function KindChoice({
  kind,
  onChange,
}: {
  kind: RunKind;
  onChange: (kind: RunKind) => void;
}) {
  return (
    <GroupedChoice
      first={kind === "read-file" ? [...TYPED, READ_FILE] : TYPED}
      groups={OTHER}
      label="Kind of job"
      onChange={onChange}
      othersLabel="Other kinds"
      value={kind}
    />
  );
}

export type ChoiceGroup<T extends string> = {
  label: string;
  options: ReadonlyArray<Option<T>>;
};

/** One of many. On a phone the groups are a list beside the first ones. */
export function GroupedChoice<T extends string>({
  first,
  groups,
  label,
  onChange,
  othersLabel,
  value,
}: {
  first: ReadonlyArray<Option<T>>;
  groups: readonly ChoiceGroup<T>[];
  label: string;
  onChange: (value: T) => void;
  /** Names the list that holds the groups on a phone. */
  othersLabel: string;
  value: T;
}) {
  const phone = useMediaQuery("(max-width: 720px)");
  const other = groups.some(({ options }) =>
    options.some((option) => option.value === value),
  );
  return (
    <>
      <Segmented
        label={label}
        onChange={onChange}
        options={first}
        value={value}
      />
      {phone ? (
        <Select
          aria-label={othersLabel}
          className="runOtherKinds"
          data-active={other || undefined}
          onChange={(event) => onChange(event.target.value as T)}
          value={other ? value : ""}
        >
          <option disabled value="">
            {othersLabel}
          </option>
          {groups.map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
      ) : (
        groups.map((group) => (
          <span className="runKindGroup" key={group.label}>
            <span aria-hidden className="muted">
              {group.label}
            </span>
            <Segmented
              label={`${label}: ${group.label}`}
              onChange={onChange}
              options={group.options}
              value={value}
            />
          </span>
        ))
      )}
    </>
  );
}
