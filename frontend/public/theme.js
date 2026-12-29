// Applies the saved appearance before the first paint, so a dark console never
// flashes white. Kept separate because the CSP allows no inline scripts.
// The full logic lives in src/ui/appearance.ts.
(function () {
  var root = document.documentElement;
  var saved = {};
  try {
    saved = JSON.parse(localStorage.getItem("vpsman.appearance")) || {};
  } catch (error) {
    // Storage is blocked or damaged: use the defaults.
  }
  var dark =
    saved.theme === "dark" ||
    (saved.theme !== "light" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  root.dataset.theme = dark ? "dark" : "light";
  root.dataset.density = saved.density === "compact" ? "compact" : "comfortable";
  root.dataset.accent = saved.accent || "cobalt";
})();
