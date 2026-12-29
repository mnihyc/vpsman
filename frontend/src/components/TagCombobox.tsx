import * as PopoverPrimitive from "@radix-ui/react-popover";
import { Plus, Tag as TagIcon } from "lucide-react";
import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useServers } from "../console/navigation";
import {
  knownTags,
  matchingTags,
  splitTagText,
  tagNameError,
  type TagLimits,
} from "../tagNames";
import "./tagInput.css";

const SHOWN_SUGGESTIONS = 50;

type Choice = { create: boolean; detail: string; name: string };

/**
 * A text field that offers the tags already in use. Enter takes the marked
 * suggestion; a comma or a space ends a tag exactly as it was typed.
 */
export function TagCombobox({
  autoFocus,
  commitOnBlur,
  disabled,
  exclude,
  id,
  label,
  limits,
  onBackspace,
  onPick,
  placeholder = "Add a tag",
  ...described
}: {
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  autoFocus?: boolean;
  /** Keeps typed text as a tag when the field is left. Only for drafts. */
  commitOnBlur: boolean;
  disabled?: boolean;
  exclude: readonly string[];
  id?: string;
  /** Accessible name when no Field label points at the input. */
  label?: string;
  limits: TagLimits;
  /** Backspace in the empty field. */
  onBackspace?: () => void;
  onPick: (tags: string[]) => void;
  placeholder?: string;
}) {
  const { byId } = useServers();
  const known = useMemo(() => knownTags(byId.values()), [byId]);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const shellRef = useRef<HTMLSpanElement>(null);
  const generated = useId();
  const listId = `${id ?? generated}-suggestions`;
  const typed = text.trim();
  const choices = useMemo<Choice[]>(() => {
    const matches = matchingTags(known, typed, exclude)
      .slice(0, SHOWN_SUGGESTIONS)
      .map((tag) => ({
        create: false,
        detail: `${tag.count} ${tag.count === 1 ? "server" : "servers"}`,
        name: tag.name,
      }));
    const isNew =
      typed !== "" &&
      !exclude.includes(typed) &&
      !known.some((tag) => tag.name === typed) &&
      tagNameError(typed, limits) === null;
    return isNew
      ? [...matches, { create: true, detail: "New tag", name: typed }]
      : matches;
  }, [exclude, known, limits, typed]);
  const activeChoice = choices[Math.min(active, choices.length - 1)];

  function reset() {
    setText("");
    setActive(0);
  }

  function pick(tags: string[]) {
    reset();
    const added = tags.filter((tag) => !exclude.includes(tag));
    if (added.length > 0) onPick(added);
  }

  function handleChange(value: string) {
    setActive(0);
    setOpen(true);
    if (/[\s,]/.test(value.trimStart())) pick(splitTagText(value));
    else setText(value.trimStart());
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (!open || choices.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive(
        (current) => (current + step + choices.length) % choices.length,
      );
      return;
    }
    if (event.key === "Enter") {
      if (typed === "" && !open) return;
      event.preventDefault();
      if (open && activeChoice) pick([activeChoice.name]);
      else if (typed) pick([typed]);
      return;
    }
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      return;
    }
    if (event.key === "Backspace" && text === "") onBackspace?.();
  }

  return (
    <PopoverPrimitive.Root
      onOpenChange={setOpen}
      open={open && !disabled && choices.length > 0}
    >
      <PopoverPrimitive.Anchor asChild>
        <span className="tagCombobox" ref={shellRef}>
          <input
            {...described}
            aria-activedescendant={
              open && activeChoice ? optionId(listId, activeChoice) : undefined
            }
            aria-autocomplete="list"
            aria-controls={listId}
            aria-expanded={open && choices.length > 0}
            aria-label={label}
            autoComplete="off"
            autoFocus={autoFocus}
            disabled={disabled}
            id={id}
            onBlur={() => {
              setOpen(false);
              if (commitOnBlur && typed) pick([typed]);
            }}
            onChange={(event) => handleChange(event.target.value)}
            onClick={() => setOpen(true)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            role="combobox"
            spellCheck={false}
            value={text}
          />
        </span>
      </PopoverPrimitive.Anchor>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          className="menu tagSuggestions"
          collisionPadding={12}
          data-overlay-part=""
          onCloseAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => {
            if (shellRef.current?.contains(event.target as Node)) {
              event.preventDefault();
            }
          }}
          onOpenAutoFocus={(event) => event.preventDefault()}
          // The list inside is what a screen reader should find, not a dialog.
          role="presentation"
          sideOffset={5}
        >
          <ul aria-label="Tag suggestions" id={listId} role="listbox">
            {choices.map((choice, index) => {
              const Icon = choice.create ? Plus : TagIcon;
              return (
                <li
                  aria-selected={choice === activeChoice}
                  className="menuItem"
                  data-highlighted={choice === activeChoice ? "" : undefined}
                  id={optionId(listId, choice)}
                  key={`${choice.create}:${choice.name}`}
                  // Keeps the focus, and with it the typed text, in the field.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pick([choice.name])}
                  onMouseMove={() => setActive(index)}
                  ref={(element) => {
                    if (choice === activeChoice) {
                      element?.scrollIntoView({ block: "nearest" });
                    }
                  }}
                  role="option"
                >
                  <Icon aria-hidden />
                  <span className="menuItemText tagSuggestion">
                    <span>
                      {choice.create ? `Create "${choice.name}"` : choice.name}
                    </span>
                    <small>{choice.detail}</small>
                  </span>
                </li>
              );
            })}
          </ul>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

function optionId(listId: string, choice: Choice): string {
  return `${listId}-${choice.create ? "new" : "tag"}-${choice.name}`;
}
