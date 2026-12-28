import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { askDelete, excalidrawAskDelete } from "./excalidraw-ask-delete.mjs";

const DEV = `({
  name: "deleteSelectedElements",
  trackEvent: { category: "element", action: "delete" },
  perform: (elements, appState, formData, app) => {
    return "deleted";
  }
})`;
const MARK = "globalThis.dpAsksDelete=true;";
const PROD = `({name:"deleteSelectedElements",trackEvent:{category:"element",action:"delete"},perform:(e,o,t,r)=>{return"deleted"}})`;
const action = (code) => new Function(`return ${askDelete(code).code.replace(MARK, "")}`)();

afterEach(() => void delete globalThis.dpAskDelete);

describe("askDelete", () => {
  it("deletes with no one to ask or nothing to ask, and does nothing once the app asks", () => {
    for (const code of [DEV, PROD]) {
      expect(action(code).perform(["a"], "state", null, {})).toBe("deleted");
      globalThis.dpAskDelete = (elements, appState) => elements[0] === "a" && appState === "state";
      expect(action(code).perform(["a"], "state", null, {})).toBe(false);
      expect(action(code).perform(["b"], "state", null, {})).toBe("deleted");
      delete globalThis.dpAskDelete;
    }
  });
});

it("marks the module it rewrote, and no other", () => {
  expect(askDelete(PROD).code.startsWith(MARK)).toBe(true);
  expect(askDelete("var nothing = 1;").code).toBe("var nothing = 1;");
});

describe("excalidrawAskDelete", () => {
  it("finds the action once in each of the installed Excalidraw's bundles", () => {
    for (const flavour of ["dev", "prod"]) {
      const dir = new URL(`../node_modules/@excalidraw/excalidraw/dist/${flavour}/`, import.meta.url);
      const plugin = excalidrawAskDelete();
      plugin.buildStart();
      for (const name of readdirSync(dir)) if (name.endsWith(".js")) plugin.transform(readFileSync(new URL(name, dir), "utf8"), fileURLToPath(new URL(name, dir)));
      expect(() => plugin.buildEnd(), flavour).not.toThrow();
    }
  });
  it("fails the build when an upgrade moved it", () => {
    const plugin = excalidrawAskDelete();
    plugin.buildStart();
    plugin.transform("var nothing = 1;", "C:/x/node_modules/@excalidraw/excalidraw/dist/prod/index.js");
    expect(() => plugin.buildEnd()).toThrow(/found 0/);
  });
});
