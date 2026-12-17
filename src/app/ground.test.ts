// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { errorToasts } from "@/lib/errorToast.testkit";
import {
  applyGround,
  DEFAULT_GROUND_SETTINGS,
  GROUND_BLUR_MAX,
  GROUND_DIM_MAX,
  GROUND_DIM_MIN,
  GROUND_KEY,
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
    expect(readGround({ id: "dusk", file: null, dim: 0.5, blur: 8 })).toEqual({ id: "dusk", file: null, dim: 0.5, blur: 8 });
    expect(readGround({ id: "image", file: "bg-1.jpg", dim: 0.4, blur: 0 })).toEqual({ id: "image", file: "bg-1.jpg", dim: 0.4, blur: 0 });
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
    groundStore.setState({ settings: { id: "image", file: "bg-1.png", dim: 0.5, blur: 6 }, imageUrl: null });
    applyGround();
    expect(root.dataset.ground).toBe("image");
    expect(root.style.getPropertyValue("--dp-ground-dim")).toBe("0.5");
    expect(root.style.getPropertyValue("--dp-ground-blur")).toBe("6px");
    expect(root.style.getPropertyValue("--dp-ground-image")).toBe("");
    groundStore.setState({ imageUrl: "blob:ground/x" });
    applyGround();
    expect(root.style.getPropertyValue("--dp-ground-image")).toBe('url("blob:ground/x")');
    // A built-in: the tokens draw it, nothing inline.
    groundStore.setState({ settings: { id: "dusk", file: "bg-1.png", dim: 0.5, blur: 6 } });
    applyGround();
    expect(root.dataset.ground).toBe("dusk");
    expect(root.style.getPropertyValue("--dp-ground-image")).toBe("");
  });
});

describe("choosing", () => {
  it("saves a built-in at once and mirrors it for the first paint, the picture kept", async () => {
    const { settings } = backend();
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, file: "bg-1.png" } });
    await chooseBuiltInGround("tide");
    expect(settings.get(GROUND_KEY)).toEqual({ id: "tide", file: "bg-1.png", dim: DEFAULT_GROUND_SETTINGS.dim, blur: 0 });
    expect(JSON.parse(localStorage.getItem("dp.ground")!)).toEqual({ id: "tide", dim: DEFAULT_GROUND_SETTINGS.dim, blur: 0 });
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
    expect(errorToasts(error)[0].title).toBe("Could not use this picture as the background");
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
