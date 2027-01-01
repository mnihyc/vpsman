import { EyeOff } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useServers } from "../../console/navigation";
import { errorText } from "../../errorText";
import { usePanelDisplaySettings } from "../../panelDisplay";
import {
  Button,
  IconButton,
  Popover,
  Select,
  TextInput,
} from "../../ui/controls";
import { exclusionText, isLeftOut } from "../../monitoring/ranking";
import { knownTags } from "../../tagNames";
import { Notice, Tag } from "../../ui/display";

/** What the control plane keeps of the servers left out. */
const MOST_RULES = 50;
const MOST_RULE_BYTES = 128;

/**
 * Rules for servers that charts skip, kept for this operator. The button says
 * how many servers are missing, the rules themselves are rarely changed.
 */
export function LeftOutServers({
  count,
}: {
  /** Servers of the list that the charts skip. */
  count: number;
}) {
  const { preferences, preferencesSaving, updatePreferences } =
    usePanelDisplaySettings();
  const { name } = useServers();
  const [error, setError] = useState<string | null>(null);
  const rules = preferences.dashboard_curve_exclusions;

  /** Whether it was saved. */
  async function change(next: string[]): Promise<boolean> {
    setError(null);
    try {
      await updatePreferences({ dashboard_curve_exclusions: next });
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
      label="Left out of charts"
      trigger={
        count > 0 ? (
          <Button icon={EyeOff} tooltip="Servers that charts skip">
            {count.toLocaleString("en")} left out
          </Button>
        ) : (
          <IconButton
            icon={EyeOff}
            label="Leave servers out of charts"
            variant="default"
          />
        )
      }
    >
      <div className="field">
        <span className="fieldLabel">Left out of charts</span>
        {rules.length > 0 && (
          <>
            <span className="tags">
              {rules.map((rule) => (
                <Tag
                  key={rule}
                  onRemove={() =>
                    void change(rules.filter((entry) => entry !== rule))
                  }
                  removeLabel={`Remove rule ${exclusionText(rule, name)}`}
                >
                  {exclusionText(rule, name)}
                </Tag>
              ))}
            </span>
            <Button
              busy={preferencesSaving}
              onClick={() => void change([])}
              variant="link"
            >
              Include all again
            </Button>
          </>
        )}
        <LeaveOut
          busy={preferencesSaving}
          onAdd={(rule) => change([...rules, rule])}
          rules={rules}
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
