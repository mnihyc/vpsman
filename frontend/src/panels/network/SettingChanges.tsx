import type { SettingChange } from "./describeTunnel";

/** What was and what will be, one setting per row. */
export function SettingChanges({
  changes,
}: {
  changes: readonly SettingChange[];
}) {
  if (changes.length === 0) return null;
  return (
    <dl aria-label="What changes" className="netChanges">
      {changes.map((change) => (
        <div key={change.id}>
          <dt>{change.label}</dt>
          <dd>
            <span className="netBefore">{change.before}</span>
            <span>{change.after}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}
