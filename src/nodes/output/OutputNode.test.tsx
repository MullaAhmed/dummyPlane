// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { mockIPC } from "@tauri-apps/api/mocks";
import { removeNode } from "@/agents/terminals";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { TooltipProvider } from "@/components/ui/tooltip";
import { notify } from "@/mission/events";
import { canvasStore } from "@/canvas/canvasStore";
import { forgetEntrances, signalEntrance } from "@/canvas/entranceSignal";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { OutputNode } from "./OutputNode";
import { OutputMenuRows } from "./useOutput";

vi.mock("@excalidraw/excalidraw", () => ({ newElementWith: (e: object, patch: object) => ({ ...e, ...patch }), CaptureUpdateAction: { NEVER: "NEVER" } }));
vi.mock("@/agents/terminals", () => ({ removeNode: vi.fn() }));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;


// OpenUI loads on demand; its first load (zod, the parser) is slow under the full suite's load: warmed here, not in a test.
beforeAll(async () => {
  await Promise.all([import("@/openui/plainText"), import("@/openui/kit/KitOutputView")]);
}, 60_000);
const writeText = vi.fn(() => Promise.resolve());
Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

const UI = ['root = Stack([t, next])', 't = Table([Col("Test", ["saves"]), Col("Result", ["ok"])])', 'next = Button("Fix it", @ToAssistant("Fix the failing test"))'].join("\n");

/** An output of the same program, by its own id: a Button that was sent stays sent, per output, so each test that clicks has its own. */
const addOutput = (id: string) => nodesStore.getState().create(id, { workspaceId: "w1", kind: "output", payload: { title: "Test run", source: "batman", ui: UI, updatedAt: Date.now() } });

let unmount: (() => void) | null = null;

const settle = () =>
  act(async () => {
    await vi.dynamicImportSettled();
  });

beforeEach(async () => {
  mockIPC(() => undefined);
  vi.clearAllMocks();
  nodesStore.setState({ nodes: {} });
  await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: { title: "B", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" } });
  await nodesStore.getState().create("o1", { workspaceId: "w1", kind: "output", payload: { title: "Test run", source: "batman", ui: UI, updatedAt: Date.now() } });
  terminalStatusStore.getState().set("batman", { state: "running" });
});

afterEach(() => {
  unmount?.();
  unmount = null;
});

async function render(nodeId: string) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <TooltipProvider>
        <OutputNode nodeId={nodeId} />
      </TooltipProvider>,
    ),
  );
  // OpenUI loads on demand, the first time a text is OpenUI Lang.
  await settle();
  unmount = () => {
    act(() => root.unmount());
    host.remove();
  };
  return host;
}

const button = (host: HTMLElement, label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label || b.getAttribute("aria-label") === label)!;

it("shows its title over who showed it, the same header as a terminal, and its content drawn by the library", async () => {
  const host = await render("o1");
  const node = host.querySelector<HTMLElement>("[data-output='o1']")!;
  expect(node.className).toContain("bg-dp-surface");
  const header = node.querySelector("header")!;
  expect(header.className).toContain("bg-dp-terminal-head");
  expect(header.querySelector("[data-node-title]")?.textContent).toBe("Test runFrom Batman");
  for (const label of ["Copy as text", "More", "Close"]) expect(button(host, label), label).toBeDefined();
  expect([...node.querySelectorAll("td")].map((td) => td.textContent)).toEqual(["saves", "ok"]);
  // Its body scrolls, apart from the canvas.
  expect(node.querySelector("[data-openui]")?.closest(".overflow-auto")).not.toBeNull();
});

it("types a Button's message into the agent that showed it, on a click, once: it then reads Sent", async () => {
  await addOutput("o-click");
  const host = await render("o-click");
  expect(notify).not.toHaveBeenCalled();
  const fix = button(host, "Fix it");
  await act(async () => fix.click());
  expect(notify).toHaveBeenCalledWith("batman", "The user clicked “Fix it” in your output “Test run”: Fix the failing test");
  expect(fix.textContent).toBe("Sent");
  expect(fix.disabled).toBe(true);
  await act(async () => fix.click());
  expect(notify).toHaveBeenCalledTimes(1);
});

it("sends nothing while that agent is not running, says so, and leaves the Button as it was", async () => {
  await addOutput("o-stopped");
  terminalStatusStore.getState().remove("batman");
  const host = await render("o-stopped");
  const fix = button(host, "Fix it");
  await act(async () => fix.click());
  expect(notify).not.toHaveBeenCalled();
  expect(toast.warning).toHaveBeenCalledWith("Nothing was sent", { description: "Batman is not running" });
  expect(fix.textContent).toBe("Fix it");
  expect(fix.disabled).toBe(false);
});

it("disables its Buttons once the agent that showed it is gone from the canvas", async () => {
  await addOutput("o-gone");
  nodesStore.setState((s) => ({ nodes: Object.fromEntries(Object.entries(s.nodes).filter(([id]) => id !== "batman")) }));
  const host = await render("o-gone");
  expect(host.querySelector("header")?.textContent).toContain("From an agent no longer on the canvas");
  expect(button(host, "Fix it").disabled).toBe(true);
});

it("copies its content as Markdown text, and closes like any node", async () => {
  const host = await render("o1");
  await act(async () => button(host, "Copy as text").click());
  await settle();
  expect(writeText).toHaveBeenCalledWith("| Test | Result |\n| --- | --- |\n| saves | ok |");
  await act(async () => button(host, "Close").click());
  expect(removeNode).toHaveBeenCalledWith("o1");
});

it("says so when its record is missing, instead of drawing nothing", async () => {
  vi.useFakeTimers();
  try {
    const host = await render("nope");
    await act(async () => vi.advanceTimersByTime(1000));
    expect(host.textContent).toBe("This output is gone");
  } finally {
    vi.useRealTimers();
  }
});

it("is hidden while the group it stands in is folded, as the group's terminals are", async () => {
  const frame = { id: "g", name: "Justice League", x: 0, y: 0, width: 100, height: 100, memberIds: ["batman"], group: { role: "general", pantheon: "dc", folded: true } };
  const scene = [{ id: "o1", frameId: "g", isDeleted: false }];
  canvasStore.setState({ api: { getSceneElements: () => scene } as never, frames: [frame] as never });
  try {
    const host = await render("o1");
    expect(host.querySelector("[data-output='o1']")).toBeNull();
    await act(async () => canvasStore.setState({ frames: [{ ...frame, group: { ...frame.group, folded: false } }] as never }));
    expect(host.querySelector("[data-output='o1']")).not.toBeNull();
  } finally {
    canvasStore.setState({ api: null, frames: [] });
  }
});

/** An output of the program `ui`, by its own id. (A program that calls only names both libraries have reads as an old one: these call TextContent, the kit's.) */
const addProgram = (id: string, ui: string, title = "Test run") => nodesStore.getState().create(id, { workspaceId: "w1", kind: "output", payload: { title, source: "batman", ui, updatedAt: Date.now() } });
const mark = (host: HTMLElement) => host.querySelector("header [data-verdict]");
/** The header's one line: the title, then who showed it, and no second line under them. */
const expectHeader = (host: HTMLElement, label?: string) => {
  const header = host.querySelector("header")!;
  expect(header.querySelector("[data-node-title]")?.textContent, label).toBe("Test runFrom Batman");
  expect(header.querySelector("[data-output-title]")?.textContent, label).toBe("Test run");
  expect(header.querySelector("[data-output-from]")?.textContent, label).toBe("From Batman");
  // One line: the title's button is the only tooltip line, marked as a sub-agent's task line is, so a press on it still drags the node
  // (canvas/liveControls.ts leaves `[data-task-line]` to the canvas).
  expect([...header.querySelectorAll("[data-task-line]")].map((el) => el.hasAttribute("data-node-title")), label).toEqual([true]);
};

it("marks its verdict in a header of one line, the mark of the first Callout's tone, then title and sender: the words are said once, in the body", async () => {
  const cases: [variant: string, tone: string, label: string, ink: string][] = [
    ["error", "danger", "Verdict: error", "text-dp-danger"],
    ["warning", "warning", "Verdict: warning", "text-dp-wait"],
    ["success", "success", "Verdict: success", "text-dp-ok"],
    ["info", "info", "Verdict: note", "text-dp-accent-ink"],
  ];
  for (const [variant, tone, label, ink] of cases) {
    await addProgram(`v-${variant}`, `root = Stack([Callout("${variant}", "3 tests fail", "The webhook, the receipt and the stock job."), TextContent("x")])`);
    const host = await render(`v-${variant}`);
    const found = mark(host)!;
    expect(found.getAttribute("data-verdict"), variant).toBe(tone);
    expect(found.getAttribute("aria-label"), variant).toBe(label);
    expect(found.getAttribute("class"), variant).toContain(ink);
    expectHeader(host, variant);
    // The Callout stays in the body, the only place its words are written.
    expect(host.querySelector("[data-openui] .dp-callout-title")?.textContent, variant).toBe("3 tests fail");
    expect(host.querySelector("[data-openui]")?.textContent, variant).toContain("The webhook, the receipt and the stock job.");
    unmount?.();
    unmount = null;
  }
});

it("marks the verdict of an old program too, shown translated, and of a TextCallout with no title; the body says it", async () => {
  await addProgram("v-old", 'root = Stack([Callout("danger", "Three tests fail", "Failing"), Text("x")])');
  const old = await render("v-old");
  expect(mark(old)?.getAttribute("data-verdict")).toBe("danger");
  expectHeader(old);
  expect(old.querySelector("[data-openui] .dp-callout-title")?.textContent).toBe("Failing");
  unmount?.();
  unmount = null;
  await addProgram("v-text", 'root = Stack([TextCallout("success", null, "**All** checks pass"), TextContent("x")])');
  const text = await render("v-text");
  expect(mark(text)?.getAttribute("data-verdict")).toBe("success");
  expectHeader(text);
  expect(text.querySelector("[data-openui] .dp-callout-text")?.textContent).toBe("All checks pass");
});

it("has the same one-line header with no verdict, and no mark: a neutral Callout is a note, not a state", async () => {
  const none = await render("o1");
  expect(mark(none)).toBeNull();
  expectHeader(none);
  unmount?.();
  unmount = null;
  await addProgram("v-neutral", 'root = Stack([Callout("neutral", "A note", "x"), TextContent("y")])');
  const neutral = await render("v-neutral");
  expect(mark(neutral)).toBeNull();
  expectHeader(neutral);
  expect(neutral.querySelector("[data-openui] .dp-callout-title")?.textContent).toBe("A note");
});

it("takes the mark back when the output is updated in place to one without, and marks the new verdict when it has another", async () => {
  await addProgram("v-live", 'root = Stack([Callout("error", "Failing", "x"), TextContent("y")])');
  const host = await render("v-live");
  expect(mark(host)?.getAttribute("data-verdict")).toBe("danger");
  const update = async (ui: string) => {
    nodesStore.setState((s) => {
      const record = s.nodes["v-live"];
      if (record?.kind !== "output") return s;
      return { nodes: { ...s.nodes, "v-live": { ...record, payload: { ...record.payload, ui } } } };
    });
    await settle();
    await act(async () => {});
  };
  await update('root = Stack([Callout("success", "Fixed", "x"), TextContent("y")])');
  expect(mark(host)?.getAttribute("data-verdict")).toBe("success");
  expectHeader(host);
  expect(host.querySelector("[data-openui] .dp-callout-title")?.textContent).toBe("Fixed");
  await update('root = Stack([TextContent("no verdict now")])');
  expect(mark(host)).toBeNull();
  expectHeader(host);
});

it("opens in a tab of its own, beside its canvas's, and draws no dialog", async () => {
  workspacesStore.setState({ projectId: "p1", status: "ready", activeId: "w1", workspaces: [{ id: "w1", projectId: "p1", name: "Main", position: 0, pantheon: null, kind: "canvas", folder: null }] });
  const host = await render("o1");
  await act(async () => button(host, "Open in a tab").click());
  const { workspaces, activeId } = workspacesStore.getState();
  expect(workspaces.map((w) => [w.name, w.kind])).toEqual([["Main", "canvas"], ["Test run", "output"]]);
  expect(workspaces.find((w) => w.id === activeId)?.output).toEqual({ nodeId: "o1", canvasId: "w1" });
  expect(document.querySelector("[role='dialog']")).toBeNull();
});

describe("its height follows its content", () => {
  const observers: (() => void)[] = [];
  const updateScene = vi.fn();
  let height = 520;

  beforeEach(() => {
    observers.length = 0;
    updateScene.mockReset();
    height = 520;
    updateScene.mockImplementation((update: { elements: { height: number }[] }) => void (height = update.elements[0].height));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private callback: () => void) {
          observers.push(() => this.callback());
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 300 });
    canvasStore.setState({ api: { getSceneElements: () => [{ id: "v-fit", height, isDeleted: false }], getSceneElementsIncludingDeleted: () => [{ id: "v-fit", height, isDeleted: false }], getAppState: () => ({ activeEmbeddable: null }), updateScene } as never });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
    canvasStore.setState({ api: null });
  });

  const fire = () => act(async () => void observers.forEach((observe) => observe()));
  const wait = (ms: number) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));
  const add = (autoHeight?: number) =>
    nodesStore.getState().create("v-fit", { workspaceId: "w1", kind: "output", payload: { title: "Test run", source: "batman", ui: 'root = Stack([TextContent("Run"), Callout("success", "Fine", "x")])', updatedAt: Date.now(), ...(autoHeight === undefined ? {} : { autoHeight }) } });

  it("fits the node to the output once the kit has drawn it, and not before", async () => {
    await add(520);
    const host = await render("v-fit");
    await fire();
    await wait(200);
    expect(updateScene).toHaveBeenCalled();
    expect(height).toBe(36 + 2 + 32 + 300);
    expect((nodesStore.getState().nodes["v-fit"].payload as { autoHeight?: number }).autoHeight).toBe(height);
    expect(host.querySelector("[data-output=v-fit]")).not.toBeNull();
  });

  it("leaves an output from before, with no height of the app's, and a node a person sized, as they are", async () => {
    await add();
    await render("v-fit");
    await fire();
    await wait(200);
    expect(updateScene).not.toHaveBeenCalled();
    unmount?.();
    unmount = null;
    nodesStore.getState().update("v-fit", { autoHeight: 400 });
    await render("v-fit");
    await fire();
    await wait(200);
    expect(updateScene).not.toHaveBeenCalled();
  });
});

// F-56: an output an agent made comes in once, as a go-ahead's nodes do; one on the canvas already plays nothing.
describe("its entrance", () => {
  afterEach(() => forgetEntrances());

  it("plays once for an output an agent just made, and not for one that was already there", async () => {
    const host = await render("o1");
    expect(host.querySelector("[data-output='o1']")!.className).not.toContain("dp-enter");
    await act(async () => signalEntrance("o1"));
    const node = host.querySelector<HTMLElement>("[data-output='o1']")!;
    expect(node.className).toContain("dp-enter");
    expect(node.style.animationDelay).toBe("0ms");
  });
});

describe("its zoom, apart from the canvas's", () => {
  const zoomOf = (id = "o1") => (nodesStore.getState().nodes[id].payload as { zoom?: number }).zoom;
  const percent = (host: HTMLElement) => host.querySelector("[data-output-zoom-reset]")!.textContent;
  const press = (host: HTMLElement, label: string) => act(async () => button(host, label).click());
  const select = (ids: string[], active: string | null = null) => act(() => void canvasStore.setState((s) => ({ view: { ...s.view, selectedIds: ids }, activeNode: active })));
  /** A Ctrl+wheel (or what is given) dispatched on `target`; the state of the event after the handlers are done with it. */
  const wheel = (target: Element, init: { ctrlKey?: boolean; metaKey?: boolean; deltaY?: number; clientX?: number; clientY?: number } = {}) => {
    const { ctrlKey = true, metaKey = false, deltaY = -100, clientX = 0, clientY = 0 } = init;
    const event = new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true });
    // happy-dom's WheelEvent keeps neither the modifier keys nor the coordinates it is given: they are set on the event, as a browser's carries them.
    Object.defineProperties(event, { ctrlKey: { value: ctrlKey }, metaKey: { value: metaKey }, clientX: { value: clientX }, clientY: { value: clientY } });
    act(() => void target.dispatchEvent(event));
    return event;
  };
  const bodyOf = (host: HTMLElement) => host.querySelector<HTMLElement>("[data-output-body]")!;
  afterEach(() => select([]));

  it("draws the content in a box of its own at the zoom, under the element the node's height follows, which is never zoomed", async () => {
    const host = await render("o1");
    const box = host.querySelector<HTMLElement>("[data-output-zoom]")!;
    expect(box.getAttribute("data-output-zoom")).toBe("1");
    expect(box.getAttribute("style")).toBeNull();
    expect(box.querySelector("[data-openui]")).not.toBeNull();
    // body > inner (measured by useFitHeight) > zoomed box: the measured element is the unzoomed parent.
    const inner = box.parentElement!;
    expect(inner.getAttribute("style")).toBeNull();
    expect(inner.parentElement).toBe(bodyOf(host));
    await act(async () => nodesStore.getState().update("o1", { zoom: 1.5 }));
    expect(box.getAttribute("data-output-zoom")).toBe("1.5");
    expect(box.getAttribute("style")).toContain("zoom: 1.5");
    expect(inner.getAttribute("style")).toBeNull();
    // The header is not inside it: its own sizing is the canvas's (chromeZoom), not the content's.
    expect(box.contains(host.querySelector("header"))).toBe(false);
  });

  it("shows − 100% + in its header, steps a tenth with each press, and gives 100% back on a press of the percentage", async () => {
    const host = await render("o1");
    expect(percent(host)).toBe("100%");
    expect(zoomOf()).toBeUndefined();
    await press(host, "Zoom in");
    expect(zoomOf()).toBe(1.1);
    expect(percent(host)).toBe("110%");
    await press(host, "Zoom in");
    expect(percent(host)).toBe("120%");
    await press(host, "Zoom out");
    await press(host, "Zoom out");
    await press(host, "Zoom out");
    expect(zoomOf()).toBe(0.9);
    expect(percent(host)).toBe("90%");
    expect(button(host, "Zoom 90% – back to 100%")).toBeDefined();
    await act(async () => host.querySelector<HTMLButtonElement>("[data-output-zoom-reset]")!.click());
    // 100 % is kept as nothing.
    expect(zoomOf()).toBeUndefined();
    expect(percent(host)).toBe("100%");
    expect(button(host, "Zoom 100%")).toBeDefined();
  });

  it("stops at half size and double, and a button at its limit says so without being disabled (a disabled one drags the node)", async () => {
    await addOutput("o-lim");
    nodesStore.getState().update("o-lim", { zoom: 2 });
    const host = await render("o-lim");
    const plus = button(host, "Zoom in");
    expect(plus.getAttribute("aria-disabled")).toBe("true");
    expect(plus.disabled).toBe(false);
    await act(async () => plus.click());
    expect(zoomOf("o-lim")).toBe(2);
    expect(button(host, "Zoom out").hasAttribute("aria-disabled")).toBe(false);
    for (let i = 0; i < 20; i++) await act(async () => button(host, "Zoom out").click());
    expect(zoomOf("o-lim")).toBe(0.5);
    expect(percent(host)).toBe("50%");
    expect(button(host, "Zoom out").getAttribute("aria-disabled")).toBe("true");
    expect([...host.querySelectorAll("header button")].some((b) => (b as HTMLButtonElement).disabled)).toBe(false);
  });

  it("keeps the title a place to drag the node by: only the title is marked as a task line, the zoom's buttons are controls", async () => {
    const host = await render("o1");
    const header = host.querySelector("header")!;
    expect([...header.querySelectorAll("[data-task-line]")].map((el) => el.hasAttribute("data-node-title"))).toEqual([true]);
    expect(header.querySelector("[data-output-zoom-control]")!.querySelectorAll("button")).toHaveLength(3);
    expect(header.querySelector("[data-output-zoom-control] [data-task-line]")).toBeNull();
    // From a header 28rem wide, as a terminal's chips: a narrower node keeps the room for its title.
    expect(header.querySelector("[data-output-zoom-control]")!.className).toContain("hidden @md/head:flex");
  });

  it("is saved with the output, and an agent's update of its title and content leaves it", async () => {
    const host = await render("o1");
    await press(host, "Zoom in");
    const stored = JSON.parse(JSON.stringify(nodesStore.getState().nodes.o1.payload));
    expect(stored.zoom).toBe(1.1);
    await act(async () => nodesStore.getState().update("o1", { title: "Test run 2", ui: 'root = Stack([TextContent("next")])', updatedAt: 99 }));
    expect(zoomOf()).toBe(1.1);
    expect(percent(host)).toBe("110%");
  });

  it("has its zoom in the ⋯ menu too, for a node too narrow for the header's control: rows that keep the menu open", async () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () =>
        root.render(
          <TooltipProvider>
            <DropdownMenu open modal={false}>
              <DropdownMenuTrigger>menu</DropdownMenuTrigger>
              <DropdownMenuContent>
                <OutputMenuRows nodeId="o1" ui="x" source={false} onSource={() => {}} />
              </DropdownMenuContent>
            </DropdownMenu>
          </TooltipProvider>,
        ),
      );
      const row = (kind: string) => document.querySelector<HTMLElement>(`[data-output-zoom-row=${kind}]`)!;
      const disabled = (kind: string) => row(kind).getAttribute("aria-disabled") === "true";
      expect([...document.querySelectorAll("[data-output-zoom-row]")].map((r) => r.textContent)).toEqual(["Zoom in", "Zoom out", "Back to 100%"]);
      // At 100 % there is nothing to give back.
      expect(disabled("reset")).toBe(true);
      await act(async () => row("in").click());
      await act(async () => row("in").click());
      expect(zoomOf()).toBe(1.2);
      // The menu is still open for the next press, and reads the zoom it has now.
      expect(row("reset")).not.toBeNull();
      expect(disabled("reset")).toBe(false);
      await act(async () => row("out").click());
      expect(zoomOf()).toBe(1.1);
      await act(async () => row("reset").click());
      expect(zoomOf()).toBeUndefined();
      expect(disabled("reset")).toBe(true);
      nodesStore.getState().update("o1", { zoom: 2 });
      await act(async () => {});
      expect(disabled("in")).toBe(true);
      expect(disabled("out")).toBe(false);
    } finally {
      act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  describe("Ctrl+wheel over its body", () => {
    it("zooms its content, not the canvas, while it is the one selected: the event is taken, at a limit too", async () => {
      const host = await render("o1");
      select(["o1"]);
      const up = wheel(bodyOf(host), { deltaY: -100 });
      expect(up.defaultPrevented).toBe(true);
      expect(zoomOf()).toBe(1.1);
      const down = wheel(bodyOf(host), { deltaY: 100 });
      expect(down.defaultPrevented).toBe(true);
      // 110 % down a notch is 100 %, which the payload keeps as nothing.
      expect(zoomOf() ?? 1).toBe(1);
      // Cmd on a Mac.
      const meta = wheel(bodyOf(host), { ctrlKey: false, metaKey: true, deltaY: -100 });
      expect(meta.defaultPrevented).toBe(true);
      expect(zoomOf()).toBeGreaterThan(1);
      nodesStore.getState().update("o1", { zoom: 2 });
      const atMax = wheel(bodyOf(host), { deltaY: -100 });
      expect(atMax.defaultPrevented).toBe(true);
      expect(zoomOf()).toBe(2);
    });

    it("never reaches the canvas: Excalidraw's listeners do not hear it", async () => {
      const host = await render("o1");
      select(["o1"]);
      const heard = vi.fn();
      document.addEventListener("wheel", heard);
      try {
        wheel(bodyOf(host));
        expect(heard).not.toHaveBeenCalled();
      } finally {
        document.removeEventListener("wheel", heard);
      }
    });

    it("zooms the content of the active node too: a press on a header button leaves it active and not selected", async () => {
      const host = await render("o1");
      select([], "o1");
      expect(wheel(bodyOf(host)).defaultPrevented).toBe(true);
      expect(zoomOf()).toBe(1.1);
    });

    it("is the canvas's when the output is not the one selected: another node, or several, or none", async () => {
      const host = await render("o1");
      const heard = vi.fn();
      document.addEventListener("wheel", heard);
      try {
        for (const ids of [[], ["batman"], ["o1", "batman"]]) {
          select(ids);
          const event = wheel(bodyOf(host));
          expect(event.defaultPrevented, ids.join()).toBe(false);
          expect(zoomOf(), ids.join()).toBeUndefined();
        }
        expect(heard).toHaveBeenCalledTimes(3);
      } finally {
        document.removeEventListener("wheel", heard);
      }
    });

    it("scrolls the output on a plain wheel, apart from the canvas, as before", async () => {
      const host = await render("o1");
      select(["o1"]);
      const heard = vi.fn();
      document.addEventListener("wheel", heard);
      try {
        wheel(bodyOf(host), { ctrlKey: false });
        expect(heard).not.toHaveBeenCalled();
        expect(zoomOf()).toBeUndefined();
      } finally {
        document.removeEventListener("wheel", heard);
      }
    });

    it("steps by the delta: a pinch's tiny events add up to what the fingers moved, not a tenth each", async () => {
      const host = await render("o1");
      select(["o1"]);
      for (let i = 0; i < 4; i++) wheel(bodyOf(host), { deltaY: -0.5 });
      // Four events of half a pixel: 2 px of delta, about 2 %.
      expect(zoomOf()).toBe(1.02);
      for (let i = 0; i < 30; i++) wheel(bodyOf(host), { deltaY: -0.5 });
      expect(zoomOf()).toBeGreaterThan(1.1);
      expect(zoomOf()).toBeLessThan(1.2);
      // Never more than a notch for one event, however large.
      const before = zoomOf()!;
      wheel(bodyOf(host), { deltaY: -9000 });
      expect(zoomOf()!).toBeLessThanOrEqual(before + 0.1 + 1e-9);
    });

    it("is heard by where the pointer is when the output is selected but not the active node (the node takes no pointer then), and not over a menu above the canvas", async () => {
      const host = await render("o1");
      host.classList.add("excalidraw");
      const canvas = document.createElement("canvas");
      host.append(canvas);
      const menu = document.createElement("div");
      document.body.append(menu);
      bodyOf(host).getBoundingClientRect = () => ({ left: 100, top: 100, right: 400, bottom: 300, width: 300, height: 200, x: 100, y: 100, toJSON: () => ({}) });
      select(["o1"]);
      try {
        expect(wheel(canvas, { clientX: 500, clientY: 200 }).defaultPrevented).toBe(false);
        expect(wheel(menu, { clientX: 200, clientY: 200 }).defaultPrevented).toBe(false);
        expect(zoomOf()).toBeUndefined();
        expect(wheel(canvas, { clientX: 200, clientY: 200 }).defaultPrevented).toBe(true);
        expect(zoomOf()).toBe(1.1);
      } finally {
        menu.remove();
      }
    });
  });
});
