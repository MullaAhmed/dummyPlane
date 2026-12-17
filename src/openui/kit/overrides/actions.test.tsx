// @vitest-environment happy-dom
import { openUrl } from "@tauri-apps/plugin-opener";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readOutputImage } from "@/ipc/outputImage";
import { OutputActionsProvider, type OutputActions } from "../../actions";
import { checkKit } from "../check";
import { KitView } from "../KitView";
import { planOf } from "./Button";

vi.mock("@/ipc/outputImage", async (original) => ({ ...(await original<typeof import("@/ipc/outputImage")>()), readOutputImage: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: (() => void)[] = [];
beforeEach(() => {
  vi.mocked(readOutputImage).mockReset();
  vi.mocked(readOutputImage).mockImplementation(() => Promise.resolve({ mime: "image/png" as const, modified: 1, bytes: new Uint8Array([137, 80, 78, 71]) }));
  URL.createObjectURL = vi.fn(() => "blob:image/1");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  mounted.splice(0).forEach((unmount) => unmount());
  vi.mocked(openUrl).mockClear();
});

async function show(text: string, actions: OutputActions = {}, props: { isStreaming?: boolean } = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const draw = () =>
    act(async () =>
      root.render(
        <OutputActionsProvider value={actions}>
          <KitView text={text} {...props} />
        </OutputActionsProvider>,
      ),
    );
  await draw();
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  return {
    host,
    remount: async () => {
      await act(async () => root.render(null));
      await draw();
    },
  };
}
const click = (element: Element | null | undefined) => act(async () => void element?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
const program = (...lines: string[]) => ["root = Stack([a])", ...lines].join("\n");
const buttons = (host: HTMLElement) => [...host.querySelectorAll<HTMLButtonElement>("button.openui-button-base")];

describe("Image, from a file of this machine", () => {
  it("reads a local path once and shows it from a blob URL with its alt text, caption and width", async () => {
    const { host } = await show(program('a = Image("Home, 375 px, dark", "D:/shots/a.png", "Nav wraps", 200)'));
    expect(vi.mocked(readOutputImage)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(readOutputImage)).toHaveBeenCalledWith("D:/shots/a.png");
    const figure = host.querySelector<HTMLElement>("[data-image]")!;
    expect(figure.style.width).toBe("200px");
    expect(figure.querySelector("img")?.getAttribute("src")).toBe("blob:image/1");
    expect(figure.querySelector("img")?.alt).toBe("Home, 375 px, dark");
    expect(figure.querySelector("figcaption")?.textContent).toBe("Nav wraps");
    expect(figure.querySelector("button")?.getAttribute("aria-label")).toBe("Enlarge Home, 375 px, dark");
  });

  it("says a web address is not shown, and a path that is not absolute and local is not one, without reading either", async () => {
    const { host } = await show(program('a = Stack([Image("Logo", "https://example.com/logo.png"), Image("Rel", "shots/a.png"), Image("None")])'));
    expect(vi.mocked(readOutputImage)).not.toHaveBeenCalled();
    const reasons = [...host.querySelectorAll("[data-image-placeholder]")].map((placeholder) => [placeholder.getAttribute("data-image-placeholder"), placeholder.querySelector("span")?.textContent]);
    expect(reasons).toEqual([["web", "Web images are not shown in dummyPlane"], ["path", "Not an absolute local path"], ["path", "Not an absolute local path"]]);
    expect(host.querySelector("img")).toBeNull();
  });

  it("keeps the caption under a web address or a relative path that is not shown, as under a file that failed", async () => {
    const { host } = await show(program('a = Stack([Image("Logo", "https://example.com/logo.png", "The logo"), Image("Rel", "shots/a.png", "A relative one")])'));
    expect([...host.querySelectorAll("figcaption")].map((caption) => caption.textContent)).toEqual(["The logo", "A relative one"]);
    expect(host.querySelectorAll("[data-image] [data-image-placeholder]")).toHaveLength(2);
  });

  it("draws size by theme in a Table, each cell an Image over its Tag, a caption under the one that fails", async () => {
    const cell = (shot: string, tag: string, variant: string, caption = "") => `Stack([Image("Home, ${shot}", "D:/shots/home-${shot}.png"${caption ? `, "${caption}"` : ""}), Tag("${tag}", "${variant}")], "column", "s")`;
    const { host } = await show(program(`a = Table([Col("Size", ["375 px", "768 px"]), Col("Light", [${cell("375-light", "Pass", "success")}, ${cell("768-light", "Pass", "success")}]), Col("Dark", [${cell("375-dark", "Fail", "danger", "Nav wraps")}, ${cell("768-dark", "Pass", "success")}])])`));
    const cells = [...host.querySelectorAll("tbody td")];
    expect(cells).toHaveLength(6);
    expect(host.querySelectorAll("td [data-image]")).toHaveLength(4);
    const failing = cells[2];
    expect(failing.querySelector("figcaption")?.textContent).toBe("Nav wraps");
    expect(failing.querySelector(".openui-tag")?.textContent).toBe("Fail");
    expect(cells[1].querySelector(".openui-tag")?.textContent).toBe("Pass");
  });

  it("is checked at write time: alt is required", () => {
    expect(checkKit(program('a = Image("Home", "D:/shots/a.png")')).errors).toEqual([]);
    expect(checkKit(program("a = Image()")).errors.length).toBeGreaterThan(0);
  });
});

describe("a Button that types into the agent's terminal", () => {
  it("reads its action plan: the message to type and the address to open", () => {
    expect(planOf({ steps: [{ type: "continue_conversation", message: " Fix it " }, { type: "open_url", url: "https://example.com" }] })).toEqual({ message: "Fix it", url: "https://example.com" });
    expect(planOf(null)).toEqual({ message: "", url: "" });
    expect(planOf({ steps: [{ type: "run" }] })).toEqual({ message: "", url: "" });
  });

  it("sends its message once on a click, then reads Sent and stays disabled", async () => {
    const send = vi.fn(() => true);
    const { host } = await show(program('a = Button("Fix it", @ToAssistant("Fix the failing test"), "secondary")'), { send });
    const [fix] = buttons(host);
    expect(fix.textContent).toBe("Fix it");
    expect(fix.className).toContain("openui-button-base-secondary");
    await click(fix);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("Fix the failing test", "Fix it");
    expect(fix.textContent).toBe("Sent");
    expect(fix.disabled).toBe(true);
    expect(fix.getAttribute("aria-label")).toBe("“Fix it” sent to the agent");
    expect(fix.querySelector("svg")).not.toBeNull();
    await click(fix);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("stays active when the app refused the send (the agent is not running)", async () => {
    const send = vi.fn(() => false);
    const { host } = await show(program('a = Button("Fix it", @ToAssistant("Fix"))'), { send });
    const [fix] = buttons(host);
    await click(fix);
    expect(send).toHaveBeenCalledTimes(1);
    expect(fix.textContent).toBe("Fix it");
    expect(fix.disabled).toBe(false);
    await click(fix);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("stays sent across a re-render of its output, by the output's scope", async () => {
    const send = vi.fn(() => true);
    const { host, remount } = await show(program('a = Button("Fix it", @ToAssistant("Fix"))'), { send, scope: "output-1" });
    await click(buttons(host)[0]);
    await remount();
    expect(buttons(host)[0].textContent).toBe("Sent");
    expect(buttons(host)[0].disabled).toBe(true);
    const other = await show(program('a = Button("Fix it", @ToAssistant("Fix"))'), { send, scope: "output-2" });
    expect(buttons(other.host)[0].textContent).toBe("Fix it");
  });

  it("is disabled, and says why, where no agent listens; and while the program streams", async () => {
    const none = await show(program('a = Button("Fix it", @ToAssistant("Fix"))'));
    expect(buttons(none.host)[0].disabled).toBe(true);
    const streaming = await show(program('a = Button("Fix it", @ToAssistant("Fix"))'), { send: vi.fn() }, { isStreaming: true });
    expect(buttons(streaming.host)[0].disabled).toBe(true);
    const nothing = await show(program('a = Button("No action")'), { send: vi.fn() });
    expect(buttons(nothing.host)[0].disabled).toBe(true);
  });

  it("opens an @OpenUrl address in the browser, and does both for an Action of the two", async () => {
    const send = vi.fn(() => true);
    const { host } = await show(program('a = Stack([Button("Docs", @OpenUrl("https://example.com/docs")), Button("Both", Action([@ToAssistant("Look"), @OpenUrl("https://example.com/b")])), Button("Bad", @OpenUrl("file:///C:/x"))])'), { send });
    const [docs, both, bad] = buttons(host);
    await click(docs);
    expect(openUrl).toHaveBeenCalledWith("https://example.com/docs");
    expect(send).not.toHaveBeenCalled();
    await click(both);
    expect(send).toHaveBeenCalledWith("Look", "Both");
    expect(openUrl).toHaveBeenCalledWith("https://example.com/b");
    await click(bad);
    expect(openUrl).toHaveBeenCalledTimes(2);
  });
});
