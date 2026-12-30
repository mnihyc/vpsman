import { ChevronRight, type LucideIcon } from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

/**
 * The shell owns one page header: title, summary, actions and tabs. Pages
 * place content into it with <PageSummary> and <PageActions>, so the header
 * never moves or repeats itself while a page loads or changes tab.
 */

export type PageHeading = {
  icon?: ReactNode;
  parent?: { href: string; label: string };
  title: string;
};

type HeaderSlots = {
  actions: HTMLElement | null;
  setHeading: (heading: PageHeading | null) => void;
  summary: HTMLElement | null;
  tabs: HTMLElement | null;
};

const HeaderSlotContext = createContext<HeaderSlots>({
  actions: null,
  setHeading: () => undefined,
  summary: null,
  tabs: null,
});

export function usePageHeaderState() {
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const [summary, setSummary] = useState<HTMLElement | null>(null);
  const [tabs, setTabs] = useState<HTMLElement | null>(null);
  const [heading, setHeading] = useState<PageHeading | null>(null);
  const slots = useMemo<HeaderSlots>(
    () => ({ actions, setHeading, summary, tabs }),
    [actions, summary, tabs],
  );
  return { heading, setActions, setSummary, setTabs, slots };
}

export const PageHeaderProvider = HeaderSlotContext.Provider;

/** Buttons at the right of the page title. At most one primary. */
export function PageActions({ children }: { children: ReactNode }) {
  const { actions } = useContext(HeaderSlotContext);
  return actions ? createPortal(children, actions) : null;
}

/** One short factual line beside the title, e.g. "100 servers, 3 offline". */
export function PageSummary({ children }: { children: ReactNode }) {
  const { summary } = useContext(HeaderSlotContext);
  return summary ? createPortal(children, summary) : null;
}

/** Tabs of one object's page, placed where the area's tabs usually are. */
export function PageTabs({ children }: { children: ReactNode }) {
  const { tabs } = useContext(HeaderSlotContext);
  return tabs ? createPortal(children, tabs) : null;
}

/**
 * Gives a tool the space under the header. With scrollPage, a tool with
 * a minimum usable height can push the header out of view on short screens.
 */
export function PageFill({
  children,
  className,
  scrollPage,
}: {
  children: ReactNode;
  className?: string;
  scrollPage?: boolean;
}) {
  return (
    <div
      className={className ? `pageFill ${className}` : "pageFill"}
      data-scroll-page={scrollPage || undefined}
    >
      {children}
    </div>
  );
}

/** Titles the page after the object on it, such as a server's hostname. */
export function usePageHeading(heading: PageHeading | null) {
  const { setHeading } = useContext(HeaderSlotContext);
  const title = heading?.title ?? null;
  const parentHref = heading?.parent?.href ?? null;
  const parentLabel = heading?.parent?.label ?? null;
  const icon = heading?.icon ?? null;
  useEffect(() => {
    if (title === null) return undefined;
    setHeading({
      icon,
      parent:
        parentHref !== null && parentLabel !== null
          ? { href: parentHref, label: parentLabel }
          : undefined,
      title,
    });
    return () => setHeading(null);
    // The icon is decorative and derived from the same object as the title.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parentHref, parentLabel, setHeading, title]);
}

export function Section({
  actions,
  children,
  description,
  flush,
  id,
  level = 2,
  reading,
  title,
}: {
  actions?: ReactNode;
  children?: ReactNode;
  description?: ReactNode;
  /** Lets a table run edge to edge under the section title. */
  flush?: boolean;
  id?: string;
  level?: 2 | 3;
  /** Limits the width for forms and prose. */
  reading?: boolean;
  title?: ReactNode;
}) {
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <section
      aria-label={typeof title === "string" ? title : undefined}
      className="section"
      data-flush={flush || undefined}
      data-reading={reading || undefined}
      id={id}
    >
      {(title || actions) && (
        <div className="sectionHead">
          <div>
            {title && <Heading>{title}</Heading>}
            {description && <p>{description}</p>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

/** A card for things that really are separate objects on one page. */
export function Panel({
  actions,
  children,
  description,
  title,
}: {
  actions?: ReactNode;
  children: ReactNode;
  description?: ReactNode;
  title?: ReactNode;
}) {
  return (
    <section
      aria-label={typeof title === "string" ? title : undefined}
      className="panel"
    >
      {(title || actions) && (
        <div className="sectionHead">
          <div>
            {title && <h2>{title}</h2>}
            {description && <p>{description}</p>}
          </div>
          {actions}
        </div>
      )}
      <div className="panelBody">{children}</div>
    </section>
  );
}

/**
 * Rarely needed options, folded away. The fold opens by itself when something
 * inside is to be seen or corrected, and never closes by itself: that would
 * take the field away from the person who is just correcting it.
 */
export function Disclosure({
  children,
  label,
  needed,
  summary,
}: {
  children: ReactNode;
  label: ReactNode;
  /** What there is to see inside, or what is wrong. Anything new opens it. */
  needed?: unknown;
  /** What is currently set inside, so nobody has to open it to check. */
  summary?: ReactNode;
}) {
  const fold = useRef<HTMLDetailsElement>(null);
  useLayoutEffect(() => {
    // Before the next frame, so that a field inside can take the focus.
    if (needed && fold.current) fold.current.open = true;
  }, [needed]);
  return (
    <details className="disclosure" ref={fold}>
      <summary>
        <ChevronRight aria-hidden />
        {label}
        {summary && <span className="muted">{summary}</span>}
      </summary>
      <div>{children}</div>
    </details>
  );
}

export function Steps({
  current,
  labels,
}: {
  current: number;
  labels: readonly string[];
}) {
  return (
    <ol aria-label="Progress" className="steps">
      {labels.map((label, index) => (
        <li
          aria-current={index === current ? "step" : undefined}
          data-state={
            index < current ? "done" : index === current ? "current" : "next"
          }
          key={label}
        >
          <b>{index + 1}</b>
          {label}
        </li>
      ))}
    </ol>
  );
}

/** Sits at the bottom of the page while there are unsaved changes. */
export function SaveBar({
  children,
  message,
  open,
}: {
  children: ReactNode;
  message: ReactNode;
  open: boolean;
}) {
  if (!open) return null;
  return (
    <div aria-label="Unsaved changes" className="saveBar" role="region">
      <span>{message}</span>
      {children}
    </div>
  );
}

/** One row of a short list, feed or queue. Pass href when it navigates. */
export function ListRow({
  detail,
  href,
  icon,
  meta,
  onClick,
  title,
  trailing,
}: {
  detail?: ReactNode;
  href?: string;
  icon?: ReactNode;
  meta?: ReactNode;
  onClick?: () => void;
  title: ReactNode;
  trailing?: ReactNode;
}) {
  const body = (
    <>
      {icon}
      <span className="listRowMain">
        <strong>{title}</strong>
        {detail && <small>{detail}</small>}
      </span>
      {meta && <span className="listRowMeta">{meta}</span>}
      {trailing}
    </>
  );
  if (href) {
    return (
      <a className="listRow" href={href}>
        {body}
      </a>
    );
  }
  if (onClick) {
    return (
      <button className="listRow" onClick={onClick} type="button">
        {body}
      </button>
    );
  }
  return <div className="listRow">{body}</div>;
}

export type { LucideIcon };
