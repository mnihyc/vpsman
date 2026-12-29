import {
  useEffect,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { Button, Field, TextInput } from "../ui/controls";
import { Notice } from "../ui/display";
import { Dialog, firstField } from "../ui/overlays";

export type ConfirmationPromptItem =
  | {
      label: string;
      /** Keeps the value out of tooltips and other copies of it. */
      sensitive: true;
      title?: never;
      value: ReactNode;
    }
  | {
      label: string;
      sensitive?: false;
      title?: string;
      value: ReactNode;
    };

const REPEAT_CLICK_WINDOW_MS = 600;
let blockRepeatsUntil = 0;
let repeatTimer: number | null = null;

function blockRepeatedClick(event: MouseEvent) {
  if (event.detail <= 1 || performance.now() >= blockRepeatsUntil) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}

/**
 * The second click of a double click on "Confirm" must not reach whatever
 * appears under the pointer once the dialog has closed.
 */
function swallowRepeatedClicks(detail: number) {
  if (detail <= 0) return;
  blockRepeatsUntil = performance.now() + REPEAT_CLICK_WINDOW_MS;
  document.addEventListener("click", blockRepeatedClick, true);
  if (repeatTimer !== null) window.clearTimeout(repeatTimer);
  repeatTimer = window.setTimeout(() => {
    document.removeEventListener("click", blockRepeatedClick, true);
    repeatTimer = null;
    blockRepeatsUntil = 0;
  }, REPEAT_CLICK_WINDOW_MS);
}

/**
 * The one way to confirm an action. It stays open while the request runs and
 * shows a failure in place, so the reviewed action can be repeated as it was.
 */
export function ConfirmationPrompt({
  cancelLabel = "Cancel",
  children,
  confirmDisabled = false,
  confirmLabel,
  detail,
  error,
  items = [],
  onCancel,
  onConfirm,
  open,
  pending = false,
  size,
  title,
  tone = "normal",
  typedConfirmationLabel,
  typedConfirmationText,
}: {
  cancelLabel?: string;
  children?: ReactNode;
  confirmDisabled?: boolean;
  confirmLabel: string;
  detail?: ReactNode;
  error?: ReactNode;
  items?: ConfirmationPromptItem[];
  onCancel: () => void;
  onConfirm: () => unknown;
  open: boolean;
  pending?: boolean;
  size?: "lg" | "md" | "xl";
  title: string;
  tone?: "danger" | "normal" | "warning";
  typedConfirmationLabel?: string;
  typedConfirmationText?: string;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  const typedRef = useRef<HTMLInputElement>(null);
  const latchedRef = useRef(false);
  const sawPendingRef = useRef(false);
  const [latched, setLatched] = useState(false);
  const [typed, setTyped] = useState("");
  const errorId = useId();
  const typedMatches =
    !typedConfirmationText || typed.trim() === typedConfirmationText;
  const busy = pending || latched;

  function release() {
    latchedRef.current = false;
    sawPendingRef.current = false;
    setLatched(false);
  }

  // A failure and the ability to dismiss or retry must appear together.
  // An Escape immediately after the message used to see a stale busy flag.
  useLayoutEffect(() => {
    if (pending) {
      sawPendingRef.current = true;
    } else if (sawPendingRef.current) {
      release();
    }
  }, [pending]);

  useLayoutEffect(() => {
    if (!open || error) release();
  }, [error, open]);

  useEffect(() => {
    if (open) setTyped("");
  }, [open, typedConfirmationText]);

  function handleConfirm(event: ReactMouseEvent<HTMLButtonElement>) {
    if (busy || latchedRef.current || confirmDisabled || !typedMatches) return;
    swallowRepeatedClicks(event.detail);
    latchedRef.current = true;
    setLatched(true);
    try {
      const running = onConfirm();
      // It may end without a request, for example when unlocking was canceled.
      if (running instanceof Promise) void running.finally(release);
    } catch (failure) {
      release();
      throw failure;
    }
  }

  return (
    <Dialog
      className="confirmDialog"
      closeDisabled={busy}
      footer={
        <>
          <Button disabled={busy} onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button
            aria-describedby={error ? errorId : undefined}
            busy={busy}
            disabled={confirmDisabled || !typedMatches}
            onClick={handleConfirm}
            variant={tone === "danger" ? "danger" : "primary"}
          >
            {confirmLabel}
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={onCancel}
      onOpenAutoFocus={(event) => {
        // Land on what is to be entered or on the question, not on a button
        // that Enter would press.
        event.preventDefault();
        (typedRef.current ?? firstField(contentRef.current))?.focus({
          preventScroll: true,
        });
      }}
      open={open}
      size={size ?? (children ? "lg" : "md")}
      title={title}
    >
      <div className="confirmBody" ref={contentRef} tabIndex={-1}>
        {detail && <div className="confirmDetail">{detail}</div>}
        {items.length > 0 && (
          <dl className="facts confirmFacts">
            {items.map((item) => (
              <ConfirmFact item={item} key={item.label} />
            ))}
          </dl>
        )}
        {children}
        {typedConfirmationText && (
          <Field
            label={
              typedConfirmationLabel ??
              `Type ${typedConfirmationText} to confirm`
            }
          >
            <TextInput
              autoComplete="off"
              code
              onChange={(event) => setTyped(event.target.value)}
              ref={typedRef}
              value={typed}
            />
          </Field>
        )}
        {error && (
          <div id={errorId}>
            <Notice tone="bad">{error}</Notice>
          </div>
        )}
      </div>
    </Dialog>
  );
}

function ConfirmFact({ item }: { item: ConfirmationPromptItem }) {
  return (
    <>
      <dt>{item.label}</dt>
      <dd
        data-sensitive={item.sensitive || undefined}
        title={item.sensitive ? undefined : item.title}
      >
        {item.value}
      </dd>
    </>
  );
}
