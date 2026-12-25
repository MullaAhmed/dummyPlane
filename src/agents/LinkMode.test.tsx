// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { mockIPC } from "@tauri-apps/api/mocks";
import { canvasStore, EMPTY_VIEW } from "@/canvas/canvasStore";
import { createNodeElement } from "@/canvas/nodeElement";
import { nodesStore } from "@/store/nodes";
import { uiStore } from "@/store/ui";
import { agentActivityStore } from "@/store/agentActivity";
import { projectsStore } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspaceProjectsStore } from "@/store/workspaceProjects";
import { workspacesStore } from "@/store/workspaces";
import { elsewhereLinksStore } from "./elsewhere/links";
import { linkAgents } from "./agentLinks";
import { linkAgentToBoard } from "./boardLinks";
import { linkAgentToItem } from "./itemLinks";
import { LinkMode } from "./LinkMode";
import { withBoardLink } from "./wires";
import { linkFleet } from "@/fleet/fleets";
import { toast } from "sonner";
import { toastError } from "@/lib/errorToast";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { info: vi.fn() }) }));
vi.mock("@/lib/errorToast", () => ({ toastError: vi.fn() }));
vi.mock("@/fleet/fleets", () => ({ linkFleet: vi.fn() }));
vi.mock("./agentLinks", async (importOriginal) => ({ ...(await importOriginal<typeof import("./agentLinks")>()), linkAgents: vi.fn() }));
vi.mock("./boardLinks", async (importOriginal) => ({ ...(await importOriginal<typeof import("./boardLinks")>()), linkAgentToBoard: vi.fn() }));
vi.mock("./itemLinks", () => ({ linkAgentToItem: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const toggle = vi.fn();

beforeEach(async () => {
  document.body.innerHTML = '<button data-link-toggle="chef" id="finish">Terminer</button>';
  document.getElementById("finish")!.addEventListener("click", toggle);
  toggle.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  uiStore.setState({ linking: "chef" });
  await act(async () => root.render(<LinkMode />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  uiStore.setState({ linking: null });
  document.body.replaceChildren();
});

it("passes a click on Finish through the layer that covers it", async () => {
  Object.defineProperty(document, "elementsFromPoint", { value: () => [document.getElementById("finish")], configurable: true });
  const layer = host.ownerDocument.querySelector<HTMLElement>(".cursor-crosshair")!;
  await act(async () => layer.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 5, clientY: 5 })));
  expect(toggle).toHaveBeenCalledTimes(1);
  // The mode is left to the button, not ended twice by the layer's own click-in-the-void rule.
  expect(uiStore.getState().linking).toBe("chef");
});

it("runs the other way from an agent's foot: a click on a fleet wires the agent to it, then the mode ends", async () => {
  mockIPC(() => undefined);
  Object.defineProperty(document, "elementsFromPoint", { value: () => [], configurable: true });
  const atlas = { ...createNodeElement("fleet", { x: 400, y: 400 }), id: "atlas" } as unknown as ExcalidrawElement;
  const batman = { ...createNodeElement("terminal", { x: 1600, y: 400 }), id: "batman" } as unknown as ExcalidrawElement;
  await nodesStore.getState().create("batman", {
    workspaceId: "w1",
    kind: "terminal",
    payload: { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" },
  });
  await act(async () => {
    canvasStore.setState({ api: { getSceneElements: () => [atlas, batman] } as never, view: EMPTY_VIEW, frames: [], links: { atlas: { nodeIds: [], groupIds: [] } } });
    uiStore.setState({ linking: "batman" });
  });
  expect(document.body.textContent).toContain("Click one, or pick below");
  const layer = host.ownerDocument.querySelector<HTMLElement>(".cursor-crosshair")!;
  // A click on the agent itself designates nothing from its end: it ends the mode without a wire.
  await act(async () => layer.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: batman.x + 10, clientY: batman.y + 10 })));
  expect(linkFleet).not.toHaveBeenCalled();
  expect(uiStore.getState().linking).toBeNull();
  await act(async () => uiStore.setState({ linking: "batman" }));
  const layerAgain = host.ownerDocument.querySelector<HTMLElement>(".cursor-crosshair")!;
  await act(async () => layerAgain.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: atlas.x + 10, clientY: atlas.y + 10 })));
  expect(linkFleet).toHaveBeenCalledWith("atlas", "batman");
  expect(linkAgents).not.toHaveBeenCalled();
  expect(uiStore.getState().linking).toBeNull();
  await act(async () => canvasStore.setState({ api: null, links: {} }));
});

it("links two agents from an agent's foot with no fleet on the canvas, and never to a plain shell", async () => {
  mockIPC(() => undefined);
  vi.mocked(linkFleet).mockClear();
  vi.mocked(linkAgents).mockClear();
  Object.defineProperty(document, "elementsFromPoint", { value: () => [], configurable: true });
  const batman = { ...createNodeElement("terminal", { x: 400, y: 400 }), id: "batman" } as unknown as ExcalidrawElement;
  const cyborg = { ...createNodeElement("terminal", { x: 1600, y: 400 }), id: "cyborg" } as unknown as ExcalidrawElement;
  const sh = { ...createNodeElement("terminal", { x: 400, y: 1600 }), id: "sh" } as unknown as ExcalidrawElement;
  const terminal = (id: string, agent: "claude" | "shell") =>
    nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { title: id, name: id, agent, cwd: "C:/code", shell: "default", command: "" } });
  await terminal("batman", "claude");
  await terminal("cyborg", "claude");
  await terminal("sh", "shell");
  await act(async () => {
    canvasStore.setState({ api: { getSceneElements: () => [batman, cyborg, sh] } as never, view: EMPTY_VIEW, frames: [], links: {} });
    uiStore.setState({ linking: "batman" });
  });
  const click = async (at: ExcalidrawElement) => {
    const layer = host.ownerDocument.querySelector<HTMLElement>(".cursor-crosshair")!;
    await act(async () => layer.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: at.x + 10, clientY: at.y + 10 })));
  };
  // A shell would run the linked agent's messages as commands: it designates nothing, the mode ends.
  await click(sh);
  expect(linkAgents).not.toHaveBeenCalled();
  expect(uiStore.getState().linking).toBeNull();
  await act(async () => uiStore.setState({ linking: "batman" }));
  await click(cyborg);
  expect(linkAgents).toHaveBeenCalledWith("batman", "cyborg");
  expect(linkFleet).not.toHaveBeenCalled();
  expect(uiStore.getState().linking).toBeNull();
  await act(async () => canvasStore.setState({ api: null, links: {} }));
});

it("says why two agents it linked were not made a group, and stays quiet when they were", async () => {
  mockIPC(() => undefined);
  vi.mocked(toast.info).mockClear();
  Object.defineProperty(document, "elementsFromPoint", { value: () => [], configurable: true });
  const batman = { ...createNodeElement("terminal", { x: 400, y: 400 }), id: "batman" } as unknown as ExcalidrawElement;
  const cyborg = { ...createNodeElement("terminal", { x: 1600, y: 400 }), id: "cyborg" } as unknown as ExcalidrawElement;
  for (const [id, name] of [
    ["batman", "Batman"],
    ["cyborg", "Cyborg"],
  ]) {
    await nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { title: id, name, agent: "claude", cwd: "C:/code", shell: "default", command: "" } });
  }
  const linkFrom = async (outcome: ReturnType<typeof linkAgents>) => {
    vi.mocked(linkAgents).mockReturnValueOnce(outcome);
    await act(async () => {
      canvasStore.setState({ api: { getSceneElements: () => [batman, cyborg] } as never, view: EMPTY_VIEW, frames: [], links: {} });
      uiStore.setState({ linking: "batman" });
    });
    const layer = host.ownerDocument.querySelector<HTMLElement>(".cursor-crosshair")!;
    await act(async () => layer.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: cyborg.x + 10, clientY: cyborg.y + 10 })));
  };
  await linkFrom({ kind: "notGrouped", reason: "otherGroups", groups: ["Justice League", "Teen Titans"] });
  expect(toast.info).toHaveBeenCalledWith("Linked, not grouped", { description: "Move Justice League into Teen Titans, or the reverse" });
  vi.mocked(toast.info).mockClear();
  await linkFrom({ kind: "notGrouped", reason: "family", agent: "cyborg" });
  expect(toast.info).toHaveBeenCalledWith("Linked, not grouped", { description: "Grouping would split Cyborg from its sub-agent family" });
  vi.mocked(toast.info).mockClear();
  await linkFrom({ kind: "grouped", groupId: "g" });
  await linkFrom({ kind: "linked" });
  expect(toast.info).not.toHaveBeenCalled();
  await act(async () => canvasStore.setState({ api: null, links: {} }));
});

it("takes another node's Link for a place on that node, not for the linker's Done", async () => {
  mockIPC(() => undefined);
  vi.mocked(linkFleet).mockClear();
  const atlas = { ...createNodeElement("fleet", { x: 400, y: 400 }), id: "atlas" } as unknown as ExcalidrawElement;
  await nodesStore.getState().create("batman", {
    workspaceId: "w1",
    kind: "terminal",
    payload: { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" },
  });
  // The fleet's "+ Link" lies under the pointer, inside the fleet.
  const atlasLink = document.createElement("button");
  atlasLink.setAttribute("data-link-toggle", "atlas");
  atlasLink.addEventListener("click", toggle);
  document.body.append(atlasLink);
  Object.defineProperty(document, "elementsFromPoint", { value: () => [atlasLink], configurable: true });
  await act(async () => {
    canvasStore.setState({ api: { getSceneElements: () => [atlas] } as never, view: EMPTY_VIEW, frames: [], links: { atlas: { nodeIds: [], groupIds: [] } } });
    uiStore.setState({ linking: "batman" });
  });
  const layer = host.ownerDocument.querySelector<HTMLElement>(".cursor-crosshair")!;
  await act(async () => layer.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: atlas.x + 10, clientY: atlas.y + 10 })));
  expect(toggle).not.toHaveBeenCalled();
  expect(linkFleet).toHaveBeenCalledWith("atlas", "batman");
  await act(async () => canvasStore.setState({ api: null, links: {} }));
});

describe("an agent's click on a Fleet never fails silently", () => {
  const atlas = { ...createNodeElement("fleet", { x: 400, y: 400 }), id: "atlas" } as unknown as ExcalidrawElement;
  const batman = { ...createNodeElement("terminal", { x: 1600, y: 400 }), id: "batman" } as unknown as ExcalidrawElement;
  const session = { title: "", name: "Atlas", agent: "claude" as const, cwd: "C:/code", shell: "default" as const, command: "" };
  const clickAtlas = async (links: Record<string, { nodeIds: string[]; groupIds: string[] }>) => {
    mockIPC(() => undefined);
    Object.defineProperty(document, "elementsFromPoint", { value: () => [], configurable: true });
    await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: { ...session, title: "Batman", name: "Batman" } });
    await nodesStore.getState().create("atlas", { workspaceId: "w1", kind: "fleet", payload: { name: "Atlas", session: { ...session, role: "orchestrator" } } });
    await act(async () => {
      canvasStore.setState({ api: { getSceneElements: () => [atlas, batman] } as never, view: EMPTY_VIEW, frames: [], links });
      uiStore.setState({ linking: "batman" });
    });
    const layer = host.ownerDocument.querySelector<HTMLElement>(".cursor-crosshair")!;
    await act(async () => layer.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: atlas.x + 10, clientY: atlas.y + 10 })));
  };
  beforeEach(() => {
    vi.mocked(linkFleet).mockReset();
    vi.mocked(toast.info).mockClear();
    vi.mocked(toastError).mockClear();
  });
  afterEach(async () => {
    nodesStore.getState().update("atlas", { mission: undefined });
    await act(async () => canvasStore.setState({ api: null, links: {} }));
  });

  it("says a Fleet that already commands the agent gets no second wire", async () => {
    await clickAtlas({ atlas: { nodeIds: ["batman"], groupIds: [] } });
    expect(linkFleet).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledWith(expect.stringContaining("already commands this agent"));
  });

  it("says when no wire could be drawn", async () => {
    vi.mocked(linkFleet).mockReturnValue(false);
    await clickAtlas({ atlas: { nodeIds: [], groupIds: [] } });
    expect(toastError).toHaveBeenCalledWith("Could not link to Atlas", expect.objectContaining({ next: expect.stringContaining("then link again") }));
  });

  it("says nothing of a plain link, and what a mission's team agent gets from one: no hand_off", async () => {
    vi.mocked(linkFleet).mockReturnValue(true);
    await clickAtlas({ atlas: { nodeIds: [], groupIds: [] } });
    expect(toast.info).not.toHaveBeenCalled();
    nodesStore.getState().update("atlas", {
      mission: { state: "en_cours", maxAgents: 4, startedAt: 1, members: [{ nodeId: "batman", name: "Batman", task: "t", budgetMin: 10, linked: true, branch: "b", worktree: "w", sentAt: 1 }] },
    });
    await act(async () => uiStore.setState({ linking: "batman" }));
    const layer = host.ownerDocument.querySelector<HTMLElement>(".cursor-crosshair")!;
    await act(async () => layer.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: atlas.x + 10, clientY: atlas.y + 10 })));
    expect(toast.info).toHaveBeenCalledWith("Batman linked to Atlas", { description: "It reports to its mission's Manager until the mission ends" });
  });
});

/** A key pressed on `target`: a native keydown that bubbles and can be cancelled, as the webview sends it. */
async function press(target: Element, key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  await act(async () => void target.dispatchEvent(event));
  return event;
}

const searchField = () => document.querySelector<HTMLInputElement>('[role="combobox"]');
const listbox = () => document.querySelector<HTMLElement>('[role="listbox"]');
const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
const activeName = () => document.getElementById(listbox()!.getAttribute("aria-activedescendant") ?? "")?.textContent ?? null;
const outline = () => document.querySelector(".border-dashed");

async function terminal(id: string, agent: "claude" | "shell") {
  await nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { title: id, name: id[0].toUpperCase() + id.slice(1), agent, cwd: "C:/code", shell: "default", command: "" } });
}

const at = (kind: "terminal" | "fleet", id: string, x: number, y: number) => ({ ...createNodeElement(kind, { x, y }), id }) as unknown as ExcalidrawElement;

it("takes no focus and shows no list when nothing on the canvas can be linked", () => {
  expect(listbox()).toBeNull();
  expect(document.body.textContent).toContain("Click a group, agent or board, or pick below");
});

it("links two agents from the keyboard: the search takes the focus, the arrows and Tab walk the targets outlined on the canvas, Enter links (P1-9)", async () => {
  mockIPC(() => undefined);
  vi.mocked(linkFleet).mockClear();
  vi.mocked(linkAgents).mockClear();
  await terminal("batman", "claude");
  await terminal("cyborg", "claude");
  await terminal("sh", "shell");
  await nodesStore.getState().create("atlas", { workspaceId: "w1", kind: "fleet", payload: { name: "Atlas" } });
  const scene = [at("terminal", "batman", 2800, 400), at("terminal", "cyborg", 1600, 400), at("terminal", "sh", 400, 1600), at("fleet", "atlas", 400, 400)];
  const link = document.createElement("button");
  link.setAttribute("data-link-toggle", "batman");
  document.body.append(link);
  link.focus();
  await act(async () => {
    uiStore.setState({ linking: null });
    canvasStore.setState({ api: { getSceneElements: () => scene } as never, view: EMPTY_VIEW, frames: [], links: { atlas: { nodeIds: [], groupIds: [] } } });
  });
  await act(async () => uiStore.setState({ linking: "batman" }));

  // The search has the keyboard, and the arrows walk the list under it; the hint names the list.
  expect(document.activeElement).toBe(searchField());
  expect(searchField()!.getAttribute("aria-controls")).toBe(listbox()!.id);
  expect(document.getElementById(listbox()!.getAttribute("aria-labelledby")!)?.textContent).toContain("or pick below");
  // In the canvas's reading order; not the agent itself, not a plain shell.
  expect(options().map((o) => o.textContent)).toEqual(["AtlasFleet", "CyborgStopped"]);
  // Another agent reads as in the Agents panel: its dot, its CLI's mark in one place, then its name and its state.
  const [dot, mark, name] = options()[1].children;
  expect(dot.getAttribute("data-status")).toBe("stopped");
  expect(mark.tagName.toLowerCase()).toBe("svg");
  expect(name.textContent).toBe("Cyborg");
  expect(listbox()!.hasAttribute("aria-activedescendant")).toBe(false);
  expect(outline()).toBeNull();

  const down = await press(searchField()!, "ArrowDown");
  expect(down.defaultPrevented).toBe(true);
  expect(activeName()).toBe("AtlasFleet");
  expect(options()[0].getAttribute("aria-selected")).toBe("true");
  // The target the keyboard is on is outlined on the canvas, as the pointer's is.
  expect(outline()).not.toBeNull();
  await press(searchField()!, "ArrowDown");
  expect(activeName()).toBe("CyborgStopped");
  await press(searchField()!, "ArrowDown");
  expect(activeName()).toBe("AtlasFleet");
  await press(searchField()!, "ArrowUp");
  expect(activeName()).toBe("CyborgStopped");
  const tab = await press(searchField()!, "Tab");
  expect(tab.defaultPrevented).toBe(true);
  expect(activeName()).toBe("AtlasFleet");
  await press(searchField()!, "Tab", { shiftKey: true });
  expect(activeName()).toBe("CyborgStopped");

  await press(searchField()!, "Enter");
  expect(linkAgents).toHaveBeenCalledWith("batman", "cyborg");
  expect(linkFleet).not.toHaveBeenCalled();
  expect(uiStore.getState().linking).toBeNull();
  // The keyboard is back on the agent's Link, not lost on the page.
  expect(document.activeElement).toBe(link);
  await act(async () => canvasStore.setState({ api: null, links: {} }));
});

it("wires a fleet to each target picked and stays on, a grouped agent standing for its group, a wired one marked (P1-9)", async () => {
  mockIPC(() => undefined);
  vi.mocked(linkFleet).mockClear();
  await terminal("member", "claude");
  await terminal("solo", "claude");
  const group = { id: "g1", name: "Backend", group: { role: "builder", pantheon: "dc" } as never, memberIds: ["member"], x: 0, y: 0, width: 900, height: 900 };
  const scene = [at("terminal", "member", 100, 100), at("terminal", "solo", 1600, 3000)];
  document.getElementById("finish")!.focus();
  await act(async () => {
    uiStore.setState({ linking: null });
    canvasStore.setState({ api: { getSceneElements: () => scene } as never, view: EMPTY_VIEW, frames: [group], links: { chef: { nodeIds: ["solo"], groupIds: [] } } });
  });
  await act(async () => uiStore.setState({ linking: "chef" }));
  expect(options().map((o) => o.textContent)).toEqual(["BackendGroup", "SoloLinked"]);
  expect(options()[1].getAttribute("aria-disabled")).toBe("true");

  await press(listbox()!, "ArrowDown");
  await press(listbox()!, "Enter");
  expect(linkFleet).toHaveBeenCalledWith("chef", "g1");
  // From a fleet the mode goes on, the keyboard still in the list, for the next wire.
  expect(uiStore.getState().linking).toBe("chef");
  expect(document.activeElement).toBe(listbox());
  // Already wired: Enter adds nothing.
  await press(listbox()!, "End");
  await press(listbox()!, "Enter");
  expect(linkFleet).toHaveBeenCalledTimes(1);

  // Escape ends it, and gives the keyboard back to the fleet's Link.
  await press(listbox()!, "Escape");
  expect(uiStore.getState().linking).toBeNull();
  expect(document.activeElement).toBe(document.getElementById("finish"));
  await act(async () => canvasStore.setState({ api: null, frames: [], links: {} }));
});

it("links a target clicked in the list, a click the canvas layer under it never sees (P1-9)", async () => {
  mockIPC(() => undefined);
  vi.mocked(linkFleet).mockClear();
  vi.mocked(linkAgents).mockClear();
  await terminal("batman", "claude");
  await terminal("cyborg", "claude");
  const scene = [at("terminal", "batman", 400, 400), at("terminal", "cyborg", 1600, 400)];
  await act(async () => {
    uiStore.setState({ linking: null });
    canvasStore.setState({ api: { getSceneElements: () => scene } as never, view: EMPTY_VIEW, frames: [], links: {} });
  });
  await act(async () => uiStore.setState({ linking: "batman" }));
  await act(async () => options()[0].click());
  expect(linkAgents).toHaveBeenCalledTimes(1);
  expect(linkAgents).toHaveBeenCalledWith("batman", "cyborg");
  await act(async () => canvasStore.setState({ api: null, links: {} }));
});

it("ends on Escape even from a Link button whose foot keeps every key from bubbling", async () => {
  const foot = document.createElement("footer");
  foot.addEventListener("keydown", (e) => e.stopPropagation());
  const button = document.createElement("button");
  foot.append(button);
  document.body.append(foot);
  button.focus();
  await act(async () => void button.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  expect(uiStore.getState().linking).toBeNull();
});

describe("Kanban boards in the link mode", () => {
  const board = (id: string, x: number, y: number) => ({ ...createNodeElement("kanban", { x, y }), id }) as unknown as ExcalidrawElement;
  const click = async (target: ExcalidrawElement) => {
    const layer = host.ownerDocument.querySelector<HTMLElement>(".cursor-crosshair")!;
    await act(async () => layer.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: target.x + 10, clientY: target.y + 10 })));
  };
  const show = async (scene: ExcalidrawElement[], linking: string) => {
    await act(async () => {
      uiStore.setState({ linking: null });
      canvasStore.setState({ api: { getSceneElements: () => scene } as never, view: EMPTY_VIEW, frames: [], links: {} });
    });
    await act(async () => uiStore.setState({ linking }));
  };
  const hint = () => document.querySelector("[data-link-targets] p")!.textContent;

  beforeEach(async () => {
    mockIPC(() => undefined);
    Object.defineProperty(document, "elementsFromPoint", { value: () => [], configurable: true });
    vi.mocked(linkFleet).mockClear();
    vi.mocked(linkAgents).mockClear();
    vi.mocked(linkAgentToBoard).mockClear();
    await terminal("batman", "claude");
    await terminal("cyborg", "claude");
    await terminal("sh", "shell");
    await nodesStore.getState().create("boss", { workspaceId: "w1", kind: "terminal", payload: { title: "Boss", name: "Boss", agent: "claude", cwd: "C:/code", shell: "default", command: "", role: "manager", fleet: "atlas" } });
    await nodesStore.getState().create("atlas", { workspaceId: "w1", kind: "fleet", payload: { name: "Atlas" } });
    await nodesStore.getState().create("tasks", { workspaceId: "w1", kind: "kanban", payload: { columns: [{ id: "todo", title: "To do", cardIds: ["c1", "c2"] }], cards: { c1: { id: "c1", title: "A", notes: "", priority: "none" }, c2: { id: "c2", title: "B", notes: "", priority: "none" } } } });
    await nodesStore.getState().create("synced", { workspaceId: "w1", kind: "kanban", payload: { columns: [], cards: {}, github: { repo: "o/r" } as never } });
  });
  afterEach(async () => {
    await act(async () => canvasStore.setState({ api: null, links: {} }));
  });

  it("wires an agent to the board it clicks from its own end, and ends the mode", async () => {
    const batman = at("terminal", "batman", 400, 400);
    const tasks = board("tasks", 2400, 400);
    await show([batman, tasks], "batman");
    expect(hint()).toContain("Click one, or pick below");
    expect(options().map((o) => o.textContent)).toEqual(["Kanban board · 2 cardsBoard"]);
    await click(tasks);
    expect(linkAgentToBoard).toHaveBeenCalledWith("batman", "tasks");
    expect(linkAgents).not.toHaveBeenCalled();
    expect(linkFleet).not.toHaveBeenCalled();
    expect(uiStore.getState().linking).toBeNull();
  });

  it("wires an agent to a board picked in the list, a board it is already wired to marked", async () => {
    const batman = at("terminal", "batman", 400, 400);
    await show([batman, board("tasks", 2400, 400), board("synced", 2400, 2000)], "batman");
    expect(options().map((o) => o.textContent)).toEqual(["Kanban board · 2 cardsBoard", "Kanban board · o/rBoard"]);
    await press(listbox()!, "ArrowDown");
    await press(listbox()!, "Enter");
    expect(linkAgentToBoard).toHaveBeenCalledWith("batman", "tasks");
    expect(uiStore.getState().linking).toBeNull();
  });

  it("gives a plain shell, or a mission's Manager, no board to click: nothing a wire would give them", async () => {
    const tasks = board("tasks", 2400, 400);
    for (const id of ["sh", "boss"]) {
      await show([at("terminal", id, 400, 400), tasks], id);
      expect(options().filter((o) => o.textContent?.endsWith("Board"))).toEqual([]);
      await click(tasks);
      expect(linkAgentToBoard).not.toHaveBeenCalled();
      expect(uiStore.getState().linking).toBeNull();
    }
  });

  it("wires a fleet to each board clicked and stays on, as it does for a group", async () => {
    const atlas = at("fleet", "atlas", 400, 400);
    const tasks = board("tasks", 2400, 400);
    await show([atlas, tasks], "atlas");
    expect(hint()).toContain("agent or board, or pick below");
    expect(options().map((o) => o.textContent)).toEqual(["Kanban board · 2 cardsBoard"]);
    await click(tasks);
    expect(linkAgentToBoard).toHaveBeenCalledWith("atlas", "tasks");
    expect(linkFleet).not.toHaveBeenCalled();
    expect(uiStore.getState().linking).toBe("atlas");
  });

  it("starts from a board: it lists the agents that take instructions and the fleets, and a click wires one to it", async () => {
    const tasks = board("tasks", 400, 400);
    const batman = at("terminal", "batman", 2400, 400);
    await show([tasks, batman, at("terminal", "sh", 2400, 1600), at("terminal", "boss", 2400, 2800), at("fleet", "atlas", 400, 2800), board("synced", 4400, 400)], "tasks");
    expect(hint()).toContain("Click an agent or fleet, or pick below");
    // Not the other board, a plain shell or the Manager.
    expect(options().map((o) => o.textContent)).toEqual(["BatmanAgent", "AtlasFleet"]);
    await click(batman);
    expect(linkAgentToBoard).toHaveBeenCalledWith("batman", "tasks");
    expect(linkAgents).not.toHaveBeenCalled();
    expect(linkFleet).not.toHaveBeenCalled();
    expect(uiStore.getState().linking).toBeNull();
  });

  it("wires a fleet clicked from a board, and takes a click on a shell, a Manager or the void for none", async () => {
    const tasks = board("tasks", 400, 400);
    const atlas = at("fleet", "atlas", 2400, 400);
    const scene = [tasks, atlas, at("terminal", "sh", 2400, 1600), at("terminal", "boss", 2400, 2800)];
    await show(scene, "tasks");
    await click(scene[2]);
    expect(linkAgentToBoard).not.toHaveBeenCalled();
    expect(uiStore.getState().linking).toBeNull();
    await show(scene, "tasks");
    await click(scene[3]);
    expect(linkAgentToBoard).not.toHaveBeenCalled();
    await show(scene, "tasks");
    await click(atlas);
    expect(linkAgentToBoard).toHaveBeenCalledWith("atlas", "tasks");
    expect(uiStore.getState().linking).toBeNull();
  });

  it("marks an agent already wired to the board, and wires nothing for it from the list", async () => {
    const tasks = board("tasks", 400, 400);
    const batman = at("terminal", "batman", 2400, 400);
    // The wire the user drew, as the scene holds it: bound to both ends.
    const wire = withBoardLink([tasks, batman], "batman", "tasks").find((e) => e.type === "arrow")!;
    await show([tasks, batman, wire], "tasks");
    expect(options().map((o) => o.textContent)).toEqual(["BatmanLinked"]);
    expect(options()[0].getAttribute("aria-disabled")).toBe("true");
    await press(listbox()!, "ArrowDown");
    await press(listbox()!, "Enter");
    expect(linkAgentToBoard).not.toHaveBeenCalled();
    expect(uiStore.getState().linking).toBe("tasks");
  });
});

describe("anything else an agent takes along", () => {
  const node = (kind: "output" | "file" | "note", id: string, x: number, y: number) => ({ ...createNodeElement(kind, { x, y }), id }) as unknown as ExcalidrawElement;
  const shape = (id: string, x: number, y: number, extra: Record<string, unknown> = {}) =>
    ({ id, type: "rectangle", x, y, width: 200, height: 120, angle: 0, isDeleted: false, locked: false, frameId: null, groupIds: [], customData: undefined, ...extra }) as unknown as ExcalidrawElement;
  const click = async (x: number, y: number) => {
    const layer = host.ownerDocument.querySelector<HTMLElement>(".cursor-crosshair")!;
    await act(async () => layer.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: x, clientY: y })));
  };
  const show = async (scene: ExcalidrawElement[], linking: string) => {
    await act(async () => {
      uiStore.setState({ linking: null });
      canvasStore.setState({ api: { getSceneElements: () => scene } as never, view: EMPTY_VIEW, frames: [], links: {} });
    });
    await act(async () => uiStore.setState({ linking }));
  };

  beforeEach(async () => {
    mockIPC(() => undefined);
    Object.defineProperty(document, "elementsFromPoint", { value: () => [], configurable: true });
    vi.mocked(linkAgentToItem).mockReset();
    vi.mocked(linkAgents).mockClear();
    vi.mocked(toast.info).mockClear();
    await terminal("batman", "claude");
    await terminal("sh", "shell");
    await nodesStore.getState().create("o1", { workspaceId: "w1", kind: "output", payload: { title: "Coverage", source: "x", ui: "", updatedAt: 0 } });
    await nodesStore.getState().create("f1", { workspaceId: "w1", kind: "file", payload: { path: "docs/plan.md" } });
    await nodesStore.getState().create("n1", { workspaceId: "w1", kind: "note", payload: { text: "Ship it\nthen rest" } });
  });
  afterEach(async () => {
    await act(async () => canvasStore.setState({ api: null, links: {} }));
  });

  it("lists outputs, files and quick notes beside the agents, and takes one picked along", async () => {
    await show([at("terminal", "batman", 400, 400), node("output", "o1", 2400, 400), node("file", "f1", 2400, 1400), node("note", "n1", 2400, 2400)], "batman");
    expect(options().map((o) => o.textContent)).toEqual(["CoverageOutput", "plan.mdFile", "Ship itNote"]);
    await press(listbox()!, "ArrowDown");
    await press(listbox()!, "Enter");
    expect(linkAgentToItem).toHaveBeenCalledWith("batman", "o1");
    expect(uiStore.getState().linking).toBeNull();
  });

  it("takes a shape clicked along, and says why when it could not", async () => {
    vi.mocked(linkAgentToItem).mockReturnValueOnce({ kind: "notGrouped", reason: "frame", agent: "s1" });
    await show([at("terminal", "batman", 400, 400), shape("s1", 3000, 3000)], "batman");
    await click(3050, 3050);
    expect(linkAgentToItem).toHaveBeenCalledWith("batman", "s1");
    expect(linkAgents).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledWith("The drawing did not move", { description: "The drawing is inside a hand-drawn frame" });
    expect(uiStore.getState().linking).toBeNull();
  });

  it("takes the terminal over a shape for the terminal, and never a locked shape", async () => {
    const batman = at("terminal", "batman", 400, 400);
    await show([shape("big", 0, 0, { width: 4000, height: 4000 }), batman, shape("pinned", 3000, 3000, { locked: true })], "batman");
    // On Batman itself: nothing; on the pinned shape: the big one under it.
    await click(batman.x + 10, batman.y + 10);
    expect(linkAgentToItem).not.toHaveBeenCalled();
    await show([shape("big", 0, 0, { width: 4000, height: 4000 }), batman, shape("pinned", 3000, 3000, { locked: true })], "batman");
    await click(3050, 3050);
    expect(linkAgentToItem).toHaveBeenCalledWith("batman", "big");
  });

  it("gives a plain shell nothing to take along", async () => {
    await show([at("terminal", "sh", 400, 400), node("output", "o1", 2400, 400), shape("s1", 3000, 3000)], "sh");
    expect(options()).toEqual([]);
    await click(3050, 3050);
    expect(linkAgentToItem).not.toHaveBeenCalled();
  });
});

it("lists the targets beside the Link button that started the mode, following no centre", async () => {
  const button = document.querySelector<HTMLElement>("[data-link-toggle]")!;
  button.getBoundingClientRect = () => new DOMRect(400, 300, 60, 24);
  await act(async () => uiStore.setState({ linking: null }));
  await act(async () => uiStore.setState({ linking: "chef" }));
  const list = document.querySelector<HTMLElement>("[data-link-targets]")!;
  expect([list.style.left, list.style.top]).toEqual(["468px", "300px"]);
  // With no button on screen and none pressed: under the tabs, in the middle.
  button.remove();
  await act(async () => uiStore.setState({ linking: null }));
  await act(async () => uiStore.setState({ linking: "chef" }));
  expect(document.querySelector<HTMLElement>("[data-link-targets]")!.style.left).toBe("50%");
});

describe("an agent's list past this canvas", () => {
  const start = async () => {
    await act(async () => {
      uiStore.setState({ linking: null });
      canvasStore.setState({ api: { getSceneElements: () => [at("terminal", "storm", 400, 400), at("terminal", "thor", 1600, 400)] } as never, view: EMPTY_VIEW, frames: [], links: {} });
    });
    await act(async () => uiStore.setState({ linking: "storm" }));
  };
  const create = (id: string, workspaceId: string, name: string, more: object = {}) =>
    nodesStore.getState().create(id, { workspaceId, kind: "terminal", payload: { title: "", name, agent: "claude", cwd: "C:/code", shell: "default", command: "", ...more } });
  const type = async (value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(searchField()!, value);
      searchField()!.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const places = () => [...document.querySelectorAll("[data-link-place]")].map((p) => p.textContent);
  const names = () => options().map((o) => o.textContent);

  beforeEach(async () => {
    mockIPC(() => null);
    vi.mocked(linkAgents).mockClear();
    vi.mocked(toastError).mockClear();
    projectsStore.setState({ projects: [{ id: "web", name: "example-web" }, { id: "api", name: "example-api" }, { id: "docs", name: "example-docs" }] as never });
    workspacesStore.setState({ projectId: "web", workspaces: [{ id: "t1", projectId: "web", name: "Main", kind: "canvas" }, { id: "t2", projectId: "web", name: "Review", kind: "canvas" }] as never });
    workspaceProjectsStore.setState({ projectOf: { t1: "web", t2: "web", t3: "api", t4: "docs" } });
    elsewhereLinksStore.setState({ links: [], loaded: true, gone: new Set() });
    await create("storm", "t1", "Storm");
    await create("thor", "t1", "Thor");
    await create("rogue", "t2", "Rogue");
    await create("loki", "t3", "Loki");
    await create("hulk", "t3", "Hulk", { engine: { threadId: "t-hulk", model: "m" } });
    // None of these can be linked to from here: at rest for good, not started, a shell, a Decider.
    await create("wong", "t3", "Wong", { spawnedBy: "loki", lastReport: { status: "done", summary: "Done." } });
    await create("drax", "t4", "Drax");
    await create("sh", "t3", "Console", { agent: "shell" });
    await create("fury", "t3", "Fury", { decider: true });
    for (const id of ["storm", "thor", "rogue", "loki", "hulk", "wong", "sh", "fury"]) terminalStatusStore.getState().set(id, { state: "running" });
    agentActivityStore.setState({ activities: { loki: { activity: "waiting", since: 1 }, thor: { activity: "idle", since: 1 }, rogue: { activity: "working", since: 1 }, hulk: { activity: "idle", since: 1 } } });
  });
  afterEach(() => agentActivityStore.setState({ activities: {} }));

  it("lists this canvas's agents, then those of the other tabs and projects that take a message now, each with its state", async () => {
    await start();
    expect(names()).toEqual(["ThorReady", "RogueWorking", "LokiWaiting", "HulkReady"]);
    expect(places()).toEqual(["Review", "example-api"]);
    expect(listbox()!.textContent!.replace(/\s+/g, " ")).toMatch(/^HereThorReadyElsewhereReview/);
  });

  it("searches both by an agent's name or a project's, the first found taken by Enter: linked at once, with no wire", async () => {
    await start();
    await type("example-api");
    expect(names()).toEqual(["LokiWaiting", "HulkReady"]);
    await type("ro");
    expect(names()).toEqual(["RogueWorking"]);
    await type("nobody");
    expect(names()).toEqual([]);
    expect(listbox()!.textContent).toBe("No agent or project matches");
    await type("loki");
    await press(searchField()!, "Enter");
    expect(linkAgents).not.toHaveBeenCalled();
    expect(elsewhereLinksStore.getState().links.map((l) => l.ends.map((e) => e.nodeId))).toEqual([["storm", "loki"]]);
    expect(uiStore.getState().linking).toBeNull();
    // Picked again, it is marked, and nothing more is made.
    await start();
    await type("loki");
    expect(names()).toEqual(["LokiLinked"]);
    await press(searchField()!, "Enter");
    expect(elsewhereLinksStore.getState().links).toHaveLength(1);
  });

  it("starts from a chat of the engine as from a terminal", async () => {
    // Its own project's canvas is on screen, the others are elsewhere.
    await act(async () => {
      uiStore.setState({ linking: null });
      canvasStore.setState({ api: { getSceneElements: () => [at("terminal", "hulk", 400, 400)] } as never, view: EMPTY_VIEW, frames: [], links: {} });
      workspacesStore.setState({ projectId: "api", workspaces: [{ id: "t3", projectId: "api", name: "Main", kind: "canvas" }] as never });
    });
    await act(async () => uiStore.setState({ linking: "hulk" }));
    expect(places()).toEqual(["example-web"]);
    await type("storm");
    await press(searchField()!, "Enter");
    expect(elsewhereLinksStore.getState().links.map((l) => l.ends.map((e) => e.nodeId))).toEqual([["hulk", "storm"]]);
  });

  it("says when an agent elsewhere shows, with none there", async () => {
    for (const id of ["rogue", "loki", "hulk"]) terminalStatusStore.getState().set(id, { state: "stopped" });
    await start();
    expect(names()).toEqual(["ThorReady"]);
    expect(document.querySelector("[data-link-targets]")!.textContent).toContain("No agent runs in another tab or project: open one once, and its agents show here");
  });

  it("says when the link could not be made", async () => {
    await start();
    elsewhereLinksStore.setState({ loaded: false });
    await type("loki");
    await press(searchField()!, "Enter");
    expect(toastError).toHaveBeenCalledWith("Could not link to Loki", { next: "Try again while it runs" });
  });

  it("stays on its canvas from a plain shell, a board or a Fleet: no search, nobody elsewhere", async () => {
    await start();
    await act(async () => uiStore.setState({ linking: "sh" }));
    expect(searchField()).toBeNull();
    expect(places()).toEqual([]);
  });
});
