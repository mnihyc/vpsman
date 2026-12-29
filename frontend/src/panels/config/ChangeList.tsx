import type { ReactNode } from "react";

export type ChangeListItem = {
  after: ReactNode;
  before: ReactNode;
  id: string;
  name: ReactNode;
  /** Which servers it applies to, when there is more than one. */
  servers?: ReactNode;
};

/** What a change does, one line per effect: "15 seconds to 30 seconds". */
export function ChangeList({
  items,
  label,
}: {
  items: readonly ChangeListItem[];
  label: string;
}) {
  return (
    <ul aria-label={label} className="cfgChanges">
      {items.map((item) => (
        <li key={item.id}>
          <strong>{item.name}</strong>
          <span className="cfgChangeValues">
            <span>{item.before}</span>
            <span className="muted"> to </span>
            <b>{item.after}</b>
          </span>
          {item.servers !== undefined && (
            <span className="cfgChangeServers">{item.servers}</span>
          )}
        </li>
      ))}
    </ul>
  );
}
