/** The exact release spelling accepted by the versioned deployment bundle. */
export function isReleaseTag(configured: string): boolean {
  const match =
    /^v(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/.exec(
      configured,
    );
  const nonCanonicalNumericIdentifier =
    match?.[1]
      ?.split(".")
      .some(
        (part) => /^\d+$/.test(part) && part.length > 1 && part.startsWith("0"),
      ) ?? false;
  return Boolean(match && !nonCanonicalNumericIdentifier);
}
