// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/ipc/invoke";
import { readOutputImage } from "@/ipc/outputImage";
import { GeneratedText } from "./GeneratedText";
import { DEFAULT_WIDTH, MAX_WIDTH, MIN_WIDTH, thumbnailWidth } from "./image";
import { MANY_IMAGES, checkOpenUI } from "./parse";
import { generatedAsText } from "./plainText";

// The old Image's own tests, drawn as they always were, until card E1 removes the old library: the kit is live (`./kit/live.ts`), and its Image,
// in a Table cell too, is tested in `./kit/overrides/actions.test.tsx`.
vi.mock("./kit/live", () => ({ KIT_LIVE: false }));
vi.mock("@/ipc/outputImage", async (original) => ({ ...(await original<typeof import("@/ipc/outputImage")>()), readOutputImage: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("sonner", () => ({ toast: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const read = vi.mocked(readOutputImage);
const image = (modified = 1) => ({ mime: "image/png" as const, modified, bytes: new Uint8Array([137, 80, 78, 71]) });

let urls = 0;
const mounted: (() => void)[] = [];
beforeEach(() => {
  urls = 0;
  read.mockReset();
  read.mockImplementation(() => Promise.resolve(image()));
  URL.createObjectURL = vi.fn(() => `blob:image/${++urls}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  mounted.splice(0).forEach((unmount) => unmount());
  document.body.innerHTML = "";
});

/** Draws a program, its images read; `update` shows another text in the same place, `unmount` takes it away. */
async function show(text: string, props: Partial<Parameters<typeof GeneratedText>[0]> = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const settle = async () => {
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    await act(async () => {});
  };
  await act(async () => root.render(<GeneratedText text={text} {...props} />));
  await settle();
  let live = true;
  const unmount = () => {
    if (!live) return;
    live = false;
    act(() => root.unmount());
    host.remove();
  };
  mounted.push(unmount);
  return {
    host,
    unmount,
    update: async (next: string, more: Partial<Parameters<typeof GeneratedText>[0]> = props) => {
      await act(async () => root.render(<GeneratedText text={next} {...more} />));
      await settle();
    },
  };
}

const program = (...lines: string[]) => ["root = Stack([a])", ...lines].join("\n");
const one = (args = '"D:/shots/a.png", "Home, 375 px, dark"') => program(`a = Image(${args})`);
const pressEscape = () => act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
const dialog = () => document.querySelector("[data-slot='dialog-content']");

/** The guide's example: screenshots by size and theme, each with its verdict. */
const GRID = [
  'root = Stack([shots])',
  'shots = Table(["Size", "Light", "Dark"], [["375 px", narrowLight, narrowDark], ["768 px", wideLight, wideDark]])',
  'narrowLight = Stack([Image("D:/shots/home-375-light.png", "Home, 375 px, light"), Badge("Pass", "success")], "sm")',
  'narrowDark = Stack([Image("D:/shots/home-375-dark.png", "Home, 375 px, dark", "Nav wraps"), Badge("Fail", "danger")], "sm")',
  'wideLight = Stack([Image("D:/shots/home-768-light.png", "Home, 768 px, light"), Badge("Pass", "success")], "sm")',
  'wideDark = Stack([Image("D:/shots/home-768-dark.png", "Home, 768 px, dark"), Badge("Pass", "success")], "sm")',
].join("\n");

describe("Image draws a local picture as a thumbnail", () => {
  it("reads the path once and shows it from a blob URL, with its alt text, caption and width", async () => {
    const { host } = await show(one('"D:/shots/a.png", "Home, 375 px, dark", "Nav wraps", 200'));
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith("D:/shots/a.png");
    const figure = host.querySelector<HTMLElement>("[data-image]")!;
    expect(figure.style.width).toBe("200px");
    const img = figure.querySelector("img")!;
    expect(img.getAttribute("src")).toBe("blob:image/1");
    expect(img.alt).toBe("Home, 375 px, dark");
    expect(figure.querySelector("figcaption")?.textContent).toBe("Nav wraps");
    expect(figure.querySelector("button")?.getAttribute("aria-label")).toBe("Enlarge Home, 375 px, dark");
    const blob = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob;
    expect(blob.type).toBe("image/png");
    expect(host.querySelector("[data-image-placeholder]")).toBeNull();
  });

  it("takes an empty caption for none and keeps the default width without one", async () => {
    const { host } = await show(one('"D:/shots/a.png", "Home", "", 120'));
    expect(host.querySelector("figcaption")).toBeNull();
    expect(host.querySelector<HTMLElement>("[data-image]")!.style.width).toBe("120px");
    const plain = await show(one());
    expect(plain.host.querySelector<HTMLElement>("[data-image]")!.style.width).toBe(`${DEFAULT_WIDTH}px`);
  });

  it("keeps a width hint within bounds", () => {
    expect(thumbnailWidth(undefined)).toBe(DEFAULT_WIDTH);
    expect(thumbnailWidth("wide")).toBe(DEFAULT_WIDTH);
    expect(thumbnailWidth(NaN)).toBe(DEFAULT_WIDTH);
    expect(thumbnailWidth(2)).toBe(MIN_WIDTH);
    expect(thumbnailWidth(5000)).toBe(MAX_WIDTH);
    expect(thumbnailWidth(200.4)).toBe(200);
  });

  it("does not draw before it has the image, and never leaves a broken one", async () => {
    let arrive!: (value: ReturnType<typeof image>) => void;
    read.mockImplementation(() => new Promise((resolve) => (arrive = resolve)));
    const { host } = await show(one());
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector("[data-image-loading]")).not.toBeNull();
    await act(async () => arrive(image()));
    expect(host.querySelector("img")).not.toBeNull();
    expect(host.querySelector("[data-image-loading]")).toBeNull();
  });
});

describe("an image that is not shown says why, in a small placeholder", () => {
  const refused: [string, AppError | string, string][] = [
    ["notFound", new AppError("notFound", "Image not found: D:/shots/a.png"), "Image not found"],
    ["refused", new AppError("invalidInput", "Only PNG, JPEG, WebP and GIF images can be shown"), "Not a PNG, JPEG, WebP or GIF image"],
    ["tooLarge", new AppError("tooLarge", "The image is over 20 MB"), "Image is over 20 MB"],
    ["unreadable", new AppError("io", "Access is denied"), "Image could not be read"],
    ["unreadable", "the bridge broke", "Image could not be read"],
  ];
  for (const [reason, error, words] of refused) {
    it(`${reason}: "${words}"`, async () => {
      read.mockImplementation(() => Promise.reject(error));
      const { host } = await show(one());
      const placeholder = host.querySelector("[data-image-placeholder]")!;
      expect(placeholder.getAttribute("data-image-placeholder")).toBe(reason);
      expect(placeholder.textContent).toContain(words);
      expect(placeholder.textContent).toContain("a.png");
      expect(placeholder.getAttribute("aria-label")).toBe(`Home, 375 px, dark: ${words}`);
      expect(host.querySelector("img")).toBeNull();
      expect(host.querySelector("button")).toBeNull();
      expect(URL.createObjectURL).not.toHaveBeenCalled();
    });
  }

  it("tells a path that is not absolute and local from a file that is not an image, though the command refuses both alike", async () => {
    read.mockImplementation(() => Promise.reject(new AppError("invalidInput", "refused")));
    const reasonOf = (host: HTMLElement) => host.querySelector("[data-image-placeholder]");
    const relative = await show(one('"shots/a.png", "Home"'));
    expect(reasonOf(relative.host)?.getAttribute("data-image-placeholder")).toBe("path");
    expect(reasonOf(relative.host)?.textContent).toContain("Not an absolute local path");
    const share = await show(one('"//server/share/a.png", "Home"'));
    expect(reasonOf(share.host)?.getAttribute("data-image-placeholder")).toBe("path");
    const svg = await show(one('"D:/shots/a.svg", "Home"'));
    expect(reasonOf(svg.host)?.getAttribute("data-image-placeholder")).toBe("refused");
    expect(reasonOf(svg.host)?.textContent).toContain("Not a PNG, JPEG, WebP or GIF image");
  });

  it("a file whose bytes do not draw (cut short) swaps its image for the placeholder", async () => {
    const { host } = await show(one());
    const img = host.querySelector("img")!;
    await act(async () => void img.dispatchEvent(new Event("error")));
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector("[data-image-placeholder='broken']")?.textContent).toContain("Image could not be drawn");
  });

  it("still shows its caption under a placeholder, and names a file by its last segment on either separator", async () => {
    read.mockImplementation(() => Promise.reject(new AppError("notFound", "x")));
    const { host } = await show(one('"C:\\\\shots\\\\deep\\\\b.png", "Nav", "Nav wraps"'));
    expect(host.querySelector("[data-image-placeholder]")?.textContent).toContain("b.png");
    expect(host.querySelector("figcaption")?.textContent).toBe("Nav wraps");
  });
});

describe("the user clicks a thumbnail to see it larger", () => {
  it("opens it in the app's dialog, from the same URL, titled by its alt text; Escape closes it", async () => {
    const { host } = await show(one('"D:/shots/a.png", "Home, 375 px, dark", "Nav wraps"'));
    expect(dialog()).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>("[data-image] button")!.click());
    const open = dialog()!;
    expect(open).not.toBeNull();
    expect(open.querySelector("[data-slot='dialog-title']")?.textContent).toBe("Home, 375 px, dark");
    expect(open.querySelector("[data-slot='dialog-description']")?.textContent).toBe("Nav wraps");
    expect(open.querySelector("img")?.getAttribute("src")).toBe("blob:image/1");
    expect(read).toHaveBeenCalledTimes(1);
    await pressEscape();
    expect(dialog()).toBeNull();
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    // The thumbnail is still there, and opens again.
    expect(host.querySelector("[data-image] img")).not.toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>("[data-image] button")!.click());
    expect(dialog()).not.toBeNull();
  });

  it("closes from its own close button too, and names the file when there is no alt text", async () => {
    const { host } = await show(one('"D:/shots/a.png", ""'));
    await act(async () => host.querySelector<HTMLButtonElement>("[data-image] button")!.click());
    expect(dialog()!.querySelector("[data-slot='dialog-title']")?.textContent).toBe("a.png");
    expect(dialog()!.querySelector("[data-slot='dialog-description']")?.className).toContain("sr-only");
    await act(async () => document.querySelector<HTMLButtonElement>("[data-slot='dialog-close']")!.click());
    expect(dialog()).toBeNull();
  });

  it("has nothing to open for an image that is not shown", async () => {
    read.mockImplementation(() => Promise.reject(new AppError("notFound", "x")));
    const { host } = await show(one());
    expect(host.querySelector("[data-image] button")).toBeNull();
    expect(dialog()).toBeNull();
  });
});

describe("a grid of screenshots", () => {
  it("is accepted as written in the guide: no error, no warning", () => {
    const check = checkOpenUI(GRID);
    expect(check.errors).toEqual([]);
    expect(check.warnings).toEqual([]);
  });

  it("draws size by theme in a Table, each cell an Image over its Badge", async () => {
    const { host } = await show(GRID);
    expect(read).toHaveBeenCalledTimes(4);
    expect([...host.querySelectorAll("th")].map((th) => th.textContent)).toEqual(["Size", "Light", "Dark"]);
    const cells = [...host.querySelectorAll("td")];
    expect(cells.map((td) => td.querySelector("img")?.alt ?? td.textContent)).toEqual([
      "375 px",
      "Home, 375 px, light",
      "Home, 375 px, dark",
      "768 px",
      "Home, 768 px, light",
      "Home, 768 px, dark",
    ]);
    expect(cells[2].textContent).toContain("Fail");
    expect(cells[2].textContent).toContain("Nav wraps");
    expect(cells[1].querySelector("[data-image] ~ span")?.textContent).toBe("Pass");
  });

  it("lays Images in a Row side by side at their own width, from the top, not stretched to a share", async () => {
    const row = program('a = Row([Image("D:/shots/1.png", "One"), Image("D:/shots/2.png", "Two", "", 100), Image("D:/shots/3.png", "Three")])');
    expect(checkOpenUI(row).warnings).toEqual([]);
    const { host } = await show(row);
    const strip = host.querySelector("[data-image]")!.parentElement!.parentElement!;
    expect(strip.className).toContain("flex-wrap");
    expect(strip.className).toContain("items-start");
    const cells = [...strip.children];
    expect(cells).toHaveLength(3);
    for (const cell of cells) expect(cell.className).toContain("flex-none");
    expect(host.querySelectorAll("[data-image]")).toHaveLength(3);
  });

  it("sits in a Card too", async () => {
    const { host } = await show(program('a = Card("Home", [Image("D:/shots/a.png", "Home")])'));
    expect(host.querySelector("section [data-image] img")).not.toBeNull();
  });
});

describe("one read, one URL, revoked when the last part showing it goes", () => {
  it("shares a read between parts of one path, and revokes its URL once, on unmount", async () => {
    const twice = program('a = Row([Image("D:/shots/a.png", "One"), Image("D:/shots/a.png", "Same file")])');
    const { host, unmount } = await show(twice);
    expect(read).toHaveBeenCalledTimes(1);
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect([...host.querySelectorAll("img")].map((img) => img.getAttribute("src"))).toEqual(["blob:image/1", "blob:image/1"]);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:image/1");
  });

  it("does not read again when the same program is drawn again", async () => {
    const text = one();
    const { update } = await show(text);
    await update(text);
    await update(text);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("reads again when the output changes, and keeps its URL if the file did not", async () => {
    const { host, update } = await show(one('"D:/shots/a.png", "Home"'));
    await update(one('"D:/shots/a.png", "Home, updated"'));
    expect(read).toHaveBeenCalledTimes(2);
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    expect(host.querySelector("img")?.getAttribute("src")).toBe("blob:image/1");
    expect(host.querySelector("img")?.alt).toBe("Home, updated");
  });

  it("shows a file that was written again under the same name, and revokes the old URL", async () => {
    const { host, update } = await show(one('"D:/shots/a.png", "Home"'));
    read.mockImplementation(() => Promise.resolve(image(2)));
    await update(one('"D:/shots/a.png", "Home, again"'));
    expect(URL.createObjectURL).toHaveBeenCalledTimes(2);
    expect(host.querySelector("img")?.getAttribute("src")).toBe("blob:image/2");
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:image/1");
  });

  it("shows the placeholder when the file is gone at the next read, and revokes what it held", async () => {
    const { host, update } = await show(one('"D:/shots/a.png", "Home"'));
    read.mockImplementation(() => Promise.reject(new AppError("notFound", "gone")));
    await update(one('"D:/shots/a.png", "Home, again"'));
    expect(host.querySelector("[data-image-placeholder='notFound']")).not.toBeNull();
    expect(host.querySelector("img")).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:image/1");
  });

  it("starts over for another path: no image of the old one stays under the new one", async () => {
    const { host, update } = await show(one('"D:/shots/a.png", "Home"'));
    let arrive!: (value: ReturnType<typeof image>) => void;
    read.mockImplementation(() => new Promise((resolve) => (arrive = resolve)));
    await update(one('"D:/shots/b.png", "Other"'));
    expect(host.querySelector("img")).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:image/1");
    await act(async () => arrive(image(5)));
    expect(host.querySelector("img")?.getAttribute("src")).toBe("blob:image/2");
  });

  it("starts over for another path after a refusal too: the old reason never stays under the new file", async () => {
    read.mockImplementation(() => Promise.reject(new AppError("notFound", "gone")));
    const { host, update } = await show(one('"D:/shots/a.png", "Home"'));
    expect(host.querySelector("[data-image-placeholder='notFound']")).not.toBeNull();
    let arrive!: (value: ReturnType<typeof image>) => void;
    read.mockImplementation(() => new Promise((resolve) => (arrive = resolve)));
    await update(one('"D:/shots/b.png", "Other"'));
    expect(host.querySelector("[data-image-placeholder]")).toBeNull();
    expect(host.querySelector("[data-image-loading]")).not.toBeNull();
    await act(async () => arrive(image()));
    expect(host.querySelector("img")?.alt).toBe("Other");
  });

  it("does not read again for each chunk of an output that is streaming", async () => {
    const lines = one('"D:/shots/a.png", "Home"');
    const { update } = await show(lines, { isStreaming: true });
    await update(`${lines}\nlater = Text("more")`, { isStreaming: true });
    await update(`${lines}\nlater = Text("more and more")`, { isStreaming: true });
    expect(read).toHaveBeenCalledTimes(1);
    await update(`${lines}\nlater = Text("done")`, { isStreaming: false });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("lets go of an image that arrives after its part is gone", async () => {
    let arrive!: (value: ReturnType<typeof image>) => void;
    read.mockImplementation(() => new Promise((resolve) => (arrive = resolve)));
    const { unmount } = await show(one());
    unmount();
    await act(async () => arrive(image()));
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:image/1");
  });
});

describe("what show_output tells an agent about its Images", () => {
  const warnings = (args: string) => checkOpenUI(one(args)).warnings.join(" ");

  it("says a path that is not absolute and local will not show, and that backslashes are escapes", () => {
    expect(warnings('"shots/a.png", "Home"')).toMatch(/not an absolute path on a local drive/);
    expect(warnings('"./a.png", "Home"')).toMatch(/not an absolute path/);
    // In a string \n and \t are escapes: D:\new\tmp.png reaches the command with a line break and a tab in it.
    const raw = (path: string) => checkOpenUI(program(String.raw`a = Image("${path}", "Home")`));
    const broken = raw(String.raw`D:\new\tmp.png`);
    expect(broken.errors).toEqual([]);
    expect(broken.warnings.join(" ")).toMatch(/backslash.*\\n and \\t are escapes.*forward slashes \(D:\/shots\/home\.png\)/);
    expect(raw(String.raw`D:\shots\a.png`).warnings.join(" ")).toMatch(/backslash/);
    expect(raw("D:/new/tmp.png").warnings).toEqual([]);
    expect(warnings('"//server/share/a.png", "Home"')).toMatch(/not an absolute path/);
    expect(warnings('"D:/shots/a.png", "Home"')).toBe("");
    expect(warnings('"/home/me/a.png", "Home"')).toBe("");
  });

  it("says a file that is not a png, jpg, webp or gif will show a placeholder", () => {
    expect(warnings('"D:/shots/a.svg", "Home"')).toMatch(/not a png, jpg, jpeg, webp or gif image \(SVG is not shown\)/);
    expect(warnings('"D:/shots/a.PNG", "Home"')).toBe("");
    expect(warnings('"D:/shots/a.jpeg", "Home"')).toBe("");
  });

  it("asks for alt text", () => {
    expect(warnings('"D:/shots/a.png", ""')).toMatch(/no alt text/);
  });

  it("says when an output is a wall of pictures", () => {
    const many = (count: number) => `root = Stack([${Array.from({ length: count }, (_, i) => `Image("D:/s/${i}.png", "Shot ${i}")`).join(", ")}])`;
    expect(checkOpenUI(many(MANY_IMAGES)).warnings).toEqual([]);
    expect(checkOpenUI(many(MANY_IMAGES + 1)).warnings.join(" ")).toMatch(/13 Images shown at once/);
  });

  it("counts the Images shown at once, so its advice clears it: a folded Card and the other Tabs hold the rest", () => {
    const shots = (count: number, from = 0) => Array.from({ length: count }, (_, i) => `Image("D:/s/${from + i}.png", "Shot ${from + i}")`).join(", ");
    const warns = (body: string) => checkOpenUI(program(`a = ${body}`)).warnings.join(" ");
    // Thirteen, one of them in a Card folded with collapsed true: twelve show.
    expect(warns(`Stack([Row([${shots(12)}]), Card("More", [${shots(1, 12)}], true)])`)).toBe("");
    // A Card that is open, or that can be folded but starts open, hides nothing.
    expect(warns(`Stack([Row([${shots(12)}]), Card("More", [${shots(1, 12)}], false)])`)).toMatch(/13 Images shown at once/);
    expect(warns(`Stack([Row([${shots(12)}]), Card("More", [${shots(1, 12)}])])`)).toMatch(/13 Images shown at once/);
    // Tabs show one at a time: thirteen over two Tabs is seven at most.
    expect(warns(`Tabs([Tab("Light", [Row([${shots(7)}])], 7), Tab("Dark", [Row([${shots(6, 7)}])], 6)])`)).toBe("");
    // …but thirteen in one Tab are thirteen.
    expect(warns(`Tabs([Tab("Light", [Row([${shots(13)}])], 13), Tab("Dark", [Row([${shots(1, 13)}])], 1)])`)).toMatch(/13 Images shown at once/);
    // A Table's cells count, row by row.
    const cells = Array.from({ length: 13 }, (_, i) => `[Image("D:/s/${i}.png", "Shot ${i}")]`).join(", ");
    expect(warns(`Table(["Shot"], [${cells}])`)).toMatch(/13 Images shown at once/);
  });

  it("takes only the arguments it declares: a path and an alt text are required", () => {
    expect(checkOpenUI(program('a = Image("D:/shots/a.png")')).errors.join(" ")).toMatch(/alt/);
    expect(checkOpenUI(program("a = Image()")).errors.length).toBeGreaterThan(0);
  });
});

describe("an Image as text", () => {
  it("is a Markdown image with its path, and its caption under it", () => {
    expect(generatedAsText(GRID)).toContain("![Home, 375 px, light](<D:/shots/home-375-light.png>)");
    // In a table cell it stays on one line, with its caption and its Tag.
    expect(generatedAsText(GRID)).toMatch(/home-375-dark\.png>\) Nav wraps\s+Fail/);
    expect(generatedAsText(one('"D:/shots/a.png", "Home", "Nav wraps"'))).toBe("![Home](<D:/shots/a.png>)\nNav wraps");
  });
});
