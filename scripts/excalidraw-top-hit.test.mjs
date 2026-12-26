import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { askTopHit, excalidrawTopHit } from "./excalidraw-top-hit.mjs";

const BODY = "{ return [x, y, text, locked]; }";
const DEV = `class App { getElementsAtPosition(x, y, text = false, locked = false) ${BODY} }`;
const PROD = "class App{getElementsAtPosition(t,r,n=!1,i=!1){return[t,r,n,i]}}";
const app = (code) => new (new Function(`${askTopHit(code).code}\nreturn App;`)())();

afterEach(() => void delete globalThis.dpTopHit);

describe("askTopHit", () => {
  it("answers as before with no one to ask, and through dpTopHit with one", () => {
    for (const code of [DEV, PROD]) {
      expect(app(code).getElementsAtPosition(1, 2, true)).toEqual([1, 2, true, false]);
      globalThis.dpTopHit = (hits) => [hits.length, "asked"];
      expect(app(code).getElementsAtPosition(1, 2)).toEqual([4, "asked"]);
      delete globalThis.dpTopHit;
    }
  });
});

describe("excalidrawTopHit", () => {
  it("finds the hit test once in each of the installed Excalidraw's bundles", () => {
    for (const flavour of ["dev", "prod"]) {
      const dir = new URL(`../node_modules/@excalidraw/excalidraw/dist/${flavour}/`, import.meta.url);
      const plugin = excalidrawTopHit();
      plugin.buildStart();
      for (const name of readdirSync(dir)) if (name.endsWith(".js")) plugin.transform(readFileSync(new URL(name, dir), "utf8"), fileURLToPath(new URL(name, dir)));
      expect(() => plugin.buildEnd(), flavour).not.toThrow();
    }
  });
  it("fails the build when an upgrade moved it", () => {
    const plugin = excalidrawTopHit();
    plugin.buildStart();
    plugin.transform("var nothing = 1;", "C:/x/node_modules/@excalidraw/excalidraw/dist/prod/index.js");
    expect(() => plugin.buildEnd()).toThrow(/found 0/);
  });
});
