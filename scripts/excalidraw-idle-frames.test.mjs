import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { excalidrawIdleFrames, restLaser } from "./excalidraw-idle-frames.mjs";

const bundle = (flavour) => fileURLToPath(new URL(`../node_modules/@excalidraw/excalidraw/dist/${flavour}/index.js`, import.meta.url));

/** `[start, end)` of the class whose body holds `at`: from its `class` to the brace that closes it. */
function classAround(code, at) {
  const start = code.lastIndexOf("class", code.lastIndexOf("constructor(", at));
  let depth = 0;
  for (let i = code.indexOf("{", start); i < code.length; i++) {
    if (code[i] === "{") depth++;
    else if (code[i] === "}" && --depth === 0) return code.slice(start, i + 1);
  }
  throw new Error("the class does not close");
}

/** Excalidraw's own classes, cut out of a bundle: what hands out the frames, and the laser pointer that asks for them. */
function parts(code, flavour) {
  // What the two classes call of the rest of the bundle: how a field is set, and the trail of one person.
  const trails = [];
  class Trail {
    hasCurrentTrail = false;
    start = () => trails.push(this);
    stop = () => undefined;
  }
  const field = (object, name, value) => ((object[name] = value), value);
  const frames = classAround(code, code.search(/scheduleFrame\(\w+\)\s*\{/));
  const laser = classAround(code, code.search(/updateCollabTrails\(\)\s*\{/));
  const setter = /([\w$]+)\(this,\s*"targets"/.exec(frames)[1];
  const trail = /this\.localTrail\s*=\s*new ([\w$]+)\(/.exec(laser)[1];
  const color = flavour === "dev" ? "DEFAULT_LASER_COLOR" : undefined;
  const [Frames, Laser] = new Function(setter, trail, ...(color ? [color] : []), `return [(${frames}), (${laser})]`)(field, Trail, "red");
  return { Frames, Laser, trails };
}

describe.each(["dev", "prod"])("Excalidraw's laser pointer, in its %s bundle", (flavour) => {
  let asked;
  /** The frames the browser would give, one by one. */
  const frame = () => {
    const now = [...asked.values()];
    asked.clear();
    for (const run of now) run(0);
    return now.length;
  };
  const open = (rewrite = true) => {
    const code = readFileSync(bundle(flavour), "utf8");
    const { Frames, Laser, trails } = parts(rewrite ? restLaser(code, flavour) : code, flavour);
    const app = { state: { collaborators: new Map() } };
    const laser = new Laser(new Frames(), app);
    laser.start({});
    trails.length = 0;
    return { app, laser, trails };
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    asked = new Map();
    let id = 0;
    vi.stubGlobal("requestAnimationFrame", (run) => (asked.set(++id, run), id));
    vi.stubGlobal("cancelAnimationFrame", (one) => asked.delete(one));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("asks for a frame on every frame as it comes, with nobody else there", () => {
    open(false);
    for (let i = 0; i < 5; i++) expect(frame()).toBe(1);
  });

  it("rests with nobody else there: one look a second", () => {
    open();
    expect(frame()).toBe(1);
    expect(frame()).toBe(0);
    vi.advanceTimersByTime(999);
    expect(frame()).toBe(0);
    vi.advanceTimersByTime(1);
    expect([frame(), frame()]).toEqual([1, 0]);
  });

  it("takes every frame again by itself once somebody comes, and draws their trail", () => {
    const { app, trails } = open();
    frame();
    app.state.collaborators.set("them", { pointer: { x: 1, y: 2, tool: "pointer" }, button: "up" });
    vi.advanceTimersByTime(1000);
    for (let i = 0; i < 5; i++) expect(frame()).toBe(1);
    expect(trails).toHaveLength(1);
  });

  it("leaves nothing ticking once the canvas is closed, while it rests or not", () => {
    const { laser } = open();
    frame();
    laser.stop();
    vi.advanceTimersByTime(5000);
    expect([asked.size, vi.getTimerCount()]).toEqual([0, 0]);
  });
});

describe("restLaser", () => {
  it("fails loudly on a bundle that no longer has the pattern, or has it twice", () => {
    expect(() => restLaser("onFrame(){this.other()}", "other")).toThrow(/found 0/);
    expect(() => restLaser("onFrame(){this.updateCollabTrails()}onFrame(){this.updateCollabTrails()}", "twice")).toThrow(/found 2/);
  });
});

describe("excalidrawIdleFrames", () => {
  const { transform } = excalidrawIdleFrames();

  it("rewrites Excalidraw's bundles only, on Windows paths too", () => {
    const code = "class A{onFrame(){this.updateCollabTrails()}}";
    expect(transform(code, "D:\\app\\node_modules\\@excalidraw\\excalidraw\\dist\\prod\\index.js")?.code).toContain("return true;");
    expect(transform(code, "/app/node_modules/@excalidraw/excalidraw/dist/dev/index.js")?.code).toContain("return true;");
    expect(transform(code, "/app/src/canvas/Canvas.tsx")).toBeNull();
    expect(transform(code, "/app/node_modules/@excalidraw/excalidraw/dist/prod/chunk-K2UTITRG.js")).toBeNull();
  });
});
