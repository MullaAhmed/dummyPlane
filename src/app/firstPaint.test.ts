import { describe, expect, it } from "vitest";
import { readSource } from "@/theme/cssBlocks";
import { GLASS_LOOK_VARS, GLASS_VARS, glassLook, mirroredLook } from "@/theme/glass";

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
  // Electric, a palette since removed, and anything else unknown, paint the default.
  expect(paint({ "dp.theme": "electric" })).toMatchObject({ dataset: { palette: "expressive", theme: "dark" }, style: { colorScheme: "dark" } });
  expect(paint({ "dp.theme": "bleu" })).toMatchObject({ dataset: { palette: "expressive", theme: "dark" }, style: { colorScheme: "dark" } });
  expect(paint({ "dp.theme": "glass" })).toMatchObject({ dataset: { palette: "glass", theme: "dark" }, style: { colorScheme: "dark" } });
});

it("paints Glass's ground as src/app/ground.ts mirrored it, and nothing of it under another palette", () => {
  const ground = JSON.stringify({ id: "dusk", dim: 0.6, blur: 12 });
  expect(paint({ "dp.theme": "glass", "dp.ground": ground })).toMatchObject({
    dataset: { palette: "glass", ground: "dusk" },
    style: { "--dp-ground-dim": "0.6", "--dp-ground-blur": "12px" },
  });
  // The user's image: the canvas alone until the app has read it (tokens.css draws no gradient for "image").
  expect(paint({ "dp.theme": "glass", "dp.ground": JSON.stringify({ id: "image", dim: 0.4, blur: 0 }) }).dataset.ground).toBe("image");
  const other = paint({ "dp.theme": "calm", "dp.ground": ground });
  expect(other.dataset.ground).toBeUndefined();
  expect(other.style["--dp-ground-dim"]).toBeUndefined();
  // What does not read, or reads out of range, is left to the tokens' defaults.
  for (const bad of ["{", "null", "42", JSON.stringify({ id: "neon", dim: 0.1, blur: 400 })]) {
    const root = paint({ "dp.theme": "glass", "dp.ground": bad });
    expect(root.dataset.palette, bad).toBe("glass");
    expect(root.dataset.ground, bad).toBeUndefined();
    expect(root.style["--dp-ground-dim"], bad).toBeUndefined();
    expect(root.style["--dp-ground-blur"], bad).toBeUndefined();
  }
});

describe("the panes' glass, as src/app/ground.ts mirrors it", () => {
  const GROUND = { id: "aurora", dim: 0.4, blur: 0 };
  const mirror = (frost: number, opacity: number, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ ...GROUND, frost, opacity, terminalOpacity: 0.7, look: mirroredLook(glassLook(frost, opacity, 0.35)), ...extra });

  it("paints every token the module writes on <html>, the same string, at each opacity and frost", () => {
    for (const [frost, opacity] of [[20, 0.6], [0, 0.5], [40, 1], [1, 0.75], [7, 0.5], [13, 0.95]]) {
      const root = paint({ "dp.theme": "glass", "dp.ground": mirror(frost, opacity) });
      const look = glassLook(frost, opacity, 0.35);
      for (const name of GLASS_VARS) expect(root.style[name], `${name} at ${frost} px, ${opacity}`).toBe(look.vars[name]);
      expect(root.style["--dp-terminal-opacity"]).toBe("0.7");
    }
  });

  it("works out the pane's own tokens itself and takes the inks and tints as written: exactly the ones the module mirrors", () => {
    const source = readSource("../public/first-paint.js");
    const allowed = [...source.matchAll(/^\s+"(--dp-[\w-]+)": true,$/gm)].map((m) => m[1]);
    expect(allowed.sort()).toEqual([...GLASS_LOOK_VARS].sort());
    for (const name of ["--dp-glass-pane", "--dp-glass-solid", "--dp-glass-blur", "--dp-glass-blur-node", "--dp-glass-opacity", "--dp-glass-frost"]) expect(allowed).not.toContain(name);
  });

  it("paints nothing of it under another palette, and nothing that is out of range or is not a color", () => {
    expect(paint({ "dp.theme": "calm", "dp.ground": mirror(20, 0.6) }).style["--dp-glass-pane"]).toBeUndefined();
    expect(paint({ "dp.theme": "calm", "dp.ground": mirror(20, 0.6) }).style["--dp-terminal-opacity"]).toBeUndefined();
    // The frost and the opacity come as a pair; either out of range, and the pane is the tokens'.
    for (const [frost, opacity] of [[41, 0.6], [-1, 0.6], [12.5, 0.6], [20, 0.44], [20, 1.01], [20, Number.NaN]]) {
      const root = paint({ "dp.theme": "glass", "dp.ground": JSON.stringify({ ...GROUND, frost, opacity, look: mirroredLook(glassLook(20, 0.6, 0.35)) }) });
      for (const name of GLASS_VARS) expect(root.style[name], `${name} at ${frost} px, ${opacity}`).toBeUndefined();
    }
    // A look that is no color is ignored, one by one.
    const bad = mirroredLook(glassLook(20, 0.6, 0.35));
    bad["--dp-text-2"] = "url(https://example.com/x)";
    bad["--dp-ok"] = "red;background:blue";
    const root = paint({ "dp.theme": "glass", "dp.ground": JSON.stringify({ ...GROUND, frost: 20, opacity: 0.6, look: bad }) });
    expect(root.style["--dp-text-2"]).toBeUndefined();
    expect(root.style["--dp-ok"]).toBeUndefined();
    expect(root.style["--dp-text-3"]).toBe(bad["--dp-text-3"]);
    // An old mirror (no frost, opacity or look) paints its ground and leaves the glass to the tokens.
    const old = paint({ "dp.theme": "glass", "dp.ground": JSON.stringify({ id: "dusk", dim: 0.6, blur: 12 }) });
    expect(old.style["--dp-ground-dim"]).toBe("0.6");
    expect(old.style["--dp-glass-pane"]).toBeUndefined();
    // The terminal's opacity holds to 0.5-1 on its own.
    expect(paint({ "dp.theme": "glass", "dp.ground": JSON.stringify({ ...GROUND, terminalOpacity: 0.4 }) }).style["--dp-terminal-opacity"]).toBeUndefined();
    expect(paint({ "dp.theme": "glass", "dp.ground": JSON.stringify({ ...GROUND, terminalOpacity: 1 }) }).style["--dp-terminal-opacity"]).toBe("1");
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
