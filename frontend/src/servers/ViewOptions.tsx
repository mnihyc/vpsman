import { SlidersHorizontal } from "lucide-react";
import {
  useMediaQuery,
  type ConsoleDataGridColumn,
} from "../components/ConsoleDataGrid";
import {
  Button,
  Field,
  IconButton,
  Popover,
  Segmented,
  Select,
} from "../ui/controls";
import { groupingOptions, type Grouping, type ListView } from "./listView";
import type { ServerRow } from "./serverRow";

/** Orders that answer a question; the rest is one click on a column header. */
const SORT_CHOICES: ReadonlyArray<{
  desc: boolean;
  id: string;
  label: string;
}> = [
  { desc: false, id: "status", label: "Needs attention first" },
  { desc: false, id: "name", label: "Name" },
  { desc: true, id: "cpu", label: "CPU" },
  { desc: true, id: "load", label: "Load" },
  { desc: true, id: "load_core", label: "Load per core" },
  { desc: true, id: "memory", label: "Memory, share" },
  { desc: true, id: "memory_used", label: "Memory, amount" },
  { desc: true, id: "disk", label: "Disk, share" },
  { desc: true, id: "disk_used", label: "Disk, amount" },
  { desc: true, id: "network", label: "Network speed" },
  { desc: true, id: "traffic", label: "Traffic, share of the quota" },
  { desc: true, id: "traffic_used", label: "Traffic, amount" },
  { desc: true, id: "connections", label: "Connections" },
  { desc: false, id: "location", label: "Location" },
  { desc: false, id: "provider", label: "Provider" },
];

/** How the list looks. Every choice is remembered in this browser. */
export function ViewOptions({
  cards,
  columns,
  onCards,
  onChange,
  rows,
  view,
}: {
  cards: boolean;
  columns: ReadonlyArray<ConsoleDataGridColumn<ServerRow>>;
  onCards: (cards: boolean) => void;
  onChange: (patch: Partial<ListView>) => void;
  rows: readonly ServerRow[];
  view: ListView;
}) {
  const [sorting] = view.sorting;
  const groupings = groupingOptions(rows);
  const known = SORT_CHOICES.some((choice) => choice.id === sorting.id);
  const phone = useMediaQuery("(max-width: 720px)");
  return (
    <Popover
      align="end"
      label="View"
      trigger={
        phone ? (
          <IconButton icon={SlidersHorizontal} label="View" variant="default" />
        ) : (
          <Button icon={SlidersHorizontal}>View</Button>
        )
      }
    >
      <div className="srvViewOptions">
        <Segmented
          label="Show servers as"
          onChange={(value) => onCards(value === "cards")}
          options={[
            { label: "Table", value: "table" },
            { label: "Cards", value: "cards" },
          ]}
          value={cards ? "cards" : "table"}
        />
        {cards && (
          <Segmented
            label="Size of the cards"
            onChange={(cardSize) => onChange({ cardSize })}
            options={[
              { label: "Compact", value: "compact" },
              { label: "Detailed", value: "detailed" },
            ]}
            value={view.cardSize}
          />
        )}
        <Field label="Group">
          <Select
            onChange={(event) =>
              onChange({ grouping: event.target.value as Grouping })
            }
            options={
              groupings.some((option) => option.value === view.grouping)
                ? groupings
                : [
                    ...groupings,
                    {
                      label: `By ${view.grouping.replace(/^tag:/, "")}`,
                      value: view.grouping,
                    },
                  ]
            }
            value={view.grouping}
          />
        </Field>
        <Field label="Sort">
          <Select
            onChange={(event) => {
              const choice = SORT_CHOICES.find(
                (candidate) => candidate.id === event.target.value,
              );
              if (choice) {
                onChange({ sorting: [{ desc: choice.desc, id: choice.id }] });
              }
            }}
            options={[
              ...SORT_CHOICES.map(({ id, label }) => ({ label, value: id })),
              ...(known
                ? []
                : [
                    {
                      label:
                        columns.find((column) => column.id === sorting.id)
                          ?.header ?? sorting.id,
                      value: sorting.id,
                    },
                  ]),
            ]}
            value={sorting.id}
          />
        </Field>
      </div>
    </Popover>
  );
}
