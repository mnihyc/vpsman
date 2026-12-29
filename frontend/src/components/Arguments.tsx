import "../ui/pages/jobs.css";

/** Enough to check a command; the rest is in the technical details. */
const SHOWN = 40;

/**
 * Every argument in its own box, the way the program receives them, so a
 * missing quote or a stray space is visible before and after running.
 */
export function Arguments({ argv }: { argv: readonly string[] }) {
  return (
    <ol aria-label="Arguments" className="jobArgs">
      {argv.slice(0, SHOWN).map((value, index) => (
        <li key={index}>{value ? <code>{value}</code> : <i>empty</i>}</li>
      ))}
      {argv.length > SHOWN && (
        <li>
          <i>{argv.length - SHOWN} more</i>
        </li>
      )}
    </ol>
  );
}
