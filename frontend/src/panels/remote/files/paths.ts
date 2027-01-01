/**
 * Absolute Linux paths as the agent accepts them: they start with "/" and have
 * no "." or ".." parts. Every path is brought into this form before it is
 * shown, compared or sent.
 */

export function normalizePath(path: string): string {
  const trimmed = path.trim();
  if (!trimmed.startsWith("/")) {
    throw new Error("Start the path with a slash, for example /etc.");
  }
  const parts: string[] = [];
  for (const part of trimmed.split("/")) {
    if (!part) continue;
    if (part === "." || part === "..") {
      throw new Error("Write the full path without . or .. parts.");
    }
    parts.push(part);
  }
  return `/${parts.join("/")}`;
}

/** Why a path cannot be used, or null when it is fine. */
export function pathProblem(path: string): string | null {
  try {
    normalizePath(path);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

/** For stored paths: an unusable one becomes the fallback. */
export function pathOr(path: string | null | undefined, fallback = "/"): string {
  try {
    return normalizePath(path ?? "");
  } catch {
    return fallback;
  }
}

export function parentPath(path: string): string {
  const normalized = normalizePath(path);
  const index = normalized.lastIndexOf("/");
  return index <= 0 ? "/" : normalized.slice(0, index);
}

export function joinPath(folder: string, name: string): string {
  const child = name.trim().replace(/^\/+/, "");
  const parent = normalizePath(folder);
  return child ? normalizePath(`${parent}/${child}`) : parent;
}

/** "/srv/" for "/srv": a trailing slash asks for a name. Nothing stays nothing. */
export function intoFolder(folder: string): string {
  return folder && `${folder.replace(/\/+$/, "")}/`;
}

/** The last part of the path. The root is called "/". */
export function pathName(path: string): string {
  const normalized = normalizePath(path);
  return normalized === "/"
    ? "/"
    : normalized.slice(normalized.lastIndexOf("/") + 1);
}

/** The root and every folder on the way to the path, the path included. */
export function pathChain(path: string): string[] {
  const parts = normalizePath(path).split("/").filter(Boolean);
  return [
    "/",
    ...parts.map((_, index) => `/${parts.slice(0, index + 1).join("/")}`),
  ];
}

export type Breadcrumb = { label: string; path: string };

export function breadcrumbs(path: string): Breadcrumb[] {
  return pathChain(path).map((step) => ({ label: pathName(step), path: step }));
}

/** True for the folder itself and for everything below it. */
export function isWithin(path: string, folder: string): boolean {
  const child = normalizePath(path);
  const parent = normalizePath(folder);
  return parent === "/" || child === parent || child.startsWith(`${parent}/`);
}

/** Why a new file or folder cannot have this name, or null when it can. */
export function nameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Enter a name.";
  if (trimmed === "." || trimmed === "..") return "This name is reserved.";
  if (trimmed.includes("/")) return "A name cannot contain a slash.";
  if (new TextEncoder().encode(trimmed).length > 255) {
    return "A name can be at most 255 bytes long.";
  }
  return null;
}

/** Why something cannot be moved or copied there, or null when it can. */
export function destinationProblem(
  source: string,
  destination: string,
): string | null {
  const invalid = pathProblem(destination);
  if (invalid) return invalid;
  if (normalizePath(destination) === normalizePath(source)) {
    return "This is where it already is.";
  }
  if (isWithin(destination, source)) {
    return "A folder cannot be placed inside itself.";
  }
  return null;
}
