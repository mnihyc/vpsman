import { StrictMode, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ApiUnauthorizedError } from "./api";
import { retryableLazy } from "./lazyImport";
import { parsePublicShareRouteHash } from "./publicShareRoute";
import { applyAppearance } from "./ui/appearance";
import "./ui/index.css";

applyAppearance();

// Whatever was being read when the session ended stops with this error. The
// sign-in page is the answer to it, so it is not a fault to report as well.
window.addEventListener("unhandledrejection", (event) => {
  if (event.reason instanceof ApiUnauthorizedError) event.preventDefault();
});

// Visitors of a shared page load that page, not the console.
const loadConsole = async () => ({ default: (await import("./App")).App });
const loadSharedPage = async () => ({
  default: (await import("./PublicMonitoringSharePage"))
    .PublicMonitoringSharePage,
});
const App = retryableLazy(loadConsole);
const PublicMonitoringSharePage = retryableLazy(loadSharedPage);

function Root() {
  const [shareRoute, setShareRoute] = useState(() =>
    parsePublicShareRouteHash(window.location.hash),
  );
  useEffect(() => {
    const applyLocation = () =>
      setShareRoute(parsePublicShareRouteHash(window.location.hash));
    window.addEventListener("hashchange", applyLocation);
    window.addEventListener("popstate", applyLocation);
    return () => {
      window.removeEventListener("hashchange", applyLocation);
      window.removeEventListener("popstate", applyLocation);
    };
  }, []);
  return (
    <Suspense fallback={null}>
      {shareRoute ? (
        <PublicMonitoringSharePage
          initialClientKey={shareRoute.clientKey}
          key={`${shareRoute.shareId}:${shareRoute.secret}`}
          secret={shareRoute.secret}
          shareId={shareRoute.shareId}
        />
      ) : (
        <App />
      )}
    </Suspense>
  );
}

/**
 * The page this address shows is part of the start: boot-recovery.js waits for
 * it and tries again when it cannot be loaded.
 */
export const started: Promise<unknown> = parsePublicShareRouteHash(
  window.location.hash,
)
  ? loadSharedPage()
  : loadConsole();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
