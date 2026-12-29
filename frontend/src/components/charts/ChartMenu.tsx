import { ChartLine, Download, EllipsisVertical, Table2 } from "lucide-react";
import { IconButton, Menu } from "../../ui/controls";

/** What a reader can do with a chart beyond looking at it. */
export function ChartMenu({
  asTable,
  fit,
  label,
  onAsTableChange,
  onExport,
  onFitChange,
}: {
  asTable: boolean;
  /** The value axis covers only the data instead of starting at zero. */
  fit: boolean;
  label: string;
  onAsTableChange: (asTable: boolean) => void;
  onExport?: () => void;
  onFitChange: (fit: boolean) => void;
}) {
  return (
    <Menu
      items={[
        {
          icon: asTable ? ChartLine : Table2,
          key: "table",
          label: asTable ? "Show as chart" : "Show as table",
          onSelect: () => onAsTableChange(!asTable),
        },
        onExport
          ? { icon: Download, label: "Export CSV", onSelect: onExport }
          : null,
        asTable
          ? null
          : {
              checked: fit,
              label: "Fit scale to data",
              onSelect: () => onFitChange(!fit),
              separatorBefore: true,
            },
      ]}
      label={`${label} options`}
      trigger={
        <IconButton
          icon={EllipsisVertical}
          label={`${label} options`}
          size="sm"
          tooltip="Chart options"
        />
      }
    />
  );
}
