import { useCallback } from "react";
import { useNavigation } from "../console/navigation";
import { useQueryParams } from "../monitoring/queryState";
import { quoteSelectorValue } from "../searchExpression";

/** The search that lists exactly the servers with a tag. */
function tagSearch(tag: string): string {
  return `tag:${quoteSelectorValue(tag)}`;
}

/** Leads from a tag to its servers. The search is part of the address. */
export function useTaggedServers(): {
  href: (tag: string) => string;
  open: (tag: string) => void;
} {
  const { go, href } = useNavigation();
  const [, changeParams] = useQueryParams();
  const open = useCallback(
    (tag: string) => {
      go("Fleet", "instances", { fresh: true });
      changeParams({ q: tagSearch(tag) }, { replace: true });
    },
    [changeParams, go],
  );
  return {
    href: (tag) =>
      `?${new URLSearchParams({ q: tagSearch(tag) })}${href("Fleet", "instances")}`,
    open,
  };
}
