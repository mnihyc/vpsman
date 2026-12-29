import { useState } from "react";

/**
 * The parts of a value that is kept as one text. They stay as they were entered
 * while they still make the current text: a unit is remembered although no
 * amount is there yet.
 */
export function useParts<Parts extends object>(
  { onChange, value }: { onChange: (text: string) => void; value: string },
  read: (text: string) => Parts,
  write: (parts: Parts) => string,
) {
  const [draft, setDraft] = useState(() => ({
    parts: read(value),
    text: value,
  }));
  const parts = draft.text === value ? draft.parts : read(value);
  function change(next: Partial<Parts>) {
    const changed = { ...parts, ...next };
    const text = write(changed);
    setDraft({ parts: changed, text });
    onChange(text);
  }
  return [parts, change] as const;
}
