import { describe, expect, it } from "vitest";
import { readSource } from "@/theme/cssBlocks";
import type { ThemeChoice } from "@/app/theme";
import { appInk, TEXT_VARS } from "@/theme/textInk";
import { CALM_GLASS, EXPRESSIVE_GLASS, GLASS_LOOK_VARS, GLASS_VARS, glassLook, mirroredLook, pageOpacity, paletteLook } from "@/theme/glass";

/** Runs public/first-paint.js against a fake page. matchMedia throws: the palette must not depend on it. */
function paint(stored: Record<string, string>) {
  const style: Record<string, unknown> = {};
  style.setProperty = (name: string, value: string) => (style[name] = value);
  const root = { dataset: {} as Record<string, string>, style };
  const storage = { getItem: (key: string) => stored[key] ?? null };
  const noMedia = () => {
    throw new Error("matchMedia must not be used for the palette");
  };
  new Function("document", "localStorage", "matchMedia", readSource("../public/first-paint.js"))({ documentElement: root }, storage, noMedia);
  return root;
}

it("paints the saved palette before the app loads, expressive by default", () => {
  expect(paint({})).toMatchObject({ dataset: { palette: "expressive", theme: "dark" }, style: { colorScheme: "dark" } });
  expect(paint({ "dp.theme": "calm" })).toMatchObject({ dataset: { palette: "calm", theme: "light" }, style: { colorScheme: "light" } });
  // Electric, a palette since removed, and anything else unknown, paint the default; Glass, folded into it, too.
  expect(paint({ "dp.theme": "electric" })).toMatchObject({ dataset: { palette: "expressive", theme: "dark" }, style: { colorScheme: "dark" } });
  expect(paint({ "dp.theme": "bleu" })).toMatchObject({ dataset: { palette: "expressive", theme: "dark" }, style: { colorScheme: "dark" } });
  expect(paint({ "dp.theme": "glass" })).toMatchObject({ dataset: { palette: "expressive", theme: "dark" }, style: { colorScheme: "dark" } });
});

it("paints the background as src/app/ground.ts mirrored it, in every palette", () => {
  const ground = JSON.stringify({ v: 2, palette: "expressive", id: "dusk", dim: 0.6, blur: 12 });
  for (const theme of ["expressive", "calm"]) {
    expect(paint({ "dp.theme": theme, "dp.ground": ground })).toMatchObject({
      dataset: { palette: theme, ground: "dusk" },
      style: { "--dp-ground-dim": "0.6", "--dp-ground-blur": "12px" },
    });
  }
  // Plain: said, and no picture drawn.
  expect(paint({ "dp.ground": JSON.stringify({ v: 2, id: "plain", dim: 0.4, blur: 0 }) }).dataset.ground).toBe("plain");
  // The user's image: the canvas alone until the app has read it (tokens.css draws no gradient for "image").
  expect(paint({ "dp.ground": JSON.stringify({ v: 2, id: "image", dim: 0.4, blur: 0 }) }).dataset.ground).toBe("image");
  // What does not read, or reads out of range, is left to the tokens' defaults: the plain background.
  for (const bad of ["{", "null", "42", JSON.stringify({ v: 2, id: "neon", dim: 0.1, blur: 400 })]) {
    const root = paint({ "dp.ground": bad });
    expect(root.dataset.palette, bad).toBe("expressive");
    expect(root.dataset.ground, bad).toBeUndefined();
    expect(root.style["--dp-ground-dim"], bad).toBeUndefined();
    expect(root.style["--dp-ground-blur"], bad).toBeUndefined();
  }
});

it("paints a ground mirrored before this version (Glass's own) as the app will read it: its picture where Glass was chosen, plain anywhere else", () => {
  const legacy = JSON.stringify({ id: "dusk", dim: 0.6, blur: 12 });
  expect(paint({ "dp.theme": "glass", "dp.ground": legacy }).dataset).toMatchObject({ palette: "expressive", ground: "dusk" });
  expect(paint({ "dp.theme": "calm", "dp.ground": legacy }).dataset).toMatchObject({ palette: "calm", ground: "plain" });
  expect(paint({ "dp.theme": "expressive", "dp.ground": legacy }).dataset.ground).toBe("plain");
});

it("holds the Dim and the terminal's opacity to the palette's floors, as ground.ts does (glass.ts)", () => {
  const ground = JSON.stringify({ v: 2, id: "dusk", dim: 0.4, blur: 0, terminalOpacity: 0.5 });
  expect(paint({ "dp.theme": "expressive", "dp.ground": ground }).style).toMatchObject({ "--dp-ground-dim": String(EXPRESSIVE_GLASS.dimMin), "--dp-terminal-opacity": "0.5" });
  expect(paint({ "dp.theme": "expressive", "dp.ground": JSON.stringify({ v: 2, id: "dusk", dim: 0.6 }) }).style["--dp-ground-dim"]).toBe("0.6");
  expect(paint({ "dp.theme": "calm", "dp.ground": ground }).style).toMatchObject({ "--dp-ground-dim": String(CALM_GLASS.dimMin), "--dp-terminal-opacity": String(CALM_GLASS.terminalOpacityMin) });
  const source = readSource("../public/first-paint.js");
  for (const scheme of [CALM_GLASS, EXPRESSIVE_GLASS]) {
    expect(source).toContain(`canvas: [${[1, 3, 5].map((i) => parseInt(scheme.canvas.slice(i, i + 2), 16)).join(", ")}], pane: [${scheme.pane.join(", ")}], dim: ${scheme.dimMin}, terminal: ${scheme.terminalOpacityMin} }`);
  }
});

describe("the panes' glass, as src/app/ground.ts mirrors it", () => {
  const GROUND = { v: 2, id: "aurora", dim: 0.4, blur: 0 };
  const mirror = (palette: ThemeChoice, frost: number, opacity: number, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ ...GROUND, palette, frost, opacity, terminalOpacity: 0.85, look: mirroredLook(paletteLook(palette, frost, opacity, false)), ...extra });

  it("paints every token the module writes on <html>, the same string, at each opacity and frost, in each palette", () => {
    for (const palette of ["expressive", "calm"] as const) {
      for (const [frost, opacity] of [[20, 0.6], [0, 0.55], [40, 1], [1, 0.75], [7, 0.55], [13, 0.95]]) {
        const root = paint({ "dp.theme": palette, "dp.ground": mirror(palette, frost, opacity) });
        const look = paletteLook(palette, frost, opacity, false);
        for (const name of GLASS_VARS) expect(root.style[name], `${palette} ${name} at ${frost} px, ${opacity}`).toBe(look.vars[name]);
        expect(root.style["--dp-page-pane"], `${palette} a page's pane at ${opacity}`).toBe(paletteLook(palette, frost, pageOpacity(opacity), false).vars["--dp-glass-pane"]);
        expect(root.style["--dp-terminal-opacity"]).toBe("0.85");
      }
    }
  });

  it("works out the pane's own tokens itself and takes the inks and tints as written: exactly the ones the module mirrors", () => {
    const source = readSource("../public/first-paint.js");
    const allowed = [...source.matchAll(/^\s+"(--dp-[\w-]+)": true,$/gm)].map((m) => m[1]);
    // And the text's colour over them, when one is chosen.
    expect(allowed.sort()).toEqual([...new Set([...GLASS_LOOK_VARS, ...TEXT_VARS])].sort());
    for (const name of ["--dp-glass-pane", "--dp-glass-solid", "--dp-glass-blur", "--dp-glass-blur-node", "--dp-glass-opacity", "--dp-glass-frost"]) expect(allowed).not.toContain(name);
  });

  it("paints the text in the colour chosen for it, from the first frame, and the palette's own when none is", () => {
    for (const [palette, color] of [["calm", "#1E3A5F"], ["expressive", "#BFD9F7"]] as const) {
      const look = paletteLook(palette, 20, 0.6, false);
      const { vars } = appInk(palette, color, look);
      const root = paint({ "dp.theme": palette, "dp.ground": mirror(palette, 20, 0.6, { look: { ...mirroredLook(look), ...vars } }) });
      for (const name of TEXT_VARS) expect(root.style[name], `${palette} ${name}`).toBe(vars[name]);
      expect(paint({ "dp.theme": palette, "dp.ground": mirror(palette, 20, 0.6) }).style["--dp-text"]).toBeUndefined();
    }
  });

  it("paints no inks worked out for another palette, and nothing that is out of range or is not a color", () => {
    const other = paint({ "dp.theme": "calm", "dp.ground": mirror("expressive", 20, 0.6) });
    expect(other.style["--dp-glass-pane"]).toBe("rgba(247,242,232,0.6)");
    expect(other.style["--dp-text-2"]).toBeUndefined();
    // The frost and the opacity come as a pair; either out of range, and the pane is the tokens'.
    for (const [frost, opacity] of [[41, 0.6], [-1, 0.6], [12.5, 0.6], [20, 0.5], [20, 1.01], [20, Number.NaN]]) {
      const root = paint({ "dp.ground": JSON.stringify({ ...GROUND, palette: "expressive", frost, opacity, look: mirroredLook(glassLook(20, 0.6, 0.35)) }) });
      for (const name of GLASS_VARS) expect(root.style[name], `${name} at ${frost} px, ${opacity}`).toBeUndefined();
    }
    // A look that is no color is ignored, one by one.
    const bad = mirroredLook(glassLook(20, 0.6, 0.35));
    bad["--dp-text-2"] = "url(https://example.com/x)";
    bad["--dp-ok"] = "red;background:blue";
    const root = paint({ "dp.ground": JSON.stringify({ ...GROUND, palette: "expressive", frost: 20, opacity: 0.6, look: bad }) });
    expect(root.style["--dp-text-2"]).toBeUndefined();
    expect(root.style["--dp-ok"]).toBeUndefined();
    expect(root.style["--dp-text-3"]).toBe(bad["--dp-text-3"]);
    // An old mirror (Glass's, no version): its ground and its pane, never its inks, worked out at another floor.
    const old = paint({ "dp.theme": "glass", "dp.ground": JSON.stringify({ id: "dusk", dim: 0.6, blur: 12, frost: 20, opacity: 0.6, look: bad }) });
    expect(old.style["--dp-ground-dim"]).toBe("0.6");
    expect(old.style["--dp-glass-pane"]).toBe("rgba(20,22,29,0.6)");
    expect(old.style["--dp-text-3"]).toBeUndefined();
    // The terminal's opacity holds to 0.5-1 on its own.
    expect(paint({ "dp.ground": JSON.stringify({ ...GROUND, terminalOpacity: 0.4 }) }).style["--dp-terminal-opacity"]).toBeUndefined();
    expect(paint({ "dp.ground": JSON.stringify({ ...GROUND, terminalOpacity: 1 }) }).style["--dp-terminal-opacity"]).toBe("1");
  });
});

it("falls back to expressive for unknown or old choices", () => {
  for (const old of ["system", "light", "dark", "bleu"]) {
    expect(paint({ "dp.theme": old })).toMatchObject({ dataset: { palette: "expressive", theme: "dark" } });
  }
});

it("paints opaque whatever an older version saved: no transparency switch on the root", () => {
  const saved: Record<string, string>[] = [{}, { "dp.transparency": "off" }, { "dp.transparency": "on" }, { "dp.theme": "calm", "dp.transparency": "on" }];
  for (const stored of saved) {
    const root = paint(stored);
    expect(root.dataset.transparency, JSON.stringify(stored)).toBeUndefined();
    expect(Object.keys(root.dataset).sort(), JSON.stringify(stored)).toEqual(["palette", "theme"]);
  }
});

it("is loaded by the page, from its own origin (the CSP forbids inline scripts)", () => {
  expect(readSource("../index.html")).toMatch(/<script src="\/first-paint\.js"><\/script>/);
});

it("is fed by the theme and ground modules", () => {
  const theme = readSource("app/theme.ts");
  expect(theme).toContain('"dp.theme"');
  expect(readSource("app/ground.ts")).toContain('"dp.ground"');
  expect(theme).not.toContain('"dp.transparency"');
  expect(readSource("../public/first-paint.js")).not.toContain("dp.transparency");
});
