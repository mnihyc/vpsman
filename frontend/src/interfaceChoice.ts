import { NETWORK_RATE_TRAFFIC_SELECTOR_REFERENCE_SYNTAX } from "./vpsRules";

/**
 * Which network interfaces a value is about. The control plane keeps it as one
 * text, such as "eth0+tx,ens3": what eth0 sends and everything of ens3.
 */

export type Direction = "rx" | "total" | "tx" | "tx/rx";

/** `name` of a tunnel starts with "tunnel:", as in the control plane. */
export type ChosenInterface = { direction: Direction; name: string };

/** "only" goes with the chosen ones, everything else speaks for itself. */
export type InterfaceMode = "" | "*" | "[]" | "only";

export type InterfaceParts = {
  chosen: readonly ChosenInterface[];
  mode: InterfaceMode;
  /** Listed because they were chosen once, even if no server reports them. */
  names: readonly string[];
  /** Further names that are still being typed. They count already. */
  typed: string;
};

/** "Only these" without one. Not empty, or it would clear the value. */
const NONE_CHOSEN = ",";

export function readInterfaces(text: string): InterfaceParts {
  const value = text.trim();
  // Named or left empty, the live speed follows the counted interfaces.
  const mode =
    value === NETWORK_RATE_TRAFFIC_SELECTOR_REFERENCE_SYNTAX ? "" : value;
  if (mode === "" || mode === "*" || mode === "[]") {
    return { chosen: [], mode, names: [], typed: "" };
  }
  const chosen = interfacesIn(value);
  return {
    chosen,
    mode: "only",
    names: chosen.map(({ name }) => name),
    typed: "",
  };
}

export function writeInterfaces({
  chosen,
  mode,
  typed,
}: InterfaceParts): string {
  if (mode !== "only") return mode;
  return (
    withInterfaces(chosen, interfacesIn(typed))
      .map(({ direction, name }) =>
        direction === "total" ? name : `${name}+${direction}`,
      )
      .join(",") || NONE_CHOSEN
  );
}

/** "eth0+tx, ens3" as a list. */
export function interfacesIn(text: string): ChosenInterface[] {
  return withInterfaces(
    [],
    text
      .split(/[\s,]+/)
      .filter(Boolean)
      .map((item) => {
        const [name, direction = "total"] = item.split(/\+(.*)/);
        return { direction: direction as Direction, name };
      }),
  );
}

/** Both directions of one interface, one by one, are both together. */
export function withInterfaces(
  chosen: readonly ChosenInterface[],
  more: readonly ChosenInterface[],
): ChosenInterface[] {
  const all = new Map(chosen.map((entry) => [entry.name, entry]));
  for (const entry of more) {
    const before = all.get(entry.name);
    all.set(
      entry.name,
      before && before.direction !== entry.direction
        ? { direction: "total", name: entry.name }
        : entry,
    );
  }
  return [...all.values()];
}
