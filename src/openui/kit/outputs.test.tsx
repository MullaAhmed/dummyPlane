// @vitest-environment happy-dom
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createNodeElement } from "@/canvas/nodeElement";
import { answer } from "@/mcp/router";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { splitGenerated } from "../detect";
import { GeneratedText } from "../GeneratedText";
import { KIT_MARK } from "./check";

vi.mock("@excalidraw/excalidraw", () => ({ newElementWith: (e: object, patch: object) => ({ ...e, ...patch }) }));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("sonner", () => ({ toast: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

let scene: ExcalidrawElement[] = [];
const write = vi.fn((elements: readonly ExcalidrawElement[]) => (scene = [...elements]));
vi.mock("@/agents/sceneAccess", () => ({ sceneAccess: vi.fn(() => ({ shown: true, elements: () => scene, write })) }));

const mounted: (() => void)[] = [];
afterEach(() => mounted.splice(0).forEach((unmount) => unmount()));

/** The kit loads on demand, the first time a text is OpenUI Lang: waited for. */
async function show(text: string, props: Partial<Parameters<typeof GeneratedText>[0]> = {}, ready = "[data-openui]") {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<GeneratedText text={text} {...props} />));
  for (let wait = 0; wait < 200 && !host.querySelector(ready); wait++) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));
  await act(async () => {});
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  return host;
}

describe("an output is drawn with the kit", () => {
  it("draws a program of the kit, marked or not, in the kit's components", async () => {
    const ui = `root = Stack([Callout("success", "Passes", "All pass"), Table([Col("Test", ["a"]), Col("Status", [Tag("Passed", "success")])])])\n${KIT_MARK}`;
    const host = await show(ui);
    expect(host.querySelector('[data-openui] .dp-callout[data-tone="success"]')).not.toBeNull();
    expect(host.querySelector("table.openui-table td .openui-tag")?.textContent).toBe("Passed");
    expect(host.textContent).not.toContain("openui: kit");
  });

  it("draws a program stored before the kit, translated: a Stat a figure, a Badge a Tag, its title's heading left out", async () => {
    const ui = 'root = Stack([Heading("Test run"), Row([Stat("Passed", 412, "+12 since main")]), Table(["Test", "Status"], [["a", Badge("Failed", "danger")]]), Callout("success", "Every check passes", "Ready")])';
    const host = await show(ui, { title: "Test run" });
    expect(host.querySelector("[data-openui]")).not.toBeNull();
    expect(host.textContent).not.toContain("Test run");
    expect(host.textContent).toContain("Passed");
    expect(host.textContent).toContain("+12 since main");
    expect(host.querySelector("td .openui-tag")?.textContent).toBe("Failed");
    // The old Callout's text is the description, its title the title: not swapped.
    expect(host.querySelector('.dp-callout[data-tone="success"] .dp-callout-title')?.textContent).toBe("Ready");
    expect(host.querySelector(".dp-callout-text")?.textContent).toBe("Every check passes");
    expect(host.querySelector(".dp-stat-value")?.textContent).toBe("412");
    // The old Stat's label and delta are the figure's note.
    expect(host.querySelector(".dp-stat-note")?.textContent).toBe("Passed · +12 since main");
  });

  it("draws at the compact scale on a small surface, and shows the text the agent wrote under Show source", async () => {
    const ui = 'root = Stack([Text("hello")])';
    const small = await show(ui, { compact: true });
    expect(small.querySelector("[data-openui][data-compact]")).not.toBeNull();
    const source = await show(ui, { source: true }, "pre");
    expect(source.textContent).toContain('root = Stack([Text("hello")])');
    expect(source.querySelector("[data-openui]")).toBeNull();
  });

  it("says part of a broken program could not be shown, and keeps the agent's own text one click away", async () => {
    const host = await show('root = Stack([Text("kept"), Foo("lost")])');
    expect(host.textContent).toContain("Part of this output could not be shown");
    const toggle = [...host.querySelectorAll("button")].find((b) => b.textContent === "Show source")!;
    await act(async () => void toggle.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(host.textContent).toContain('Foo("lost")');
  });

  it("reads anything that is no program as Markdown", async () => {
    const host = await show("Just **words**", {}, "p, strong");
    expect(host.querySelector("[data-openui]")).toBeNull();
    expect(host.textContent).toContain("words");
  });
});

describe("what an agent hands a tool is checked as the kit's", () => {
  it("splits a program of the kit into its Markdown text and itself, marked, and an old one with its own text", async () => {
    const kit = await splitGenerated('root = Stack([TextContent("All green"), Tag("Done", "success")])');
    expect(kit).toEqual({ text: "All green\n\nDone", ui: `root = Stack([TextContent("All green"), Tag("Done", "success")])\n${KIT_MARK}` });
    const old = await splitGenerated('root = Stack([Heading("Done"), Text("All green")])');
    expect(old).toEqual({ text: "Done\n\nAll green", ui: 'root = Stack([Heading("Done"), Text("All green")])' });
    const broken = await splitGenerated('root = Stack([Text("kept"), Foo("lost")])');
    expect(broken.errors?.join(" ")).toMatch(/Unknown component "Foo"/);
    expect(await splitGenerated("Plain words")).toEqual({ text: "Plain words" });
  });
});

describe("show_output stores what it accepted", () => {
  const terminal: TerminalPayload = { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" };
  const call = (args: Record<string, unknown>) =>
    answer({ callId: 1, nodeId: "batman", method: "tools/call", params: { name: "show_output", arguments: args } }) as Promise<{ content: { text: string }[]; isError?: boolean }>;
  const outputs = () => Object.values(nodesStore.getState().nodes).filter((n) => n.kind === "output");

  beforeEach(async () => {
    mockIPC(() => undefined);
    scene = [];
    nodesStore.setState({ nodes: {} });
    await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: terminal });
    scene.push({ ...createNodeElement("terminal", { x: 0, y: 0 }), id: "batman" } as unknown as ExcalidrawElement);
  });

  it("stores a program of the kit with its mark, and says nothing of the old components", async () => {
    const ui = 'root = Stack([Callout("success", "Passes", "All pass")])';
    const result = await call({ title: "Run", ui });
    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).not.toContain("old components");
    expect(outputs()).toHaveLength(1);
    expect((outputs()[0].payload as { ui: string }).ui).toBe(`${ui}\n${KIT_MARK}`);
  });

  it("accepts an old program, stores it as written, and tells the agent it is shown translated", async () => {
    const ui = 'root = Stack([Heading("Done"), Stat("Passed", 412)])';
    const result = await call({ title: "Run", ui });
    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toContain("Written with dummyPlane's old components; it is shown translated");
    expect((outputs()[0].payload as { ui: string }).ui).toBe(ui);
  });

  it("refuses a program neither reads, with the kit's errors, and shows nothing", async () => {
    const result = await call({ title: "Run", ui: 'root = Stack([Form("f", [], [])])' });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Form is not available in dummyPlane");
    expect(outputs()).toHaveLength(0);
  });

  it("updates in place with the new program, marked", async () => {
    await call({ title: "Run", ui: 'root = Stack([TextContent("a")])' });
    await call({ title: "Run", ui: 'root = Stack([TextContent("b")])' });
    expect(outputs()).toHaveLength(1);
    expect((outputs()[0].payload as { ui: string }).ui).toBe(`root = Stack([TextContent("b")])\n${KIT_MARK}`);
  });
});
