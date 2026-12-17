// Runs before the first paint (index.html, same origin: the CSP allows it): the saved palette,
// mirrored in localStorage by src/app/theme.ts, so the first image already has the right tokens
// before the app's JavaScript loads. No system color query: the default palette is expressive.
// Glass also paints its ground (src/app/ground.ts mirrors it as dp.ground): the built-in picture,
// its Dim and its Blur; the user's own image comes once the app has read it, the canvas alone until then.
// Nothing else is read, not even an older version's transparency choice.
(function () {
  var root = document.documentElement;
  var schemes = { calm: "light", electric: "dark", expressive: "dark", glass: "dark" };
  var grounds = { aurora: true, dusk: true, tide: true, graphite: true, image: true };
  var choice = null;
  var ground = null;
  try {
    choice = localStorage.getItem("dp.theme");
    ground = JSON.parse(localStorage.getItem("dp.ground") || "null");
  } catch (e) {
    // No storage, or a ground that does not read: the defaults.
  }
  var palette = Object.prototype.hasOwnProperty.call(schemes, choice) ? choice : "expressive";
  root.dataset.palette = palette;
  root.dataset.theme = schemes[palette];
  root.style.colorScheme = schemes[palette];
  if (palette !== "glass" || !ground || typeof ground !== "object") return;
  if (Object.prototype.hasOwnProperty.call(grounds, ground.id)) root.dataset.ground = ground.id;
  // The ranges of src/app/ground.ts (GROUND_DIM_MIN to GROUND_DIM_MAX, 0 to GROUND_BLUR_MAX).
  if (typeof ground.dim === "number" && ground.dim >= 0.35 && ground.dim <= 0.85) root.style.setProperty("--dp-ground-dim", String(ground.dim));
  if (typeof ground.blur === "number" && ground.blur >= 0 && ground.blur <= 40) root.style.setProperty("--dp-ground-blur", ground.blur + "px");
})();
