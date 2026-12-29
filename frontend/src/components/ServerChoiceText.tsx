import { useServers } from "../console/navigation";
import { parseServerChoice } from "../serverChoice";

/** How the servers were chosen, in words. An expression stays one. */
export function ServerChoiceText({ expression }: { expression: string }) {
  const { name } = useServers();
  const choice = parseServerChoice(expression);
  if (!choice) return <code>{expression}</code>;
  const tags = choice.tags.join(", ");
  const parts = [
    choice.all && "All servers",
    choice.tags.length === 1 && `With the tag ${tags}`,
    choice.tags.length > 1 &&
      `With ${choice.match === "all" ? "all" : "one"} of the tags ${tags}`,
    choice.servers.length > 0 &&
      (choice.tags.length > 0
        ? `and ${choice.servers.map(name).join(", ")}`
        : "Picked one by one"),
    choice.except.length > 0 && `without ${choice.except.map(name).join(", ")}`,
  ].filter(Boolean);
  return <>{parts.join(", ")}</>;
}
