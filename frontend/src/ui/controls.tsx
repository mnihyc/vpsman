import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { controlPortal } from "./controlPortal";
import { focusReturns } from "./focusReturn";
import {
  Check,
  ChevronDown,
  CircleHelp,
  LoaderCircle,
  Search,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  Fragment,
  cloneElement,
  forwardRef,
  isValidElement,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type AnchorHTMLAttributes,
  type ButtonHTMLAttributes,
  type ComponentType,
  type FocusEvent,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";

/* Tooltip ----------------------------------------------------------------- */

/** Mounted once around the app so tooltips share one open delay. */
export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <TooltipPrimitive.Provider delayDuration={350} skipDelayDuration={150}>
      {children}
    </TooltipPrimitive.Provider>
  );
}

/**
 * Shows supporting text on hover and keyboard focus. Never pass secrets, and
 * never make a tooltip the only place a value can be read.
 */
export function Tooltip({
  children,
  content,
  keep = false,
  onPress = false,
  side = "top",
}: {
  children: ReactElement;
  content: ReactNode;
  /**
   * The text comes and goes. The control stays the same element then, so that
   * a press which has begun on it still counts.
   */
  keep?: boolean;
  /**
   * Pressing shows it too, for text that a finger would never find: it cannot
   * hover. Only for controls that do nothing else when pressed.
   */
  onPress?: boolean;
  side?: "bottom" | "left" | "right" | "top";
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [portal, setPortal] = useState<Element | null>(null);
  // It must not come back by itself with the next text.
  if (!content && portal) setPortal(null);
  if (!content && !keep) return children;
  function setOpen(open: boolean) {
    setPortal(open ? controlPortal(trigger.current) : null);
  }
  return (
    <TooltipPrimitive.Root
      onOpenChange={setOpen}
      open={Boolean(content) && portal !== null}
    >
      <TooltipPrimitive.Trigger
        asChild
        ref={trigger}
        onClick={(event) => {
          if (!onPress) return;
          event.preventDefault();
          setOpen(true);
        }}
        onFocus={(event) => {
          if (!content || focusCameBack(event)) event.preventDefault();
        }}
        onPointerMove={(event) => {
          if (!content) event.preventDefault();
        }}
      >
        {children}
      </TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal container={portal}>
        <TooltipPrimitive.Content
          className="tooltip"
          collisionPadding={10}
          side={side}
          sideOffset={6}
        >
          {content}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

/**
 * Closing a menu or dialog puts the focus back on the button that opened it.
 * Nobody asked for its tooltip then, and it would lie on the row above.
 */
function focusCameBack({
  currentTarget,
  relatedTarget,
}: FocusEvent<HTMLElement>): boolean {
  if (!relatedTarget || focusReturns()) return true;
  const overlay = relatedTarget.closest(
    "[role=menu], [role=listbox], [role=dialog]",
  );
  return overlay !== null && !overlay.contains(currentTarget);
}

/** A small "?" that explains the label beside it. */
export function HelpTip({ children, label }: { children: ReactNode; label: string }) {
  return (
    <Tooltip content={children} onPress>
      <button aria-label={`About ${label}`} className="helpTip" type="button">
        <CircleHelp aria-hidden />
      </button>
    </Tooltip>
  );
}

/* Buttons ------------------------------------------------------------------ */

export type ButtonVariant =
  | "danger"
  | "default"
  | "link"
  | "primary"
  | "quiet"
  | "quiet-danger";

type ButtonLook = {
  icon?: LucideIcon;
  /** A phone shows the icon alone; the text stays the button's name. */
  iconOnPhone?: boolean;
  iconRight?: LucideIcon;
  size?: "md" | "sm";
  variant?: ButtonVariant;
  /** Fills the width of its container. */
  wide?: boolean;
};

export type ButtonProps = ButtonLook &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "title"> & {
    /** Shows a spinner and blocks repeat clicks while work is in flight. */
    busy?: boolean;
    /** Blocks the action and says why, on hover and on focus. */
    disabledReason?: string | null | false;
    pressed?: boolean;
    tooltip?: ReactNode;
  };

/**
 * One page gets one primary button. Name the action the way its result reads:
 * "Restart service" leads to "Service restarted".
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    {
      busy = false,
      children,
      className,
      disabled = false,
      disabledReason,
      icon: Icon,
      iconOnPhone,
      iconRight: IconRight,
      onClick,
      pressed,
      size = "md",
      tooltip,
      type = "button",
      variant = "default",
      wide,
      ...rest
    },
    ref,
  ) {
    const explained = Boolean(disabledReason) && !busy;
    // Keep an explained button focusable: a disabled one cannot show its reason.
    const blocked = explained || busy;
    const button = (
      <button
        {...rest}
        aria-busy={busy || undefined}
        aria-disabled={blocked || undefined}
        aria-pressed={pressed}
        className={className ? `btn ${className}` : "btn"}
        data-icon-on-phone={iconOnPhone || undefined}
        data-pressed={pressed || undefined}
        data-size={size}
        data-variant={variant}
        data-wide={wide || undefined}
        disabled={disabled && !explained}
        onClick={(event) => {
          if (blocked) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          onClick?.(event);
        }}
        ref={ref}
        type={blocked && type === "submit" ? "button" : type}
      >
        {busy ? (
          <LoaderCircle aria-hidden className="spin" />
        ) : (
          Icon && <Icon aria-hidden />
        )}
        {children !== undefined && children !== null && (
          <span className="btnLabel">{children}</span>
        )}
        {IconRight && <IconRight aria-hidden />}
      </button>
    );
    return (
      <Tooltip
        content={explained ? disabledReason : tooltip}
        keep={disabledReason !== undefined || tooltip !== undefined}
        onPress={explained}
      >
        {button}
      </Tooltip>
    );
  },
);

/**
 * An icon-only button. The label is its accessible name and its tooltip. Pass
 * null as the tooltip when the icon needs no explanation.
 */
export const IconButton = forwardRef<
  HTMLButtonElement,
  Omit<ButtonProps, "children" | "icon" | "iconRight"> & {
    icon: LucideIcon;
    label: string;
  }
>(function IconButton(
  { label, tooltip = label, variant = "quiet", ...rest },
  ref,
) {
  return (
    <Button
      aria-label={label}
      data-icon-only=""
      ref={ref}
      tooltip={tooltip}
      variant={variant}
      {...rest}
    />
  );
});

/** Looks like a button, is a link: use it when the click only navigates. */
export const LinkButton = forwardRef<
  HTMLAnchorElement,
  ButtonLook & AnchorHTMLAttributes<HTMLAnchorElement>
>(function LinkButton(
  {
    children,
    className,
    icon: Icon,
    iconOnPhone,
    iconRight: IconRight,
    size = "md",
    variant = "default",
    wide,
    ...rest
  },
  ref,
) {
  return (
    <a
      {...rest}
      className={className ? `btn ${className}` : "btn"}
      data-icon-on-phone={iconOnPhone || undefined}
      data-size={size}
      data-variant={variant}
      data-wide={wide || undefined}
      ref={ref}
    >
      {Icon && <Icon aria-hidden />}
      <span className="btnLabel">{children}</span>
      {IconRight && <IconRight aria-hidden />}
    </a>
  );
});

/** Joins buttons that belong together, such as an action and its options menu. */
export function ButtonGroup({
  children,
  label,
}: {
  children: ReactNode;
  label: string;
}) {
  return (
    <div aria-label={label} className="btnGroup" role="group">
      {children}
    </div>
  );
}

/* Menus and popovers ------------------------------------------------------- */

export type MenuItem = {
  /** Renders a check mark; use for toggles inside a menu. */
  checked?: boolean;
  description?: ReactNode;
  disabled?: boolean;
  disabledReason?: string | null;
  icon?: LucideIcon;
  key?: string;
  label: string;
  onSelect?: () => void;
  separatorBefore?: boolean;
  tone?: "danger" | "normal";
};

type MenuEntry = MenuItem | false | null | undefined;

export function Menu({
  align = "end",
  header,
  items,
  label,
  trigger,
}: {
  align?: "center" | "end" | "start";
  header?: ReactNode;
  /** A list with a menu in every row passes a function: it runs on opening. */
  items: MenuEntry[] | (() => MenuEntry[]);
  /** Accessible name of the menu. */
  label: string;
  trigger: ReactElement;
}) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          aria-label={label}
          className="menu"
          collisionPadding={12}
          data-overlay-part=""
          loop
          sideOffset={5}
        >
          {header && <div className="menuLabel">{header}</div>}
          <MenuRows items={items} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function MenuRows({ items }: { items: MenuEntry[] | (() => MenuEntry[]) }) {
  const visible = (typeof items === "function" ? items() : items).filter(
    (item): item is MenuItem => Boolean(item),
  );
  return (
    <>
      {visible.map((item, index) => (
        <Fragment key={item.key ?? item.label}>
          {item.separatorBefore && index > 0 && (
            <DropdownMenu.Separator className="menuSeparator" />
          )}
          <MenuRow item={item} />
        </Fragment>
      ))}
    </>
  );
}

function MenuRow({ item }: { item: MenuItem }) {
  const Icon = item.icon;
  const disabled = item.disabled || Boolean(item.disabledReason);
  const description = item.disabledReason || item.description;
  const content = (
    <>
      {item.checked !== undefined ? (
        <Check
          aria-hidden
          style={{ visibility: item.checked ? "visible" : "hidden" }}
        />
      ) : (
        Icon && <Icon aria-hidden />
      )}
      <span className="menuItemText">
        <span>{item.label}</span>
        {description && <small>{description}</small>}
      </span>
    </>
  );
  if (item.checked !== undefined) {
    return (
      <DropdownMenu.CheckboxItem
        checked={item.checked}
        className="menuItem"
        disabled={disabled}
        onCheckedChange={() => item.onSelect?.()}
        onSelect={(event) => event.preventDefault()}
      >
        {content}
      </DropdownMenu.CheckboxItem>
    );
  }
  return (
    <DropdownMenu.Item
      className="menuItem"
      data-tone={item.tone}
      disabled={disabled}
      onSelect={() => item.onSelect?.()}
    >
      {content}
    </DropdownMenu.Item>
  );
}

export function Popover({
  align = "start",
  children,
  className,
  label,
  onOpenChange,
  open,
  trigger,
}: {
  align?: "center" | "end" | "start";
  children: ReactNode;
  className?: string;
  label: string;
  onOpenChange?: (open: boolean) => void;
  open?: boolean;
  trigger: ReactElement;
}) {
  return (
    <PopoverPrimitive.Root onOpenChange={onOpenChange} open={open}>
      <PopoverPrimitive.Trigger asChild>{trigger}</PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align={align}
          aria-label={label}
          className={className ? `popover ${className}` : "popover"}
          collisionPadding={12}
          data-overlay-part=""
          onEscapeKeyDown={keepOpenForOpenList}
          onInteractOutside={keepOpenForOverlayParts}
          sideOffset={6}
        >
          {children}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

/**
 * Suggestion lists and menus render at the end of <body>. Clicking one is
 * still "inside" the dialog or popover that opened it, and answering a message
 * says nothing about the dialog either. The click is reported after it was
 * handled: a message has left the page by then, so it is recognized by itself,
 * not by the region around it.
 */
export function keepOpenForOverlayParts(event: Event & { target: EventTarget | null }) {
  const original = (event as CustomEvent<{ originalEvent?: Event }>).detail
    ?.originalEvent;
  const target = (original?.target ?? event.target) as Element | null;
  if (target?.closest?.("[data-overlay-part], .toast")) event.preventDefault();
}

/** Esc closes the open list of a field first, and only then what it is in. */
export function keepOpenForOpenList(event: Event) {
  const field = document.activeElement;
  const list =
    field?.getAttribute("aria-expanded") === "true" &&
    document.getElementById(field.getAttribute("aria-controls") ?? "");
  if (list && list.matches("[data-overlay-part]")) event.preventDefault();
}

/* Choices ------------------------------------------------------------------ */

export type Option<T extends string> = {
  count?: number;
  description?: ReactNode;
  disabled?: boolean;
  icon?: ComponentType<{ "aria-hidden"?: boolean }>;
  label: string;
  value: T;
};

/** Revealing the active choice must wait for permissions and text metrics.
 * Scroll only this strip. A user can still scroll it manually to other tabs. */
function useVisibleChoice(
  strip: RefObject<HTMLElement>,
  value: string,
  length: number,
  onOverflow?: (overflow: boolean) => void,
) {
  useLayoutEffect(() => {
    const list = strip.current;
    if (!list) return;
    const show = (item: HTMLElement | null) => {
      if (!item || list.scrollWidth <= list.clientWidth) return;
      const frame = list.getBoundingClientRect();
      const rect = item.getBoundingClientRect();
      if (rect.left < frame.left || rect.right > frame.right) {
        list.scrollLeft += (rect.left + rect.right - frame.left - frame.right) / 2;
      }
    };

    // Native focus scrolling can stop as soon as a sliver of a link is
    // visible. Leave a pointer target in place until the click completes.
    const focused = () => list.querySelector<HTMLElement>(":scope > :focus-visible");
    const onFocus = () => show(focused());
    const reveal = () => {
      // Include the menu's own space in the fit test, so it disappears
      // again as soon as the choices alone would fit.
      if (onOverflow) {
        const menu = list.nextElementSibling;
        onOverflow(list.scrollWidth > list.clientWidth + (menu?.clientWidth ?? 0));
      }
      show(
        focused() ??
          list.querySelector<HTMLElement>(
            "[aria-current=page], [aria-selected=true], [aria-pressed=true]",
          ),
      );
    };
    reveal();
    list.addEventListener("focusin", onFocus);
    // Showing the menu changes the width being observed. Finish the
    // observer pass before changing that width or scrolling the strip.
    let frame: number | undefined;
    const observer = new ResizeObserver(() => {
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        reveal();
      });
    });
    observer.observe(list);
    for (const child of list.children) observer.observe(child);
    return () => {
      list.removeEventListener("focusin", onFocus);
      observer.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [strip, value, length, onOverflow]);
}

/** Two to five short, mutually exclusive choices that stay visible. */
export function Segmented<T extends string>({
  label,
  onChange,
  options,
  size = "md",
  value,
}: {
  label: string;
  onChange: (value: T) => void;
  options: ReadonlyArray<Option<T>>;
  size?: "md" | "sm";
  value: T;
}) {
  const strip = useRef<HTMLDivElement>(null);
  useVisibleChoice(strip, value, options.length);
  return (
    <div
      ref={strip}
      aria-label={label}
      className="segmented"
      data-size={size}
      role="group"
    >
      {options.map((option) => {
        const Icon = option.icon;
        return (
          <button
            aria-pressed={option.value === value}
            disabled={option.disabled}
            key={option.value}
            onClick={() => onChange(option.value)}
            type="button"
          >
            {Icon && <Icon aria-hidden />}
            {option.label}
            {option.count !== undefined && (
              <span className="segmentedCount">{option.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export type TabItem<T extends string> = {
  count?: number | string | null;
  href?: string;
  id: T;
  label: string;
};

/** Switches between views of the same thing. Links when items carry `href`. */
export function Tabs<T extends string>({
  items,
  label,
  onChange,
  value,
}: {
  items: ReadonlyArray<TabItem<T>>;
  label: string;
  onChange?: (value: T) => void;
  value: T;
}) {
  const linked = items.some((item) => item.href);
  const strip = useRef<HTMLElement>(null);
  const [overflow, setOverflow] = useState(false);
  useVisibleChoice(strip, value, items.length, setOverflow);
  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    const step =
      event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step || linked) return;
    const tabs = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>("[role=tab]"),
    );
    const index = tabs.indexOf(document.activeElement as HTMLElement);
    const next = tabs[(index + step + tabs.length) % tabs.length];
    if (!next) return;
    event.preventDefault();
    next.focus();
    next.click();
  }
  const body = (item: TabItem<T>) => (
    <>
      {item.label}
      {item.count !== undefined && item.count !== null && item.count !== 0 && (
        <span className="tabCount">{item.count}</span>
      )}
    </>
  );
  return (
    <div className="tabs">
      {linked ? (
        <nav aria-label={label} className="tabStrip" ref={strip}>
          {items.map((item) => (
            <a
              aria-current={item.id === value ? "page" : undefined}
              href={item.href}
              key={item.id}
              onClick={onChange ? (event) => followInApp(event, () => onChange(item.id)) : undefined}
            >
              {body(item)}
            </a>
          ))}
        </nav>
      ) : (
        <div
          aria-label={label}
          className="tabStrip"
          onKeyDown={handleKeyDown}
          ref={strip as RefObject<HTMLDivElement>}
          role="tablist"
        >
          {items.map((item) => (
            <button
              aria-selected={item.id === value}
              key={item.id}
              onClick={() => onChange?.(item.id)}
              role="tab"
              tabIndex={item.id === value ? 0 : -1}
              type="button"
            >
              {body(item)}
            </button>
          ))}
        </div>
      )}
      {overflow && (
        <span className="tabMenu">
          <Menu
            label={label}
            trigger={<IconButton icon={ChevronDown} label={`Show all tabs for ${label}`} />}
            items={items.map((item) => ({
              key: item.id,
              label: item.count ? `${item.label} (${item.count})` : item.label,
              icon: item.id === value ? Check : undefined,
              href: onChange ? undefined : item.href,
              onSelect: () => onChange?.(item.id),
            }))}
          />
        </span>
      )}
    </div>
  );
}

/** Plain clicks navigate in place; modified clicks keep the browser's behavior. */
export function followInApp(
  event: MouseEvent<HTMLAnchorElement>,
  navigate: () => void,
) {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }
  event.preventDefault();
  // A double click means the same as one.
  if (event.detail < 2) navigate();
}

/** Larger exclusive choices that each need a line of explanation. */
export function ChoiceCards<T extends string>({
  label,
  name,
  onChange,
  options,
  value,
}: {
  label: string;
  name?: string;
  onChange: (value: T) => void;
  options: ReadonlyArray<Option<T>>;
  value: T;
}) {
  const generated = useId();
  return (
    <div aria-label={label} className="choiceCards" role="radiogroup">
      {options.map((option) => (
        <label className="choiceCard" key={option.value}>
          <input
            checked={option.value === value}
            disabled={option.disabled}
            name={name ?? generated}
            onChange={() => onChange(option.value)}
            type="radio"
            value={option.value}
          />
          <span>
            <strong>{option.label}</strong>
            {option.description && <small>{option.description}</small>}
          </span>
        </label>
      ))}
    </div>
  );
}

export function Checkbox({
  hint,
  label,
  onChange,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "type"> & {
  hint?: ReactNode;
  label: ReactNode;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="check" data-disabled={rest.disabled || undefined}>
      <input
        {...rest}
        onChange={(event) => onChange(event.target.checked)}
        type="checkbox"
      />
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
    </label>
  );
}

/** Takes effect immediately. Use a checkbox when a Save button follows. */
export function Switch({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: ReactNode;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <span className="check" data-disabled={disabled || undefined}>
      <button
        aria-checked={checked}
        aria-labelledby={id}
        className="switch"
        disabled={disabled}
        onClick={() => onChange(!checked)}
        role="switch"
        type="button"
      />
      <span id={id} onClick={() => !disabled && onChange(!checked)}>
        {label}
      </span>
    </span>
  );
}

/* Fields ------------------------------------------------------------------- */

/**
 * Label, control, hint and error as one unit. The single child control gets
 * its id and descriptions wired automatically.
 */
export function Field({
  children,
  error,
  help,
  hint,
  label,
  optional = false,
}: {
  children: ReactElement;
  error?: ReactNode;
  help?: ReactNode;
  hint?: ReactNode;
  label: string;
  optional?: boolean;
}) {
  const generated = useId();
  const childProps = isValidElement(children)
    ? (children.props as { "aria-label"?: string; id?: string })
    : {};
  const id = childProps.id ?? generated;
  const describedBy =
    [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") ||
    undefined;
  return (
    <div className="field">
      <span className="fieldLabel">
        <label htmlFor={id}>
          {label}
          {optional && <span className="fieldOptional"> (optional)</span>}
        </label>
        {help && <HelpTip label={label}>{help}</HelpTip>}
      </span>
      {cloneElement(children as ReactElement<Record<string, unknown>>, {
        "aria-describedby": describedBy,
        "aria-invalid": error ? true : undefined,
        id,
      })}
      {hint && (
        <span className="fieldHint" id={`${id}-hint`}>
          {hint}
        </span>
      )}
      {error && (
        <span className="fieldError" id={`${id}-error`} role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

type InputExtras = {
  code?: boolean;
  controlSize?: "md" | "sm";
  icon?: LucideIcon;
  /** Shown inside the frame after the value, for example "seconds". */
  unit?: ReactNode;
};

export const TextInput = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement> & InputExtras
>(function TextInput(
  { className, code, controlSize = "md", icon: Icon, unit, ...rest },
  ref,
) {
  if (Icon || unit) {
    return (
      <span
        className="inputShell"
        data-invalid={rest["aria-invalid"] ? "true" : undefined}
      >
        {Icon && <Icon aria-hidden />}
        <input
          {...rest}
          className={code ? "code" : undefined}
          ref={ref}
          spellCheck={rest.spellCheck ?? !code}
        />
        {unit && <span className="inputUnit">{unit}</span>}
      </span>
    );
  }
  return (
    <input
      {...rest}
      className={className ? `input ${className}` : "input"}
      data-code={code || undefined}
      data-size={controlSize}
      ref={ref}
      spellCheck={rest.spellCheck ?? !code}
    />
  );
});

export const TextArea = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement> & { code?: boolean }
>(function TextArea({ className, code, ...rest }, ref) {
  return (
    <textarea
      {...rest}
      className={className ? `textarea ${className}` : "textarea"}
      data-code={code || undefined}
      ref={ref}
      spellCheck={rest.spellCheck ?? !code}
    />
  );
});

export const Select = forwardRef<
  HTMLSelectElement,
  SelectHTMLAttributes<HTMLSelectElement> & {
    controlSize?: "md" | "sm";
    options?: ReadonlyArray<{
      disabled?: boolean;
      label: string;
      value: string;
    }>;
  }
>(function Select(
  { children, className, controlSize = "md", options, ...rest },
  ref,
) {
  return (
    <select
      {...rest}
      className={className ? `select ${className}` : "select"}
      data-size={controlSize}
      ref={ref}
    >
      {options?.map((option) => (
        <option
          disabled={option.disabled}
          key={option.value}
          value={option.value}
        >
          {option.label}
        </option>
      ))}
      {children}
    </select>
  );
});

/**
 * A choice in a toolbar that says what it is about, so that filters, grouping
 * and order are in sight and one click away. With `idle`, any other value
 * stands out: a shortened list is never a surprise.
 */
export function ToolbarSelect<T extends string>({
  idle,
  label,
  onChange,
  options,
  value,
}: {
  /** The value that filters nothing. */
  idle?: T;
  label: string;
  onChange: (value: T) => void;
  options: ReadonlyArray<{ count?: number; label: string; value: T }>;
  value: T;
}) {
  return (
    <label
      className="toolbarSelect"
      data-active={(idle !== undefined && value !== idle) || undefined}
    >
      <span>{label}</span>
      <select
        aria-label={label}
        onChange={(event) => {
          const next = options.find(
            (option) => option.value === event.target.value,
          );
          if (next) onChange(next.value);
        }}
        value={value}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.count === undefined
              ? option.label
              : `${option.label} (${option.count.toLocaleString()})`}
          </option>
        ))}
      </select>
    </label>
  );
}

const DURATION_UNITS = [
  { label: "seconds", seconds: 1 },
  { label: "minutes", seconds: 60 },
  { label: "hours", seconds: 3_600 },
  { label: "days", seconds: 86_400 },
] as const;

/** A length of time as number and unit. The value is always in seconds. */
export function DurationInput({
  disabled,
  emptyUnit,
  id,
  label,
  maxUnit = "days",
  minUnit = "seconds",
  onChange,
  value,
  ...rest
}: {
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  disabled?: boolean;
  id?: string;
  /** Accessible name when no Field label points at the input. */
  label?: string;
  /** Suggested unit when unset. All permitted units remain available. */
  emptyUnit?: (typeof DURATION_UNITS)[number]["label"];
  maxUnit?: (typeof DURATION_UNITS)[number]["label"];
  minUnit?: (typeof DURATION_UNITS)[number]["label"];
  onChange: (seconds: number | null) => void;
  value: number | null;
}) {
  const units = DURATION_UNITS.slice(
    DURATION_UNITS.findIndex((unit) => unit.label === minUnit),
    DURATION_UNITS.findIndex((unit) => unit.label === maxUnit) + 1,
  );
  // Keep the unit steady while typing, even when e.g. 60 seconds happens to
  // be one minute. A different saved value needs a unit that expresses it exactly.
  const [typed, setTyped] = useState<{
    value: number | null;
    unit: (typeof DURATION_UNITS)[number];
  } | null>(null);
  // Some owners keep "none" as 0, others as null. Neither may take away the 0
  // that somebody types on the way to 0.5.
  const edit =
    typed &&
    (typed.value ?? 0) === (value ?? 0) &&
    units.includes(typed.unit)
      ? typed
      : null;
  const unit = edit
    ? edit.unit
    : value === null
      ? (units.find((item) => item.label === emptyUnit) ?? units[0])
      : largestExactUnit(value, units);
  const seconds = unit.seconds;
  const current = edit ? edit.value : value;
  // Whole seconds are kept, so a typed 1.67 minutes would read back in full.
  // A number and not text: React then leaves the "1.0" of a half-typed 1.05.
  const shown =
    current === null ? "" : Math.round((current / seconds) * 100) / 100;
  function change(next: number | null, chosen = unit) {
    setTyped({ value: next, unit: chosen });
    onChange(next);
  }
  return (
    <span
      className="inputShell durationInput"
      data-invalid={rest["aria-invalid"] || undefined}
    >
      <input
        {...rest}
        aria-label={label}
        disabled={disabled}
        id={id}
        inputMode="decimal"
        min={0}
        onChange={(event) => {
          const amount = Number(event.target.value);
          change(
            event.target.value.trim() === "" || !Number.isFinite(amount)
              ? null
              : Math.round(amount * seconds),
          );
        }}
        step="any"
        type="number"
        value={shown}
      />
      <select
        aria-label={label ? `${label} unit` : "Unit"}
        disabled={disabled}
        onChange={(event) => {
          const next = units.find((item) => item.label === event.target.value);
          if (!next) return;
          if (current === null) setTyped({ value: null, unit: next });
          else change(Math.round((current / seconds) * next.seconds), next);
        }}
        value={unit.label}
      >
        {units.map((item) => (
          <option key={item.label} value={item.label}>
            {shown === 1 ? item.label.slice(0, -1) : item.label}
          </option>
        ))}
      </select>
    </span>
  );
}

function largestExactUnit(
  value: number | null,
  units: ReadonlyArray<(typeof DURATION_UNITS)[number]>,
) {
  const exact = [...units]
    .reverse()
    .find((unit) => value !== null && value > 0 && value % unit.seconds === 0);
  return exact ?? units[0];
}

/** A plain text filter. For the selector language use SearchExpressionInput. */
export function SearchInput({
  label,
  onChange,
  placeholder,
  value,
}: {
  label: string;
  onChange: (value: string) => void;
  placeholder?: string;
  value: string;
}) {
  return (
    <span className="inputShell">
      <Search aria-hidden />
      <input
        aria-label={label}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && value) {
            event.stopPropagation();
            onChange("");
          }
        }}
        placeholder={placeholder ?? label}
        type="search"
        value={value}
      />
      {value && (
        <button
          aria-label="Clear"
          className="helpTip"
          onClick={() => onChange("")}
          type="button"
        >
          <X aria-hidden />
        </button>
      )}
    </span>
  );
}
