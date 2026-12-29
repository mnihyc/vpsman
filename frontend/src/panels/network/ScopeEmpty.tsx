import { useConsole } from "../../console/ConsoleContext";
import { Button } from "../../ui/controls";
import { Empty } from "../../ui/display";

/** Nothing here belongs to the servers chosen in the sidebar. */
export function ScopeEmpty({ title }: { title: string }) {
  const { scope } = useConsole();
  return (
    <Empty
      actions={
        <Button onClick={scope.clearFleetView}>Show all servers</Button>
      }
      title={title}
    >
      You are looking at some of your servers only.
    </Empty>
  );
}
