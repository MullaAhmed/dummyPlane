// Runs before the first paint (index.html, same origin: the CSP allows it): the saved palette,
// mirrored in localStorage by src/app/theme.ts, so the first image already has the right tokens
// before the app's JavaScript loads. No system color query: the default palette is expressive, and
// Glass, folded into it, paints as it.
// The background, the same in every palette (src/app/ground.ts mirrors it as dp.ground): plain, or a built-in
// picture with its Dim and its Blur, the panes' Frost and Opacity with the inks and tints those make in the palette
// (src/theme/glass.ts), and the terminal body's opacity; the Dim and the terminal's opacity held to the palette's
// floors (glass.ts's dimMin and terminalOpacityMin). The user's own image comes once the app has read it, the canvas
// alone until then. Nothing else is read, not even an older version's transparency choice.
(function () {
  var root = document.documentElement;
  var schemes = { calm: "light", expressive: "dark" };
  // Each palette's canvas and pane (glass.ts), and its floors.
  var glass = {
    calm: { canvas: [237, 227, 204], pane: [247, 242, 232], dim: 0.55, terminal: 0.85 },
    expressive: { canvas: [14, 16, 22], pane: [20, 22, 29], dim: 0.45, terminal: 0.5 },
  };
  var pictures = { aurora: true, dusk: true, tide: true, graphite: true, image: true };
  // What glass.ts mirrors as `look`, with the text's chosen color (textInk.ts) when there is one: the inks and tints, a value each, written as given when it reads as a color or a number.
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
    "--dp-field-edge": true,
    "--dp-field-edge-hover": true,
    "--dp-text-2": true,
    "--dp-text-3": true,
    "--dp-ok": true,
    "--dp-wait": true,
    "--dp-danger": true,
    "--dp-text": true,
    "--dp-dial-text": true,
    "--dp-dial-text-2": true,
    "--dp-dial-text-3": true,
  };
  var safe = /^(#[0-9A-Fa-f]{6}|rgba\(\d{1,3},\d{1,3},\d{1,3},[0-9.]{1,5}\)|[0-9.]{1,5})$/;
  var has = function (object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  };
  var choice = null;
  var ground = null;
  try {
    choice = localStorage.getItem("dp.theme");
    ground = JSON.parse(localStorage.getItem("dp.ground") || "null");
  } catch (e) {
    // No storage, or a ground that does not read: the defaults.
  }
  var palette = has(schemes, choice) ? choice : "expressive";
  var floors = glass[palette];
  root.dataset.palette = palette;
  root.dataset.theme = schemes[palette];
  root.style.colorScheme = schemes[palette];
  if (!ground || typeof ground !== "object") return;
  // A ground mirrored before themes were colours only (no v) was Glass's: its picture stands where Glass was chosen,
  // anywhere else the background was plain.
  var current = ground.v === 2;
  var id = current || choice === "glass" ? ground.id : "plain";
  if (has(pictures, id)) root.dataset.ground = id;
  else if (id === "plain") root.dataset.ground = "plain";
  // The ranges of src/app/ground.ts (0.35, Glass's old floor, to GROUND_DIM_MAX; 0 to GROUND_BLUR_MAX).
  if (typeof ground.dim === "number" && ground.dim >= 0.35 && ground.dim <= 0.85) root.style.setProperty("--dp-ground-dim", String(Math.max(ground.dim, floors.dim)));
  if (typeof ground.blur === "number" && ground.blur >= 0 && ground.blur <= 40) root.style.setProperty("--dp-ground-blur", ground.blur + "px");
  // The terminal body's opacity (TERMINAL_OPACITY_MIN to TERMINAL_OPACITY_MAX), a number the terminal reads.
  if (typeof ground.terminalOpacity === "number" && ground.terminalOpacity >= 0.5 && ground.terminalOpacity <= 1) root.style.setProperty("--dp-terminal-opacity", String(Math.max(ground.terminalOpacity, floors.terminal)));
  // The panes (GLASS_FROST_MAX, GLASS_OPACITY_MIN to GLASS_OPACITY_MAX): both or none, as src/theme/glass.ts writes them.
  var frost = ground.frost;
  var opacity = ground.opacity;
  if (typeof frost !== "number" || frost !== Math.round(frost) || !(frost >= 0 && frost <= 40)) return;
  if (typeof opacity !== "number" || !(opacity >= 0.55 && opacity <= 1)) return;
  var set = function (name, value) {
    root.style.setProperty(name, value);
  };
  // The pane over the canvas, opaque: the same rounding as glass.ts.
  var solid = floors.canvas.map(function (c, i) {
    return Math.round(c + (floors.pane[i] - c) * opacity);
  });
  set("--dp-glass-opacity", String(opacity));
  set("--dp-glass-frost", frost + "px");
  set("--dp-glass-pane", "rgba(" + floors.pane.join(",") + "," + opacity + ")");
  set("--dp-glass-solid", "#" + solid.map(function (v) { return ("0" + v.toString(16)).slice(-2).toUpperCase(); }).join(""));
  // A page's pane (glass.ts, pageOpacity): what a bar lets through, at 0.35 of it.
  var page = Math.round((1 - (1 - opacity) * 0.35) * 100) / 100;
  set("--dp-page-pane", "rgba(" + floors.pane.join(",") + "," + page + ")");
  set("--dp-glass-blur", frost === 0 ? "none" : "blur(" + frost + "px) saturate(1.5)");
  set("--dp-glass-blur-node", frost === 0 ? "none" : "blur(" + Math.round(frost * 0.6) + "px) saturate(1.3)");
  set("--dp-glass-group-blur", frost === 0 ? "none" : "blur(" + frost * 0.5 + "px) saturate(1.4)");
  // The inks and tints, worked out for one palette and one ground: written only under that palette.
  var look = ground.look;
  if (!current || ground.palette !== palette || typeof look !== "object" || look === null) return;
  for (var name in looks) {
    if (has(looks, name) && typeof look[name] === "string" && safe.test(look[name])) set(name, look[name]);
  }
})();
