// @vitest-environment happy-dom
import { act, createElement, Suspense, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchScreensAhead, lazyAhead } from "./lazyAhead";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const Page = () => createElement("p", null, "the page");
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("requestIdleCallback", (run: () => void) => setTimeout(run));
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const open = (Screen: ComponentType) => act(() => root.render(createElement(Suspense, { fallback: "loading" }, createElement(Screen))));
/** Waits for the fetch ahead to have got to `done`: the screens are fetched one after another. */
async function idle(done: () => void) {
  fetchScreensAhead(0);
  await vi.waitFor(done);
}

describe("a screen fetched ahead", () => {
  it("is drawn at once, with no loading frame", async () => {
    const load = vi.fn(async () => ({ default: Page }));
    const Screen = lazyAhead(load);
    expect(load).not.toHaveBeenCalled();
    await idle(() => expect(load).toHaveBeenCalled());
    // Synchronous: a `lazy` would still show the fallback here.
    act(() => void root.render(createElement(Suspense, { fallback: "loading" }, createElement(Screen))));
    expect(host.textContent).toBe("the page");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("is fetched at its opening when that comes first", async () => {
    const Screen = lazyAhead(async () => ({ default: Page }));
    await open(Screen);
    await vi.waitFor(() => expect(host.textContent).toBe("the page"));
  });

  it("is fetched again at its opening when the fetch ahead failed", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const load = vi.fn(async () => ({ default: Page }));
    load.mockRejectedValueOnce(new Error("no chunk"));
    const Screen = lazyAhead(load);
    await idle(() => expect(warned).toHaveBeenCalled());
    await open(Screen);
    await vi.waitFor(() => expect(host.textContent).toBe("the page"));
    expect(load).toHaveBeenCalledTimes(2);
  });
});
