import { ChevronDown } from "lucide-react";
import { useMediaQuery } from "../../components/ConsoleDataGrid";
import { METRICS, type Metric, type MetricId } from "../../monitoring/metrics";
import { Button, Menu, Segmented, Select } from "../../ui/controls";

/** Metrics that stay in view; the others wait behind "More". */
const MAIN_METRICS: readonly MetricId[] = [
  "cpu",
  "load",
  "memory",
  "disk",
  "network",
  "traffic",
];

export function MetricChoice({
  metric,
  onChange,
}: {
  metric: Metric;
  onChange: (id: MetricId) => void;
}) {
  const phone = useMediaQuery("(max-width: 720px)");
  if (phone) {
    return (
      <Select
        aria-label="Metric"
        className="monMetric"
        onChange={(event) => onChange(event.target.value as MetricId)}
        options={METRICS.map((entry) => ({
          label: entry.label,
          value: entry.id,
        }))}
        value={metric.id}
      />
    );
  }
  const more = METRICS.filter((entry) => !MAIN_METRICS.includes(entry.id));
  const tucked = more.some((entry) => entry.id === metric.id);
  return (
    <div aria-label="Metric" className="rangePicker" role="group">
      <Segmented
        label="Main metrics"
        onChange={onChange}
        options={METRICS.filter((entry) => MAIN_METRICS.includes(entry.id)).map(
          (entry) => ({ label: entry.label, value: entry.id }),
        )}
        value={metric.id}
      />
      <Menu
        align="start"
        items={more.map((entry) => ({
          description: entry.help,
          label: entry.label,
          onSelect: () => onChange(entry.id),
        }))}
        label="More metrics"
        trigger={
          <Button iconRight={ChevronDown} pressed={tucked || undefined}>
            {tucked ? metric.label : "More"}
          </Button>
        }
      />
    </div>
  );
}
