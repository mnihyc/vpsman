import {
  Check,
  CircleAlert,
  CircleCheck,
  Copy,
  Info,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { formatFullTime, timestampMillis } from "../utils";
import { Button, IconButton, Tooltip } from "./controls";

/** ok = working, warn = needs a look, bad = broken, off = not running, info = in progress. */
export type Tone = "bad" | "info" | "off" | "ok" | "warn";

/* Status ------------------------------------------------------------------- */

export function Dot({ pulse, tone }: { pulse?: boolean; tone: Tone }) {
  return (
    <span
      aria-hidden
      className="dot"
      data-pulse={pulse || undefined}
      data-tone={tone}
    />
  );
}

/** State inside a row or sentence: a dot and a word. */
export function Status({
  children,
  detail,
  pulse,
  tone,
}: {
  children: ReactNode;
  /** Extra explanation on hover and focus-within. */
  detail?: ReactNode;
  pulse?: boolean;
  tone: Tone;
}) {
  return (
    <Tooltip content={detail}>
      <span className="status" data-tone={tone}>
        <Dot pulse={pulse} tone={tone} />
        <span>{children}</span>
      </span>
    </Tooltip>
  );
}

/** State standing on its own in a header or card. */
export function Badge({
  children,
  tone = "off",
}: {
  children: ReactNode;
  tone?: Tone;
}) {
  return (
    <span className="badge" data-tone={tone}>
      {children}
    </span>
  );
}

/** A tag such as provider:hetzner, with the namespace dimmed. */
export function Tag({
  children,
  onClick,
  onRemove,
  removeLabel,
}: {
  children: string;
  onClick?: () => void;
  onRemove?: () => void;
  removeLabel?: string;
}) {
  const split = children.indexOf(":");
  const text = (
    <span>
      {split > 0 ? (
        <>
          <i>{children.slice(0, split + 1)}</i>
          {children.slice(split + 1)}
        </>
      ) : (
        children
      )}
    </span>
  );
  if (onClick && !onRemove) {
    return (
      <button className="tag" onClick={onClick} type="button">
        {text}
      </button>
    );
  }
  return (
    <span className="tag">
      {text}
      {onRemove && (
        <button
          aria-label={removeLabel ?? `Remove ${children}`}
          onClick={onRemove}
          type="button"
        >
          <X aria-hidden />
        </button>
      )}
    </span>
  );
}

/* Messages ----------------------------------------------------------------- */

const NOTICE_ICON: Record<Tone, LucideIcon> = {
  bad: CircleAlert,
  info: Info,
  off: Info,
  ok: CircleCheck,
  warn: TriangleAlert,
};

/** A message that belongs to the page. Say what happened, then what to do. */
export function Notice({
  action,
  children,
  onDismiss,
  title,
  tone = "off",
}: {
  action?: ReactNode;
  children?: ReactNode;
  onDismiss?: () => void;
  title?: ReactNode;
  tone?: Tone;
}) {
  const Icon = NOTICE_ICON[tone];
  return (
    <div
      aria-live={tone === "bad" ? "assertive" : "polite"}
      className="notice"
      data-tone={tone}
      role={tone === "bad" ? "alert" : "status"}
    >
      <Icon aria-hidden />
      <div className="noticeBody">
        {title && <strong>{title}</strong>}
        {children && <span>{children}</span>}
      </div>
      {action}
      {onDismiss && (
        <IconButton icon={X} label="Dismiss" onClick={onDismiss} size="sm" />
      )}
    </div>
  );
}

/** Nothing to show yet: say why, and offer the next step. */
export function Empty({
  actions,
  children,
  compact,
  icon: Icon,
  title,
}: {
  actions?: ReactNode;
  children?: ReactNode;
  compact?: boolean;
  icon?: LucideIcon;
  title: ReactNode;
}) {
  return (
    <div className="empty" data-compact={compact || undefined}>
      {Icon && <Icon aria-hidden strokeWidth={1.6} />}
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {actions && <div className="btnRow">{actions}</div>}
    </div>
  );
}

export function Skeleton({ width = "100%" }: { width?: number | string }) {
  return <span aria-hidden className="skeleton" style={{ width }} />;
}

/** Placeholder rows shown only on a first load, never on refresh. */
export function LoadingRows({
  label,
  rows = 6,
}: {
  label: string;
  rows?: number;
}) {
  return (
    <div aria-label={label} className="loadingRows" role="status">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index}>
          <Skeleton width={`${22 + ((index * 7) % 12)}%`} />
          <Skeleton width="12%" />
          <Skeleton width={`${14 + ((index * 5) % 9)}%`} />
          <Skeleton width="9%" />
        </div>
      ))}
    </div>
  );
}

/* Values ------------------------------------------------------------------- */

export type Fact = {
  label: ReactNode;
  value: ReactNode;
};

/** Label and value pairs. */
export function Facts({
  items,
}: {
  items: Array<Fact | false | null | undefined>;
}) {
  const visible = items.filter((item): item is Fact => Boolean(item));
  return (
    <dl className="facts">
      {visible.map((item, index) => (
        <FactRow item={item} key={index} />
      ))}
    </dl>
  );
}

function FactRow({ item }: { item: Fact }) {
  return (
    <>
      <dt>{item.label}</dt>
      <dd>{item.value}</dd>
    </>
  );
}

/** A headline number. Give it a tone only when the value needs attention. */
export function Stat({
  detail,
  label,
  tone,
  value,
}: {
  detail?: ReactNode;
  label: ReactNode;
  tone?: "bad" | "warn";
  value: ReactNode;
}) {
  return (
    <div className="stat" data-tone={tone}>
      <span>{label}</span>
      <strong>{value}</strong>
      {detail && <small>{detail}</small>}
    </div>
  );
}

export function Stats({ children }: { children: ReactNode }) {
  return <div className="stats">{children}</div>;
}

/** The bar of a filling resource stands out from here on, and is red from there. */
const USAGE_WARN = 80;
const USAGE_BAD = 90;

/**
 * Color for how full something is, so that it can be found among a hundred
 * others. It only draws attention: which servers need attention, and who is
 * told, is up to the alert rules.
 */
export function usageTone(percent: number | null): "bad" | "warn" | undefined {
  if (percent === null || percent < USAGE_WARN) return undefined;
  return percent >= USAGE_BAD ? "bad" : "warn";
}

/** A quota may be used up completely; only beyond it something is wrong. */
export function quotaTone(percent: number | null): "bad" | "warn" | undefined {
  if (percent === null || percent < USAGE_WARN) return undefined;
  return percent > 100 ? "bad" : "warn";
}

/** The more serious of two, for example of an alert and of the value itself. */
export function strongerTone(
  left: "bad" | "warn" | undefined,
  right: "bad" | "warn" | undefined,
): "bad" | "warn" | undefined {
  if (left === "bad" || right === "bad") return "bad";
  return left ?? right;
}

/** Share of a limit, 0 to 100. Take its tone from `usageTone` or `quotaTone`. */
export function Meter({
  label,
  tone,
  value,
}: {
  label: string;
  tone?: Tone;
  value: number | null;
}) {
  if (value === null || !Number.isFinite(value)) {
    return (
      <span aria-label={label + " not reported"} className="meter" role="img" />
    );
  }
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <span
      aria-label={label}
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={clamped}
      aria-valuetext={
        value > 100
          ? `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}% (above scale)`
          : undefined
      }
      className="meter"
      data-tone={tone}
      role="meter"
    >
      <i style={{ width: `${clamped}%` }} />
    </span>
  );
}

/** A percentage in a table cell, with a small bar beside it. */
export function MeterCell({
  label,
  text,
  tone,
  value,
}: {
  label: string;
  text?: ReactNode;
  tone?: Tone;
  value: number | null;
}) {
  if (value === null) return <span className="muted">–</span>;
  return (
    <span className="meterCell num" data-tone={tone}>
      <span>{text ?? `${Math.round(value)}%`}</span>
      <Meter label={label} tone={tone} value={value} />
    </span>
  );
}

/** "12 min ago", with the exact time on hover. Updates itself. */
export function Time({
  empty = "Never",
  value,
}: {
  empty?: string;
  value: string | null | undefined;
}) {
  useMinuteTick();
  if (!value) return <span className="muted">{empty}</span>;
  return (
    <Tooltip content={formatFullTime(value)}>
      <time dateTime={value}>{relativeTime(value)}</time>
    </Tooltip>
  );
}

/**
 * Plain-text relative time, past or future. What is over counts full hours and
 * days, like "Offline for 1 h" about the same moment does.
 */
export function relativeTime(value: string, now = Date.now()): string {
  const then = timestampMillis(value);
  if (!Number.isFinite(then) || then === 0) return value;
  const seconds = Math.round((now - then) / 1000);
  const ahead = seconds < 0;
  const size = Math.abs(seconds);
  if (size < 45) return ahead ? "in a moment" : "just now";
  const count = ahead ? Math.round : Math.floor;
  const [amount, unit] =
    size < 3600
      ? [Math.max(1, count(size / 60)), "min"]
      : size < 86_400
        ? [count(size / 3600), "h"]
        : size < 86_400 * 45
          ? [count(size / 86_400), "d"]
          : size < 86_400 * 365
            ? [count(size / (86_400 * 30)), "mo"]
            : [count((size / (86_400 * 365)) * 10) / 10, "y"];
  return ahead ? `in ${amount} ${unit}` : `${amount} ${unit} ago`;
}

const tickListeners = new Set<() => void>();
let tick = 0;
let tickTimer: number | null = null;

function useMinuteTick() {
  useSyncExternalStore(
    (listener) => {
      tickListeners.add(listener);
      tickTimer ??= window.setInterval(() => {
        tick += 1;
        tickListeners.forEach((notify) => notify());
      }, 30_000);
      return () => {
        tickListeners.delete(listener);
        if (tickListeners.size === 0 && tickTimer !== null) {
          window.clearInterval(tickTimer);
          tickTimer = null;
        }
      };
    },
    () => tick,
    () => 0,
  );
}

/** A value of a table with a quiet second fact below it. */
export function TwoLines({
  below,
  children,
  equal,
  tone,
  whole,
}: {
  below?: ReactNode;
  children: ReactNode;
  /** Both lines say the same kind of thing, such as the two servers. */
  equal?: boolean;
  /** Colors the first line when its value needs a look. */
  tone?: Tone;
  /** A long name goes on in another line instead of losing its end. */
  whole?: boolean;
}) {
  return (
    <span
      className="twoLines"
      data-equal={equal || undefined}
      data-tone={tone}
      data-whole={whole || undefined}
    >
      <span>{children}</span>
      {below && <span>{below}</span>}
    </span>
  );
}

/** Click to copy. Use for addresses, ids and hashes people paste elsewhere. */
export function CopyValue({
  children,
  label,
  value,
}: {
  children?: ReactNode;
  label: string;
  value: string;
}) {
  const [copied, copy] = useCopy();
  return (
    <Tooltip content={copied ? "Copied" : `Copy ${label}`}>
      <button
        className="copyValue code"
        onClick={(event) => {
          event.stopPropagation();
          void copy(value);
        }}
        type="button"
      >
        <span className="srOnly">Copy {label} </span>
        <span>{children ?? value}</span>
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      </button>
    </Tooltip>
  );
}

export function CodeBlock({
  children,
  copyLabel = "Copy",
  wrap = false,
}: {
  children: string;
  /** Pass null for content that must not be copied from here. */
  copyLabel?: string | null;
  wrap?: boolean;
}) {
  const [copied, copy] = useCopy();
  return (
    <div className="codeBlock" data-wrap={wrap || undefined}>
      <pre tabIndex={0}>{children}</pre>
      {copyLabel && (
        <IconButton
          icon={copied ? Check : Copy}
          label={copied ? "Copied" : copyLabel}
          onClick={() => void copy(children)}
          size="sm"
        />
      )}
    </div>
  );
}

export function useCopy(): [boolean, (value: string) => Promise<void>] {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      toast({
        detail:
          "Your browser blocked clipboard access. Select the text and copy it.",
        title: "Could not copy",
        tone: "bad",
      });
      return;
    }
    setCopied(true);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1600);
  }
  return [copied, copy];
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

/* Toasts ------------------------------------------------------------------- */

export type ToastInput = {
  action?: { label: string; onClick: () => void };
  detail?: string;
  title: string;
  tone?: Tone;
};

type ToastEntry = ToastInput & { id: number };

// The signed-in shell listens only for the lifetime of that account.
const observers = new Set<(input: ToastInput) => void>();
export function observeToasts(listener: (input: ToastInput) => void) {
  observers.add(listener);
  return () => {
    observers.delete(listener);
    if (!observers.size) {
      toasts = [];
      toastListeners.forEach((notify) => notify());
    }
  };
}

let toasts: ToastEntry[] = [];
let toastId = 0;
const toastListeners = new Set<() => void>();

/**
 * Confirms something that finished. Failures the person must act on belong in
 * a Notice next to the thing that failed, because a toast disappears.
 */
export function toast(input: ToastInput): void {
  toastId += 1;
  observers.forEach((observe) => observe(input));
  toasts = [...toasts.slice(-3), { ...input, id: toastId }];
  toastListeners.forEach((notify) => notify());
}

function dismissToast(id: number) {
  toasts = toasts.filter((entry) => entry.id !== id);
  toastListeners.forEach((notify) => notify());
}

export function Toaster() {
  const entries = useSyncExternalStore(
    (listener) => {
      toastListeners.add(listener);
      return () => toastListeners.delete(listener);
    },
    () => toasts,
    () => toasts,
  );
  // Always there and live: a dialog hides everything else from screen readers.
  return (
    <div
      aria-label="Notifications"
      aria-live="polite"
      className="toaster"
      role="region"
    >
      {entries.map((entry) => (
        <ToastCard entry={entry} key={entry.id} />
      ))}
    </div>
  );
}

function ToastCard({ entry }: { entry: ToastEntry }) {
  const tone = entry.tone ?? "ok";
  const Icon = NOTICE_ICON[tone];
  const [held, setHeld] = useState(false);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (held || focused) return undefined;
    const timer = window.setTimeout(
      () => dismissToast(entry.id),
      tone === "bad" ? 12_000 : entry.action ? 9_000 : 5_000,
    );
    return () => window.clearTimeout(timer);
  }, [entry.action, entry.id, held, focused, tone]);
  return (
    <div
      className="toast"
      data-tone={tone}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      role={tone === "bad" ? "alert" : undefined}
    >
      <Icon aria-hidden />
      <div className="noticeBody">
        <strong>{entry.title}</strong>
        {entry.detail && <span className="muted">{entry.detail}</span>}
        {entry.action && (
          <Button
            onClick={() => {
              entry.action?.onClick();
              dismissToast(entry.id);
            }}
            variant="link"
          >
            {entry.action.label}
          </Button>
        )}
      </div>
      <IconButton
        icon={X}
        label="Dismiss"
        onClick={() => dismissToast(entry.id)}
        size="sm"
      />
    </div>
  );
}
