import { Suspense, type ReactNode } from "react";
import { retryableLazy } from "../lazyImport";
import { Sheet } from "../ui/overlays";
import { PageBoundary } from "./PageBoundary";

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
      {addServerOpen && (
        <PageBoundary
          resetKey="add-server"
          wrapError={(failure) => (
            <Sheet onClose={onCloseAddServer} open title="Add server">
              {failure}
            </Sheet>
          )}
        >
          <Suspense fallback={null}>
            <AddServerSheet onClose={onCloseAddServer} open />
          </Suspense>
        </PageBoundary>
      )}
    </>
  );
}
