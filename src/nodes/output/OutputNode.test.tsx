// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { mockIPC } from "@tauri-apps/api/mocks";
import { removeNode } from "@/agents/terminals";
import { TooltipProvider } from "@/components/ui/tooltip";
import { notify } from "@/mission/events";
import { canvasStore } from "@/canvas/canvasStore";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { OutputNode } from "./OutputNode";

vi.mock("@excalidraw/excalidraw", () => ({}));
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
