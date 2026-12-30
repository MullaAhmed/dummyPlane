// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { errorToasts } from "@/lib/errorToast.testkit";
import { luminance } from "@/theme/colorMath";
import { cssBlock, readSource } from "@/theme/cssBlocks";
import { CALM_GLASS, EXPRESSIVE_GLASS, GLASS_VARS, glassLook, mirroredLook, paletteLook } from "@/theme/glass";
import {
  applyGround,
  BUILT_IN_ENDS,
  BUILT_IN_GROUNDS,
  FILE_GROUNDS,
  startGround,
  DEFAULT_FROST,
  DEFAULT_GROUND_SETTINGS,
  DEFAULT_OPACITY,
  GROUND_BLUR_MAX,
  GROUND_DIM_MAX,
  GROUND_DIM_MIN,
  GROUND_FROST_MAX,
  GROUND_KEY,
  GROUND_OPACITY_MAX,
  GROUND_OPACITY_MIN,
  GROUND_VERSION,
  chooseBuiltInGround,
  chooseSavedImage,
  groundStore,
  importGroundImage,
  isSharp,
  loadGroundSettings,
  readGround,
  removeGroundImage,
  setGroundLevel,
} from "./ground";

const root = document.documentElement;
/** A frame as Rust answers it (src/ipc/outputImage.ts): the type byte, eight bytes of time, then the image. */
const FRAME = [0, 0, 0, 0, 0, 0, 0, 0, 1, 0x89, 0x50, 0x4e, 0x47];
let urls = 0;

beforeEach(() => {
  groundStore.setState({ settings: DEFAULT_GROUND_SETTINGS, imageUrl: null, ends: null, failed: null });
  root.dataset.palette = "expressive";
  delete root.dataset.ground;
  root.removeAttribute("style");
  localStorage.clear();
  URL.createObjectURL = vi.fn(() => `blob:ground/${++urls}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  clearMocks();
  vi.restoreAllMocks();
});

/** The backend: settings in a map, the background commands answering as `answers` says. */
function backend(answers: { import?: () => unknown; read?: () => unknown } = {}) {
  const settings = new Map<string, unknown>();
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    calls.push({ cmd, args: a });
    if (cmd === "get_setting") return settings.get(a.key as string) ?? null;
    if (cmd === "set_setting") return void settings.set(a.key as string, a.value);
    if (cmd === "import_background") return answers.import ? answers.import() : "bg-1.png";
    if (cmd === "read_background") return answers.read ? answers.read() : FRAME;
    if (cmd === "remove_background") return null;
    return null;
  });
  return { settings, calls };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const V = GROUND_VERSION;

describe("readGround", () => {
  it("reads a ground saved by this version as it is, plain included", () => {
    expect(readGround({ v: V, id: "dusk", file: null, dim: 0.5, blur: 8, frost: 12, opacity: 0.75, terminalOpacity: 0.7 })).toEqual({ id: "dusk", file: null, dim: 0.5, blur: 8, frost: 12, opacity: 0.75 });
    expect(readGround({ v: V, id: "image", file: "bg-1.jpg", dim: 0.45, blur: 0, frost: 0, opacity: 0.55 })).toEqual({ id: "image", file: "bg-1.jpg", dim: 0.45, blur: 0, frost: 0, opacity: 0.55 });
    expect(readGround({ v: V, id: "plain", file: "bg-1.jpg" })).toMatchObject({ id: "plain", file: "bg-1.jpg" });
  });

  it("is plain by default: nothing saved, or anything that does not read", () => {
    expect(DEFAULT_GROUND_SETTINGS.id).toBe("plain");
    for (const raw of [null, 42, "dusk", []]) expect(readGround(raw)).toEqual(DEFAULT_GROUND_SETTINGS);
    expect(readGround({ v: V, id: "neon" }).id).toBe("plain");
    // An image with no file is no image.
    expect(readGround({ v: V, id: "image", file: "" }).id).toBe("plain");
  });

  it("reads a ground saved before this version (Glass's own) as Glass showed it for who chose Glass, plain for anyone else", () => {
    const legacy = { id: "dusk", file: "bg-1.png", dim: 0.5, blur: 8 };
    expect(readGround(legacy, true)).toMatchObject({ id: "dusk", file: "bg-1.png", dim: 0.5, blur: 8 });
    expect(readGround(legacy, false)).toMatchObject({ id: "plain", file: "bg-1.png", dim: 0.5, blur: 8 });
    expect(readGround({ id: "image", file: "bg-1.png" }, true).id).toBe("image");
    // Glass drew aurora where nothing was saved, or what was saved did not read.
    expect(readGround(null, true).id).toBe("aurora");
    expect(readGround({ id: "neon" }, true).id).toBe("aurora");
    expect(readGround(null, false).id).toBe("plain");
  });

  it("reads settings saved before Frost, Opacity and Terminal opacity as the defaults: 20 px, 60 % and 85 %", () => {
    expect(readGround({ v: V, id: "dusk", file: null, dim: 0.5, blur: 8 })).toEqual({ id: "dusk", file: null, dim: 0.5, blur: 8, frost: 20, opacity: 0.6 });
    expect([DEFAULT_FROST, DEFAULT_OPACITY]).toEqual([20, 0.6]);
  });

  it("holds Frost to 0-40 px, whole, Opacity to 55-100 % and Terminal opacity to 50-100 %, to two decimals; what does not read is the default", () => {
    expect(readGround({ frost: -5, opacity: 0 })).toMatchObject({ frost: 0, opacity: GROUND_OPACITY_MIN });
    expect(readGround({ frost: 400, opacity: 3 })).toMatchObject({ frost: GROUND_FROST_MAX, opacity: GROUND_OPACITY_MAX });
    expect([GROUND_OPACITY_MIN, GROUND_OPACITY_MAX]).toEqual([0.55, 1]);
    // Glass's floor was 50 %: a saved 50 % reads as the new floor.
    expect(readGround({ frost: 12.6, opacity: 0.5 })).toMatchObject({ frost: 13, opacity: 0.55 });
    expect(readGround({ frost: "9", opacity: Number.NaN })).toMatchObject({ frost: DEFAULT_FROST, opacity: DEFAULT_OPACITY });
    // A terminal opacity saved before (there is one glass now) is let go.
    expect(readGround({ v: V, id: "dusk", terminalOpacity: 0.9 })).not.toHaveProperty("terminalOpacity");
    expect(readGround({ frost: Number.POSITIVE_INFINITY })).toMatchObject({ frost: DEFAULT_FROST });
  });

  it("holds Dim and Blur in their ranges", () => {
    expect(readGround({ v: V, id: "tide", dim: 0, blur: 999 })).toMatchObject({ dim: GROUND_DIM_MIN, blur: GROUND_BLUR_MAX });
    expect(readGround({ v: V, id: "tide", dim: 3, blur: -4 })).toMatchObject({ dim: GROUND_DIM_MAX, blur: 0 });
    expect(readGround({ v: V, id: "tide", dim: Number.NaN, blur: "8" })).toMatchObject({ dim: DEFAULT_GROUND_SETTINGS.dim, blur: DEFAULT_GROUND_SETTINGS.blur });
  });
});

describe("the root", () => {
  it("carries the ground's id, its Dim and its Blur, and the image only once it is read", () => {
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, id: "image", file: "bg-1.png", dim: 0.5, blur: 6 }, imageUrl: null });
    applyGround();
    expect(root.dataset.ground).toBe("image");
    expect(root.style.getPropertyValue("--dp-ground-dim")).toBe("0.5");
    expect(root.style.getPropertyValue("--dp-ground-blur")).toBe("6px");
    expect(root.style.getPropertyValue("--dp-ground-image")).toBe("");
    groundStore.setState({ imageUrl: "blob:ground/x" });
    applyGround();
    expect(root.style.getPropertyValue("--dp-ground-image")).toBe('url("blob:ground/x")');
    // A built-in: the tokens draw it, nothing inline.
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, id: "dusk", file: "bg-1.png", dim: 0.5, blur: 6 } });
    applyGround();
    expect(root.dataset.ground).toBe("dusk");
    expect(root.style.getPropertyValue("--dp-ground-image")).toBe("");
    // Plain: the attribute says so, and index.css draws no picture for it.
    groundStore.setState({ settings: DEFAULT_GROUND_SETTINGS });
    applyGround();
    expect(root.dataset.ground).toBe("plain");
  });

  it("holds the Dim to the palette's floor: Expressive's picture is never veiled under 45 %, Calm's under 55 %", () => {
    expect([GROUND_DIM_MIN, DEFAULT_GROUND_SETTINGS.dim]).toEqual([EXPRESSIVE_GLASS.dimMin, EXPRESSIVE_GLASS.dimMin]);
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, id: "dusk", dim: 0.5 } });
    applyGround();
    expect(root.style.getPropertyValue("--dp-ground-dim")).toBe("0.5");
    root.dataset.palette = "calm";
    applyGround();
    expect(root.style.getPropertyValue("--dp-ground-dim")).toBe(String(CALM_GLASS.dimMin));
    // The setting itself is kept: back in Expressive it reads as set.
    expect(groundStore.getState().settings.dim).toBe(0.5);
  });
});

describe("the panes' glass on the root", () => {
  const value = (name: string) => root.style.getPropertyValue(name);

  it("writes the opacity, the frost and the pane they make, at the defaults the tokens start from", () => {
    applyGround();
    expect(value("--dp-glass-opacity")).toBe("0.6");
    expect(value("--dp-glass-frost")).toBe("20px");
    expect(value("--dp-glass-pane")).toBe("rgba(20,22,29,0.6)");
    expect(value("--dp-glass-blur")).toBe("blur(20px) saturate(1.5)");
    expect(value("--dp-glass-solid")).toBe("#12141A");
    // What a terminal's body of its own colour reads: the panes' Opacity (Calm holds its floor).
    expect(value("--dp-terminal-opacity")).toBe("0.6");
  });

  it("follows the sliders: 0 px of frost is no blur at all, the pane takes the opacity and a terminal's body with it", () => {
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, frost: 0, opacity: 0.55 } });
    applyGround();
    expect(value("--dp-glass-blur")).toBe("none");
    expect(value("--dp-glass-frost")).toBe("0px");
    expect(value("--dp-glass-pane")).toBe("rgba(20,22,29,0.55)");
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, frost: 40, opacity: 1 } });
    applyGround();
    expect(value("--dp-glass-blur")).toBe("blur(40px) saturate(1.5)");
    expect(value("--dp-glass-blur-canvas")).toBe("blur(24px) saturate(1.5)");
    expect(value("--dp-glass-pane")).toBe("rgba(20,22,29,1)");
    expect(value("--dp-glass-solid")).toBe("#14161D");
    expect(value("--dp-terminal-opacity")).toBe("1");
  });

  it("writes every token of the look in each palette: its own pane, nothing lifted on a plain background, the lift over a picture", () => {
    applyGround();
    for (const name of GLASS_VARS) expect(value(name), name).not.toBe("");
    expect(value("--dp-text-3")).toBe(EXPRESSIVE_GLASS.roles["--dp-text-3"]);
    expect(value("--dp-text-3")).toBe(paletteLook("expressive", 20, 0.6, true).vars["--dp-text-3"]);
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, id: "aurora" } });
    applyGround();
    expect(value("--dp-text-3")).toBe(glassLook(20, 0.6, EXPRESSIVE_GLASS.dimMin, EXPRESSIVE_GLASS).vars["--dp-text-3"]);
    root.dataset.palette = "calm";
    applyGround();
    expect(value("--dp-glass-pane")).toBe("rgba(247,242,232,0.6)");
    expect(value("--dp-text-3")).toBe(glassLook(20, 0.6, CALM_GLASS.dimMin, CALM_GLASS).vars["--dp-text-3"]);
    groundStore.setState({ settings: DEFAULT_GROUND_SETTINGS });
    applyGround();
    expect(value("--dp-text-3")).toBe(CALM_GLASS.roles["--dp-text-3"]);
  });

  it("draws a terminal's body at the panes' Opacity, held to the palette's floor: Calm's dark ones never under 85 %", () => {
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, opacity: 0.55 } });
    applyGround();
    expect(value("--dp-terminal-opacity")).toBe("0.55");
    root.dataset.palette = "calm";
    applyGround();
    expect(value("--dp-terminal-opacity")).toBe(String(CALM_GLASS.terminalOpacityMin));
  });

  it("follows a palette change made after the start: each palette writes its own pane", () => {
    let notify = () => {};
    startGround((listener) => {
      notify = listener;
      return () => {};
    });
    expect(value("--dp-glass-pane")).toBe("rgba(20,22,29,0.6)");
    root.dataset.palette = "calm";
    notify();
    expect(value("--dp-glass-pane")).toBe("rgba(247,242,232,0.6)");
    expect(value("--dp-text-2")).toBe(CALM_GLASS.roles["--dp-text-2"]);
    root.dataset.palette = "expressive";
    notify();
    expect(value("--dp-glass-pane")).toBe("rgba(20,22,29,0.6)");
  });
});

describe("choosing", () => {
  it("saves a built-in at once, with its version, and mirrors it for the first paint, the picture kept", async () => {
    const { settings } = backend();
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, file: "bg-1.png" } });
    await chooseBuiltInGround("tide");
    expect(settings.get(GROUND_KEY)).toEqual({ v: V, id: "tide", file: "bg-1.png", dim: DEFAULT_GROUND_SETTINGS.dim, blur: 0, frost: 20, opacity: 0.6 });
    // The mirror carries Frost and Opacity, and the inks and tints they make in this palette over a picture, so the first frame reads as the next.
    expect(JSON.parse(localStorage.getItem("dp.ground")!)).toEqual({
      v: V,
      palette: "expressive",
      id: "tide",
      dim: DEFAULT_GROUND_SETTINGS.dim,
      blur: 0,
      frost: 20,
      opacity: 0.6,
      look: mirroredLook(paletteLook("expressive", 20, 0.6, false, undefined, BUILT_IN_ENDS.tide)),
    });
  });

  it("goes back to plain, the picture kept, and mirrors the plain look", async () => {
    const { settings } = backend();
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, id: "dusk", file: "bg-1.png" } });
    await chooseBuiltInGround("plain");
    expect(settings.get(GROUND_KEY)).toMatchObject({ v: V, id: "plain", file: "bg-1.png" });
    expect(JSON.parse(localStorage.getItem("dp.ground")!).look).toEqual(mirroredLook(paletteLook("expressive", 20, 0.6, true)));
  });

  it("copies a picked picture through Rust, shows it from a blob: URL and keeps its bare name, never the path", async () => {
    const { settings, calls } = backend({ import: () => "bg-7.jpg" });
    await importGroundImage("D:/pictures/sea.jpeg");
    await flush();
    expect(calls.find((c) => c.cmd === "import_background")?.args).toEqual({ path: "D:/pictures/sea.jpeg" });
    expect(calls.find((c) => c.cmd === "read_background")?.args).toEqual({ name: "bg-7.jpg" });
    expect(settings.get(GROUND_KEY)).toMatchObject({ id: "image", file: "bg-7.jpg" });
    expect(JSON.stringify(settings.get(GROUND_KEY))).not.toContain("pictures");
    expect(groundStore.getState().imageUrl).toMatch(/^blob:ground\//);
    const blob = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob;
    expect(blob.type).toBe("image/png");
  });

  it("says so when a picture is refused, and leaves the ground as it was", async () => {
    const error = vi.spyOn(toast, "error");
    const { settings } = backend({
      import: () => {
        throw { kind: "tooLarge", message: "The image is over 25 MB" };
      },
    });
    await importGroundImage("D:/pictures/huge.png");
    expect(errorToasts(error)[0].title).toBe("Could not set the background");
    expect(groundStore.getState().settings).toEqual(DEFAULT_GROUND_SETTINGS);
    expect(settings.has(GROUND_KEY)).toBe(false);
  });

  it("shows the kept picture again, read once, in any palette", async () => {
    root.dataset.palette = "calm";
    const { calls } = backend();
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, file: "bg-1.png" } });
    await chooseSavedImage();
    await flush();
    expect(groundStore.getState().settings.id).toBe("image");
    expect(calls.filter((c) => c.cmd === "read_background")).toHaveLength(1);
  });

  it("removes the picture: its copy deleted, its URL let go, the plain background back", async () => {
    const { settings, calls } = backend();
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, id: "image", file: "bg-1.png" }, imageUrl: "blob:ground/old" });
    await removeGroundImage();
    expect(calls.find((c) => c.cmd === "remove_background")?.args).toEqual({ name: "bg-1.png" });
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:ground/old");
    expect(settings.get(GROUND_KEY)).toMatchObject({ id: "plain", file: null });
    expect(groundStore.getState().imageUrl).toBeNull();
  });
});

describe("the picture's own light, which a field's edge is worked out for", () => {
  it("is each gradient's lightest and darkest colour, as tokens.css draws it", () => {
    const shared = cssBlock(readSource("theme/tokens.css"), ":root");
    for (const id of BUILT_IN_GROUNDS.filter((one) => !(FILE_GROUNDS as readonly string[]).includes(one))) {
      const stops = shared[`--dp-ground-${id}`].match(/#[0-9A-Fa-f]{6}/g)!.sort((a, b) => luminance(a) - luminance(b));
      expect(BUILT_IN_ENDS[id], id).toEqual({ dark: stops[0], light: stops[stops.length - 1] });
    }
  });

  it("is a shipped picture's own while it is seen blurred, and the worst there is once it is seen sharp", () => {
    const edge = () => root.style.getPropertyValue("--dp-field-edge");
    const worst = paletteLook("expressive", 20, 0.6, false).vars["--dp-field-edge"];
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, id: "pagoda" } });
    applyGround();
    expect(edge()).toBe(paletteLook("expressive", 20, 0.6, false, undefined, BUILT_IN_ENDS.pagoda).vars["--dp-field-edge"]);
    expect(edge()).not.toBe(worst);
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, id: "pagoda", frost: 4 } });
    applyGround();
    expect(edge()).toBe(worst);
    // A gradient has no spot sharper than its own colours.
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, id: "tide", frost: 4 } });
    applyGround();
    expect(edge()).toBe(paletteLook("expressive", 4, 0.6, false, undefined, BUILT_IN_ENDS.tide).vars["--dp-field-edge"]);
  });

  it("is the user's image's once read, and never another image's", () => {
    const edge = () => root.style.getPropertyValue("--dp-field-edge");
    const ends = { light: "#8A7A70", dark: "#101010" };
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, id: "image", file: "bg-1.png" } });
    applyGround();
    const worst = paletteLook("expressive", 20, 0.6, false).vars["--dp-field-edge"];
    expect(edge()).toBe(worst);
    groundStore.setState({ ends: { ...ends, file: "bg-1.png" } });
    applyGround();
    expect(edge()).toBe(paletteLook("expressive", 20, 0.6, false, undefined, ends).vars["--dp-field-edge"]);
    expect(edge()).not.toBe(worst);
    // With next to no blur over it a bright spot shows as it is, which the small reading does not know of.
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, id: "image", file: "bg-1.png", frost: 4 } });
    applyGround();
    expect(edge()).toBe(worst);
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, id: "image", file: "bg-2.png" } });
    applyGround();
    expect(edge()).toBe(worst);
  });
});

describe("the pictures that come with the app", () => {
  it("are files of the app's own, each with a small copy, light enough to ship", () => {
    const shared = cssBlock(readSource("theme/tokens.css"), ":root");
    for (const id of FILE_GROUNDS) {
      for (const [token, most] of [[`--dp-ground-${id}`, 1_000_000], [`--dp-ground-${id}-small`, 40_000]] as const) {
        const file = /^url\("\.\.\/(assets\/backgrounds\/[a-z-]+\.webp)"\)$/.exec(shared[token])?.[1];
        expect(file, token).toBeDefined();
        const bytes = readFileSync(`src/${file}`);
        expect(bytes.toString("latin1", 8, 12), token).toBe("WEBP");
        expect(bytes.byteLength, token).toBeLessThan(most);
      }
    }
  });

  it("are each drawn by their name on the root, in the stylesheets and before the first paint", () => {
    const [tokens, index, first] = [readSource("theme/tokens.css"), readSource("index.css"), readSource("../public/first-paint.js")];
    for (const id of BUILT_IN_GROUNDS) {
      expect(id === BUILT_IN_GROUNDS[0] ? tokens.includes(`--dp-ground-image: var(--dp-ground-${id});`) : cssBlock(tokens, `:root[data-ground="${id}"]`)["--dp-ground-image"] === `var(--dp-ground-${id})`, id).toBe(true);
      expect(index.split(`[data-ground="${id}"]`).length - 1, id).toBe(2);
      expect(first, id).toContain(`${id}: true`);
    }
  });

  it("are sharp, as the user's own is: Blur is for them, and not for a gradient", () => {
    expect([...BUILT_IN_GROUNDS, "image" as const, "plain" as const].filter(isSharp)).toEqual([...FILE_GROUNDS, "image"]);
  });
});

describe("loading", () => {
  it("saves a ground from before this version once, as it now reads, so a later change of theme keeps it", async () => {
    const { settings } = backend();
    settings.set(GROUND_KEY, { id: "tide", file: null, dim: 0.5, blur: 4 });
    await loadGroundSettings(true);
    expect(settings.get(GROUND_KEY)).toMatchObject({ v: V, id: "tide", dim: 0.5 });
    settings.set(GROUND_KEY, { id: "tide", file: null, dim: 0.5, blur: 4 });
    await loadGroundSettings(false);
    expect(settings.get(GROUND_KEY)).toMatchObject({ v: V, id: "plain", dim: 0.5 });
  });

  it("saves the picture Glass showed for who chose it with nothing saved, and nothing for anyone else", async () => {
    const { settings, calls } = backend();
    await loadGroundSettings(false);
    expect(calls.some((c) => c.cmd === "set_setting")).toBe(false);
    expect(groundStore.getState().settings.id).toBe("plain");
    await loadGroundSettings(true);
    expect(settings.get(GROUND_KEY)).toMatchObject({ v: V, id: "aurora" });
  });

  it("saves nothing back when the ground is this version's", async () => {
    const { settings, calls } = backend();
    settings.set(GROUND_KEY, { v: V, id: "dusk", file: null });
    await loadGroundSettings(true);
    expect(calls.some((c) => c.cmd === "set_setting")).toBe(false);
    expect(groundStore.getState().settings.id).toBe("dusk");
  });
});

describe("an image that cannot be read", () => {
  it("gives way to the plain background for the session, with a warning in the console and no toast, its name kept", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(toast, "error");
    const { settings } = backend({
      read: () => {
        throw { kind: "notFound", message: "Image not found" };
      },
    });
    settings.set(GROUND_KEY, { v: V, id: "image", file: "bg-gone.png", dim: 0.5, blur: 4 });
    await loadGroundSettings();
    await flush();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("bg-gone.png"));
    expect(error).not.toHaveBeenCalled();
    applyGround();
    expect(root.dataset.ground).toBe("plain");
    expect(root.style.getPropertyValue("--dp-ground-image")).toBe("");
    // The choice and the name are kept, even through a save: the next start tries the image again, and Remove still
    // knows which copy to delete.
    await setGroundLevel({ dim: 0.6 }, true);
    expect(settings.get(GROUND_KEY)).toMatchObject({ id: "image", file: "bg-gone.png", dim: 0.6 });
  });

  it("is never read while it is not the ground", async () => {
    const { settings, calls } = backend();
    settings.set(GROUND_KEY, { v: V, id: "plain", file: "bg-1.png", dim: 0.5, blur: 4 });
    await loadGroundSettings();
    await flush();
    expect(calls.some((c) => c.cmd === "read_background")).toBe(false);
    expect(groundStore.getState().settings.file).toBe("bg-1.png");
  });
});

describe("Dim and Blur", () => {
  it("follow a slider at once, held in their ranges, and are saved only when the move ends", async () => {
    const { settings } = backend();
    await setGroundLevel({ dim: 0.1 }, false);
    await setGroundLevel({ blur: 400 }, false);
    expect(groundStore.getState().settings).toMatchObject({ dim: GROUND_DIM_MIN, blur: GROUND_BLUR_MAX });
    expect(settings.has(GROUND_KEY)).toBe(false);
    await setGroundLevel({ dim: 0.6 }, true);
    expect(settings.get(GROUND_KEY)).toMatchObject({ dim: 0.6, blur: GROUND_BLUR_MAX });
  });
});

describe("the mirror for the first paint", () => {
  it("carries the inks and tints of the palette on the root, and those of the new one when it changes", () => {
    let notify = () => {};
    startGround((listener) => {
      notify = listener;
      return () => {};
    });
    void setGroundLevel({ opacity: 0.7 }, true);
    const kept = () => JSON.parse(localStorage.getItem("dp.ground")!) as { palette: string; opacity: number; look?: Record<string, string> };
    expect(kept()).toMatchObject({ palette: "expressive", opacity: 0.7 });
    expect(kept().look).toEqual(mirroredLook(paletteLook("expressive", 20, 0.7, true)));
    root.dataset.palette = "calm";
    notify();
    expect(kept()).toMatchObject({ palette: "calm" });
    expect(kept().look).toEqual(mirroredLook(paletteLook("calm", 20, 0.7, true)));
  });
});

describe("the inks over the Dim set", () => {
  it("follow the Dim slider on the root, and the mirror for the first paint carries the same", async () => {
    backend();
    root.dataset.palette = "expressive";
    startGround(() => () => undefined);
    void setGroundLevel({ opacity: 0.6 }, false);
    groundStore.setState({ settings: { ...groundStore.getState().settings, id: "dusk" } });
    const inks = () => ["--dp-text-2", "--dp-text-3", "--dp-wait"].map((name) => root.style.getPropertyValue(name));
    const at = (dim: number) => ["--dp-text-2", "--dp-text-3", "--dp-wait"].map((name) => paletteLook("expressive", 20, 0.6, false, dim).vars[name as "--dp-wait"]);
    await setGroundLevel({ dim: 0.45 }, false);
    expect(inks()).toEqual(at(0.45));
    await setGroundLevel({ dim: 0.62 }, false);
    expect(inks()).toEqual(at(0.62));
    expect(at(0.62)).not.toEqual(at(0.45));
    await setGroundLevel({ dim: 0.62 }, true);
    expect(JSON.parse(localStorage.getItem("dp.ground")!).look).toEqual(mirroredLook(paletteLook("expressive", 20, 0.6, false, 0.62, BUILT_IN_ENDS.dusk)));
  });
});

describe("Frost and Opacity", () => {
  it("follow a slider at once on the root, held in their ranges, and are saved only when the move ends", async () => {
    const { settings } = backend();
    await setGroundLevel({ frost: 400, opacity: 0.1 }, false);
    // The root follows the store through startGround's subscription; applied here as well, so this test stands on its own.
    applyGround();
    expect(groundStore.getState().settings).toMatchObject({ frost: GROUND_FROST_MAX, opacity: GROUND_OPACITY_MIN });
    expect(root.style.getPropertyValue("--dp-terminal-opacity")).toBe("0.55");
    expect(root.style.getPropertyValue("--dp-glass-pane")).toBe("rgba(20,22,29,0.55)");
    expect(settings.has(GROUND_KEY)).toBe(false);
    // A step of 0.05 as a slider hands it over, float noise included.
    await setGroundLevel({ opacity: 0.5500000000000001 + 0.05 }, false);
    expect(groundStore.getState().settings.opacity).toBe(0.6);
    await setGroundLevel({ frost: 8, opacity: 0.7 }, true);
    expect(settings.get(GROUND_KEY)).toMatchObject({ frost: 8, opacity: 0.7 });
    expect(JSON.parse(localStorage.getItem("dp.ground")!)).toMatchObject({ frost: 8, opacity: 0.7 });
  });
});
