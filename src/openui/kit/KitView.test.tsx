// @vitest-environment happy-dom
import { openUrl } from "@tauri-apps/plugin-opener";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OutputActionsProvider, type OutputActions } from "../actions";
import { KitView, type KitViewProps } from "./KitView";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The kit's charts measure with these; happy-dom has neither.
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const mounted: (() => void)[] = [];
afterEach(() => {
  mounted.splice(0).forEach((unmount) => unmount());
  vi.mocked(openUrl).mockClear();
});

async function show(text: string, props: Partial<KitViewProps> = {}, actions: OutputActions = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <OutputActionsProvider value={actions}>
        <KitView text={text} {...props} />
      </OutputActionsProvider>,
    ),
  );
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  return host;
}
const click = (element: Element | null | undefined) => act(async () => void element?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
const button = (host: HTMLElement, label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label);

describe("KitView draws a program of the kit in a wrapper of its own", () => {
  it("lays it out in [data-openui], with the compact mark when asked", async () => {
    const host = await show('root = Stack([TextContent("hello"), Tag("Passed", "success")])');
    const wrapper = host.querySelector("[data-openui]")!;
    expect(wrapper.textContent).toContain("hello");
    expect(wrapper.textContent).toContain("Passed");
    expect(wrapper.hasAttribute("data-compact")).toBe(false);
    const small = await show('root = Stack([TextContent("hi")])', { compact: true });
    expect(small.querySelector("[data-openui]")!.hasAttribute("data-compact")).toBe(true);
  });

  it("tells the program it read, whenever it changes", async () => {
    const seen: unknown[] = [];
    await show('root = Stack([TextContent("a")])', { onParseResult: (result) => void seen.push(result?.root) });
    expect(seen.length).toBeGreaterThan(0);
    expect(JSON.stringify(seen[seen.length - 1])).toContain('"typeName":"Stack"');
  });
});

describe("what a click does", () => {
  it("types a @ToAssistant message into the agent, once", async () => {
    const send = vi.fn();
    const host = await show('root = Stack([Button("Fix it", @ToAssistant("Fix the failing test"))])', {}, { send });
    await click(button(host, "Fix it"));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("Fix the failing test", "Fix the failing test");
  });

  it("does nothing where no agent listens, and nothing for an empty message", async () => {
    const none = await show('root = Stack([Button("Fix it", @ToAssistant("Fix"))])');
    await click(button(none, "Fix it"));
    const send = vi.fn();
    const empty = await show('root = Stack([Button("Blank", @ToAssistant("  "))])', {}, { send });
    await click(button(empty, "Blank"));
    expect(send).not.toHaveBeenCalled();
  });

  it("opens an @OpenUrl address in the browser, and only an http(s) one", async () => {
    const host = await show('root = Stack([Button("Docs", @OpenUrl("https://example.com/docs")), Button("File", @OpenUrl("file:///C:/x")), Button("Script", @OpenUrl("javascript:alert(1)"))])');
    await click(button(host, "Docs"));
    expect(openUrl).toHaveBeenCalledTimes(1);
    expect(openUrl).toHaveBeenCalledWith("https://example.com/docs");
    await click(button(host, "File"));
    await click(button(host, "Script"));
    expect(openUrl).toHaveBeenCalledTimes(1);
  });

  it("never lets a link of the kit's Markdown navigate: the click is prevented, and the opener opens an http(s) one", async () => {
    const host = await show('root = Stack([TextContent("Read [the docs](https://example.com/a) or [this](javascript:alert(1)).")])');
    const [docs, script] = [...host.querySelectorAll("a[href]")];
    expect(docs).toBeTruthy();
    const followed = async (link: Element) => {
      const event = new MouseEvent("click", { bubbles: true, cancelable: true });
      await act(async () => void link.dispatchEvent(event));
      return event.defaultPrevented;
    };
    expect(await followed(docs)).toBe(true);
    expect(openUrl).toHaveBeenCalledWith("https://example.com/a");
    vi.mocked(openUrl).mockClear();
    if (script) {
      expect(await followed(script)).toBe(true);
      expect(openUrl).not.toHaveBeenCalled();
    }
  });
});
