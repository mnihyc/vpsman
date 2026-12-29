/** The control plane refuses shorter ones. */
export const MIN_PASSWORD_LENGTH = 12;

/** Easy to read out: no characters that look alike. */
const ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const GROUPS = 4;
const GROUP_LENGTH = 5;

/** About 116 random bits, in groups: "h7Kpq-…". */
export function createPassword(): string {
  const characters: string[] = [];
  // Bytes above the last full multiple would favor the first letters.
  const usable = 256 - (256 % ALPHABET.length);
  while (characters.length < GROUPS * GROUP_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(32))) {
      if (byte < usable) characters.push(ALPHABET[byte % ALPHABET.length]);
    }
  }
  return Array.from({ length: GROUPS }, (_, group) =>
    characters
      .slice(group * GROUP_LENGTH, (group + 1) * GROUP_LENGTH)
      .join(""),
  ).join("-");
}
