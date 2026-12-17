import { expect, it } from "vitest";
import { readSource } from "@/theme/cssBlocks";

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
