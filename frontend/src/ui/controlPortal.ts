/**
 * Keep suggestions and help in the landmark that owns the input. When a
 * dialog or popover lives outside those landmarks, its transform can shift
 * fixed coordinates, so position the popup against the document instead.
 */
export function controlPortal(control: Element | null): Element {
  return control?.closest("main, aside.sidebar") ?? document.body;
}
