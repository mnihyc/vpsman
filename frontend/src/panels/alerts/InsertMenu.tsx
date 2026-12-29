import { ChevronDown } from "lucide-react";
import { Button, Menu } from "../../ui/controls";
import type { NamedValue } from "./checkValues";

/** Puts a value into a text without anyone having to know how it is written. */
export function InsertMenu({
  items,
  label,
  onInsert,
}: {
  items: readonly NamedValue[];
  label: string;
  onInsert: (text: string) => void;
}) {
  return (
    <Menu
      items={items.map((item) => ({
        description: <code>{item.text}</code>,
        key: item.text,
        label: item.label,
        onSelect: () => onInsert(item.text),
      }))}
      label={label}
      trigger={
        <Button iconRight={ChevronDown} size="sm" variant="quiet">
          {label}
        </Button>
      }
    />
  );
}

/** Replaces the selected part of a text field and leaves the cursor behind it. */
export function insertInto(
  field: HTMLInputElement | HTMLTextAreaElement | null,
  value: string,
  text: string,
  onChange: (value: string) => void,
) {
  const start = field?.selectionStart ?? value.length;
  const end = field?.selectionEnd ?? start;
  onChange(value.slice(0, start) + text + value.slice(end));
  // The menu gives focus back to its button first.
  window.setTimeout(() => {
    field?.focus();
    field?.setSelectionRange(start + text.length, start + text.length);
  });
}
