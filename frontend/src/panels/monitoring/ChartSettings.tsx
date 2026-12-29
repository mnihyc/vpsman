import { SlidersHorizontal } from "lucide-react";
import { useState } from "react";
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
  TextArea,
} from "../../ui/controls";
import { isLeftOut } from "../../monitoring/ranking";
import { Notice, Tag } from "../../ui/display";

/** The control plane accepts between 3 and 16 lines. */
const LINE_COUNTS = [3, 4, 5, 6, 8, 10, 12, 16];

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
  const { byId, name } = useServers();
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const rules = [
    ...new Set(
      (draft ?? "")
        .split(/\r?\n/)
        .map((entry) => entry.trim())
        .filter(Boolean),
    ),
  ];
  const invalid =
    rules.length > 50 ||
    rules.some((rule) => new TextEncoder().encode(rule).length > 128);
  const affected =
    draft === null
      ? []
      : [...byId.values()].filter((agent) => isLeftOut(agent, rules));
  const leftOut = preferences.dashboard_curve_exclusions;
  /** Entries can also be tags or parts of names, written by hand. */
  const nameOf = (selector: string) => {
    if (selector.startsWith("keep:")) return `Keep ${name(selector.slice(5))}`;
    return selector.startsWith("exact:") ? name(selector.slice(6)) : selector;
  };

  async function change(patch: Partial<typeof preferences>) {
    setError(null);
    try {
      await updatePreferences(patch);
      if (patch.dashboard_curve_exclusions) setDraft(null);
    } catch (failure) {
      setError(errorText(failure));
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
        {draft !== null ? (
          <>
            <Field
              label="Exclusion rules"
              hint="One per line. Use exact: for one ID, id: for a prefix, keep: for an exception, or tag:, provider:, country: and name:."
              error={
                invalid
                  ? "Use at most 50 rules, each up to 128 bytes."
                  : undefined
              }
            >
              <TextArea
                rows={5}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
              />
            </Field>
            <span className="fieldHint">
              {affected.length} of {byId.size} servers left out
            </span>
            <div className="btnRow">
              <Button size="sm" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant="primary"
                busy={preferencesSaving}
                disabled={invalid}
                onClick={() =>
                  void change({ dashboard_curve_exclusions: rules })
                }
              >
                Save rules
              </Button>
            </div>
          </>
        ) : leftOut.length === 0 ? (
          <span className="fieldHint">
            None. Use the menu of a server in the list, for example for a test
            server that is always busy.
          </span>
        ) : (
          <>
            <span className="tags">
              {leftOut.map((selector) => (
                <Tag
                  key={selector}
                  onRemove={() =>
                    void change({
                      dashboard_curve_exclusions: leftOut.filter(
                        (entry) => entry !== selector,
                      ),
                    })
                  }
                  removeLabel={`Remove rule ${nameOf(selector)}`}
                >
                  {nameOf(selector)}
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
      </div>
      {draft === null && (
        <Button size="sm" onClick={() => setDraft(leftOut.join("\n"))}>
          Edit exclusion rules
        </Button>
      )}
      {error && (
        <Notice title="The setting was not saved" tone="bad">
          {error}
        </Notice>
      )}
    </Popover>
  );
}

const DETAILS: ReadonlyArray<{ label: string; value: Detail }> = [
  { label: "Low", value: "low" },
  { label: "Normal", value: "normal" },
  { label: "High", value: "high" },
];
