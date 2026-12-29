import type { ReactNode } from "react";

/** One titled part of a sheet. */
export function SheetPart({
  actions,
  children,
  title,
}: {
  /** Links at the right of the title. */
  actions?: ReactNode;
  children: ReactNode;
  title: string;
}) {
  return (
    <section aria-label={title} className="alertPart">
      <div className="alertPartHead">
        <h3>{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  );
}
