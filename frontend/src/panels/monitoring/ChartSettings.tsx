import { SlidersHorizontal } from "lucide-react";
import { useId, useMemo, useState } from "react";
import type { Detail } from "../../monitoring/compareState";
import { useServers } from "../../console/navigation";
import { errorText } from "../../errorText";
import { usePanelDisplaySettings } from "../../panelDisplay";
import {
  Button,
  Field,
  IconButton,
  Popover,
  Segmented,
  Select,
  TextInput,
} from "../../ui/controls";
import { exclusionText, isLeftOut } from "../../monitoring/ranking";
import { knownTags } from "../../tagNames";
import { Notice, Tag } from "../../ui/display";

/** The control plane accepts between 3 and 16 lines. */
const LINE_COUNTS = [3, 4, 5, 6, 8, 10, 12, 16];
/** What it keeps of the servers left out. */
const MOST_RULES = 50;
const MOST_RULE_BYTES = 128;

/** Choices about the chart itself. They are kept for this operator. */
export function ChartSettings({
  detail,
  onDetailChange,
}: {
  detail: Detail;
  onDetailChange: (detail: Detail) => void;
}) {
  const { preferences, preferencesSaving, updatePreferences } =
    usePanelDisplaySettings();
  const { name } = useServers();
  const [error, setError] = useState<string | null>(null);
  const leftOut = preferences.dashboard_curve_exclusions;

  /** Whether it was saved. */
  async function change(patch: Partial<typeof preferences>): Promise<boolean> {
    setError(null);
    try {
      await updatePreferences(patch);
      return true;
    } catch (failure) {
      setError(errorText(failure));
      return false;
    }
  }

  return (
    <Popover
      align="end"
      className="monSettings"
      label="Chart settings"
      trigger={
        <IconButton
          icon={SlidersHorizontal}
          label="Chart settings"
          variant="default"
        />
      }
    >
      <div className="field">
        <span className="fieldLabel">Detail</span>
        <Segmented
          label="Detail"
          onChange={onDetailChange}
          options={DETAILS}
          value={detail}
        />
        <span className="fieldHint">
          High shows shorter peaks and loads slower.
        </span>
      </div>
      {(
        ["dashboard_resource_top_limit", "dashboard_network_top_limit"] as const
      ).map((key) => (
        <Field
          key={key}
          hint="While no server is ticked."
          label={
            key === "dashboard_resource_top_limit"
              ? "Resource chart servers"
              : "Network and traffic servers"
          }
        >
          <Select
            disabled={preferencesSaving}
            onChange={(event) =>
              void change({
                [key]: Number(event.target.value),
              })
            }
            options={[...new Set([...LINE_COUNTS, preferences[key]])]
              .sort((left, right) => left - right)
              .map((count) => ({
                label: `Top ${count}`,
                value: String(count),
              }))}
            value={String(preferences[key])}
          />
        </Field>
      ))}
      <div className="field">
        <span className="fieldLabel">Left out of charts</span>
        {leftOut.length > 0 && (
          <>
            <span className="tags">
              {leftOut.map((rule) => (
                <Tag
                  key={rule}
                  onRemove={() =>
                    void change({
                      dashboard_curve_exclusions: leftOut.filter(
                        (entry) => entry !== rule,
                      ),
                    })
                  }
                  removeLabel={`Remove rule ${exclusionText(rule, name)}`}
                >
                  {exclusionText(rule, name)}
                </Tag>
              ))}
            </span>
            <Button
              busy={preferencesSaving}
              onClick={() => void change({ dashboard_curve_exclusions: [] })}
              variant="link"
            >
              Include all again
            </Button>
          </>
        )}
        <LeaveOut
          busy={preferencesSaving}
          onAdd={(rule) =>
            change({ dashboard_curve_exclusions: [...leftOut, rule] })
          }
          rules={leftOut}
        />
      </div>
      {error && (
        <Notice title="The setting was not saved" tone="bad">
          {error}
        </Notice>
      )}
    </Popover>
  );
}

/** Leaves out every server that has something in common, now and later. */
function LeaveOut({
  busy,
  onAdd,
  rules,
}: {
  busy: boolean;
  onAdd: (rule: string) => Promise<boolean>;
  rules: readonly string[];
}) {
  const { byId } = useServers();
  const [kind, setKind] = useState("tag");
  const [text, setText] = useState("");
  const suggestions = useId();
  const tags = useMemo(() => knownTags(byId.values()), [byId]);
  const rule = `${kind}:${text.trim()}`;
  const matching = text.trim()
    ? [...byId.values()].filter((server) => isLeftOut(server, [rule])).length
    : null;
  const problem =
    matching === null
      ? "Say which servers first"
      : rules.includes(rule)
        ? "This is left out already"
        : rules.length >= MOST_RULES
          ? `No more than ${MOST_RULES} can be kept. Remove one first.`
          : new TextEncoder().encode(rule).length > MOST_RULE_BYTES
            ? "This text is too long"
            : null;
  return (
    <form
      className="monLeaveOut"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!problem && (await onAdd(rule))) setText("");
      }}
    >
      <Select
        aria-label="Leave out servers by"
        onChange={(event) => setKind(event.target.value)}
        options={LEAVE_OUT_BY}
        value={kind}
      />
      <TextInput
        aria-label={LEAVE_OUT_BY.find(({ value }) => value === kind)?.label}
        list={kind === "tag" ? suggestions : undefined}
        onChange={(event) => setText(event.target.value)}
        value={text}
      />
      <datalist id={suggestions}>
        {tags.map((tag) => (
          <option key={tag.name} value={tag.name} />
        ))}
      </datalist>
      <Button busy={busy} disabledReason={problem} type="submit">
        Leave out
      </Button>
      <span className="fieldHint">
        {matching === null
          ? "To leave out a single server, use its menu in the list."
          : `${matching} of ${byId.size} servers match`}
      </span>
    </form>
  );
}

const LEAVE_OUT_BY: ReadonlyArray<{ label: string; value: string }> = [
  { label: "With the tag", value: "tag" },
  { label: "Name contains", value: "name" },
  { label: "ID starts with", value: "id" },
];

const DETAILS: ReadonlyArray<{ label: string; value: Detail }> = [
  { label: "Low", value: "low" },
  { label: "Normal", value: "normal" },
  { label: "High", value: "high" },
];
