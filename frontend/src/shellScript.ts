// Run and timed schedules share the API and agent script limit.
// Only the emptiness check trims. Whitespace belongs to the submitted script.
const MAX_SCRIPT_BYTES = 16 * 1024;

export function scriptProblem(script: string): string | null {
  if (!script.trim()) return "Enter a script";
  if (new TextEncoder().encode(script).length > MAX_SCRIPT_BYTES) {
    return "The script is larger than 16 KiB. Send it as a file and run that";
  }
  // These are what is not allowed.
  return /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(script)
    ? "The script has control characters that cannot be sent"
    : null;
}

/* Commands that need a shell ------------------------------------------------------------ */

/**
 * A command runs directly, without a shell. Returns the first thing in it that
 * only a shell gives a meaning to, so "df -h | grep /data" does not surprise.
 */
export function shellSyntaxIn(command: string): string | null {
  let quote: "'" | '"' | null = null;
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    if (quote === "'") {
      if (char === "'") quote = null;
      continue;
    }
    if (char === "\\") {
      index += 1;
      continue;
    }
    if (quote === '"') {
      if (char === '"') quote = null;
      else if (char === "`" || variableAt(command, index)) {
        return char === "`" ? "`" : "$";
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    const pair = command.slice(index, index + 2);
    if (pair === "&&" || pair === "||" || pair === ">>") return pair;
    if ("|;<>*`".includes(char)) return char;
    if (char === "&" && !/\S/.test(command[index + 1] ?? "")) return "&";
    if (variableAt(command, index)) return "$";
    if (char === "~" && startsWord(command, index)) return "~";
  }
  return null;
}

function variableAt(command: string, index: number): boolean {
  return (
    command[index] === "$" &&
    /[A-Za-z_{(?!#@*0-9]/.test(command[index + 1] ?? "")
  );
}

function startsWord(command: string, index: number): boolean {
  return index === 0 || /\s/.test(command[index - 1]);
}

/* The same text as a command or as a script --------------------------------------------- */

/** A copy made on a switch. Until somebody edits it, a newer one may replace it. */
export type CarriedText = { into: "command" | "script"; text: string };

type CommandTexts = {
  carried: CarriedText | null;
  command: string;
  script: string;
};

/**
 * Takes what was typed along when a command becomes a script, or a script of
 * one line a command. What somebody wrote in the other field is never replaced,
 * so switching back shows it again. `source` is the text to take along when it
 * is not the one in the opposite field, such as that of a saved command.
 */
export function carryText<T extends CommandTexts>(
  texts: T,
  into: "command" | "script",
  source = into === "script" ? texts.command : texts.script,
): T {
  const there = texts[into];
  const text = into === "command" ? source.trim() : source;
  if (
    (there.trim() && !isCarried(texts, into)) ||
    (into === "command" && text.includes("\n"))
  ) {
    return texts;
  }
  return { ...texts, carried: { into, text }, [into]: text };
}

/** Nobody wrote this text; it was only taken along. */
export function isCarried(
  texts: CommandTexts,
  into: "command" | "script",
): boolean {
  return texts.carried?.into === into && texts.carried.text === texts[into];
}
