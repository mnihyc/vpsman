import { useId, type ReactNode } from "react";
import "../../ui/pages/automation.css";

/** One question of a longer form, with room before the next one. */
export function FormPart({
  children,
  title,
}: {
  children: ReactNode;
  title: string;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="autoFormPart">
      <h3 id={id}>{title}</h3>
      {children}
    </section>
  );
}

/** Parts of a form side by side, as soon as there is room for two. */
export function FormColumns({ children }: { children: ReactNode }) {
  return <div className="autoColumns">{children}</div>;
}
