// Run and timed schedules share the API and agent script limit.
// Only the emptiness check trims. Whitespace belongs to the submitted script.
const MAX_SCRIPT_BYTES = 16 * 1024;

export function scriptProblem(script: string): string | null {
  if (!script.trim()) return "Enter a script";
  if (new TextEncoder().encode(script).length > MAX_SCRIPT_BYTES) {
    return "The script is larger than 16 KiB. Send it as a file and run that";
  }
  // eslint-disable-next-line no-control-regex -- these are what is not allowed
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
