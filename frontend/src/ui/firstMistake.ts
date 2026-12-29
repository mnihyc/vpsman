/** Goes to the first field that says what is wrong. Null when none does. */
export function showFirstMistake(
  form: HTMLElement | null,
): HTMLElement | null {
  const field =
    form?.querySelector<HTMLElement>("[aria-invalid=true]") ?? null;
  // Somebody may have folded its section up again, with the mistake in it.
  let fold = field?.closest("details");
  while (fold) {
    fold.open = true;
    fold = fold.parentElement?.closest("details");
  }
  field?.focus();
  field?.scrollIntoView({ block: "center" });
  return field;
}

/** After a failed attempt: the messages appear with the next paint. */
export function focusFirstMistake(form: HTMLElement | null): void {
  window.requestAnimationFrame(() => showFirstMistake(form));
}
