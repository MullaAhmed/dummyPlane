// @vitest-environment happy-dom
import { act } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
// Loaded once with the file, not in a test: the libraries it brings (radix-ui's whole barrel, by the button, takes
// a second cold and many under load) stay loaded through vi.resetModules, so each test reads again only the app's own
// modules, and never spends its 5 s waiting for them. OpenUI itself is not loaded: GeneratedText loads it lazily.
import "./GeneratedText";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TEXT = 'root = Stack([Text("hello")])';
let unmount: (() => void) | null = null;

beforeEach(() => {
  vi.resetModules();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  unmount?.();
  unmount = null;
  vi.doUnmock("./kit/KitOutputView");
  vi.restoreAllMocks();
});

async function show() {
  const { GeneratedText } = await import("./GeneratedText");
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<GeneratedText text={TEXT} />));
  unmount = () => act(() => root.unmount());
  return host;
}

it("shows an empty block while OpenUI loads, never the program", async () => {
  vi.doMock("./kit/KitOutputView", () => new Promise(() => undefined));
  const host = await show();
  expect(host.querySelector("[data-output-loading]")?.getAttribute("aria-busy")).toBe("true");
  expect(host.textContent).toBe("");
});

it("draws at once, with nothing in between, when the page loaded OpenUI before", async () => {
  vi.doMock("./kit/KitOutputView", () => ({ default: ({ text }: { text: string }) => <p>{text.length}</p> }));
  const { GeneratedText, loadKit } = await import("./GeneratedText");
  await loadKit();
  const host = document.createElement("div");
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  // Read in the same turn: a lazy part would still show its fallback here.
  act(() => {
    flushSync(() => root.render(<GeneratedText text={TEXT} />));
    expect(host.innerHTML).toBe(`<p>${TEXT.length}</p>`);
  });
});

it("draws a later text at once, OpenUI being here since the first", async () => {
  vi.doMock("./kit/KitOutputView", () => ({ default: ({ text }: { text: string }) => <p>{text}</p> }));
  const first = await show();
  await vi.waitFor(async () => {
    await act(async () => undefined);
    expect(first.querySelector("p")?.textContent).toBe(TEXT);
  });
  unmount?.();
  const { GeneratedText } = await import("./GeneratedText");
  const host = document.createElement("div");
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  act(() => {
    flushSync(() => root.render(<GeneratedText text={TEXT} />));
    expect(host.querySelector("p")?.textContent).toBe(TEXT);
  });
});

it("shows the raw text when OpenUI cannot load", async () => {
  vi.doMock("./kit/KitOutputView", () => {
    throw new Error("chunk failed to load");
  });
  const host = await show();
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  expect(host.querySelector("pre")?.textContent).toBe(TEXT);
});

it("never loads OpenUI for plain text or Markdown", async () => {
  const loaded = vi.fn();
  vi.doMock("./kit/KitOutputView", () => {
    loaded();
    return { default: () => null };
  });
  const { GeneratedText } = await import("./GeneratedText");
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<GeneratedText text={"# Done\n\n- a = b\n- all **good**"} />));
  unmount = () => act(() => root.unmount());
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  expect(loaded).not.toHaveBeenCalled();
  expect(host.querySelector("h1")?.textContent).toBe("Done");
});
