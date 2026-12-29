import { Status } from "../../ui/display";
import type { AppliedSettings as Settings } from "./applyResult";

/** What applying settings did on a server, and what it could not do. */
export function AppliedSettings({
  settings: { cause, lines },
}: {
  settings: Settings;
}) {
  return (
    <section className="jobApplied">
      <h3>{cause}</h3>
      {lines.length === 0 ? (
        <p className="muted">
          The settings are in place. Nothing on the server had to change.
        </p>
      ) : (
        <ul>
          {lines.map(({ detail, subject, tone }) => (
            <li key={`${subject} ${detail}`}>
              <Status tone={tone}>{subject}</Status>
              <span>{detail}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
