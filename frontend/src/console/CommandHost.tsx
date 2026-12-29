import { Suspense, type ReactNode } from "react";
import { retryableLazy } from "../lazyImport";

const AddServerSheet = retryableLazy(() =>
  import("../panels/access/AddServerSheet").then((module) => ({
    default: module.AddServerSheet,
  })),
);

/**
 * Mounts what must outlive a single page: the "Add server" sheet, and running
 * terminals and transfers. Pages reach these through the console context.
 */
export function CommandHost({
  addServerOpen,
  children,
  onCloseAddServer,
}: {
  addServerOpen: boolean;
  children: ReactNode;
  onCloseAddServer: () => void;
}) {
  return (
    <>
      {children}
      <Suspense fallback={null}>
        {addServerOpen && (
          <AddServerSheet onClose={onCloseAddServer} open={addServerOpen} />
        )}
      </Suspense>
    </>
  );
}
