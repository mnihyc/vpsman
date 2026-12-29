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
} from "../../ui/controls";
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
  const lines = preferences.dashboard_resource_top_limit;
  const leftOut = preferences.dashboard_curve_exclusions;
  /** Entries can also be tags or parts of names, written by hand. */
  const nameOf = (selector: string) => {
    const id = selector.replace(/^id:/, "");
    return byId.has(id) ? name(id) : selector;
  };

  async function change(patch: Partial<typeof preferences>) {
    setError(null);
    try {
      await updatePreferences(patch);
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
      <Field
        hint="Only while no server is ticked."
        label="Servers in the chart"
      >
        <Select
          disabled={preferencesSaving}
          onChange={(event) =>
            void change({
              dashboard_resource_top_limit: Number(event.target.value),
            })
          }
          options={[...new Set([...LINE_COUNTS, lines])]
            .sort((left, right) => left - right)
            .map((count) => ({
              label: `Top ${count}`,
              value: String(count),
            }))}
          value={String(lines)}
        />
      </Field>
      <div className="field">
        <span className="fieldLabel">Left out of charts</span>
        {leftOut.length === 0 ? (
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
                  removeLabel={`Include ${nameOf(selector)} again`}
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
