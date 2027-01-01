import { Search } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ChangeEvent,
  type ClipboardEvent,
  type KeyboardEvent,
  type MutableRefObject,
  type MouseEvent,
  type Ref,
  type SyntheticEvent,
} from "react";
import { createPortal } from "react-dom";
import { controlPortal } from "../ui/controlPortal";
import { NumberedTextarea } from "./NumberedTextarea";
import type { AgentView, VpsRuleValueRecord } from "../types";
import { usePanelDisplaySettings } from "../panelDisplay";
import {
  agentsMatchingExpression,
  expressionReferencesVpsRules,
  parseSearchExpression,
  quoteSelectorValue,
  type SearchToken,
  statusNames,
  termMatchTitle,
  tokenizeSearchExpression,
  VPS_RULE_SEARCH_UNAVAILABLE_MESSAGE,
} from "../searchExpression";
import { searchProblem } from "../searchProblem";
import { useVpsRuleSearchContext } from "../vpsRuleSearchContext";
import {
  VPS_RULE_FIELD_DEFINITIONS,
  isVpsRuleKey,
  vpsRuleDefinition,
} from "../vpsRules";
import {
  clientIdSuffix,
  formatVpsName,
  type VpsNameDisplayMode,
} from "../utils";

export type SearchCompletion = {
  start: number;
  end: number;
  lookup?: { field: string; prefix: string };
  options: Array<{ value: string; label?: string; detail?: string; description?: string; continueCompletion?: boolean }>;
};

export type SearchCompletionProvider = (value: string, caretIndex: number) => SearchCompletion | null;

type SearchExpressionInputProps = {
  agents?: AgentView[];
  ariaLabel: string;
  className?: string;
  completionProvider?: SearchCompletionProvider;
  onCompletionLookup?: (lookup: SearchCompletion["lookup"]) => void;
  /**
   * Whether what is typed finds something. Then Enter keeps it, and a
   * suggestion has to be chosen. Told by `agents` where those are searched.
   */
  finds?: boolean;
  inputId?: string;
  inputRef?: Ref<HTMLElement>;
  metaDescription?: string | null;
  onChange: (value: string) => void;
  placeholder: string;
  showMatchCount?: boolean;
  showVerificationMessage?: boolean;
  /** A function is asked only while somebody types here. */
  suggestions?: string[] | (() => string[]);
  /**
   * Lists suggestions in the layout instead of over it, for a popover whose
   * next controls would otherwise be covered while typing.
   */
  suggestionsInline?: boolean;
  /**
   * Suggests values of a named field only, such as "country:". For a search
   * above its results: a plain word is answered there, under the suggestions.
   */
  suggestValuesOnly?: boolean;
  value: string;
  verification?: "checking" | "invalid" | "neutral";
  verificationMessage?: string | null;
  tooltipMessage?: string | null;
};

type DisplayToken = SearchToken;
type ExpressionTextControl = HTMLInputElement | HTMLTextAreaElement;

export function SearchExpressionInput({
  agents,
  ariaLabel,
  className = "",
  completionProvider,
  onCompletionLookup,
  finds,
  inputId,
  inputRef,
  metaDescription,
  onChange,
  placeholder,
  showMatchCount = false,
  showVerificationMessage = false,
  suggestions,
  suggestionsInline = false,
  suggestValuesOnly = false,
  value,
  verification = "neutral",
  verificationMessage,
  tooltipMessage,
}: SearchExpressionInputProps) {
  const { vpsNameDisplayMode } = usePanelDisplaySettings();
  const vpsRuleSearch = useVpsRuleSearchContext();
  const editorRef = useRef<ExpressionTextControl | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const previewRef = useRef<HTMLDivElement | null>(null);
  const [autocompleteOpen, setAutocompleteOpen] = useState(false);
  const [autocompleteStyle, setAutocompleteStyle] =
    useState<CSSProperties | null>(null);
  /** The suggestion that the arrow keys or the pointer went to. */
  const [markedSuggestion, setMarkedSuggestion] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  const [caretIndex, setCaretIndex] = useState(value.length);
  const generatedId = useId().replace(/:/g, "");
  const editorId = inputId ?? `search-expression-${generatedId}`;
  const autocompleteId = `${editorId}-suggestions`;
  const metaId = `${editorId}-status`;
  const parsed = parseSearchExpression(value);
  const referencesVpsRules = expressionReferencesVpsRules(value);
  const ruleEvidenceUnavailable =
    referencesVpsRules && !vpsRuleSearch.available;
  const displayTokens = useMemo(() => tokenizeForDisplay(value), [value]);
  // Native text inputs discard line breaks. Keep pasted multiline expressions
  // in a textarea so a # comment cannot consume the next condition on edit.
  const multiline = /[\r\n]/.test(value);
  const EditorElement = multiline ? NumberedTextarea : "input";
  const hasTokens = !parsed.error && displayTokens.some((token) => token.kind === "term");
  const completingVpsRules = shouldSuppressVpsRuleCompletionError(
    value,
    caretIndex,
    focused,
    autocompleteOpen,
  );
  const visibleParseError = completingVpsRules
    ? null
    : searchProblem(parsed.error);
  const matchedAgents =
    agents && !visibleParseError && !ruleEvidenceUnavailable
      ? agentsMatchingExpression(agents, value, vpsRuleSearch)
      : [];
  const offered = useMemo(
    () =>
      typeof suggestions === "function"
        ? focused
          ? suggestions()
          : []
        : (suggestions ?? []),
    [focused, suggestions],
  );
  const completion = useMemo(
    () => {
      const supplied = completionProvider?.(value, caretIndex);
      if (supplied) {
        return {
          start: supplied.start, end: supplied.end,
          lookup: supplied.lookup,
          fragment: value.slice(supplied.start, caretIndex),
          allowEmpty: true, ruleScoped: false,
          filtered: supplied.options.map((option) => ({
            ...staticCompletionOption(option.value),
            ...option, label: option.label ?? option.value,
          })),
        };
      }
      return buildCompletion(
        value,
        caretIndex,
        agents ?? [],
        offered,
        vpsNameDisplayMode,
        Boolean(agents),
        vpsRuleSearch.rules,
        vpsRuleSearch.available,
      );
    },
    [
      agents,
      completionProvider,
      caretIndex,
      offered,
      value,
      vpsNameDisplayMode,
      vpsRuleSearch.available,
      vpsRuleSearch.rules,
    ],
  );
  const completionLookupRef = useRef(onCompletionLookup);
  completionLookupRef.current = onCompletionLookup;
  useEffect(() => {
    completionLookupRef.current?.(focused && autocompleteOpen ? completion.lookup : undefined);
  }, [focused, autocompleteOpen, completion.lookup?.field, completion.lookup?.prefix]);
  const visibleSuggestions = completion.filtered.slice(
    0,
    completion.ruleScoped ? 20 : 8,
  );
  const matchTitle =
    agents && !parsed.error ? agentListTitle(matchedAgents) : undefined;
  const matchSummary = visibleParseError
    ? visibleParseError
    : ruleEvidenceUnavailable
      ? VPS_RULE_SEARCH_UNAVAILABLE_MESSAGE
      : completingVpsRules && parsed.error
        ? "Choose a value"
        : `${matchedAgents.length}/${agents?.length ?? 0}`;
  const metaText =
    visibleParseError || ruleEvidenceUnavailable
      ? matchSummary
      : (verificationMessage ?? matchSummary);
  const metaTitle = visibleParseError
    ? visibleParseError
    : ruleEvidenceUnavailable
      ? `${VPS_RULE_SEARCH_UNAVAILABLE_MESSAGE}. Reading them needs the permission to see configuration.`
      : (metaDescription ?? verificationMessage ?? matchTitle ?? matchSummary);
  const showVisibleMeta = Boolean(
    (!completionProvider && (ruleEvidenceUnavailable ||
    (visibleParseError && referencesVpsRules))) ||
    (showMatchCount && agents) ||
    (showVerificationMessage && verificationMessage),
  );
  const showMeta = showVisibleMeta || Boolean(verificationMessage);
  // What is typed in full needs no list, which would only cover the results.
  const typedInFull =
    visibleSuggestions.length === 1 &&
    !visibleSuggestions[0].continueCompletion &&
    visibleSuggestions[0].value.toLocaleLowerCase() ===
      completion.fragment.trim().toLocaleLowerCase();
  const autocompleteVisible =
    !typedInFull &&
    (suggestionsInline ? value.trim().length > 0 : focused) &&
    autocompleteOpen &&
    visibleSuggestions.length > 0 &&
    (!suggestValuesOnly || completion.fragment.includes(":")) &&
    (completion.allowEmpty || completion.fragment.trim().length > 0);
  // The one that Enter takes. What finds something is an answer already and
  // stays as it was typed. So does a word that is only like a field's name.
  const answered = agents
    ? matchedAgents.length > 0
    : (finds ??
      (Boolean(visibleSuggestions[0]?.continueCompletion) &&
        /^[\w.]+$/.test(completion.fragment)));
  const activeIndex =
    markedSuggestion === null
      ? answered
        ? -1
        : 0
      : Math.min(markedSuggestion, visibleSuggestions.length - 1);
  const activeSuggestion = visibleSuggestions[activeIndex] ?? null;
  const activeSuggestionId =
    autocompleteVisible && activeSuggestion
      ? `${autocompleteId}-option-${activeIndex}`
      : undefined;

  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!focused || !editor || document.activeElement === editor) return;
    editor.focus({ preventScroll: true });
    editor.setSelectionRange(caretIndex, caretIndex);
  }, [multiline]);

  useEffect(() => {
    if (!focused && !autocompleteOpen) {
      return;
    }
    function handleOutsidePress(event: Event) {
      const container = containerRef.current;
      const menu = menuRef.current;
      if (
        !container ||
        !event.target ||
        container.contains(event.target as Node) ||
        menu?.contains(event.target as Node)
      ) {
        return;
      }
      setAutocompleteOpen(false);
      setFocused(false);
    }
    // Closing an inline list moves what is below it, so wait for the click.
    const leave = suggestionsInline ? "click" : "pointerdown";
    document.addEventListener(leave, handleOutsidePress, true);
    return () => document.removeEventListener(leave, handleOutsidePress, true);
  }, [autocompleteOpen, focused, suggestionsInline]);

  useLayoutEffect(() => {
    if (!autocompleteVisible || suggestionsInline) {
      setAutocompleteStyle(null);
      return;
    }
    const updateAutocompletePosition = () => {
      const container = containerRef.current;
      if (!container) {
        return;
      }
      const rect = container.getBoundingClientRect();
      const margin = 8;
      const gap = 4;
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      if (
        rect.bottom <= margin ||
        rect.top >= viewportHeight - margin ||
        rect.right <= margin ||
        rect.left >= viewportWidth - margin
      ) {
        setAutocompleteOpen(false);
        return;
      }
      const below = Math.max(0, viewportHeight - rect.bottom - gap - margin);
      const above = Math.max(0, rect.top - gap - margin);
      const requiredHeight = Math.min(
        240,
        Math.max(40, visibleSuggestions.length * 42 + 8),
      );
      const openAbove = below < requiredHeight && above > below;
      const available = openAbove ? above : below;
      const maxHeight = Math.min(
        240,
        available,
        Math.max(0, viewportHeight - margin * 2),
      );
      const width = Math.min(
        Math.max(rect.width, 180),
        Math.max(0, viewportWidth - margin * 2),
      );
      const left = Math.min(
        Math.max(rect.left, margin),
        Math.max(margin, viewportWidth - width - margin),
      );
      setAutocompleteStyle({
        ...(openAbove
          ? { bottom: Math.max(viewportHeight - rect.top + gap, margin) }
          : {
              top: Math.min(
                Math.max(rect.bottom + gap, margin),
                Math.max(margin, viewportHeight - maxHeight - margin),
              ),
            }),
        left,
        maxHeight,
        width,
      });
    };
    updateAutocompletePosition();
    window.addEventListener("resize", updateAutocompletePosition);
    window.addEventListener("scroll", updateAutocompletePosition, true);
    return () => {
      window.removeEventListener("resize", updateAutocompletePosition);
      window.removeEventListener("scroll", updateAutocompletePosition, true);
    };
  }, [
    autocompleteVisible,
    completion.filtered.length,
    completion.fragment,
    suggestionsInline,
    visibleSuggestions.length,
  ]);

  useEffect(() => {
    setCaretIndex((current) => Math.min(current, value.length));
  }, [value]);

  useEffect(() => {
    if (!activeSuggestionId) {
      return;
    }
    document
      .getElementById(activeSuggestionId)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeSuggestionId]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const handleWheel = (event: globalThis.WheelEvent) => {
      const editor = editorRef.current;
      const preview = previewRef.current;
      const primaryView = preview ?? editor;
      if (
        !primaryView ||
        !scrollEditorByWheelDelta(primaryView, event.deltaX, event.deltaY)
      ) {
        return;
      }
      if (preview && editor) {
        editor.scrollLeft = Math.min(
          editor.scrollWidth - editor.clientWidth,
          preview.scrollLeft,
        );
      }
      event.preventDefault();
    };
    container.addEventListener("wheel", handleWheel, { passive: false });
    return () => container.removeEventListener("wheel", handleWheel);
  }, []);

  function bindEditor(element: ExpressionTextControl | null) {
    editorRef.current = element;
    assignRef(inputRef, element);
  }

  function focusInputAt(nextCaretIndex: number) {
    window.setTimeout(() => {
      const editor = editorRef.current;
      if (!editor) {
        return;
      }
      const boundedCaret = Math.max(
        0,
        Math.min(nextCaretIndex, editor.value.length),
      );
      editor.focus({ preventScroll: true });
      editor.setSelectionRange(boundedCaret, boundedCaret);
      scrollCaretIndexIntoView(editor, boundedCaret);
      setCaretIndex(boundedCaret);
    }, 0);
  }

  function syncInputCaret(editor: ExpressionTextControl) {
    const nextCaretIndex = Math.min(
      editor.selectionStart ?? editor.value.length,
      editor.value.length,
    );
    setCaretIndex(nextCaretIndex);
    scrollCaretIndexIntoView(editor, nextCaretIndex);
  }

  function commitInputValue(event: ChangeEvent<ExpressionTextControl>) {
    const editor = event.currentTarget;
    const nextValue = editor.value;
    const nextCaretIndex = Math.min(
      editor.selectionStart ?? nextValue.length,
      nextValue.length,
    );
    setCaretIndex(nextCaretIndex);
    setMarkedSuggestion(null);
    setAutocompleteOpen(true);
    setFocused(true);
    if (nextValue !== value) {
      onChange(nextValue);
    }
  }

  function handleKeyDown(event: KeyboardEvent<ExpressionTextControl>) {
    if (
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      (event.key === "ArrowDown" || event.key === "ArrowUp") &&
      visibleSuggestions.length > 0
    ) {
      event.preventDefault();
      setAutocompleteOpen(true);
      const count = visibleSuggestions.length;
      setMarkedSuggestion(
        event.key === "ArrowDown"
          ? (activeIndex + 1) % count
          : (Math.max(activeIndex, 0) - 1 + count) % count,
      );
      return;
    }
    if (!event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      if (event.key === "Home") {
        event.preventDefault();
        focusInputAt(0);
        return;
      }
      if (event.key === "End") {
        event.preventDefault();
        focusInputAt(event.currentTarget.value.length);
        return;
      }
    }
    if (event.key === "Enter") {
      const offersNone = !autocompleteVisible || !activeSuggestion;
      if (multiline && (offersNone || event.shiftKey)) return;
      event.preventDefault();
      if (
        autocompleteVisible &&
        activeSuggestion &&
        completion.fragment.trim()
      ) {
        applySuggestion(activeSuggestion);
      } else {
        const nextValue = value.trim();
        onChange(nextValue);
        setCaretIndex(nextValue.length);
        setAutocompleteOpen(false);
        focusInputAt(nextValue.length);
      }
      return;
    }
    if (event.key === "Escape") {
      setAutocompleteOpen(false);
      return;
    }
  }

  function handlePaste(event: ClipboardEvent<ExpressionTextControl>) {
    event.preventDefault();
    const editor = event.currentTarget;
    const start = editor.selectionStart ?? value.length;
    const end = editor.selectionEnd ?? start;
    const pastedText = event.clipboardData.getData("text/plain");
    const nextValue = `${value.slice(0, start)}${pastedText}${value.slice(end)}`;
    const nextCaretIndex = Math.min(
      start + pastedText.length,
      nextValue.length,
    );
    setCaretIndex(nextCaretIndex);
    setMarkedSuggestion(null);
    setAutocompleteOpen(true);
    setFocused(true);
    if (nextValue !== value) {
      onChange(nextValue);
    }
    focusInputAt(nextCaretIndex);
  }

  function handlePointerUpdate(event: MouseEvent<ExpressionTextControl>) {
    const editor = event.currentTarget;
    window.setTimeout(() => syncInputCaret(editor), 0);
  }

  function handleSelectionUpdate(event: SyntheticEvent<ExpressionTextControl>) {
    syncInputCaret(event.currentTarget);
  }

  function applySuggestion(suggestion: CompletionOption) {
    if (suggestion.disabled) {
      return;
    }
    const nextValue = applyCompletion(value, completion, suggestion);
    const nextCaretIndex = completion.start + suggestion.value.length;
    onChange(nextValue);
    setCaretIndex(nextCaretIndex);
    setAutocompleteOpen(Boolean(suggestion.continueCompletion));
    focusInputAt(nextCaretIndex);
  }

  const suggestionList = autocompleteVisible && (
    <div
      aria-label={`${ariaLabel} suggestions`}
      className="searchExpressionAutocomplete"
      data-inline={suggestionsInline || undefined}
      data-overlay-part={suggestionsInline ? undefined : ""}
      id={autocompleteId}
      ref={menuRef}
      role="listbox"
      style={autocompleteStyle ?? undefined}
    >
      {visibleSuggestions.map((suggestion, index) => (
        <button
          aria-selected={activeIndex === index}
          disabled={suggestion.disabled}
          id={`${autocompleteId}-option-${index}`}
          key={`${suggestion.value}:${suggestion.label}`}
          onClick={() => applySuggestion(suggestion)}
          onMouseDown={(event) => event.preventDefault()}
          onMouseMove={() => setMarkedSuggestion(index)}
          role="option"
          title={suggestion.description}
          tabIndex={-1}
          type="button"
        >
          <span>{suggestion.label}</span>
          {suggestion.detail ? <small>{suggestion.detail}</small> : null}
        </button>
      ))}
    </div>
  );

  const field = (
    <div
      className={`searchExpressionInput ${className} ${verification} ${multiline ? "multiline" : ""} ${focused ? "editing" : "previewing"} ${
        hasTokens ? "hasTokens" : ""
      }`.trim()}
      ref={containerRef}
      title={tooltipMessage ?? undefined}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          event.preventDefault();
          editorRef.current?.focus();
        }
      }}
    >
      <Search size={16} />
      <div className="searchExpressionBody">
        {!focused && !multiline && hasTokens && (
          <div
            className="searchExpressionPreview"
            ref={previewRef}
          >
            {displayTokens.map((token, index) => (
              <TokenFragment
                agents={agents}
                key={`${token.start}-${token.end}-${token.raw}`}
                token={token}
                trailingSpace={index < displayTokens.length - 1}
              />
            ))}
          </div>
        )}
        <EditorElement
          aria-activedescendant={activeSuggestionId}
          aria-autocomplete="list"
          aria-controls={autocompleteId}
          aria-describedby={showMeta ? metaId : undefined}
          aria-errormessage={
            showMeta &&
            (visibleParseError ||
              ruleEvidenceUnavailable ||
              verification === "invalid")
              ? metaId
              : undefined
          }
          aria-expanded={autocompleteVisible}
          aria-invalid={
            Boolean(visibleParseError) ||
            ruleEvidenceUnavailable ||
            verification === "invalid"
          }
          aria-label={ariaLabel}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          className="searchExpressionEditor"
          id={editorId}
          name={editorId}
          onBlur={() =>
            window.setTimeout(() => {
              if (document.activeElement !== editorRef.current) {
                if (!suggestionsInline) setAutocompleteOpen(false);
                setFocused(false);
              }
            }, 120)
          }
          onChange={commitInputValue}
          onClick={handlePointerUpdate}
          onFocus={(event) => {
            setAutocompleteOpen(true);
            setMarkedSuggestion(null);
            setFocused(true);
            syncInputCaret(event.currentTarget);
          }}
          onKeyDown={handleKeyDown}
          onKeyUp={handleSelectionUpdate}
          onMouseUp={handlePointerUpdate}
          onPaste={handlePaste}
          onSelect={handleSelectionUpdate}
          placeholder={placeholder}
          ref={bindEditor}
          role="combobox"
          rows={multiline ? 3 : undefined}
          spellCheck={false}
          tabIndex={0}
          type={multiline ? undefined : "text"}
          value={value}
        />
      </div>
      {!suggestionsInline &&
        autocompleteStyle &&
        createPortal(suggestionList, controlPortal(containerRef.current))}
      {showVisibleMeta ? (
        <span
          className={
            visibleParseError || ruleEvidenceUnavailable
              ? "searchExpressionMeta errorText"
              : "searchExpressionMeta"
          }
          id={metaId}
          aria-label={metaDescription ?? metaText}
          title={metaTitle}
        >
          {metaText}
        </span>
      ) : verificationMessage ? (
        <span className="srOnly" id={metaId}>
          {verificationMessage}
        </span>
      ) : null}
      <span aria-live="polite" className="srOnly">
        {autocompleteVisible
          ? `${visibleSuggestions.length} search suggestion${visibleSuggestions.length === 1 ? "" : "s"}`
          : ""}
      </span>
    </div>
  );
  return (
    <>
      {field}
      {suggestionsInline && suggestionList}
    </>
  );
}

function TokenFragment({
  agents,
  token,
  trailingSpace,
}: {
  agents?: AgentView[];
  token: DisplayToken;
  trailingSpace: boolean;
}) {
  return (
    <>
      <SearchExpressionTokenView agents={agents} token={token} />
      {trailingSpace ? " " : null}
    </>
  );
}

function SearchExpressionTokenView({
  agents,
  token,
}: {
  agents?: AgentView[];
  token: DisplayToken;
}) {
  const vpsRuleSearch = useVpsRuleSearchContext();
  if (token.kind === "comment") {
    return <span className="searchExpressionComment">{token.raw}</span>;
  }
  if (token.kind !== "term") {
    return <span className="searchExpressionOperator">{token.raw}</span>;
  }
  return (
    <span
      className="searchExpressionChip"
      title={agents ? termMatchTitle(token, agents, vpsRuleSearch) : token.raw}
    >
      <span>{token.raw}</span>
    </span>
  );
}

type CompletionState = {
  lookup?: SearchCompletion["lookup"];
  allowEmpty?: boolean;
  end: number;
  filtered: CompletionOption[];
  fragment: string;
  start: number;
  ruleScoped: boolean;
};

type CompletionOption = {
  description?: string;
  continueCompletion?: boolean;
  detail?: string;
  disabled?: boolean;
  label: string;
  matchText: string;
  namespace: string | null;
  selectorValue: string;
  value: string;
};

const ALWAYS_VISIBLE_VPS_SELECTOR_SUGGESTIONS = ["*", "id:*"];
const COMMON_VPS_STATUSES = [
  "online",
  "stale",
  "offline",
  "never",
  "revoked",
];
const COMMON_VPS_SELECTOR_SUGGESTIONS = [
  "untagged",
  ...COMMON_VPS_STATUSES.flatMap((status) => [
    `status:${status}`,
    `vps.status:${status}`,
  ]),
];

export function buildAgentSelectorSuggestionValues(
  agents: AgentView[],
): string[] {
  const observedValues = new Set<string>();
  for (const value of ALWAYS_VISIBLE_VPS_SELECTOR_SUGGESTIONS) {
    observedValues.add(value);
  }
  if (agents.some((agent) => agent.tags.length === 0)) {
    observedValues.add("untagged");
  }
  for (const agent of agents) {
    if (agent.status) {
      const [status] = statusNames(agent.status);
      observedValues.add(`status:${status}`);
      observedValues.add(`vps.status:${status}`);
    }
    for (const tag of agent.tags) {
      const lowerTag = tag.toLocaleLowerCase();
      observedValues.add(`tag:${quoteSelectorValue(tag)}`);
      observedValues.add(`vps.tag:${quoteSelectorValue(tag)}`);
      observedValues.add(`vps.tags:${quoteSelectorValue(tag)}`);
      if (isSimpleNamespacedTag(tag)) {
        observedValues.add(tag);
      }
      if (lowerTag.startsWith("provider:")) {
        const value = tag.slice("provider:".length);
        observedValues.add(`provider:${quoteSelectorValue(value)}`);
        observedValues.add(`vps.provider:${quoteSelectorValue(value)}`);
      }
      if (lowerTag.startsWith("country:")) {
        const value = tag.slice("country:".length);
        observedValues.add(`country:${quoteSelectorValue(value)}`);
        observedValues.add(`vps.country:${quoteSelectorValue(value)}`);
      }
      if (lowerTag.startsWith("region:")) {
        const value = tag.slice("region:".length);
        observedValues.add(`region:${quoteSelectorValue(value)}`);
        observedValues.add(`vps.region:${quoteSelectorValue(value)}`);
      }
    }
  }
  return uniqueParseableSuggestions([
    ...Array.from(observedValues).sort((left, right) =>
      left.localeCompare(right),
    ),
    ...[...COMMON_VPS_SELECTOR_SUGGESTIONS].sort((left, right) =>
      left.localeCompare(right),
    ),
  ]).filter((value) => !containsReservedVpsRuleNamespace(value));
}

function containsReservedVpsRuleNamespace(value: string): boolean {
  return /(?:^|[^a-z0-9_])vps\.rules(?=$|[:.])/i.test(value);
}

function buildAgentSelectorSuggestions(
  agents: AgentView[],
): CompletionOption[] {
  return buildAgentSelectorSuggestionValues(agents).map((value) =>
    staticCompletionOption(value),
  );
}

function buildCompletion(
  value: string,
  caretIndex: number,
  agents: AgentView[],
  suggestions: string[],
  mode: VpsNameDisplayMode,
  agentSuggestionsEnabled: boolean,
  vpsRuleValues: readonly VpsRuleValueRecord[],
  vpsRuleEvidenceAvailable: boolean,
): CompletionState {
  const boundedCaret = Math.max(0, Math.min(caretIndex, value.length));
  const comments = tokenizeSearchExpression(value, true).tokens.filter((token) => token.kind === "comment");
  const inComment = comments.some((token) =>
    token.start < boundedCaret &&
    (boundedCaret < token.end || (boundedCaret === token.end &&
      (token.raw.startsWith("#") || !token.raw.endsWith("*/")))),
  );
  if (inComment) {
    return { end: boundedCaret, filtered: [], fragment: "", start: boundedCaret, ruleScoped: false };
  }
  const precedingComments = comments.filter((token) => token.end <= boundedCaret);
  const lastCommentEnd = precedingComments[precedingComments.length - 1]?.end ?? 0;
  const completionValue = value.slice(lastCommentEnd);
  const completionCaret = boundedCaret - lastCommentEnd;
  const rule = vpsRuleCompletion(
    completionValue,
    completionCaret,
    vpsRuleValues,
    vpsRuleEvidenceAvailable,
  );
  if (rule) {
    return {
      end: boundedCaret,
      filtered: rule.options,
      fragment: rule.fragment,
      ruleScoped: true,
      start: lastCommentEnd + rule.start,
    };
  }
  const fragmentResult = completionFragment(completionValue, completionCaret);
  const { fragment } = fragmentResult;
  const start = lastCommentEnd + fragmentResult.start;
  const normalized = fragment.toLocaleLowerCase();
  const namespaceSeparator = normalized.indexOf(":");
  const allSuggestions = uniqueCompletionOptions([
    ...(agentSuggestionsEnabled ? [vpsRulesCategoryOption()] : []),
    ...(agentSuggestionsEnabled
      ? buildAgentCompletionOptions(agents, fragment, mode)
      : []),
    ...(agentSuggestionsEnabled ? buildAgentSelectorSuggestions(agents) : []),
    ...genericCallerSuggestions(suggestions).map((suggestion) =>
      staticCompletionOption(suggestion),
    ),
  ]);
  const matchingSuggestions = normalized
    ? allSuggestions.filter((suggestion) =>
        suggestionMatchesFragment(suggestion, normalized, namespaceSeparator),
      )
    : allSuggestions.slice(0, 8);
  return {
    end: boundedCaret,
    filtered: normalized
      ? exactCompletionValuesFirst(matchingSuggestions, normalized)
      : matchingSuggestions,
    fragment,
    ruleScoped: false,
    start,
  };
}

function exactCompletionValuesFirst(
  suggestions: CompletionOption[],
  normalizedFragment: string,
): CompletionOption[] {
  const exact: CompletionOption[] = [];
  const remaining: CompletionOption[] = [];
  for (const suggestion of suggestions) {
    if (suggestion.value.toLocaleLowerCase() === normalizedFragment) {
      exact.push(suggestion);
    } else {
      remaining.push(suggestion);
    }
  }
  return exact.concat(remaining);
}

export function genericCallerSuggestions(suggestions: string[]): string[] {
  return suggestions.filter(
    (suggestion) => !containsReservedVpsRuleNamespace(suggestion),
  );
}

type VpsRuleCompletionScope = {
  fragment: string;
  keyFragment: string;
  negated: boolean;
  operator: "=" | "!=" | "<" | "<=" | ">" | ">=" | null;
  rhs: string;
  start: number;
};

export type VpsRuleCompletionSuggestion = {
  detail?: string;
  disabled?: boolean;
  label: string;
  value: string;
};

/** What a term about the values of a server can be completed to, if it is one. */
export function vpsRuleCompletion(
  value: string,
  caretIndex: number,
  rows: readonly VpsRuleValueRecord[],
  available: boolean,
) {
  const scope = vpsRuleCompletionScope(value, caretIndex);
  return (
    scope && {
      fragment: scope.fragment,
      options: buildVpsRuleScopedCompletionOptions(scope, rows, available),
      start: scope.start,
    }
  );
}

function isActiveVpsRuleCompletion(value: string, caretIndex: number): boolean {
  return Boolean(vpsRuleCompletionScope(value, caretIndex));
}

export function shouldSuppressVpsRuleCompletionError(
  value: string,
  caretIndex: number,
  focused: boolean,
  autocompleteOpen: boolean,
): boolean {
  return (
    focused && autocompleteOpen && isActiveVpsRuleCompletion(value, caretIndex)
  );
}

function vpsRuleCompletionScope(
  value: string,
  caretIndex: number,
): VpsRuleCompletionScope | null {
  const beforeCaret = value.slice(
    0,
    Math.max(0, Math.min(caretIndex, value.length)),
  );
  let start = 0;
  const delimiter = /&&|\|\||\b(?:and|or)\b|\(/gi;
  for (const match of beforeCaret.matchAll(delimiter)) {
    start = (match.index ?? 0) + match[0].length;
  }
  const scopedPrefixStart = lastUnquotedVpsRulePrefixStart(beforeCaret);
  if (scopedPrefixStart !== null) {
    start = Math.max(start, scopedPrefixStart);
  }
  while (/\s/.test(beforeCaret[start] ?? "")) start += 1;
  const fragment = beforeCaret.slice(start);
  const match = fragment.match(
    /^(!\s*)?vps\.rules:([^\s=!<>()[\],&|~]*)(?:\s*(>=|<=|!=|=|>|<)\s*(.*))?$/i,
  );
  if (!match) return null;
  return {
    fragment,
    keyFragment: match[2].toLowerCase(),
    negated: Boolean(match[1]),
    operator: (match[3] as VpsRuleCompletionScope["operator"]) ?? null,
    rhs: match[4] ?? "",
    start,
  };
}

function lastUnquotedVpsRulePrefixStart(value: string): number | null {
  const lower = value.toLowerCase();
  const prefix = "vps.rules:";
  let escaped = false;
  let lastStart: number | null = null;
  let quote: string | null = null;
  for (let index = 0; index <= value.length - prefix.length; index += 1) {
    const char = value[index];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (!lower.startsWith(prefix, index)) continue;
    if (index > 0 && !/[\s(!&|]/.test(value[index - 1])) continue;
    let candidate = index;
    let previous = index;
    while (previous > 0 && /\s/.test(value[previous - 1])) previous -= 1;
    if (previous > 0 && value[previous - 1] === "!") {
      candidate = previous - 1;
    }
    lastStart = candidate;
    index += prefix.length - 1;
  }
  return lastStart;
}

function vpsRulesCategoryOption(): CompletionOption {
  const category = vpsRulesCategorySuggestion();
  return {
    ...completionOption(
      category.value,
      category.label,
      category.detail,
      "vps rules traffic billing quota price renewal product configured",
    ),
    continueCompletion: true,
  };
}

export function vpsRulesCategorySuggestion(): VpsRuleCompletionSuggestion {
  return {
    detail: "Quota, reset day, price, renewal, product",
    label: "Traffic & billing…",
    value: "vps.rules:",
  };
}

function buildVpsRuleScopedCompletionOptions(
  scope: VpsRuleCompletionScope,
  rows: readonly VpsRuleValueRecord[],
  available: boolean,
): CompletionOption[] {
  if (!available) {
    return [
      {
        ...completionOption(
          scope.fragment,
          VPS_RULE_SEARCH_UNAVAILABLE_MESSAGE,
          "Needs the permission to see configuration",
          "unavailable config read",
        ),
        disabled: true,
      },
    ];
  }
  const key = scope.keyFragment;
  if (!isVpsRuleKey(key)) {
    const prefix = scope.negated ? "!vps.rules:" : "vps.rules:";
    const generic = scope.negated
      ? []
      : [
          ruleCompletionOption(
            "vps.rules:*",
            "Any value",
            "At least one of them is set",
          ),
          ruleCompletionOption(
            "vps.rules:traffic.*",
            "Any traffic value",
            "Quota, reset day or interfaces are set",
          ),
          ruleCompletionOption(
            "vps.rules in [/^traffic\\./]",
            "Names that match a pattern",
            "Regular expression, upper and lower case matter",
          ),
        ];
    const keys = VPS_RULE_FIELD_DEFINITIONS.filter(
      (definition) =>
        !key ||
        definition.key.includes(key) ||
        definition.label.toLowerCase().includes(key),
    ).map((definition) =>
      ruleCompletionOption(
        `${prefix}${definition.key}`,
        definition.label,
        `${scope.negated ? "Not set" : "Set"} · ${definition.key}`,
      ),
    );
    const normalizedFragment = key.toLowerCase();
    return uniqueCompletionOptions([...generic, ...keys]).filter(
      (option) =>
        !normalizedFragment || option.matchText.includes(normalizedFragment),
    );
  }

  const definition = vpsRuleDefinition(key)!;
  const base = `${scope.negated ? "!" : ""}vps.rules:${key}`;
  const presence = ruleCompletionOption(
    base,
    `${definition.label} is ${scope.negated ? "not set" : "set"}`,
    key,
  );
  if (scope.negated) return [presence];

  const observed = observedRuleValues(rows, key);
  const operator = scope.operator;
  const rhs = unquoteLeadingFragment(scope.rhs.trim().toLowerCase());
  const valueOptions = observed
    .filter(({ value }) =>
      operator && isOrderedRuleOperator(operator) ? value !== "-1" : true,
    )
    .filter(({ value }) => !rhs || value.toLocaleLowerCase().includes(rhs))
    .slice(0, 20)
    .map(({ count, value }) => {
      const selectedOperator = operator ?? "=";
      return ruleCompletionOption(
        `${base} ${selectedOperator} ${quoteSelectorValue(value)}`,
        `${selectedOperator} ${value}`,
        `${count} ${count === 1 ? "server" : "servers"}`,
      );
    });
  if (operator) {
    const example = isOrderedRuleOperator(operator)
      ? orderedRuleExample(key)
      : equalityRuleExample(key);
    return uniqueCompletionOptions([
      ...valueOptions,
      ...(example
        ? [
            ruleCompletionOption(
              `${base} ${operator} ${quoteSelectorValue(example)}`,
              `${operator} ${example}`,
              "Example",
            ),
          ]
        : []),
    ]);
  }

  const example = orderedRuleExample(key);
  const equalityExample = equalityRuleExample(key);
  return uniqueCompletionOptions([
    presence,
    ...valueOptions,
    ...(equalityExample
      ? [
          ruleCompletionOption(
            `${base} = ${quoteSelectorValue(equalityExample)}`,
            `Equals ${equalityExample}`,
            "Example",
          ),
        ]
      : []),
    ...(example && definition.orderedKind
      ? [
          ruleCompletionOption(
            `${base} >= ${quoteSelectorValue(example)}`,
            `At least ${example}`,
            "Example",
          ),
        ]
      : []),
    ruleCompletionOption(
      `${base} = "*"`,
      "Contains…",
      "* stands for any text",
    ),
    ruleCompletionOption(
      `${base} in [/.*/]`,
      "Matches a pattern…",
      "Regular expression, upper and lower case matter",
    ),
  ]);
}

function observedRuleValues(
  rows: readonly VpsRuleValueRecord[],
  key: string,
): Array<{ count: number; value: string }> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.key === key) {
      counts.set(row.value_raw, (counts.get(row.value_raw) ?? 0) + 1);
    }
  }
  return Array.from(counts, ([value, count]) => ({ count, value })).sort(
    (left, right) =>
      right.count - left.count || left.value.localeCompare(right.value),
  );
}

function isOrderedRuleOperator(operator: string): boolean {
  return (
    operator === "<" ||
    operator === "<=" ||
    operator === ">" ||
    operator === ">="
  );
}

function orderedRuleExample(key: string): string | null {
  if (key === "billing.price") return "50 USD/m";
  if (key === "network.port_speed") return "1 Gbps";
  if (key === "traffic.reset_day") return "15";
  if (key.startsWith("traffic.quota.")) return "1TB";
  return null;
}

function equalityRuleExample(key: string): string | null {
  return key === "product.name" ? "LN.V2.HKGv3" : null;
}

function ruleCompletionOption(
  value: string,
  label: string,
  detail: string,
): CompletionOption {
  return completionOption(value, label, detail, `${label} ${detail}`);
}

function applyCompletion(
  value: string,
  completion: CompletionState,
  suggestion: CompletionOption,
): string {
  const suffix = value.slice(completion.end);
  const separator = suffix && !/^\s/.test(suffix) ? " " : "";
  return `${value.slice(0, completion.start)}${suggestion.value}${separator}${suffix}`;
}

function suggestionMatchesFragment(
  suggestion: CompletionOption,
  normalizedFragment: string,
  namespaceSeparator: number,
): boolean {
  if (namespaceSeparator < 0) {
    return suggestion.matchText.includes(normalizedFragment);
  }
  const namespace = normalizedFragment.slice(0, namespaceSeparator);
  const valueFragment = unquoteLeadingFragment(
    normalizedFragment.slice(namespaceSeparator + 1),
  );
  if (!suggestion.namespace || suggestion.namespace !== namespace) {
    return false;
  }
  return valueFragment
    ? suggestion.selectorValue.includes(valueFragment) ||
        suggestion.matchText.includes(valueFragment)
    : true;
}

function buildAgentCompletionOptions(
  agents: AgentView[],
  fragment: string,
  mode: VpsNameDisplayMode,
): CompletionOption[] {
  const normalized = fragment.trim().toLocaleLowerCase();
  const separator = normalized.indexOf(":");
  const namespace = separator >= 0 ? normalized.slice(0, separator) : null;
  const valueFragment =
    separator >= 0
      ? unquoteLeadingFragment(normalized.slice(separator + 1))
      : normalized;
  return agents
    .map((agent) =>
      agentCompletionOption(agent, namespace, valueFragment, mode),
    )
    .filter((option): option is CompletionOption => Boolean(option))
    .sort(
      (left, right) =>
        left.label.localeCompare(right.label) ||
        left.value.localeCompare(right.value),
    );
}

function agentCompletionOption(
  agent: AgentView,
  namespace: string | null,
  normalizedFragment: string,
  mode: VpsNameDisplayMode,
): CompletionOption | null {
  const displayName = agent.display_name.trim();
  const suffix = clientIdSuffix(agent.id) ?? "";
  const label = formatVpsName(agent, mode);
  const idMatchText = `${agent.id} ${suffix}`.toLocaleLowerCase();
  const nameMatchText = `${displayName} ${label}`.toLocaleLowerCase();
  if (namespace === "id") {
    if (normalizedFragment && !idMatchText.includes(normalizedFragment)) {
      return null;
    }
    return completionOption(
      `id:${agent.id}`,
      label,
      agentDetail(agent, "ID"),
      `${idMatchText} ${nameMatchText}`,
    );
  }
  if (namespace === "name") {
    if (
      !displayName ||
      (normalizedFragment && !nameMatchText.includes(normalizedFragment))
    ) {
      return null;
    }
    return completionOption(
      `name:${quoteSelectorValue(displayName)}`,
      label,
      agentDetail(agent, "Name"),
      `${nameMatchText} ${idMatchText}`,
    );
  }
  if (namespace) {
    return null;
  }
  const nameMatched =
    Boolean(displayName) &&
    (!normalizedFragment || nameMatchText.includes(normalizedFragment));
  const idMatched =
    !normalizedFragment || idMatchText.includes(normalizedFragment);
  if (!nameMatched && !idMatched) {
    return null;
  }
  const useId =
    idMatched &&
    (!nameMatched ||
      agent.id.toLocaleLowerCase().startsWith(normalizedFragment) ||
      suffix.toLocaleLowerCase() === normalizedFragment);
  const selector = useId
    ? `id:${agent.id}`
    : `name:${quoteSelectorValue(displayName)}`;
  return completionOption(
    selector,
    label,
    agentDetail(agent, useId ? "ID" : "Name"),
    `${nameMatchText} ${idMatchText}`,
  );
}

function staticCompletionOption(value: string): CompletionOption {
  return completionOption(value, value, undefined, value);
}

function completionOption(
  value: string,
  label: string,
  detail: string | undefined,
  matchText: string,
): CompletionOption {
  const separator = value.indexOf(":");
  const selectorValue =
    separator >= 0 ? unquoteSelectorValue(value.slice(separator + 1)) : value;
  return {
    detail: detail ?? (label === value ? undefined : value),
    label,
    matchText: `${matchText} ${value}`.toLocaleLowerCase(),
    namespace:
      separator > 0 ? value.slice(0, separator).toLocaleLowerCase() : null,
    selectorValue: selectorValue.toLocaleLowerCase(),
    value,
  };
}

function uniqueCompletionOptions(
  options: CompletionOption[],
): CompletionOption[] {
  const seen = new Set<string>();
  return options.filter((option) => {
    const key = option.value.toLocaleLowerCase();
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function uniqueParseableSuggestions(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = value.toLocaleLowerCase();
    if (seen.has(key)) {
      return false;
    }
    if (parseSearchExpression(value).error) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function isSimpleNamespacedTag(tag: string): boolean {
  return /^[^\s()[\],=!<>|&~"'#]+:[^\s()[\],=!<>|&~"'#]+$/.test(tag) && !tag.includes("/*");
}

function agentDetail(agent: AgentView, source: "ID" | "Name"): string {
  return `${source} · ${agent.id}${agent.status ? ` · ${agent.status}` : ""}`;
}

function unquoteSelectorValue(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).replace(/\\(["'\\])/g, "$1");
  }
  return trimmed;
}

function unquoteLeadingFragment(value: string): string {
  return value.replace(/^["']/, "");
}

function completionFragment(
  value: string,
  caretIndex: number,
): { fragment: string; start: number } {
  let start = 0;
  let quote: string | null = null;
  let escaped = false;
  for (let index = 0; index < caretIndex; index += 1) {
    const char = value[index];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (/[\s()&|]/.test(char)) {
      start = index + 1;
    }
  }
  return { fragment: value.slice(start, caretIndex), start };
}

function agentListTitle(agents: AgentView[]): string {
  if (agents.length === 0) {
    return "0 matches";
  }
  return agents
    .map((agent) => `${agent.id} (${agent.display_name})`)
    .join(", ");
}

function tokenizeForDisplay(input: string): DisplayToken[] {
  const parsed = tokenizeSearchExpression(input, true);
  if (!parsed.error) {
    return parsed.tokens;
  }
  const tokens: DisplayToken[] = [];
  let index = 0;
  while (index < input.length) {
    const char = input[index];
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === "(" || char === ")") {
      tokens.push(
        createDisplayToken(
          char === "(" ? "left_paren" : "right_paren",
          input.slice(index, index + 1),
          index,
          index + 1,
        ),
      );
      index += 1;
      continue;
    }
    if (char === "&" || char === "|") {
      const end = input[index + 1] === char ? index + 2 : index + 1;
      tokens.push(
        createDisplayToken(
          char === "&" ? "and" : "or",
          input.slice(index, end),
          index,
          end,
        ),
      );
      index = end;
      continue;
    }
    const start = index;
    while (index < input.length && !/[\s()&|]/.test(input[index])) {
      index += 1;
    }
    const raw = input.slice(start, index);
    const lower = raw.toLocaleLowerCase();
    if (lower === "and" || lower === "or") {
      tokens.push(
        createDisplayToken(lower === "and" ? "and" : "or", raw, start, index),
      );
    } else {
      tokens.push(createTermToken(raw, start, index));
    }
  }
  return tokens;
}

function createDisplayToken(
  kind: DisplayToken["kind"],
  raw: string,
  start: number,
  end: number,
): DisplayToken {
  return {
    end,
    kind,
    namespace: null,
    raw,
    start,
    value: raw,
  };
}

function createTermToken(
  raw: string,
  start: number,
  end: number,
): DisplayToken {
  const separator = raw.indexOf(":");
  return {
    end,
    kind: "term",
    namespace:
      separator > 0 ? raw.slice(0, separator).toLocaleLowerCase() : null,
    raw,
    start,
    value: separator > 0 ? raw.slice(separator + 1) : raw,
  };
}

function scrollCaretIndexIntoView(
  editor: ExpressionTextControl,
  caretIndex: number,
) {
  const maxScrollLeft = editor.scrollWidth - editor.clientWidth;
  if (maxScrollLeft <= 1) {
    editor.scrollLeft = 0;
    return;
  }
  if (caretIndex <= 1) {
    editor.scrollLeft = 0;
  } else if (caretIndex >= editor.value.length - 1) {
    editor.scrollLeft = maxScrollLeft;
  }
}

function scrollEditorByWheelDelta(
  editor: HTMLElement,
  deltaX: number,
  deltaY: number,
): boolean {
  const maxScrollLeft = editor.scrollWidth - editor.clientWidth;
  if (maxScrollLeft <= 1) {
    return false;
  }
  const delta = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY;
  if (!delta) {
    return false;
  }
  const previousScrollLeft = editor.scrollLeft;
  editor.scrollLeft = Math.max(
    0,
    Math.min(maxScrollLeft, previousScrollLeft + delta),
  );
  return editor.scrollLeft !== previousScrollLeft;
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (!ref) {
    return;
  }
  if (typeof ref === "function") {
    ref(value);
  } else {
    (ref as MutableRefObject<T | null>).current = value;
  }
}
