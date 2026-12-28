// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@excalidraw/excalidraw", () => ({}));
const screens = vi.hoisted(() => {
  const listeners = new Map<string, Set<() => void>>();
  const selected = new Map<string, string>();
  return {
    listeners,
    selected,
    hosts: new Map<string, HTMLElement>(),
    mount: vi.fn(),
    focus: vi.fn(),
    select(id: string, text: string) {
      selected.set(id, text);
      listeners.get(id)?.forEach((listener) => listener());
    },
  };
});
// One screen for each terminal, as the real registry keeps: mounted somewhere else, it leaves where it was.
vi.mock("@/nodes/terminal/registry", () => ({
  mountTerminal: (id: string, host: HTMLElement, _payload: unknown, zoom: number) => {
    screens.mount(id, zoom);
    screens.hosts.set(id, host);
  },
  unmountTerminal: vi.fn(),
  layoutTerminal: vi.fn(),
  canvasMoved: vi.fn(),
  focusTerminal: screens.focus,
  terminalSelection: (id: string) => screens.selected.get(id) ?? "",
  xtermOf: (id: string) => ({
    hasSelection: () => Boolean(screens.selected.get(id)),
    clearSelection: () => screens.select(id, ""),
    onSelectionChange: (listener: () => void) => {
      const all = screens.listeners.get(id) ?? new Set();
      screens.listeners.set(id, all.add(listener));
      return { dispose: () => all.delete(listener) };
    },
  }),
}));
vi.mock("@/nodes/terminal/ResumeCard", () => ({ ResumeCard: () => null }));
const sent = vi.hoisted(() => ({ files: [] as { nodeId: string; file: File }[] }));
vi.mock("@/engine/chatFiles", () => ({ attachFile: (nodeId: string, file: File) => void sent.files.push({ nodeId, file }) }));
const made = vi.hoisted(() => ({ add: vi.fn() }));
vi.mock("@/agents/terminals", () => ({ addTerminal: made.add, placeTerminal: vi.fn() }));
vi.mock("@/agents/naming", () => ({ nameForNewAgent: () => Promise.resolve("Gale") }));

import { TooltipProvider } from "@/components/ui/tooltip";
import { dockedStore } from "@/nodes/terminal/dockedTerminal";
import { useTerminalHost } from "@/nodes/terminal/useTerminalHost";
import type { TerminalPayload } from "@/nodes/types";
import { splitStore } from "@/lib/split";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { ChatDock, DockButton } from "./ChatDock";
import { dockStore, terminalsIn, useDock } from "./dock";
import { useIsDocked } from "@/nodes/terminal/dockedTerminal";
import { useRef } from "react";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;

const FOLDER = "C:/example-project.worktrees/fix-total";
const node = (name: string, extra: Partial<TerminalPayload> = {}, workspaceId = "w1"): NodeRecord => ({ workspaceId, kind: "terminal", payload: { agent: "shell", name, title: "", cwd: FOLDER, shell: "default", command: "", ...extra } as TerminalPayload });
const quill = node("Quill", { agent: "claude", engine: { threadId: "t1", model: "m", launched: true } } as Partial<TerminalPayload>);

let root: Root;
let host: HTMLDivElement;

/** The node of a terminal on the canvas, under the chat view: only what holds its screen. */
function CanvasNode({ id }: { id: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useTerminalHost(id, ref, !useIsDocked(id));
  return <div ref={ref} data-canvas-host={id} />;
}

function Chat() {
  const open = useDock((s) => s.open);
  return (
    <TooltipProvider>
      <CanvasNode id="storm" />
      <div data-chat-view="">
        <textarea data-chat-field="" />
        <DockButton chatId="quill" folder={FOLDER} />
        {open && <ChatDock chatId="quill" name="Quill" folder={FOLDER} />}
      </div>
    </TooltipProvider>
  );
}

const draw = async (nodes: Record<string, NodeRecord>) => {
  nodesStore.setState({ nodes });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Chat />));
};
const press = (selector: string) => act(async () => host.querySelector<HTMLElement>(selector)!.click());
const tabs = () => [...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent);
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 5))));
const isOnCanvas = (id: string) => screens.hosts.get(id)?.dataset.canvasHost === id;

beforeEach(() => {
  vi.clearAllMocks();
  screens.hosts.clear();
  screens.selected.clear();
  screens.listeners.clear();
  sent.files = [];
  dockStore.setState({ open: false, nodeId: null, asked: false, making: false });
  dockedStore.setState({ nodeId: null });
  workspacesStore.setState({ workspaces: [{ id: "w1", projectId: "p1", name: "One", kind: "canvas" }, { id: "w2", projectId: "p1", name: "Two", kind: "canvas" }] as never, activeId: "w1", projectId: "p1", status: "ready", held: {} });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
});

it("lists the plain terminals of the chat's folder, on any canvas of the project, however the path is written", () => {
  const nodes = {
    quill,
    storm: node("Storm"),
    other: node("Other", { cwd: "C:/example-project" }),
    gale: node("Gale", { cwd: "c:\\example-project.worktrees\\fix-total\\" }, "w2"),
    agent: node("Wren", { agent: "claude" }),
    typed: node("Typed", { agent: "claude", fromShell: true }),
    install: node("Install", { oneShot: true }),
    shut: node("Shut"),
    away: node("Away", {}, "another-project"),
  };
  const list = terminalsIn(FOLDER, { nodes, isClosed: (id) => id === "shut", workspaces: [{ id: "w1" }, { id: "w2" }] });
  expect(list.map(({ nodeId }) => nodeId)).toEqual(["storm", "gale", "typed"]);
});

it("shows a terminal's one screen under the chat, unscaled, and gives it back to its node when it hides", async () => {
  await draw({ quill, storm: node("Storm") });
  expect(isOnCanvas("storm")).toBe(true);
  await press("[data-dock-button]");
  expect(tabs()).toEqual(["Storm"]);
  expect(screens.hosts.get("storm")!.dataset.dockHost).toBe("storm");
  expect(screens.mount).toHaveBeenLastCalledWith("storm", 1);
  expect(screens.focus).toHaveBeenCalledWith("storm");
  await press("[data-dock-button]");
  expect(isOnCanvas("storm")).toBe(true);
  expect(dockedStore.getState().nodeId).toBeNull();
});

it("gives the screen back when another terminal is shown in its place, and when the chat view goes", async () => {
  await draw({ quill, storm: node("Storm"), gale: node("Gale") });
  await press("[data-dock-button]");
  await act(async () => dockStore.setState({ nodeId: "gale" }));
  expect(isOnCanvas("storm")).toBe(true);
  expect(dockedStore.getState().nodeId).toBe("gale");
  await act(async () => dockStore.setState({ nodeId: "storm" }));
  expect(isOnCanvas("storm")).toBe(false);
  await act(async () => root.render(<CanvasNode id="storm" />));
  expect(isOnCanvas("storm")).toBe(true);
});

it("makes a first terminal in the chat's folder when it has none, and only then", async () => {
  made.add.mockImplementation(async (workspaceId: string, payload: TerminalPayload) => {
    nodesStore.setState((s) => ({ nodes: { ...s.nodes, gale: { workspaceId, kind: "terminal", payload } } }));
    return "gale";
  });
  await draw({ quill });
  await press("[data-dock-button]");
  await settle();
  expect(made.add).toHaveBeenCalledOnce();
  expect(made.add.mock.calls[0][1]).toMatchObject({ agent: "shell", cwd: FOLDER });
  expect(made.add.mock.calls[0][1].engine).toBeUndefined();
  expect(tabs()).toEqual(["Gale"]);
  await press("[data-dock-button]");
  await press("[data-dock-button]");
  await settle();
  expect(made.add).toHaveBeenCalledOnce();
});

it("shows a first terminal once it is made, not while its row is being written", async () => {
  let written = () => {};
  made.add.mockImplementation(async (workspaceId: string, payload: TerminalPayload) => {
    nodesStore.setState((s) => ({ nodes: { ...s.nodes, gale: { workspaceId, kind: "terminal", payload } } }));
    await new Promise<void>((resolve) => (written = resolve));
    return "gale";
  });
  await draw({ quill });
  await press("[data-dock-button]");
  await settle();
  // Neither its screen, which would offer to start it again, nor the word that there is none.
  expect(screens.mount).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain("No terminal in this folder yet");
  await act(async () => written());
  await settle();
  expect(screens.mount).toHaveBeenCalledExactlyOnceWith("gale", 1);
  expect(screens.focus).toHaveBeenLastCalledWith("gale");
  expect(host.querySelector('[role="tab"][aria-selected="true"]')!.textContent).toBe("Gale");
});

it("says there is none, with the way to try again, when the first one could not be made", async () => {
  made.add.mockRejectedValue(new Error("disk full"));
  await draw({ quill });
  await press("[data-dock-button]");
  await settle();
  expect(host.textContent).toContain("No terminal in this folder yet");
});

it("lists the terminals of the chat's own project, when the window shows another", async () => {
  workspacesStore.setState({
    projectId: "p2",
    workspaces: [{ id: "w9", projectId: "p2", name: "Nine", kind: "canvas" }] as never,
    activeId: "w9",
    held: { p1: { workspaces: [{ id: "w1", projectId: "p1", name: "One", kind: "canvas" }] as never, closed: [], lastCanvasId: "w1" } },
  });
  await draw({ quill, storm: node("Storm"), away: node("Away", {}, "w9") });
  await press("[data-dock-button]");
  await settle();
  expect(tabs()).toEqual(["Storm"]);
  expect(made.add).not.toHaveBeenCalled();
});

it("offers the selected text for this chat's message, whole, and only while there is some", async () => {
  await draw({ quill, storm: node("Storm") });
  await press("[data-dock-button]");
  await settle();
  expect(host.querySelector("[data-add-selection]")).toBeNull();
  await act(async () => screens.select("storm", "AssertionError: expected 30.01\r\n  to be 30"));
  expect(host.querySelector("[data-add-selection]")!.textContent).toBe("Add to Quill's message");
  await press("[data-add-selection]");
  expect(sent.files.map(({ nodeId }) => nodeId)).toEqual(["quill"]);
  expect(await sent.files[0].file.text()).toBe("AssertionError: expected 30.01\n  to be 30");
  expect(host.querySelector("[data-add-selection]")).toBeNull();
  expect(document.activeElement).toBe(host.querySelector("[data-chat-field]"));
});

it("leaves the keyboard on the tabs while the arrows move over them", async () => {
  await draw({ quill, storm: node("Storm"), gale: node("Gale") });
  await press("[data-dock-button]");
  screens.focus.mockClear();
  await act(async () => dockStore.setState({ nodeId: "gale" }));
  expect(screens.focus).not.toHaveBeenCalled();
});

it("has a top edge to drag, and is as tall as the person made it, for the next chat and the next start", async () => {
  localStorage.clear();
  splitStore.setState({ sizes: {}, dragging: null });
  await draw({ quill, storm: node("Storm") });
  await press("[data-dock-button]");
  const dock = host.querySelector<HTMLElement>("[data-chat-dock]")!;
  const edge = dock.querySelector<HTMLElement>("[role=separator]")!;
  // Its own height until it is given one; the edge is a horizontal separator, 8 px to grab, with the row pointer.
  expect(dock.style.height).toBe("");
  expect(dock.className).toContain("h-[40%]");
  expect(edge.getAttribute("aria-orientation")).toBe("horizontal");
  expect(edge.getAttribute("aria-label")).toBe("Resize the terminals");
  expect(edge.className).toContain("cursor-row-resize");
  // Up makes it taller (the arrow toward its top edge).
  dock.getBoundingClientRect = () => ({ height: 300, width: 800 }) as DOMRect;
  Object.defineProperty(dock.parentElement!, "clientHeight", { value: 900, configurable: true });
  await act(async () => void edge.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true })));
  expect(dock.style.height).toBe("316px");
  expect(dock.className).not.toContain("h-[40%]");
  // The chat above keeps room: never taller than the room less what the chat keeps.
  await act(async () => void edge.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true })));
  expect(dock.style.height).toBe("660px");
  await act(async () => void edge.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true })));
  expect(dock.style.height).toBe("160px");
  // Shown again (another chat, a restart: the size is in the store and the storage), it is the same height.
  await press("[data-dock-button]");
  await press("[data-dock-button]");
  expect(host.querySelector<HTMLElement>("[data-chat-dock]")!.style.height).toBe("160px");
  expect(JSON.parse(localStorage.getItem("dp.split")!)).toEqual({ "chat-dock": 160 });
  splitStore.setState({ sizes: {}, dragging: null });
});
