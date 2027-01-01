import { useMediaQuery } from "../../components/ConsoleDataGrid";
import { METRICS, type Metric, type MetricId } from "../../monitoring/metrics";
import { Segmented, Select } from "../../ui/controls";

const OPTIONS = METRICS.map((entry) => ({
  label: entry.label,
  value: entry.id,
}));

/** Every metric is one click away. A phone has no room for all their names. */
export function MetricChoice({
  metric,
  onChange,
}: {
  metric: Metric;
  onChange: (id: MetricId) => void;
}) {
  const phone = useMediaQuery("(max-width: 720px)");
  return phone ? (
    <Select
      aria-label="Metric"
      className="monMetric"
      onChange={(event) => onChange(event.target.value as MetricId)}
      options={OPTIONS}
      value={metric.id}
    />
  ) : (
    <Segmented
      label="Metric"
      onChange={onChange}
      options={OPTIONS}
      value={metric.id}
    />
  );
}
