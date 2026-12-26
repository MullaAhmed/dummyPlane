import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FAR_OUT } from "../src/nodes/far/farAt";
import { excalidrawThinSelection, FAR, frameNodeOnce, thinActiveSelection } from "./excalidraw-thin-selection.mjs";

const bundle = (flavour) => fileURLToPath(new URL(`../node_modules/@excalidraw/excalidraw/dist/${flavour}/index.js`, import.meta.url));

describe("thinActiveSelection", () => {
  it("outlines the active embeddable 1px wide in both of the installed Excalidraw's bundles", () => {
    for (const flavour of ["dev", "prod"]) {
      const code = readFileSync(bundle(flavour), "utf8");
      const thin = thinActiveSelection(code, flavour);
      expect(thin).not.toMatch(/lineWidth\s*=\s*\(\s*[\w$]+\s*\?\s*4\s*:\s*1\s*\)/);
      expect(thin).toContain("lineWidth = (1)");
    }
  });

  it("fails loudly on a bundle that no longer has the pattern, or has it twice", () => {
    expect(() => thinActiveSelection("ctx.lineWidth = 2;", "other")).toThrow(/found 0/);
    expect(() => thinActiveSelection("a.lineWidth=(p?4:1);b.lineWidth=(q?4:1)", "twice")).toThrow(/found 2/);
  });
});

describe("excalidrawThinSelection", () => {
  const { transform } = excalidrawThinSelection();

  it("rewrites Excalidraw's bundles only, on Windows paths too", () => {
    const code = "let{activeEmbeddable:p}=t;e.lineWidth=(p?4:1)/o.zoom.value";
    const thin = "let{activeEmbeddable:p}=t;e.lineWidth = t.onEdge ? 1.5 : (1)/o.zoom.value";
    expect(transform(code, "D:\\app\\node_modules\\@excalidraw\\excalidraw\\dist\\prod\\index.js")?.code).toBe(thin);
    expect(transform(code, "/app/node_modules/@excalidraw/excalidraw/dist/dev/index.js")?.code).toBe(thin);
    expect(transform(code, "/app/src/canvas/Canvas.tsx")).toBeNull();
    expect(transform(code, "/app/node_modules/@excalidraw/excalidraw/dist/prod/chunk-K2UTITRG.js")).toBeNull();
  });
});

describe("a selected node's one frame", () => {
  const modules = (flavour) => {
    const dir = new URL(`../node_modules/@excalidraw/excalidraw/dist/${flavour}/`, import.meta.url);
    return readdirSync(dir)
      .filter((name) => name.endsWith(".js"))
      .map((name) => ({ id: fileURLToPath(new URL(name, dir)), code: readFileSync(new URL(name, dir), "utf8") }));
  };

  it("finds the box, its line, the handles and the sides once each in both of the installed Excalidraw's bundles", () => {
    for (const flavour of ["dev", "prod"]) {
      const plugin = excalidrawThinSelection();
      plugin.buildStart();
      for (const { id, code } of modules(flavour)) plugin.transform(code, id);
      expect(() => plugin.buildEnd(), flavour).not.toThrow();
    }
  }, 30_000);

  it("fails the build when one of them is not there, and not when Excalidraw was not read", () => {
    const plugin = excalidrawThinSelection();
    plugin.buildStart();
    expect(() => plugin.buildEnd()).not.toThrow();
    plugin.transform("nothing of it", "/app/node_modules/@excalidraw/excalidraw/dist/prod/chunk-A.js");
    expect(() => plugin.buildEnd()).toThrow(/once/);
  });

  it("puts a node's handles on its corners, and leaves a drawn shape's, and a node's from afar, where they are", () => {
    const { code } = modules("dev").find(({ code: each }) => frameNodeOnce(each).found.handles === 1);
    const line = /return getTransformHandlesFromCoords\([\s\S]*?\);/.exec(frameNodeOnce(code).code)[0];
    const read = new Function("element", "zoom", `const getElementAbsoluteCoords = () => 0, elementsMap = 0, pointerType = 0, omitSides = 0, margin = 2, isImageElement = () => false;
      const getTransformHandlesFromCoords = (...args) => ({ margin: args[5], spacing: args[6] }); ${line}`);
    const node = { type: "embeddable", link: "dummyplane://terminal/n1", angle: 0 };
    expect(read(node, { value: 1 })).toEqual({ margin: 0, spacing: 0 });
    expect(read(node, { value: FAR })).toEqual({ margin: 2, spacing: undefined });
    expect(read({ type: "rectangle", link: null, angle: 0 }, { value: 1 })).toEqual({ margin: 2, spacing: undefined });
    expect(read({ type: "rectangle", link: "dummyplane://terminal/n1", angle: 0 }, { value: 1 })).toEqual({ margin: 2, spacing: undefined });
  });

  it("holds from the zoom at which a node is itself again", () => {
    expect(FAR).toBe(FAR_OUT);
  });
});
