import { Tag } from "../ui/display";
import { TAG_LIMITS, tagNameError, withTags, type TagLimits } from "../tagNames";
import { TagCombobox } from "./TagCombobox";
import "./tagInput.css";

/**
 * Tags of a draft, as chips, with suggestions from the tags already in use.
 * A tag the control plane would refuse stays visible and marked; show
 * `tagListError(value)` as the field's error and do not submit before it is
 * null.
 */
export function TagInput({
  disabled = false,
  id,
  label,
  limits = TAG_LIMITS,
  onChange,
  value,
  ...described
}: {
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  disabled?: boolean;
  id?: string;
  /** Accessible name when no Field label points at the input. */
  label?: string;
  limits?: TagLimits;
  onChange: (tags: string[]) => void;
  value: readonly string[];
}) {
  return (
    <span
      className="tagInput"
      data-disabled={disabled || undefined}
      data-invalid={described["aria-invalid"] || undefined}
    >
      {value.map((tag) => (
        <span
          data-invalid={tagNameError(tag, limits) !== null || undefined}
          key={tag}
        >
          <Tag
            onRemove={
              disabled
                ? undefined
                : () => onChange(value.filter((name) => name !== tag))
            }
          >
            {tag}
          </Tag>
        </span>
      ))}
      <TagCombobox
        {...described}
        commitOnBlur
        disabled={disabled}
        exclude={value}
        id={id}
        label={label}
        limits={limits}
        onBackspace={() => onChange(value.slice(0, -1))}
        onPick={(tags) => onChange(withTags(value, tags))}
        placeholder={value.length === 0 ? "Add tags, for example role:edge" : ""}
      />
    </span>
  );
}
