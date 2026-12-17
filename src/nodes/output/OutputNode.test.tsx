// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { mockIPC } from "@tauri-apps/api/mocks";
import { removeNode } from "@/agents/terminals";
import { TooltipProvider } from "@/components/ui/tooltip";
import { notify } from "@/mission/events";
import { canvasStore } from "@/canvas/canvasStore";
import { forgetEntrances, signalEntrance } from "@/canvas/entranceSignal";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { OutputNode } from "./OutputNode";

vi.mock("@excalidraw/excalidraw", () => ({ newElementWith: (e: object, patch: object) => ({ ...e, ...patch }), CaptureUpdateAction: { NEVER: "NEVER" } }));
vi.mock("@/agents/terminals", () => ({ removeNode: vi.fn() }));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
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
  expect(toast).toHaveBeenCalledWith("Batman is not running: nothing was sent");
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

it("enlarges: the same output in a dialog, with its title, drawn again, its Buttons the same Buttons; Escape closes it", async () => {
  await addProgram("v-big", 'root = Stack([TextContent("Run"), Callout("error", "Failing", "x"), Button("Fix it", @ToAssistant("Fix the failing test"))])');
  const host = await render("v-big");
  expect(document.querySelector("[data-slot='dialog-content']")).toBeNull();
  await act(async () => button(host, "Enlarge").click());
  await settle();
  const big = document.querySelector<HTMLElement>("[data-slot='dialog-content']")!;
  expect(big.className).toContain("sm:max-w-[960px]");
  expect(big.querySelector("[data-slot='dialog-title']")?.textContent).toBe("Test run");
  // It holds the keyboard itself, not the output's first control.
  expect(document.activeElement).toBe(big);
  expect(big.textContent).toContain("Failing");
  const fix = [...big.querySelectorAll("button")].find((b) => b.textContent === "Fix it")!;
  await act(async () => fix.click());
  expect(notify).toHaveBeenCalledWith("batman", "The user clicked “Fix it” in your output “Test run”: Fix the failing test");
  // One output, one Sent: the node's own Button reads it too.
  const sentIn = (where: ParentNode) => [...where.querySelectorAll("button")].filter((b) => b.textContent === "Sent");
  expect(sentIn(host)).toHaveLength(1);
  expect(sentIn(big)).toHaveLength(1);
  expect([...host.querySelectorAll("button")].some((b) => b.textContent === "Fix it")).toBe(false);
  await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(document.querySelector("[data-slot='dialog-content']")).toBeNull();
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
