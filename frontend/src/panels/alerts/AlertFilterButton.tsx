import { ListFilter } from "lucide-react";
import {
  alertCategoryLabel,
  alertSeverityLabel,
} from "../../alertPresentation";
import {
  ALERT_EVENT_CATEGORIES,
  ALERT_EVENT_SEVERITIES,
} from "../../generated/protocolContracts";
import { Button, Field, Popover, Select } from "../../ui/controls";

/** Less common filters in one place. The button says what is set. */
export function AlertFilterButton({
  category,
  onCategoryChange,
  onSeverityChange,
  severity,
}: {
  category: string;
  onCategoryChange: (category: string) => void;
  onSeverityChange: (severity: string) => void;
  severity: string;
}) {
  const set = [
    severity && alertSeverityLabel(severity),
    category && alertCategoryLabel(category),
  ].filter(Boolean);
  return (
    <Popover
      label="Filter alerts"
      trigger={
        <Button icon={ListFilter} pressed={set.length > 0}>
          {set.length > 0 ? set.join(", ") : "Filter"}
        </Button>
      }
    >
      <div className="alertForm alertFilter">
        <Field label="Severity">
          <Select
            onChange={(event) => onSeverityChange(event.target.value)}
            options={[
              { label: "Any severity", value: "" },
              ...[...ALERT_EVENT_SEVERITIES].reverse().map((value) => ({
                label: alertSeverityLabel(value),
                value,
              })),
            ]}
            value={severity}
          />
        </Field>
        <Field label="Kind">
          <Select
            onChange={(event) => onCategoryChange(event.target.value)}
            options={[
              { label: "Any kind", value: "" },
              ...ALERT_EVENT_CATEGORIES.map((value) => ({
                label: alertCategoryLabel(value),
                value,
              })),
            ]}
            value={category}
          />
        </Field>
        {set.length > 0 && (
          <Button
            onClick={() => {
              onSeverityChange("");
              onCategoryChange("");
            }}
            size="sm"
            variant="quiet"
          >
            Clear filter
          </Button>
        )}
      </div>
    </Popover>
  );
}
