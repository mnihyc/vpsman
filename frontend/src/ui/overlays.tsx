import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import {
  IconButton,
  keepOpenForOpenList,
  keepOpenForOverlayParts,
} from "./controls";
import { captureFocusTrail, returnFocus } from "./focusReturn";

/** The usual limit within which two clicks count as one double click. */
const DOUBLE_CLICK_MS = 500;

type OverlayProps = {
  /** Extra controls beside the close button, for example a "..." menu. */
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Prevents Esc, outside clicks and the close button, e.g. while saving. */
  closeDisabled?: boolean;
  description?: ReactNode;
  footer?: ReactNode;
  /** Outside clicks do not close it. Set for forms so a draft is never lost. */
  keepOnOutsideClick?: boolean;
  onClose: () => void;
  onOpenAutoFocus?: (event: Event) => void;
  open: boolean;
  role?: "alertdialog" | "dialog";
  size?: "lg" | "md" | "xl";
  title: ReactNode;
};

let openOverlays = 0;

/**
 * The page behind an overlay is out of reach for the pointer; `inert` makes it
 * so for the keyboard and for screen readers too, whatever loads meanwhile.
 */
function useInertPage(open: boolean) {
  useLayoutEffect(() => {
    if (!open) return undefined;
    const page = document.querySelector(".app");
    openOverlays += 1;
    page?.setAttribute("inert", "");
    return () => {
      openOverlays -= 1;
      if (openOverlays === 0) page?.removeAttribute("inert");
    };
  }, [open]);
}

/** A short decision or a small form, centered over the page. */
export function Dialog(props: OverlayProps) {
  return <Overlay {...props} kind="dialog" />;
}

/**
 * A side sheet: details of a selected row, or a create/edit form. The list
 * stays visible behind it, so nobody loses their place.
 */
export function Sheet(props: OverlayProps) {
  return <Overlay {...props} kind="sheet" />;
}

/**
 * A form starts in its first field, everything else on the dialog itself, so
 * no button is armed by accident. Fields in a closed fold do not count, they
 * cannot take the focus. Phones keep their keyboard closed.
 */
export function firstField(content: HTMLElement | null): HTMLElement | null {
  if (!content || window.matchMedia("(pointer: coarse)").matches) {
    return content;
  }
  return (
    content.querySelector<HTMLElement>(
      ".overlayBody :is(input:not([type=checkbox], [type=radio], [type=hidden]), select, textarea):not(:disabled, [readonly], details:not([open]) *)",
    ) ?? content
  );
}

function Overlay({
  actions,
  children,
  className,
  closeDisabled = false,
  description,
  footer,
  keepOnOutsideClick = false,
  kind,
  onClose,
  onOpenAutoFocus,
  open,
  role = "dialog",
  size = "md",
  title,
}: OverlayProps & { kind: "dialog" | "sheet" }) {
  const wasOpen = useRef(false);
  const cameFrom = useRef<HTMLElement[]>([]);
  const openedAt = useRef(0);
  if (open && !wasOpen.current) {
    cameFrom.current = captureFocusTrail();
    openedAt.current = performance.now();
  }
  wasOpen.current = open;
  useInertPage(open);
  const contentRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);

  /**
   * The second half of a double click hits the scrim of the dialog that the
   * first half opened. It must close neither that dialog nor the one below.
   */
  function isStrayClick(target: EventTarget | null | undefined): boolean {
    const scrim = target instanceof Element && target.matches(".scrim");
    return (
      (scrim && target !== scrimRef.current) ||
      performance.now() - openedAt.current < DOUBLE_CLICK_MS
    );
  }
  return (
    <DialogPrimitive.Root
      onOpenChange={(next) => {
        if (!next && !closeDisabled) onClose();
      }}
      open={open}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="scrim" ref={scrimRef} />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className={className ? `${kind} ${className}` : kind}
          data-overlay-part=""
          data-size={size}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            returnFocus(cameFrom.current);
          }}
          onEscapeKeyDown={(event) => {
            keepOpenForOpenList(event);
            if (closeDisabled) event.preventDefault();
          }}
          onInteractOutside={(event) => {
            keepOpenForOverlayParts(event);
            if (
              keepOnOutsideClick ||
              closeDisabled ||
              isStrayClick(event.detail.originalEvent.target)
            ) {
              event.preventDefault();
            }
          }}
          onOpenAutoFocus={(event) => {
            if (onOpenAutoFocus) {
              onOpenAutoFocus(event);
              return;
            }
            event.preventDefault();
            firstField(contentRef.current)?.focus({ preventScroll: true });
          }}
          ref={contentRef}
          role={role}
        >
          <header className="overlayHead">
            <div className="overlayTitle">
              <DialogPrimitive.Title>{title}</DialogPrimitive.Title>
              {description && <p>{description}</p>}
            </div>
            {actions}
            <IconButton
              disabled={closeDisabled}
              icon={X}
              label="Close"
              onClick={onClose}
              // Esc would close the tooltip first and the sheet only then.
              tooltip={null}
            />
          </header>
          <div className="overlayBody">{children}</div>
          {footer && <footer className="overlayFoot">{footer}</footer>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
