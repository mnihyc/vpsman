import type { ReactNode } from "react";

/** One area of Home: a title, an optional link to more, and its content. */
export function HomeBlock({
  actions,
  children,
  title,
  wide,
}: {
  actions?: ReactNode;
  children: ReactNode;
  title: string;
  wide?: boolean;
}) {
  return (
    <section
      aria-label={title}
      className="homeBlock"
      data-wide={wide || undefined}
    >
      <header>
        <h2>{title}</h2>
        {actions}
      </header>
      {children}
    </section>
  );
}

/** The quiet line a block shows when there is nothing to report. */
export function HomeCalm({ children }: { children: ReactNode }) {
  return <p className="homeCalm">{children}</p>;
}
