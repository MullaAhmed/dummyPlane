// Runs before the first paint (index.html, same origin: the CSP allows it): the saved palette,
// mirrored in localStorage by src/app/theme.ts, so the first image already has the right tokens
// before the app's JavaScript loads. No system color query: the default palette is expressive.
// Glass also paints its ground (src/app/ground.ts mirrors it as dp.ground): the built-in picture,
// its Dim and its Blur, the panes' Frost and Opacity with the inks and tints those make (src/theme/glass.ts), and the
// terminal body's opacity;
// the user's own image comes once the app has read it, the canvas alone until then.
// Nothing else is read, not even an older version's transparency choice.
(function () {
  var root = document.documentElement;
  var schemes = { calm: "light", expressive: "dark", glass: "dark" };
  var grounds = { aurora: true, dusk: true, tide: true, graphite: true, image: true };
  // What glass.ts mirrors as `look`: the inks and tints, a value each, written as given when it reads as a color or a number.
  var looks = {
    "--dp-glass-inner": true,
    "--dp-glass-inner-2": true,
    "--dp-glass-hover": true,
    "--dp-glass-hover-tone": true,
    "--dp-glass-hover-alpha": true,
    "--dp-glass-soft": true,
    "--dp-glass-tab-on": true,
    "--dp-glass-field": true,
    "--dp-line-strong": true,
    "--dp-text-2": true,
    "--dp-text-3": true,
    "--dp-ok": true,
    "--dp-wait": true,
    "--dp-danger": true,
  };
  var plain = /^(#[0-9A-Fa-f]{6}|rgba\(\d{1,3},\d{1,3},\d{1,3},[0-9.]{1,5}\)|[0-9.]{1,5})$/;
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
  // The terminal body's opacity (TERMINAL_OPACITY_MIN to TERMINAL_OPACITY_MAX), a number the terminal reads.
  if (typeof ground.terminalOpacity === "number" && ground.terminalOpacity >= 0.5 && ground.terminalOpacity <= 1) root.style.setProperty("--dp-terminal-opacity", String(ground.terminalOpacity));
  // The panes (GLASS_FROST_MAX, GLASS_OPACITY_MIN to GLASS_OPACITY_MAX): both or none, as src/theme/glass.ts writes them.
  var frost = ground.frost;
  var opacity = ground.opacity;
  if (typeof frost !== "number" || frost !== Math.round(frost) || !(frost >= 0 && frost <= 40)) return;
  if (typeof opacity !== "number" || !(opacity >= 0.5 && opacity <= 1)) return;
  var set = function (name, value) {
    root.style.setProperty(name, value);
  };
  // The pane over the canvas (#0E1016), opaque: the same rounding as glass.ts.
  var solid = [14, 16, 22].map(function (c, i) {
    return Math.round(c + ([20, 22, 29][i] - c) * opacity);
  });
  set("--dp-glass-opacity", String(opacity));
  set("--dp-glass-frost", frost + "px");
  set("--dp-glass-pane", "rgba(20,22,29," + opacity + ")");
  set("--dp-glass-solid", "#" + solid.map(function (v) { return ("0" + v.toString(16)).slice(-2).toUpperCase(); }).join(""));
  set("--dp-glass-blur", frost === 0 ? "none" : "blur(" + frost + "px) saturate(1.5)");
  set("--dp-glass-blur-node", frost === 0 ? "none" : "blur(" + Math.round(frost * 0.6) + "px) saturate(1.3)");
  var look = ground.look;
  if (typeof look !== "object" || look === null) return;
  for (var name in looks) {
    if (Object.prototype.hasOwnProperty.call(looks, name) && typeof look[name] === "string" && plain.test(look[name])) set(name, look[name]);
  }
})();
