// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { errorToasts } from "@/lib/errorToast.testkit";
import { GLASS_VARS, glassLook, mirroredLook } from "@/theme/glass";
import {
  applyGround,
  startGround,
  DEFAULT_FROST,
  DEFAULT_GROUND_SETTINGS,
  DEFAULT_OPACITY,
  DEFAULT_TERMINAL_OPACITY_SETTING,
  GROUND_BLUR_MAX,
  GROUND_DIM_MAX,
  GROUND_DIM_MIN,
  GROUND_FROST_MAX,
  GROUND_KEY,
  GROUND_OPACITY_MAX,
  GROUND_OPACITY_MIN,
  GROUND_TERMINAL_OPACITY_MAX,
  GROUND_TERMINAL_OPACITY_MIN,
  chooseBuiltInGround,
  chooseSavedImage,
  groundStore,
  importGroundImage,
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
  groundStore.setState({ settings: DEFAULT_GROUND_SETTINGS, imageUrl: null, failed: null });
  root.dataset.palette = "glass";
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

describe("readGround", () => {
  it("reads a saved ground as it is", () => {
    expect(readGround({ id: "dusk", file: null, dim: 0.5, blur: 8, frost: 12, opacity: 0.75, terminalOpacity: 0.7 })).toEqual({ id: "dusk", file: null, dim: 0.5, blur: 8, frost: 12, opacity: 0.75, terminalOpacity: 0.7 });
    expect(readGround({ id: "image", file: "bg-1.jpg", dim: 0.4, blur: 0, frost: 0, opacity: 0.5, terminalOpacity: 1 })).toEqual({ id: "image", file: "bg-1.jpg", dim: 0.4, blur: 0, frost: 0, opacity: 0.5, terminalOpacity: 1 });
  });

  it("reads settings saved before Frost, Opacity and Terminal opacity as the defaults: 20 px, 60 % and 85 %", () => {
    expect(readGround({ id: "dusk", file: null, dim: 0.5, blur: 8 })).toEqual({ id: "dusk", file: null, dim: 0.5, blur: 8, frost: 20, opacity: 0.6, terminalOpacity: 0.85 });
    expect([DEFAULT_FROST, DEFAULT_OPACITY, DEFAULT_TERMINAL_OPACITY_SETTING]).toEqual([20, 0.6, 0.85]);
  });

  it("holds Frost to 0-40 px, whole, Opacity to 40-100 % and Terminal opacity to 50-100 %, to two decimals; what does not read is the default", () => {
    expect(readGround({ frost: -5, opacity: 0, terminalOpacity: 0 })).toMatchObject({ frost: 0, opacity: GROUND_OPACITY_MIN, terminalOpacity: GROUND_TERMINAL_OPACITY_MIN });
    expect(readGround({ frost: 400, opacity: 3, terminalOpacity: 3 })).toMatchObject({ frost: GROUND_FROST_MAX, opacity: GROUND_OPACITY_MAX, terminalOpacity: GROUND_TERMINAL_OPACITY_MAX });
    expect([GROUND_OPACITY_MAX, GROUND_TERMINAL_OPACITY_MAX]).toEqual([1, 1]);
    expect(readGround({ frost: 12.6, opacity: 0.5 - 1e-12, terminalOpacity: 0.5 - 1e-12 })).toMatchObject({ frost: 13, opacity: 0.5, terminalOpacity: 0.5 });
    expect(readGround({ frost: "9", opacity: Number.NaN, terminalOpacity: "1" })).toMatchObject({ frost: DEFAULT_FROST, opacity: DEFAULT_OPACITY, terminalOpacity: DEFAULT_TERMINAL_OPACITY_SETTING });
    expect(readGround({ frost: Number.POSITIVE_INFINITY })).toMatchObject({ frost: DEFAULT_FROST });
  });

  it("reads anything unreadable as the default, field by field, and holds Dim and Blur in their ranges", () => {
    for (const raw of [null, 42, "dusk", []]) expect(readGround(raw)).toEqual(DEFAULT_GROUND_SETTINGS);
    expect(readGround({ id: "neon" }).id).toBe("aurora");
    // An image with no file is no image.
    expect(readGround({ id: "image", file: "" }).id).toBe("aurora");
    expect(readGround({ id: "tide", dim: 0, blur: 999 })).toMatchObject({ dim: GROUND_DIM_MIN, blur: GROUND_BLUR_MAX });
    expect(readGround({ id: "tide", dim: 3, blur: -4 })).toMatchObject({ dim: GROUND_DIM_MAX, blur: 0 });
    expect(readGround({ id: "tide", dim: Number.NaN, blur: "8" })).toMatchObject({ dim: DEFAULT_GROUND_SETTINGS.dim, blur: DEFAULT_GROUND_SETTINGS.blur });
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
    expect(value("--dp-glass-blur-node")).toBe("blur(12px) saturate(1.3)");
    expect(value("--dp-glass-solid")).toBe("#12141A");
    // The terminal body's alpha, a number.
    expect(value("--dp-terminal-opacity")).toBe("0.85");
  });

  it("follows the sliders: 0 px of frost is no blur at all, a node's blur is 0.6 of the panes' and the pane takes the opacity", () => {
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, frost: 0, opacity: 0.5 } });
    applyGround();
    expect(value("--dp-glass-blur")).toBe("none");
    expect(value("--dp-glass-blur-node")).toBe("none");
    expect(value("--dp-glass-frost")).toBe("0px");
    expect(value("--dp-glass-pane")).toBe("rgba(20,22,29,0.5)");
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, frost: 40, opacity: 1, terminalOpacity: 0.5 } });
    applyGround();
    expect(value("--dp-glass-blur")).toBe("blur(40px) saturate(1.5)");
    expect(value("--dp-glass-blur-node")).toBe("blur(24px) saturate(1.3)");
    expect(value("--dp-glass-pane")).toBe("rgba(20,22,29,1)");
    expect(value("--dp-glass-solid")).toBe("#14161D");
    expect(value("--dp-terminal-opacity")).toBe("0.5");
  });

  it("writes every token of the look, and takes all of them off under another palette", () => {
    applyGround();
    for (const name of GLASS_VARS) expect(value(name), name).not.toBe("");
    // The lift writes the same inks the module computes for these settings.
    expect(value("--dp-text-3")).toBe(glassLook(20, 0.6, GROUND_DIM_MIN).vars["--dp-text-3"]);
    root.dataset.palette = "calm";
    applyGround();
    for (const name of GLASS_VARS) expect(value(name), name).toBe("");
    expect(value("--dp-terminal-opacity")).toBe("");
    // The ground's own tokens stay, whatever the palette.
    expect(value("--dp-ground-dim")).toBe("0.4");
    root.dataset.palette = "glass";
    applyGround();
    expect(value("--dp-glass-pane")).toBe("rgba(20,22,29,0.6)");
  });

  it("follows a palette change made after the start: Glass writes its tokens, another palette takes them off", () => {
    let notify = () => {};
    startGround((listener) => {
      notify = listener;
      return () => {};
    });
    expect(value("--dp-glass-pane")).toBe("rgba(20,22,29,0.6)");
    root.dataset.palette = "electric";
    notify();
    expect(value("--dp-text-2")).toBe("");
    expect(value("--dp-glass-pane")).toBe("");
    root.dataset.palette = "glass";
    notify();
    expect(value("--dp-glass-pane")).toBe("rgba(20,22,29,0.6)");
  });
});

describe("choosing", () => {
  it("saves a built-in at once and mirrors it for the first paint, the picture kept", async () => {
    const { settings } = backend();
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, file: "bg-1.png" } });
    await chooseBuiltInGround("tide");
    expect(settings.get(GROUND_KEY)).toEqual({ id: "tide", file: "bg-1.png", dim: DEFAULT_GROUND_SETTINGS.dim, blur: 0, frost: 20, opacity: 0.6, terminalOpacity: 0.85 });
    // The mirror carries Frost and Opacity, and the inks and tints they make, so the first frame reads as the next.
    expect(JSON.parse(localStorage.getItem("dp.ground")!)).toEqual({
      id: "tide",
      dim: DEFAULT_GROUND_SETTINGS.dim,
      blur: 0,
      frost: 20,
      opacity: 0.6,
      terminalOpacity: 0.85,
      look: mirroredLook(glassLook(20, 0.6, GROUND_DIM_MIN)),
    });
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

  it("shows the kept picture again, read once", async () => {
    const { calls } = backend();
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, file: "bg-1.png" } });
    await chooseSavedImage();
    await flush();
    expect(groundStore.getState().settings.id).toBe("image");
    expect(calls.filter((c) => c.cmd === "read_background")).toHaveLength(1);
  });

  it("removes the picture: its copy deleted, its URL let go, the default ground back", async () => {
    const { settings, calls } = backend();
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, id: "image", file: "bg-1.png" }, imageUrl: "blob:ground/old" });
    await removeGroundImage();
    expect(calls.find((c) => c.cmd === "remove_background")?.args).toEqual({ name: "bg-1.png" });
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:ground/old");
    expect(settings.get(GROUND_KEY)).toMatchObject({ id: "aurora", file: null });
    expect(groundStore.getState().imageUrl).toBeNull();
  });
});

describe("an image that cannot be read", () => {
  it("gives way to the default ground for the session, with a warning in the console and no toast, its name kept", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(toast, "error");
    const { settings } = backend({
      read: () => {
        throw { kind: "notFound", message: "Image not found" };
      },
    });
    settings.set(GROUND_KEY, { id: "image", file: "bg-gone.png", dim: 0.5, blur: 4 });
    await loadGroundSettings();
    await flush();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("bg-gone.png"));
    expect(error).not.toHaveBeenCalled();
    applyGround();
    expect(root.dataset.ground).toBe("aurora");
    expect(root.style.getPropertyValue("--dp-ground-image")).toBe("");
    // The choice and the name are kept, even through a save: the next start tries the image again, and Remove still
    // knows which copy to delete.
    await setGroundLevel({ dim: 0.6 }, true);
    expect(settings.get(GROUND_KEY)).toMatchObject({ id: "image", file: "bg-gone.png", dim: 0.6 });
  });

  it("is never read while another palette shows: that palette draws no picture", async () => {
    root.dataset.palette = "expressive";
    const { settings, calls } = backend();
    settings.set(GROUND_KEY, { id: "image", file: "bg-1.png", dim: 0.5, blur: 4 });
    await loadGroundSettings();
    await flush();
    expect(calls.some((c) => c.cmd === "read_background")).toBe(false);
    expect(groundStore.getState().settings.id).toBe("image");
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
  it("carries the inks and tints under Glass only, and gets them when Glass is chosen", () => {
    let notify = () => {};
    root.dataset.palette = "expressive";
    startGround((listener) => {
      notify = listener;
      return () => {};
    });
    void setGroundLevel({ opacity: 0.7 }, true);
    const kept = () => JSON.parse(localStorage.getItem("dp.ground")!) as { opacity: number; look?: Record<string, string> };
    expect(kept()).toMatchObject({ opacity: 0.7 });
    expect(kept().look).toBeUndefined();
    root.dataset.palette = "glass";
    notify();
    expect(kept().look).toEqual(mirroredLook(glassLook(20, 0.7, GROUND_DIM_MIN)));
  });
});

describe("Frost, Opacity and Terminal opacity", () => {
  it("follow a slider at once on the root, held in their ranges, and are saved only when the move ends", async () => {
    const { settings } = backend();
    await setGroundLevel({ frost: 400, opacity: 0.1, terminalOpacity: 0.1 }, false);
    // The root follows the store through startGround's subscription; applied here as well, so this test stands on its own.
    applyGround();
    expect(groundStore.getState().settings).toMatchObject({ frost: GROUND_FROST_MAX, opacity: GROUND_OPACITY_MIN, terminalOpacity: GROUND_TERMINAL_OPACITY_MIN });
    expect(root.style.getPropertyValue("--dp-terminal-opacity")).toBe("0.5");
    expect(root.style.getPropertyValue("--dp-glass-pane")).toBe("rgba(20,22,29,0.5)");
    expect(settings.has(GROUND_KEY)).toBe(false);
    // A step of 0.05 as a slider hands it over, float noise included.
    await setGroundLevel({ opacity: 0.5000000000000001 + 0.05 }, false);
    expect(groundStore.getState().settings.opacity).toBe(0.55);
    await setGroundLevel({ frost: 8, opacity: 0.7, terminalOpacity: 0.65 }, true);
    expect(settings.get(GROUND_KEY)).toMatchObject({ frost: 8, opacity: 0.7, terminalOpacity: 0.65 });
    expect(JSON.parse(localStorage.getItem("dp.ground")!)).toMatchObject({ frost: 8, opacity: 0.7, terminalOpacity: 0.65 });
  });
});
