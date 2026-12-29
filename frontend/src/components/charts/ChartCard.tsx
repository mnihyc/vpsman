import { useMemo, useState, type ReactNode } from "react";
import { HelpTip } from "../../ui/controls";
import { ChartSlotsProvider } from "./ChartSlots";

/** A titled chart. The chart itself adds its reading and menu to the header. */
export function ChartCard({
  actions,
  children,
  info,
  meta,
  title,
}: {
  actions?: ReactNode;
  children: ReactNode;
  /** What the numbers mean, for people who want to know exactly. */
  info?: ReactNode;
  /** One quiet fact about the data, such as "5 min averages". */
  meta?: ReactNode;
  title: string;
}) {
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [reading, setReading] = useState<HTMLElement | null>(null);
  const slots = useMemo(() => ({ menu, reading }), [menu, reading]);
  return (
    <section aria-label={title} className="chartCard">
      <header className="chartCardHead">
        <h3>
          {title}
          {info && <HelpTip label={title}>{info}</HelpTip>}
        </h3>
        {meta && <span className="chartCardMeta">{meta}</span>}
        <span className="chartReading num" ref={setReading} />
        {actions}
        <span className="chartCardMenu" ref={setMenu} />
      </header>
      <ChartSlotsProvider value={slots}>{children}</ChartSlotsProvider>
    </section>
  );
}
