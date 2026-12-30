// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { accountsStore } from "@/accounts/store";
import type { ClaudeExtensions, ExtensionItem } from "@/ipc/claudeExtensions";
import { agentsStore } from "@/agents/agentsStore";
import { launchSettingsOf, switchedAgent } from "@/nodes/terminal/launch";
import { agentStartedInShell } from "@/nodes/terminal/shellAgent";
import type { FleetPayload, TerminalPayload } from "@/nodes/types";
import { nodesStore, sessionOf } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { agentActivityStore } from "@/store/agentActivity";
import type { SessionUsage } from "@/usage/usage";
import { markLaunch, usageStore } from "@/usage/usageStore";
import { laneStore } from "@/shell/lane";
import { BOTTOM_BAR_HEIGHT, FLOAT_INSET, LANE_ROOM, LANE_TOP } from "@/shell/layout";
import { canvasStore, EMPTY_VIEW } from "./canvasStore";
import { editPanelStore } from "./editPanel";
import { SelectionPanel } from "./SelectionPanel";
import { EditButton } from "@/nodes/terminal/EditButton";
import { NODE_HEADER_HEIGHT } from "@/nodes/terminal/NodeHeader";
import { useNodes } from "@/store/nodes";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { tabTo } from "@/components/ui/tabTo";

const { mutateElement } = vi.hoisted(() => ({ mutateElement: vi.fn() }));
vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately" }, mutateElement }));
const { duplicateTerminal, requestClose } = vi.hoisted(() => ({ duplicateTerminal: vi.fn(async () => undefined), requestClose: vi.fn() }));
vi.mock("@/agents/terminals", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/agents/terminals")>()),
  duplicateTerminal,
  requestClose,
}));
// A fleet closes through its own request; its rename is the real one.
const { requestCloseFleet } = vi.hoisted(() => ({ requestCloseFleet: vi.fn() }));
vi.mock("@/fleet/fleets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/fleet/fleets")>()),
  requestCloseFleet,
}));
// The native folder picker.
const { open } = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open }));
const { resumeTerminal } = vi.hoisted(() => ({ resumeTerminal: vi.fn() }));
vi.mock("@/nodes/terminal/registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/nodes/terminal/registry")>()),
  resumeTerminal,
}));
// Remote Control's flow types into Claude's terminal; here, only what is asked of it.
const { setRemoteControl } = vi.hoisted(() => ({ setRemoteControl: vi.fn(async () => null) }));
vi.mock("@/agents/remoteControl", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/agents/remoteControl")>()),
  setRemoteControl,
}));
// Watched, not replaced: a running terminal still keeps the choice it started with.
const { noteChoiceChange } = vi.hoisted(() => ({ noteChoiceChange: vi.fn() }));
vi.mock("./startedChoice", async (importOriginal) => {
  const real = await importOriginal<typeof import("./startedChoice")>();
  noteChoiceChange.mockImplementation(real.noteChoiceChange);
  return { ...real, noteChoiceChange };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const box = (id: string, type = "rectangle") =>
  ({
    id,
    type,
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    strokeColor: "#29261B",
    backgroundColor: "transparent",
    groupIds: [],
    frameId: null,
    boundElements: null,
    version: 1,
    versionNonce: 1,
    updated: 1,
    index: "a0",
    isDeleted: false,
  }) as unknown as ExcalidrawElement;

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
/** Where the nodes' headers would be: each node's Edit (nodes/terminal/EditButton.tsx), which opens its panel. */
let heads: HTMLDivElement;
let headsRoot: ReturnType<typeof createRoot>;

/** The Edit of every node, as their headers show it. */
function Heads() {
  const ids = useNodes((s) => Object.keys(s.nodes).join(" "));
  return (
    <>
      {ids
        .split(" ")
        .filter(Boolean)
        .map((id) => (
          <EditButton key={id} nodeId={id} />
        ))}
    </>
  );
}

beforeEach(() => {
  // The router as before Settings had one: only a switch set on routes. The global setting has its own tests.
  modelRouterStore.setState({ on: false, levels: {} });
  // A change to a node is saved a moment later; the save has nowhere to go in a test.
  mockIPC(() => undefined);
  mutateElement.mockClear();
  duplicateTerminal.mockClear();
  requestClose.mockClear();
  requestCloseFleet.mockClear();
  open.mockReset();
  resumeTerminal.mockClear();
  noteChoiceChange.mockClear();
  setRemoteControl.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  heads = document.createElement("div");
  document.body.append(heads);
  headsRoot = createRoot(heads);
  return act(async () => headsRoot.render(<Heads />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  await act(async () => headsRoot.unmount());
  host.remove();
  heads.remove();
  canvasStore.setState({ api: null, drawnSelection: [], view: EMPTY_VIEW, nodeRects: {} });
  editPanelStore.setState({ openFor: null });
  laneStore.setState({ occupants: [] });
  nodesStore.setState({ nodes: {} });
  accountsStore.setState({ profiles: [], active: null, loaded: false, unread: false, open: false });
  terminalStatusStore.setState({ statuses: {} });
  agentActivityStore.setState({ activities: {} });
  usageStore.setState({ sessions: {}, launchedAt: {} });
});

function mount(api: Partial<ExcalidrawImperativeAPI>, elements: ExcalidrawElement[], mode: "reading" | null = null) {
  canvasStore.setState({ api: api as ExcalidrawImperativeAPI, drawnSelection: elements, view: { ...EMPTY_VIEW, mode } });
  return act(async () => root.render(<SelectionPanel />));
}

const button = (name: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);

it("stays hidden when nothing drawn is selected", async () => {
  await mount({}, []);
  expect(host.innerHTML).toBe("");
});

it("stays hidden in reading mode, where nothing can change", async () => {
  await mount({}, [box("a")], "reading");
  expect(host.innerHTML).toBe("");
});

it("shows only the stroke and background colours and the Duplicate and Delete actions", async () => {
  await mount({}, [box("a")]);
  expect(host.querySelectorAll(".dp-label")).toHaveLength(2);
  expect(host.querySelector("button[aria-label='Stroke: Ink']")).not.toBeNull();
  expect(host.querySelector("button[aria-label='Background: Transparent']")).not.toBeNull();
  expect(host.querySelectorAll("button[aria-label^='Stroke: ']")).toHaveLength(8);
  expect(host.querySelectorAll("button[aria-label^='Background: ']")).toHaveLength(9);
  expect(host.textContent).toContain("Duplicate");
  expect(host.textContent).toContain("Delete");
});

it("restyles the selected drawn elements' stroke colour in one undoable update", async () => {
  const updateScene = vi.fn();
  const scene = [box("a"), box("b")];
  await mount({ updateScene, getSceneElementsIncludingDeleted: () => scene, getAppState: () => ({ selectedElementIds: { a: true } }) } as unknown as Partial<ExcalidrawImperativeAPI>, [scene[0]]);
  await act(async () => button("Stroke: Red")!.click());
  expect(updateScene).toHaveBeenCalledTimes(1);
  const [{ elements, captureUpdate }] = updateScene.mock.calls[0];
  expect(captureUpdate).toBe("immediately");
  expect(elements[0].strokeColor).toBe("#C93C37");
  expect(elements[1]).toBe(scene[1]);
});

it("sets the background colour, transparent included", async () => {
  const updateScene = vi.fn();
  const scene = [box("a")];
  await mount({ updateScene, getSceneElementsIncludingDeleted: () => scene, getAppState: () => ({ selectedElementIds: { a: true } }) } as unknown as Partial<ExcalidrawImperativeAPI>, scene);
  await act(async () => button("Background: Transparent")!.click());
  expect(updateScene.mock.calls[0][0].elements[0].backgroundColor).toBe("transparent");
});

it("duplicates the selection and selects the copy", async () => {
  const updateScene = vi.fn();
  const scene = [box("a")];
  await mount({ updateScene, getSceneElementsIncludingDeleted: () => scene, getAppState: () => ({ selectedElementIds: { a: true } }) } as unknown as Partial<ExcalidrawImperativeAPI>, scene);
  await act(async () => button("Duplicate")!.click());
  const [{ elements, appState }] = updateScene.mock.calls[0];
  expect(elements).toHaveLength(2);
  expect(Object.keys(appState.selectedElementIds)).toEqual([elements[1].id]);
});

it("deletes the selected drawn elements and clears the selection", async () => {
  const updateScene = vi.fn();
  const scene = [box("a")];
  await mount({ updateScene, getSceneElementsIncludingDeleted: () => scene, getAppState: () => ({ selectedElementIds: { a: true } }) } as unknown as Partial<ExcalidrawImperativeAPI>, scene);
  await act(async () => button("Delete")!.click());
  const [{ elements, appState }] = updateScene.mock.calls[0];
  expect(elements[0].isDeleted).toBe(true);
  expect(appState).toEqual({ selectedElementIds: {}, selectedGroupIds: {} });
});

it("keeps the keyboard on the canvas when a button is pressed", async () => {
  await mount({}, [box("a")]);
  const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  act(() => {
    button("Stroke: Ink")!.dispatchEvent(down);
  });
  expect(down.defaultPrevented).toBe(true);
});

// The sloppiness and arrow type of a connection stroke.
const stroke = (id: string, type: "arrow" | "line", extra: Record<string, unknown> = {}) =>
  ({
    ...box(id, type),
    roughness: 1,
    roundness: null,
    elbowed: false,
    points: [
      [0, 0],
      [100, 40],
    ],
    startBinding: null,
    endBinding: null,
    ...extra,
  }) as unknown as ExcalidrawElement;

const group = (label: string) => host.querySelector(`[role="radiogroup"][aria-label="${label}"]`);
const choice = (label: string, text: string) =>
  [...(group(label)?.querySelectorAll("button") ?? [])].find((b) => b.textContent === text) as HTMLButtonElement | undefined;
const apiOf = (scene: ExcalidrawElement[], selected: Record<string, true>) => {
  const updateScene = vi.fn();
  const api = { updateScene, getSceneElementsIncludingDeleted: () => scene, getAppState: () => ({ selectedElementIds: selected }) };
  return { updateScene, api: api as unknown as Partial<ExcalidrawImperativeAPI> };
};

it("offers no sloppiness or arrow type for a plain shape", async () => {
  await mount({}, [box("a")]);
  expect(group("Sloppiness")).toBeNull();
  expect(group("Arrow type")).toBeNull();
});

it("offers sloppiness for a line, and the arrow type too for an arrow", async () => {
  await mount({}, [stroke("l", "line")]);
  expect(group("Sloppiness")?.querySelectorAll("button")).toHaveLength(3);
  expect(group("Arrow type")).toBeNull();
  await mount({}, [stroke("r", "arrow")]);
  expect(group("Arrow type")?.querySelectorAll("button")).toHaveLength(3);
  expect(choice("Sloppiness", "Sketchy")?.getAttribute("aria-checked")).toBe("true");
  expect(choice("Arrow type", "Sharp")?.getAttribute("aria-checked")).toBe("true");
});

it("sets the sloppiness of the selected connection strokes only", async () => {
  const scene = [stroke("a", "arrow"), box("b")];
  const { updateScene, api } = apiOf(scene, { a: true, b: true });
  await mount(api, scene);
  await act(async () => choice("Sloppiness", "Clean")!.click());
  const [{ elements, captureUpdate }] = updateScene.mock.calls[0];
  expect(captureUpdate).toBe("immediately");
  expect(elements[0].roughness).toBe(0);
  expect(elements[1]).toBe(scene[1]);
});

it("applies the sloppiness shown, pressed again, to a mixed selection, and keeps it chosen", async () => {
  const scene = [stroke("a", "line"), stroke("b", "line", { roughness: 2 })];
  const { updateScene, api } = apiOf(scene, { a: true, b: true });
  await mount(api, scene);
  await act(async () => choice("Sloppiness", "Sketchy")!.click());
  expect(updateScene.mock.calls[0][0].elements.map((e: { roughness: number }) => e.roughness)).toEqual([1, 1]);
  expect(choice("Sloppiness", "Sketchy")?.getAttribute("aria-checked")).toBe("true");
});

it("makes an arrow elbowed in one undoable update, then has Excalidraw route it", async () => {
  const scene = [
    stroke("a", "arrow", {
      points: [
        [0, 0],
        [50, 10],
        [100, 40],
      ],
    }),
  ];
  const { updateScene, api } = apiOf(scene, { a: true });
  await mount(api, scene);
  await act(async () => choice("Arrow type", "Elbow")!.click());
  const [{ elements }] = updateScene.mock.calls[0];
  expect(elements[0]).toMatchObject({
    elbowed: true,
    roundness: null,
    points: [
      [0, 0],
      [100, 40],
    ],
  });
  expect(mutateElement).toHaveBeenCalledWith(scene[0], {});
});

it("does not route anything for the other arrow types", async () => {
  const scene = [stroke("a", "arrow")];
  const { updateScene, api } = apiOf(scene, { a: true });
  await mount(api, scene);
  await act(async () => choice("Arrow type", "Round")!.click());
  expect(updateScene.mock.calls[0][0].elements[0]).toMatchObject({ elbowed: false, roundness: { type: 2 } });
  expect(mutateElement).not.toHaveBeenCalled();
});

// The Edit section of a terminal selected alone.
const terminal = (overrides: Partial<TerminalPayload> = {}): TerminalPayload => ({
  title: "Batman · api",
  name: "Batman",
  agent: "claude",
  cwd: "D:/work/api",
  shell: "default",
  command: "",
  ...overrides,
});
/** The conversation a running Claude terminal has from its start (`startSession`): its restart takes it up. */
const CONVERSATION = "3d8f2a61-7c4e-4b19-a5d0-6e2f9c1b8a47";
/** A terminal whose running process started with its settings as they are: its start kept them (`startSession`). */
const started = (payload: TerminalPayload): TerminalPayload => ({ ...payload, launched: launchSettingsOf(payload) });

/** What t1's Claude reported in its status line. */
const reported = (patch: Partial<SessionUsage> = {}): SessionUsage => ({
  sessionId: "s1",
  nodeId: "t1",
  model: { id: "claude-sonnet-5-6", name: "Sonnet 5.6" },
  effort: null,
  folder: null,
  costUsd: 0,
  apiMs: 0,
  wallMs: 0,
  linesAdded: 0,
  linesRemoved: 0,
  inputTokens: 67_000,
  outputTokens: 785,
  contextPercent: 7,
  cache: null,
  at: 1,
  ...patch,
});

/** Selects the terminal and, unless told not to, opens its panel from its header's Edit, as most tests need. */
async function mountTerminal(payload: TerminalPayload, selectedIds = ["t1"], mode: "reading" | null = null, open = true) {
  nodesStore.setState({
    nodes: {
      t1: { workspaceId: "w", kind: "terminal", payload },
      t2: { workspaceId: "w", kind: "terminal", payload: terminal({ name: "Cyborg" }) },
      o1: { workspaceId: "w", kind: "fleet", payload: { name: "Fleet" } },
    },
  });
  canvasStore.setState({ drawnSelection: [], view: { ...EMPTY_VIEW, mode, selectedIds } });
  await act(async () => root.render(<SelectionPanel />));
  // Only a node selected alone has a panel to open.
  const tab = selectedIds.length === 1 ? editTab() : null;
  if (open && tab) await act(async () => tab.click());
}

/** The header's Edit of a node (by default the one selected), while its panel is folded. */
const editTab = (nodeId = canvasStore.getState().view.selectedIds[0]) =>
  nodeId ? document.querySelector<HTMLButtonElement>(`[data-edit-node="${nodeId}"][aria-expanded="false"]`) : null;
/** The header's Edit of a node, folded or open. */
const editButton = (nodeId: string) => document.querySelector<HTMLButtonElement>(`[data-edit-node="${nodeId}"]`);
/** A click of the pointer: `detail` 1, where Enter or Space on a button clicks it with 0 (`click()`). */
const pointerClick = (target: Element) => target.dispatchEvent(new MouseEvent("click", { detail: 1, bubbles: true, cancelable: true }));

const field = (label: string) => host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
const select = (label: string) => host.querySelector<HTMLButtonElement>(`button[role='combobox'][aria-label="${label}"], button[aria-haspopup='menu'][aria-label^="${label}:"]`);
/** The options a select offers, opened with the keyboard as a user does; closed again with Escape. */
async function optionsOf(label: string): Promise<string[]> {
  await act(async () => {
    select(label)!.focus();
    select(label)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  const options = [...document.body.querySelectorAll<HTMLElement>("[role='option'], [role='menuitemradio']")].map((o) => o.textContent ?? "");
  await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  return options;
}
/** Opens a select with the keyboard and picks an option by its label, as a user does. */
async function pick(label: string, option: string) {
  // Radix scrolls the chosen option into view; happy-dom has no layout to do it with.
  const scrollIntoView = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = () => undefined;
  try {
    await act(async () => {
      select(label)!.focus();
      select(label)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    const found = [...document.body.querySelectorAll<HTMLElement>("[role='option'], [role='menuitemradio']")].find((o) => o.textContent === option)!;
    await act(async () => {
      found.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType: "mouse", button: 0 }));
      found.click();
    });
  } finally {
    Element.prototype.scrollIntoView = scrollIntoView;
  }
}
const payloadOf = () => (nodesStore.getState().nodes.t1 as { payload: TerminalPayload }).payload;

/** Types into a field and leaves it, as a user does. */
async function typeInto(input: HTMLInputElement, value: string) {
  await act(async () => {
    input.focus();
    input.value = value;
    input.blur();
  });
}

it("shows a terminal selected alone its General page: its name, Copy and Delete beside it, no colours", async () => {
  await mountTerminal(terminal());
  expect(host.querySelector("section[aria-label='Edit']")).not.toBeNull();
  expect(host.textContent).toContain("Edit Batman");
  expect(field("Name")!.value).toBe("Batman");
  expect(host.querySelector("[data-folder]")?.textContent).toContain("D:/work/api");
  expect(field("Command")).toBeNull();
  expect(host.querySelector("button[aria-label^='Stroke: ']")).toBeNull();
  // No row of actions on top: the Name field renames, a small button beside it duplicates, named and drawn as the registry has it.
  expect(button("Rename")).toBeNull();
  expect(button("Duplicate")).not.toBeNull();
  expect(button("Delete the terminal")).toBeNull();
  // The panel's one X closes the panel, never the agent.
  expect(button("Close")).toBeNull();
  expect(host.querySelectorAll("svg.lucide-x")).toHaveLength(1);
  expect(button("Close the panel")!.querySelector("svg.lucide-x")).not.toBeNull();
  expect(button("Duplicate")!.querySelector("svg.lucide-copy-plus")).not.toBeNull();
  // Every label is the name of its control.
  for (const label of host.querySelectorAll("label[for]")) expect(document.getElementById(label.getAttribute("for")!)).not.toBeNull();
});

it("duplicates the terminal from the button beside its name; its X closes the panel, not the agent", async () => {
  await mountTerminal(terminal());
  await act(async () => button("Duplicate")!.click());
  expect(duplicateTerminal).toHaveBeenCalledWith("w", "t1");
  await act(async () => button("Close the panel")!.click());
  expect(editPanelStore.getState().openFor).toBeNull();
  expect(requestClose).not.toHaveBeenCalled();
});

it("stands beside its node, on its right, its top on the node's, and follows it as the view pans and zooms", async () => {
  await mountTerminal(terminal());
  await act(async () =>
    canvasStore.setState({
      nodeRects: { t1: { x: 100, y: 130, width: 400, height: 300 } },
      view: { ...canvasStore.getState().view, width: 1200, height: 800, scrollX: 0, scrollY: 0, zoom: 1 },
    }),
  );
  const panel = host.firstElementChild as HTMLElement;
  // 12 px right of the node (100 + 400), its top on the node's (clear of the bars), its foot one inset above the command band.
  expect([panel.style.left, panel.style.top, panel.style.right]).toEqual(["512px", "130px", ""]);
  expect(panel.style.maxHeight).toBe(`${800 - BOTTOM_BAR_HEIGHT - FLOAT_INSET - 130}px`);
  // The canvas's layer, as a drawing's panel; the width of its five tabs.
  expect(panel.className).toContain("z-10");
  expect(panel.className).not.toContain("z-30");
  expect(panel.className).toContain("w-84");
  expect(panel.className).not.toContain("left-[70px]");
  expect(editPanelStore.getState().openFor).toBe("t1");
  // It is no occupant of the lane.
  expect(laneStore.getState().occupants).toEqual([]);
  await act(async () => canvasStore.setState({ view: { ...canvasStore.getState().view, scrollX: 100, scrollY: 20 } }));
  expect([panel.style.left, panel.style.top]).toEqual(["612px", "150px"]);
  // Zoomed out, the node at (50, 45) and 200 wide, its top behind the bar: beside it, and just under the bar.
  await act(async () => canvasStore.setState({ view: { ...canvasStore.getState().view, scrollX: 0, scrollY: -40, zoom: 0.5 } }));
  expect([panel.style.left, panel.style.top]).toEqual(["262px", `${LANE_TOP}px`]);
});

it("is placed from its node's rect, not from the lane: left of the Agents panel while it stands in the lane", async () => {
  await mountTerminal(terminal());
  await act(async () =>
    canvasStore.setState({
      nodeRects: { t1: { x: 450, y: 150, width: 300, height: 300 } },
      view: { ...canvasStore.getState().view, width: 1200, height: 800, scrollX: 0, scrollY: 0, zoom: 1 },
    }),
  );
  const panel = host.firstElementChild as HTMLElement;
  // The lane free: on the node's right.
  expect([panel.style.left, panel.style.top]).toEqual(["762px", "150px"]);
  // The Agents panel opens in the lane: the node's right would stand under it, so the panel takes the node's left.
  await act(async () => laneStore.setState({ occupants: ["agents"] }));
  expect([panel.style.left, panel.style.top, panel.style.right]).toEqual([`${450 - 12 - 336}px`, "150px", ""]);
  expect(450 - 12 - 336 + 336).toBeLessThanOrEqual(1200 - LANE_ROOM);
  // A node under the lane leaves its panel left of the lane, in the work area.
  await act(async () => canvasStore.setState({ nodeRects: { t1: { x: 900, y: 150, width: 400, height: 300 } } }));
  expect(panel.style.left).toBe(`${1200 - LANE_ROOM - 336}px`);
  // The Agents panel gone, the node's left still: the work area's right edge is the rail's again.
  await act(async () => laneStore.setState({ occupants: [] }));
  expect(panel.style.left).toBe(`${900 - 12 - 336}px`);
});

it("opens under the header of a terminal too wide for either side, never over the pencil that opened it", async () => {
  await mountTerminal(terminal(), ["t1"], null, false);
  await act(async () =>
    canvasStore.setState({
      nodeRects: { t1: { x: 240, y: 200, width: 720, height: 440 } },
      view: { ...canvasStore.getState().view, width: 1200, height: 800, scrollX: 0, scrollY: 0, zoom: 1 },
    }),
  );
  await act(async () => pointerClick(editTab()!));
  const panel = host.firstElementChild as HTMLElement;
  // Its right edge on the terminal's (240 + 720), one gap under the 36 px header.
  expect([panel.style.left, panel.style.top, panel.style.bottom]).toEqual([`${960 - 336}px`, `${200 + NODE_HEADER_HEIGHT + 12}px`, ""]);
  // The header's pencil is still there to fold it.
  await act(async () => pointerClick(editButton("t1")!));
  expect(host.innerHTML).toBe("");
  await act(async () => pointerClick(editTab()!));
  // The Agents panel in the lane: its right edge held left of the lane, still under the header.
  await act(async () => laneStore.setState({ occupants: ["agents"] }));
  const open = host.firstElementChild as HTMLElement;
  expect([open.style.left, open.style.top]).toEqual([`${1200 - LANE_ROOM - 336}px`, `${200 + NODE_HEADER_HEIGHT + 12}px`]);
  // Zoomed out, the terminal 360 wide at (120, 100): still no side left of the lane, and its header 18 px high on screen.
  await act(async () => canvasStore.setState({ view: { ...canvasStore.getState().view, zoom: 0.5 } }));
  expect([open.style.left, open.style.top]).toEqual([`${120 + 360 - 336}px`, `${100 + NODE_HEADER_HEIGHT / 2 + 12}px`]);
  // The lane free again and the terminal's top behind the bar: beside it, on its right, just under the bar.
  await act(async () => {
    laneStore.setState({ occupants: [] });
    canvasStore.setState({ view: { ...canvasStore.getState().view, scrollY: -110 } });
  });
  expect([open.style.left, open.style.top]).toEqual([`${120 + 360 + 12}px`, `${LANE_TOP}px`]);
});

it("folds when it folds itself, when another node is selected, and in reading mode, and never takes the lane", async () => {
  await mountTerminal(terminal());
  expect(editPanelStore.getState().openFor).toBe("t1");
  await act(async () => button("Close the panel")!.click());
  expect(editPanelStore.getState().openFor).toBeNull();
  await act(async () => editTab()!.click());
  expect(editPanelStore.getState().openFor).toBe("t1");
  await act(async () => canvasStore.setState({ view: { ...canvasStore.getState().view, selectedIds: ["t2"] } }));
  expect(editPanelStore.getState().openFor).toBeNull();
  await act(async () => editTab()!.click());
  expect(editPanelStore.getState().openFor).toBe("t2");
  expect(laneStore.getState().occupants).toEqual([]);
  await act(async () => canvasStore.setState({ view: { ...canvasStore.getState().view, mode: "reading" } }));
  expect(editPanelStore.getState().openFor).toBeNull();
});

it("stays hidden for several selected nodes, and in reading mode", async () => {
  await mountTerminal(terminal(), ["t1", "t2"]);
  expect(host.innerHTML).toBe("");
  await mountTerminal(terminal(), ["t1", "o1"]);
  expect(host.innerHTML).toBe("");
  await mountTerminal(terminal(), ["t1"], "reading");
  expect(host.innerHTML).toBe("");
  await mountTerminal(terminal(), ["o1"], "reading");
  expect(host.innerHTML).toBe("");
});

it("renames the terminal when the Name field is left, and ignores an empty name", async () => {
  await mountTerminal(terminal());
  await typeInto(field("Name")!, "  Aquaman ");
  expect(payloadOf().name).toBe("Aquaman");
  await typeInto(field("Name")!, "   ");
  expect(payloadOf().name).toBe("Aquaman");
});

it("keeps the stored value when Escape ends the edit", async () => {
  await mountTerminal(terminal());
  const name = field("Name")!;
  await act(async () => {
    name.focus();
    name.value = "Shazam";
    name.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(payloadOf().name).toBe("Batman");
  expect(name.value).toBe("Batman");
});

it("shows the folder as a path, whole on hover, its end in view, and copies it", async () => {
  await mountTerminal(terminal({ cwd: "/home/ada/work/api" }));
  // Changed with the picker, never typed into.
  expect(field("Folder")).toBeNull();
  expect(host.querySelector("[data-folder] input")).toBeNull();
  const folder = host.querySelector<HTMLElement>("[data-folder]")!;
  expect(folder.textContent).toBe("/home/ada/work/api");
  expect(folder.title).toBe("/home/ada/work/api");
  // Cut from the start; the path itself stays left to right, its leading "/" included.
  expect(folder.style.direction).toBe("rtl");
  expect(folder.querySelector("bdi")).not.toBeNull();
  // The folder is one of the settings it runs with: their group is named once, and no note repeats it.
  expect(host.querySelector("[role='group'] > .dp-label")?.textContent).toBe("Runs with");
  expect(host.textContent).not.toContain("apply at the next launch");
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  await act(async () => button("Copy the path")!.click());
  expect(writeText).toHaveBeenCalledWith("/home/ada/work/api");
  writeText.mockRestore();
});

it("shows the whole folder path to the keyboard too, in the Copy button's hint (P2 #20)", async () => {
  await mountTerminal(terminal({ cwd: "/home/ada/work/a-very-long-folder-name/api" }));
  await act(async () => tabTo(button("Copy the path")!));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 450)));
  const tip = document.querySelector('[role="tooltip"]');
  expect(tip?.textContent).toContain("Copy the path");
  expect(tip?.textContent).toContain("/home/ada/work/a-very-long-folder-name/api");
});

it("unfolds a row's cut description for the keyboard on its checkbox, to four lines at most (P2 #20)", async () => {
  serveExtensions();
  await mountTerminal(terminal());
  await openTab("Skills");
  const row = host.querySelector("[data-extension='commit']")!;
  expect(row.className).toContain("group/row");
  const description = [...row.querySelectorAll("span")].find((span) => span.textContent === "Write the commit message")!;
  expect(description.className).toContain("truncate");
  expect(description.className).toContain("group-has-[:focus-visible]/row:line-clamp-4");
  expect(description.className).toContain("group-has-[:focus-visible]/row:whitespace-normal");
});

it("edits the command of a custom agent only", async () => {
  await mountTerminal(terminal({ agent: "custom", command: "npm run dev" }));
  expect(field("Command")!.value).toBe("npm run dev");
  await typeInto(field("Command")!, "npm test");
  expect(payloadOf().command).toBe("npm test");
});

it("picks the model of the next launch, Claude's own pick included, and keeps a model a mission chose on offer", async () => {
  await mountTerminal(terminal({ model: "claude-fable-5-1" }));
  expect(select("Model")!.textContent).toBe("Fable 5.1");
  expect(await optionsOf("Model")).toEqual(["Your plan's default model", "Fable 5.1", "Haiku 5.5", "Sonnet 5.6", "Opus 5.6", "Fable 5.2"]);
  await pick("Model", "Opus 5.6");
  expect(payloadOf().model).toBe("claude-opus-5-6");
  await pick("Model", "Your plan's default model");
  expect(payloadOf().model).toBeUndefined();
  // Never a bare "Default": no model given, Claude picks, and the choice says which.
  expect(select("Model")!.textContent).toBe("Your plan's default model");
});

/** Answers `claude_launch_defaults` with these settings (the other commands, a node's save, get nothing). */
let defaultsCalls: unknown[] = [];
function serveLaunchDefaults(answer: {
  model?: string;
  effort?: string;
  modelEfforts?: Record<string, string>;
  outputStyle?: string;
  outputStyles?: { name: string; description?: string; source: "project" | "user" | "plugin"; plugin?: string; pluginOn?: boolean }[];
  answerStyles?: { plugin: string; name: string; description?: string; pluginOn?: boolean }[];
}) {
  defaultsCalls = [];
  mockIPC((cmd, args) => {
    if (cmd !== "claude_launch_defaults") return undefined;
    defaultsCalls.push(args);
    return answer;
  });
}
/** Lets an answer of a command arrive. */
const answered = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

it("names the model Claude picks itself from the terminal's settings, an alias as written, and reads them for its folder", async () => {
  serveLaunchDefaults({ model: "opus" });
  await mountTerminal(terminal());
  await answered();
  expect(defaultsCalls).toEqual([{ cwd: "D:/work/api", configDir: null }]);
  expect(select("Model")!.textContent).toBe("Opus · your settings");
  // Distinct from choosing Opus 5.6 outright, which the same list offers.
  expect(await optionsOf("Model")).toContain("Opus 5.6");
  // A full name its settings give reads as dummyPlane names it.
  serveLaunchDefaults({ model: "claude-haiku-5-5" });
  await mountTerminal(terminal({ cwd: "D:/work/web" }));
  await answered();
  expect(select("Model")!.textContent).toBe("Haiku 5.5 · your settings");
});

it("names the model a session running on Claude's own pick reports, not the one it was started with otherwise", async () => {
  serveLaunchDefaults({});
  terminalStatusStore.getState().set("t1", { state: "running" });
  usageStore.setState({ sessions: { s1: reported({ model: { id: "claude-opus-5-6", name: "Opus 5.6" }, effort: "xhigh" }) } });
  await mountTerminal(terminal());
  await answered();
  expect(select("Model")!.textContent).toBe("Opus 5.6 · plan default");
  serveLaunchDefaults({ model: "opus" });
  await mountTerminal(terminal({ cwd: "D:/work/web" }));
  await answered();
  expect(select("Model")!.textContent).toBe("Opus 5.6 · your settings");
  // Started with `--model`: what it reports is that model's, not what Claude would pick.
  await mountTerminal(terminal({ cwd: "D:/work/web", model: "claude-haiku-5-5" }));
  await answered();
  expect(select("Model")!.textContent).toBe("Haiku 5.5");
  expect(await optionsOf("Model")).toContain("Opus · your settings");
});

it("says which model and effort the running session really uses, from its status line, and offers to restart on another", async () => {
  terminalStatusStore.getState().set("t1", { state: "running" });
  await mountTerminal(started(terminal({ sessionId: CONVERSATION })));
  expect(host.querySelector("[data-running-model]")).toBeNull();
  expect(host.querySelector("[data-running-effort]")).toBeNull();
  // Its status line names the conversation it was started on: a restart takes it up.
  await act(async () => usageStore.setState({ sessions: { s1: reported({ sessionId: CONVERSATION, model: { id: "claude-opus-5-6", name: "Opus 5.6" }, effort: "high" }) } }));
  expect(host.querySelector("[data-running-model]")?.textContent).toBe("Running Opus 5.6");
  // No level chosen here: the thumb rests on the one it runs at, said to be Claude's own, and nothing is stored.
  expect(effortThumb()!.getAttribute("aria-valuetext")).toBe("High");
  expect(host.querySelector("[data-effort-own]")?.textContent).toBe("Claude's own level");
  expect(host.querySelector("[data-running-effort]")).toBeNull();
  expect(payloadOf().effort).toBeUndefined();
  expect(restartNow()).toBeUndefined();
  await pick("Model", "Haiku 5.5");
  // Its conversation resumes on the new model: the change restarts it by itself after a quiet moment (launchRestart.test.ts).
  expect(host.textContent).toContain("Restarts with the new settings in a moment");
  // Until then what it reports is the old process's: no longer where the thumb rests, said as what runs.
  expect(effortThumb()!.getAttribute("aria-valuetext")).toBe("Default");
  expect(host.querySelector("[data-running-effort]")?.textContent).toBe("Running at High");
  // Not running: what it last reported is no longer what it uses.
  await act(async () => terminalStatusStore.getState().set("t1", { state: "stopped" }));
  expect(host.querySelector("[data-running-model]")).toBeNull();
  expect(host.querySelector("[data-running-effort]")).toBeNull();
});

const effortThumb = () => host.querySelector<HTMLElement>("[role='slider'][aria-label='Effort']");
/** Presses a key on the effort slider's thumb, as a user does once it has the focus. */
async function pressOnEffort(key: string) {
  await act(async () => {
    effortThumb()!.focus();
    effortThumb()!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}

it("rests the effort thumb on the level in force when none is chosen here, and never stores it", async () => {
  // Claude's settings: a level for every model, and Opus's own, as /effort keeps them.
  serveLaunchDefaults({ model: "opus", effort: "medium", modelEfforts: { "claude-opus-5-6": "xhigh" } });
  await mountTerminal(terminal());
  await answered();
  // No model chosen: the settings' model, an alias, is its family's current one.
  expect(effortThumb()!.getAttribute("aria-valuetext")).toBe("Extra high");
  expect(host.querySelector("[data-effort]")?.textContent).toBe("Extra high");
  expect(host.querySelector("[data-effort-own]")?.textContent).toBe("From your Claude settings");
  expect(host.querySelector("[data-effort-set]")?.getAttribute("data-effort-set")).toBe("own");
  expect(payloadOf().effort).toBeUndefined();
  // Auto is where it already is: nothing changes, and the thumb stays on the level in force.
  await pressOnEffort("Home");
  expect(payloadOf().effort).toBeUndefined();
  expect(effortThumb()!.getAttribute("aria-valuetext")).toBe("Extra high");
  // A step from there chooses a level, counted from the one in force.
  await pressOnEffort("ArrowLeft");
  expect(payloadOf().effort).toBe("high");
  expect(effortThumb()!.getAttribute("aria-valuetext")).toBe("High");
  expect(host.querySelector("[data-effort-set]")?.getAttribute("data-effort-set")).toBe("here");
  expect(host.querySelector("[data-effort-own]")).toBeNull();
  // Handed back on Auto: the thumb returns to the settings' level.
  await pressOnEffort("Home");
  expect(payloadOf().effort).toBeUndefined();
  expect(effortThumb()!.getAttribute("aria-valuetext")).toBe("Extra high");
  // A model with no level of its own takes the one for every model.
  await pick("Model", "Haiku 5.5");
  expect(effortThumb()!.getAttribute("aria-valuetext")).toBe("Medium");
  // What the running session reports wins over its settings: /effort may have changed it.
  await act(async () => {
    terminalStatusStore.getState().set("t1", { state: "running" });
    usageStore.setState({ sessions: { s1: reported({ effort: "max" }) } });
  });
  expect(effortThumb()!.getAttribute("aria-valuetext")).toBe("Max");
  expect(host.querySelector("[data-effort-own]")?.textContent).toBe("Claude's own level");
});

it("reads an alias in Claude's settings as its family's newest model", async () => {
  serveLaunchDefaults({ model: "fable[1m]", modelEfforts: { "claude-fable-5-1": "low", "claude-fable-5-2": "max" } });
  await mountTerminal(terminal());
  await answered();
  expect(effortThumb()!.getAttribute("aria-valuetext")).toBe("Max");
});

it("lets the effort thumb go when a drag ends on the stop it left: the level in force still moves it", async () => {
  serveLaunchDefaults({ model: "opus", modelEfforts: { "claude-opus-5-6": "xhigh", "claude-haiku-5-5": "low" } });
  await mountTerminal(terminal());
  await answered();
  expect(effortThumb()!.getAttribute("aria-valuetext")).toBe("Extra high");
  // Six stops on 100 px, one every 20; the pointer is held as a browser holds it.
  const slider = host.querySelector<HTMLElement>("[data-slot='slider']")!;
  slider.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 10, right: 100, bottom: 10, x: 0, y: 0, toJSON: () => ({}) });
  const track = slider.querySelector<HTMLElement>("[data-slot='slider-track']")!;
  const held = new Set<number>();
  track.setPointerCapture = (id) => void held.add(id);
  track.hasPointerCapture = (id) => held.has(id);
  track.releasePointerCapture = (id) => void held.delete(id);
  const pointer = (type: string, clientX: number) => act(async () => void track.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX })));
  await pointer("pointerdown", 80);
  await pointer("pointermove", 40);
  expect(effortThumb()!.getAttribute("aria-valuetext")).toBe("Medium");
  await pointer("pointermove", 80);
  await pointer("pointerup", 80);
  // Back where it began: nothing was chosen, nothing is stored.
  expect(payloadOf().effort).toBeUndefined();
  expect(effortThumb()!.getAttribute("aria-valuetext")).toBe("Extra high");
  // Another model: the thumb goes to its level, not where the drag left it.
  await pick("Model", "Haiku 5.5");
  expect(effortThumb()!.getAttribute("aria-valuetext")).toBe("Low");
});

it("says the level a session runs at when it is another than the one chosen here", async () => {
  terminalStatusStore.getState().set("t1", { state: "running" });
  usageStore.setState({ sessions: { s1: reported({ effort: "high" }) } });
  await mountTerminal(started(terminal({ effort: "high" })));
  // The same level: nothing to add.
  expect(host.querySelector("[data-running-effort]")).toBeNull();
  // After /effort in its prompt: the level chosen here stays, the one it runs at is said.
  await act(async () => usageStore.setState({ sessions: { s1: reported({ effort: "low" }) } }));
  expect(effortThumb()!.getAttribute("aria-valuetext")).toBe("High");
  expect(host.querySelector("[data-running-effort]")?.textContent).toBe("Running at Low");
});

it("sets the effort on a slider of Claude's levels, Auto giving none", async () => {
  await mountTerminal(terminal());
  expect(effortThumb()!.getAttribute("aria-valuetext")).toBe("Default");
  expect(host.querySelector("[data-effort]")?.textContent).toBe("Default");
  expect(host.textContent).toContain("Your settings, else the model's default");
  await pressOnEffort("ArrowRight");
  expect(payloadOf().effort).toBe("low");
  expect(effortThumb()!.getAttribute("aria-valuetext")).toBe("Low");
  expect(host.textContent).not.toContain("Your settings, else the model's default");
  await pressOnEffort("End");
  expect(payloadOf().effort).toBe("max");
  expect(host.querySelector("[data-effort]")?.textContent).toBe("Max");
  await pressOnEffort("ArrowLeft");
  expect(payloadOf().effort).toBe("xhigh");
  expect(host.querySelector("[data-effort]")?.textContent).toBe("Extra high");
  await pressOnEffort("Home");
  expect(payloadOf().effort).toBeUndefined();
  expect(effortThumb()!.getAttribute("aria-valuetext")).toBe("Default");
});

it("keeps the effort thumb on the stored level after a key's step: an undo moves it back, another terminal shows its own", async () => {
  await mountTerminal(terminal());
  await pressOnEffort("ArrowRight");
  await pressOnEffort("ArrowRight");
  expect(payloadOf().effort).toBe("medium");
  // An undo puts the stored level back to what the last step left.
  await act(async () => nodesStore.getState().update("t1", { effort: "low" }));
  expect(effortThumb()!.getAttribute("aria-valuetext")).toBe("Low");
  expect(host.querySelector("[data-effort]")?.textContent).toBe("Low");
  await act(async () => nodesStore.getState().update("t1", { effort: undefined }));
  expect(effortThumb()!.getAttribute("aria-valuetext")).toBe("Default");
  // Another terminal selected: its own level, whatever the last one's thumb did.
  await pressOnEffort("End");
  await act(async () => nodesStore.getState().update("t2", { effort: "high" }));
  await act(async () => canvasStore.setState({ view: { ...canvasStore.getState().view, selectedIds: ["t2"] } }));
  const tab = editTab();
  if (tab) await act(async () => tab.click());
  expect(effortThumb()!.getAttribute("aria-valuetext")).toBe("High");
});

it("offers a running terminal a restart once its effort changes, and gives a fleet's session its own", async () => {
  terminalStatusStore.getState().set("t1", { state: "running" });
  await mountTerminal(started(terminal({ effort: "high" })));
  expect(effortThumb()!.getAttribute("aria-valuetext")).toBe("High");
  expect(restartNow()).toBeUndefined();
  await pressOnEffort("ArrowRight");
  expect(payloadOf().effort).toBe("xhigh");
  expect(restartNow()).not.toBeUndefined();
  // No effort slider for an agent Claude's levels mean nothing to.
  await mountTerminal(terminal({ agent: "codex" }));
  expect(effortThumb()).toBeNull();
  await mountFleet();
  await pressOnEffort("ArrowRight");
  expect(fleetOf().session?.effort).toBe("low");
  expect("effort" in fleetOf()).toBe(false);
});

it("shows nothing beside a terminal selected alone, and opens the panel beside it from its header's Edit", async () => {
  await mountTerminal(terminal(), ["t1"], null, false);
  await act(async () =>
    canvasStore.setState({
      nodeRects: { t1: { x: 100, y: 130, width: 400, height: 300 } },
      view: { ...canvasStore.getState().view, width: 1200, height: 800, scrollX: 0, scrollY: 0, zoom: 1 },
    }),
  );
  // No tab of its own over the canvas: the Edit is in the node's header.
  expect(host.innerHTML).toBe("");
  const edit = editTab()!;
  expect(edit.getAttribute("aria-label")).toBe("Edit Batman");
  await act(async () => pointerClick(edit));
  expect(edit.getAttribute("aria-expanded")).toBe("true");
  expect(field("Name")!.value).toBe("Batman");
  // Beside its node, on its right, its top on the node's.
  const panel = host.firstElementChild as HTMLElement;
  expect([panel.style.left, panel.style.top]).toEqual(["512px", "130px"]);
  expect(panel.className).toContain("animate-in");
  expect(panel.className).toContain("zoom-in-95");
  // Pressed again, it folds.
  await act(async () => pointerClick(edit));
  expect(edit.getAttribute("aria-expanded")).toBe("false");
  expect(host.innerHTML).toBe("");
});

it("carries the keyboard from the header's Edit into the panel, and back to it when it folds, never to the page's body (P2 #1)", async () => {
  await mountTerminal(terminal(), ["t1"], null, false);
  // Enter on the focused Edit: the panel opens, and the keyboard lands on its X.
  editTab()!.focus();
  await act(async () => editTab()!.click());
  const fold = button("Close the panel")!;
  expect(document.activeElement).toBe(fold);
  // Folded from the keyboard: back on the header's Edit.
  await act(async () => fold.click());
  expect(document.activeElement).toBe(editButton("t1"));
});

it("leaves the focus alone for a pointer's click, and when a new selection folds the panel", async () => {
  await mountTerminal(terminal(), ["t1"], null, false);
  const canvas = document.createElement("div");
  canvas.tabIndex = -1;
  document.body.append(canvas);
  canvas.focus();
  // A pointer's click opens the panel without taking the keyboard into it.
  await act(async () => pointerClick(editTab()!));
  expect(field("Name")).not.toBeNull();
  expect(document.activeElement).toBe(canvas);
  await act(async () => pointerClick(button("Close the panel")!));
  expect(document.activeElement).toBe(canvas);
  // Open from the keyboard, then folded by selecting nothing: nothing moved.
  editTab()!.focus();
  await act(async () => editTab()!.click());
  canvas.focus();
  await act(async () => canvasStore.setState({ view: { ...canvasStore.getState().view, selectedIds: [] } }));
  expect(document.activeElement).toBe(canvas);
  canvas.remove();
});

it("folds when it folds itself or another node is selected, and every node selected starts folded", async () => {
  await mountTerminal(terminal());
  expect(button("Close the panel")).not.toBeNull();
  await act(async () => button("Close the panel")!.click());
  expect(field("Name")).toBeNull();
  expect(editTab()!.getAttribute("aria-label")).toBe("Edit Batman");
  // Opened again, then another terminal selected: folded.
  await act(async () => editTab()!.click());
  expect(field("Name")).not.toBeNull();
  await act(async () => canvasStore.setState({ view: { ...canvasStore.getState().view, selectedIds: ["t2"] } }));
  expect(editTab()!.getAttribute("aria-label")).toBe("Edit Cyborg");
  expect(field("Name")).toBeNull();
  // The first one again, after none: folded too.
  await act(async () => editTab()!.click());
  await act(async () => canvasStore.setState({ view: { ...canvasStore.getState().view, selectedIds: [] } }));
  expect(host.innerHTML).toBe("");
  await act(async () => canvasStore.setState({ view: { ...canvasStore.getState().view, selectedIds: ["t1"] } }));
  expect(editTab()!.getAttribute("aria-label")).toBe("Edit Batman");
  expect(field("Name")).toBeNull();
});

it("selects a node that is not selected alone before opening its panel, and opens it once the selection shows", async () => {
  await mountTerminal(terminal(), ["t1", "t2"], null, false);
  const updateScene = vi.fn();
  canvasStore.setState({ api: { updateScene } as unknown as ExcalidrawImperativeAPI });
  await act(async () => pointerClick(editButton("t2")!));
  expect(updateScene).toHaveBeenCalledWith({ appState: { selectedElementIds: { t2: true }, selectedGroupIds: {} } });
  // Not before: the panel of a node not selected alone folds at once.
  expect(editPanelStore.getState().openFor).toBeNull();
  await act(async () => canvasStore.setState({ view: { ...canvasStore.getState().view, selectedIds: ["t2"] } }));
  expect(editPanelStore.getState().openFor).toBe("t2");
  expect(field("Name")!.value).toBe("Cyborg");
});

it("has no Edit in a node's header in reading mode, where the panel does not show", async () => {
  await mountTerminal(terminal(), ["t1"], "reading", false);
  expect(editButton("t1")).toBeNull();
  expect(editButton("t2")).toBeNull();
});

// The lists of a Claude terminal: skills, plugins, MCP servers, subagents.
const item = (id: string, extra: Partial<ExtensionItem> = {}): ExtensionItem => ({ id, name: id, source: "user", enabled: true, ...extra });
const EXTENSIONS: ClaudeExtensions = {
  skills: [item("commit", { description: "Write the commit message" }), item("review", { enabled: false })],
  plugins: [item("figma@claude", { name: "figma", enabled: false })],
  mcp: [item("github", { description: "http · api.github.com", source: "project" })],
  agents: [item("planner", { source: "local" })],
};

let listCalls: unknown[] = [];
/** Answers `claude_extensions` (the other commands, a node's save, get nothing). */
function serveExtensions(answer: () => ClaudeExtensions = () => EXTENSIONS) {
  listCalls = [];
  mockIPC((cmd, args) => {
    if (cmd !== "claude_extensions") return undefined;
    listCalls.push(args);
    return answer();
  });
}

const tabs = () => [...host.querySelectorAll<HTMLButtonElement>("[role='tab']")];
const tab = (name: string) => tabs().find((b) => b.textContent === name);
const checkbox = (name: string) => host.querySelector<HTMLButtonElement>(`button[role='switch'][aria-label="${name}"]`);
const restartNow = () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Restart now");
/** Lets the answer of a command arrive. */
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

async function openTab(name: string) {
  await act(async () => tab(name)!.click());
  await settle();
}

it("offers a Codex terminal its own Skills, Plugins and MCP lists, and no Subagents", async () => {
  serveExtensions();
  await mountTerminal(terminal({ agent: "codex" }));
  expect(tabs().map((b) => b.textContent)).toEqual(["General", "Skills", "Plugins", "MCP"]);
});

it("offers a terminal other than Claude or Codex its General page only", async () => {
  serveExtensions();
  await mountTerminal(terminal({ agent: "gemini" }));
  expect(tabs()).toHaveLength(0);
  expect(field("Name")!.value).toBe("Batman");
  expect(host.querySelector("[data-folder]")).not.toBeNull();
  // No tabs, no note about Claude: what Gemini does not do is in one fold at the panel's end.
  expect(host.textContent).not.toContain("can be chosen for Claude terminals");
  expect(host.querySelector("[data-not-on] button")!.textContent).toBe("Not on Gemini");
  await settle();
  expect(listCalls).toEqual([]);
});

it("reads a Claude terminal's lists once a list tab opens, from its folder and its profile's", async () => {
  serveExtensions();
  accountsStore.setState({ profiles: [{ id: "p1", name: "Work", configDir: "C:/profiles/work" }], loaded: true });
  await mountTerminal(terminal({ accountId: "p1" }));
  expect(tabs().map((b) => b.textContent)).toEqual(["General", "Skills", "Plugins", "MCP", "Sub-agents"]);
  // The five fit the panel: their strip never scrolls (a scroller drew a scrollbar beside them).
  expect(host.querySelector("[role='tablist']")!.className).not.toMatch(/overflow/);
  await settle();
  expect(listCalls).toEqual([]);
  await openTab("Skills");
  expect(listCalls).toEqual([{ cwd: "D:/work/api", configDir: "C:/profiles/work" }]);
  const commit = host.querySelector("[data-extension='commit']")!;
  expect(commit.textContent).toContain("Write the commit message");
  expect(commit.textContent).toContain("user");
  // One call brings the four lists.
  await openTab("MCP");
  expect(listCalls).toHaveLength(1);
  expect(host.querySelector("[data-extension='github']")?.textContent).toContain("http · api.github.com");
  expect(host.querySelector("[data-extension='github']")?.textContent).toContain("project");
});

it("reads the lists again when the terminal's folder or profile changes", async () => {
  serveExtensions();
  accountsStore.setState({ profiles: [{ id: "p1", name: "Work", configDir: "C:/profiles/work" }], loaded: true });
  await mountTerminal(terminal());
  await openTab("Skills");
  await act(async () => nodesStore.getState().update("t1", { cwd: "D:/work/web" }));
  await settle();
  await act(async () => nodesStore.getState().update("t1", { accountId: "p1" }));
  await settle();
  expect(listCalls).toEqual([
    { cwd: "D:/work/api", configDir: null },
    { cwd: "D:/work/web", configDir: null },
    { cwd: "D:/work/web", configDir: "C:/profiles/work" },
  ]);
});

// A `claude` started by hand after a `cd`: its status line names the folder it was launched in.
const runningNote = () => host.querySelector("[data-running-folder]");

it("reads the four lists from the folder Claude runs in while its run is live, and from the saved folder once Claude left its shell", async () => {
  serveExtensions(() => ({ skills: [], plugins: [], mcp: [], agents: [] }));
  terminalStatusStore.getState().set("t1", { state: "running" });
  usageStore.setState({ sessions: { s1: reported({ folder: "D:/work/wt/upload" }) } });
  await mountTerminal(terminal());
  // The Folder row keeps the saved folder (the next launch starts there) and says where Claude runs.
  expect(host.querySelector("[data-folder]")?.textContent).toBe("D:/work/api");
  expect(runningNote()?.textContent).toBe("Claude is running in upload");
  expect(runningNote()?.getAttribute("title")).toBe("D:/work/wt/upload");
  await openTab("Skills");
  expect(listCalls).toEqual([{ cwd: "D:/work/wt/upload", configDir: null }]);
  // The empty list names the folder it was read from.
  expect(host.textContent).toContain("No skills in upload or your Claude folder");
  for (const kind of ["Plugins", "MCP", "Sub-agents"]) await openTab(kind);
  expect(host.textContent).toContain("No sub-agent files in upload or your Claude folder");
  // One call brings the four lists: they all come from the live folder.
  expect(listCalls).toHaveLength(1);

  // Claude exits; its shell lives on (SessionEnd): the saved folder again, though the terminal still runs.
  await act(async () => agentActivityStore.setState({ activities: { t1: { activity: "idle", since: Date.now(), left: true } } }));
  await settle();
  expect(listCalls).toEqual([
    { cwd: "D:/work/wt/upload", configDir: null },
    { cwd: "D:/work/api", configDir: null },
  ]);
  expect(host.textContent).toContain("No sub-agent files in api or your Claude folder");
  await openTab("General");
  expect(runningNote()).toBeNull();
});

it("reads the saved folder when the terminal stopped, or before the live run's first status line", async () => {
  serveExtensions();
  usageStore.setState({ sessions: { s1: reported({ folder: "D:/work/wt/upload" }) } });
  // Stopped: what its last run reported no longer says where Claude runs.
  await mountTerminal(terminal());
  expect(runningNote()).toBeNull();
  await openTab("Skills");
  expect(listCalls).toEqual([{ cwd: "D:/work/api", configDir: null }]);
  // Relaunched from the app: nothing it reported before counts until the new run's first status line.
  await act(async () => {
    markLaunch("t1", 10);
    terminalStatusStore.getState().set("t1", { state: "running" });
  });
  await settle();
  expect(listCalls).toHaveLength(1);
  // The new run reports another folder: the lists follow it.
  await act(async () => usageStore.setState({ sessions: { ...usageStore.getState().sessions, s2: reported({ sessionId: "s2", folder: "D:/work/web", at: 20 }) } }));
  await settle();
  expect(listCalls).toEqual([
    { cwd: "D:/work/api", configDir: null },
    { cwd: "D:/work/web", configDir: null },
  ]);
  // The terminal stops: the saved folder again.
  await act(async () => terminalStatusStore.getState().set("t1", { state: "exited", code: 0 }));
  await settle();
  expect(listCalls[listCalls.length - 1]).toEqual({ cwd: "D:/work/api", configDir: null });
});

it("keeps the saved folder when Claude names it spelled otherwise: no second read, no note", async () => {
  serveExtensions();
  terminalStatusStore.getState().set("t1", { state: "running" });
  usageStore.setState({ sessions: { s1: reported({ folder: "D:\\Work\\API\\" }) } });
  await mountTerminal(terminal());
  expect(runningNote()).toBeNull();
  await openTab("Skills");
  await openTab("MCP");
  expect(listCalls).toEqual([{ cwd: "D:/work/api", configDir: null }]);
});

// Under a list read from the folder Claude runs in: a change is kept on the terminal, by name, for its next launch.
const liveChoice = () => host.querySelectorAll("[data-live-choice]");
const buttonNamed = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text);

it("says once, under the lists of the folder Claude runs in, that changes are for the next launch in the saved folder", async () => {
  serveExtensions();
  terminalStatusStore.getState().set("t1", { state: "running" });
  usageStore.setState({ sessions: { s1: reported({ folder: "D:/work/wt/upload" }) } });
  await mountTerminal(terminal({ sessionId: CONVERSATION }));
  await openTab("Skills");
  expect(liveChoice()).toHaveLength(1);
  expect(liveChoice()[0].textContent).toBe("Saved by name. The next start is in api: only items of the same name change there");
  expect(liveChoice()[0].getAttribute("title")).toBe("D:/work/api");
  // Not on a row: once, under the list.
  expect(host.querySelector("[data-extension='commit'] [data-live-choice]")).toBeNull();
  // Not "when the agent restarts": a restart starts in api, not where Claude runs.
  expect(host.textContent).not.toContain("Changes apply when the agent restarts");

  // A switch is kept on the terminal, by name; the restart it offers starts in api, and the line stays.
  await act(async () => checkbox("commit")!.click());
  expect(payloadOf().extensions).toEqual({ skillsOff: ["commit"] });
  expect(host.textContent).toContain("Running with the old choices");
  expect(liveChoice()).toHaveLength(1);
  expect(buttonNamed("Restart in api")).toBeDefined();
  expect(restartNow()).toBeUndefined();
  await openTab("Plugins");
  expect(liveChoice()).toHaveLength(1);

  // Claude leaves its shell: the lists are the saved folder's again, and the line is the usual one.
  await act(async () => agentActivityStore.setState({ activities: { t1: { activity: "idle", since: Date.now(), left: true } } }));
  await settle();
  expect(liveChoice()).toHaveLength(0);
  expect(restartNow()).toBeDefined();
});

it("keeps the usual line under the lists while Claude runs in the saved folder", async () => {
  serveExtensions();
  terminalStatusStore.getState().set("t1", { state: "running" });
  usageStore.setState({ sessions: { s1: reported({ folder: "D:/work/api" }) } });
  await mountTerminal(terminal());
  await openTab("Skills");
  expect(liveChoice()).toHaveLength(0);
  expect(host.textContent).toContain("Changes apply when the agent restarts");
});

// "Make upload this terminal's folder": the folder a `claude` started by hand runs in becomes the terminal's own.
const OWN_CONVERSATION = "0b9c4b5e-6f1a-4c39-9d2e-8f6c2d1a7e10";
const HAND_STARTED = "6c1f0e2a-3b4d-4e5f-8a9b-0c1d2e3f4a5b";
const adoptButton = () => buttonNamed("Make upload this terminal's folder");

it("makes the folder Claude runs in the terminal's own, on the conversation it runs there, with nothing left to restart", async () => {
  const info = vi.spyOn(toast, "info");
  terminalStatusStore.getState().set("t1", { state: "running" });
  usageStore.setState({ sessions: { [HAND_STARTED]: reported({ sessionId: HAND_STARTED, folder: "D:/work/wt/upload" }) } });
  await mountTerminal(started(terminal({ title: "Claude · api", sessionId: OWN_CONVERSATION })));
  expect(runningNote()?.textContent).toBe("Claude is running in upload");
  // The whole path is in the app's hint, which the keyboard reaches too: no native title.
  expect(adoptButton()?.hasAttribute("title")).toBe(false);
  await act(async () => tabTo(adoptButton()!));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 450)));
  expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("D:/work/wt/upload");
  await act(async () => adoptButton()!.click());
  // Its default title follows the folder; the conversation is the one Claude runs, never a new one.
  expect(payloadOf()).toMatchObject({ cwd: "D:/work/wt/upload", title: "Claude · upload", sessionId: HAND_STARTED });
  // Its running Claude's launch, in the folder it runs in: no restart is offered for the folder.
  expect(payloadOf().launched).toEqual({ ...launchSettingsOf(terminal()), cwd: "D:/work/wt/upload" });
  expect(host.querySelector("[data-folder]")?.textContent).toBe("D:/work/wt/upload");
  expect(runningNote()).toBeNull();
  expect(adoptButton()).toBeUndefined();
  expect(host.querySelector("[data-folder-move]")).toBeNull();
  expect(restartNow()).toBeUndefined();
  expect(host.textContent).not.toContain("Running with the settings it started with");
  expect(info).toHaveBeenCalledWith("This terminal's folder is now upload", { description: "Its next start resumes that conversation" });
  // Nothing restarted: Claude goes on where it runs.
  expect(resumeTerminal).not.toHaveBeenCalled();
  info.mockRestore();
});

it("keeps the terminal's own conversation, and a title the user gave, when Claude runs that one in the other folder", async () => {
  terminalStatusStore.getState().set("t1", { state: "running" });
  usageStore.setState({ sessions: { [OWN_CONVERSATION]: reported({ sessionId: OWN_CONVERSATION, folder: "D:/work/wt/upload" }) } });
  await mountTerminal(started(terminal({ sessionId: OWN_CONVERSATION })));
  await act(async () => adoptButton()!.click());
  expect(payloadOf()).toMatchObject({ cwd: "D:/work/wt/upload", title: "Batman · api", sessionId: OWN_CONVERSATION });
  expect(runningNote()).toBeNull();
});

it("offers no adoption for a fixed folder", async () => {
  terminalStatusStore.getState().set("t1", { state: "running" });
  usageStore.setState({ sessions: { s1: reported({ folder: "D:/work/wt/upload" }) } });
  await mountTerminal(terminal({ cwd: "D:/wt/batman" }));
  expect(adoptButton()).toBeDefined();
  await inMission("en_cours");
  expect(runningNote()?.textContent).toBe("Claude is running in upload");
  expect(adoptButton()).toBeUndefined();
});

it("turns a skill off for this terminal alone, and a plugin the user's settings leave off on", async () => {
  serveExtensions();
  await mountTerminal(terminal());
  await openTab("Skills");
  // No profile: the default Claude folder.
  expect(listCalls).toEqual([{ cwd: "D:/work/api", configDir: null }]);
  expect(host.querySelector("input[aria-label='Search skills']")).toBeNull();
  expect(checkbox("commit")!.getAttribute("aria-checked")).toBe("true");
  await act(async () => checkbox("commit")!.click());
  expect(payloadOf().extensions).toEqual({ skillsOff: ["commit"] });
  expect(checkbox("commit")!.getAttribute("aria-checked")).toBe("false");
  await act(async () => checkbox("commit")!.click());
  expect(payloadOf().extensions).toBeUndefined();
  await openTab("Plugins");
  expect(checkbox("figma")!.getAttribute("aria-checked")).toBe("false");
  await act(async () => checkbox("figma")!.click());
  expect(payloadOf().extensions).toEqual({ plugins: { "figma@claude": true } });
  expect(host.textContent).toContain("Changes apply when the agent restarts");
  // A stopped terminal starts with the choice anyway: nothing to restart.
  expect(restartNow()).toBeUndefined();
});

it("shows a sub-agent's pick under Runs with, on Codex as on Claude, and nothing for a terminal without one", async () => {
  serveExtensions();
  await mountTerminal(terminal({ agent: "codex", extras: { skills: ["deploy", "review"], mcpServers: [] } }));
  const picked = host.querySelector("[data-extras]")!;
  expect(picked.textContent).toContain("Skills: deploy, review");
  expect(picked.textContent).toContain("MCP servers: none");
  // A kind left out is its CLI's defaults: not shown, said under the row.
  expect(picked.textContent).not.toContain("Plugins");
  expect(host.textContent).toContain("Kinds not listed follow its own settings");
  await mountTerminal(terminal());
  expect(host.querySelector("[data-extras]")).toBeNull();
});

it("shows a Claude sub-agent's lists as its spawner's pick leaves them, the switches on top of it", async () => {
  serveExtensions();
  await mountTerminal(terminal({ extras: { skills: ["review"], plugins: ["figma@claude"] } }));
  await openTab("Skills");
  expect(host.textContent).toContain("Chosen by the agent that opened it: what it left out is off");
  // Left out by the pick: off, no switch, and why.
  const commit = checkbox("commit")!;
  expect(commit.getAttribute("aria-checked")).toBe("false");
  expect(commit.disabled).toBe(true);
  expect(host.querySelector("[data-extension='commit']")?.textContent).toContain("Left out by the agent that opened it");
  // Picked, though the user's settings turn it off: on, and switched off here like any other.
  const review = checkbox("review")!;
  expect(review.getAttribute("aria-checked")).toBe("true");
  await act(async () => review.click());
  expect(payloadOf().extensions).toEqual({ skillsOff: ["review"] });
  await openTab("Plugins");
  expect(checkbox("figma")!.getAttribute("aria-checked")).toBe("true");
  // Put back as the pick has it, a plugin's switch is forgotten.
  await act(async () => checkbox("figma")!.click());
  expect(payloadOf().extensions).toEqual({ skillsOff: ["review"], plugins: { "figma@claude": false } });
  await act(async () => checkbox("figma")!.click());
  expect(payloadOf().extensions).toEqual({ skillsOff: ["review"] });
});

it("keeps an item the user's own settings turn off, off and disabled, and says why", async () => {
  serveExtensions();
  await mountTerminal(terminal());
  await openTab("Skills");
  const review = checkbox("review")!;
  expect(review.disabled).toBe(true);
  expect(review.getAttribute("aria-checked")).toBe("false");
  expect(document.getElementById(review.getAttribute("aria-describedby")!)?.textContent).toBe("Off in your Claude settings");
  // Said in the row itself, not only on hover.
  expect(host.querySelector("[data-extension='review']")?.textContent).toContain("Off in your Claude settings");
  // Whole: its disabled checkbox takes no focus that could unfold a cut line, so it is never cut (P2 #20).
  const reason = document.getElementById(review.getAttribute("aria-describedby")!)!;
  expect(reason.className).not.toContain("truncate");
  expect(reason.hasAttribute("title")).toBe(false);
  await act(async () => review.click());
  expect(payloadOf().extensions).toBeUndefined();
});

it("lists a plugin's MCP server, off with its plugin, and says connectors aren't listed", async () => {
  serveExtensions(() => ({
    ...EXTENSIONS,
    mcp: [
      item("plugin_stripe_stripe", { name: "stripe", source: "plugin", description: "stripe · http · mcp.stripe.com" }),
      item("plugin_figma_figma", { name: "figma", source: "plugin", enabled: false }),
    ],
  }));
  await mountTerminal(terminal());
  await openTab("MCP");
  expect(host.textContent).toContain("claude.ai connectors aren't listed here");
  const figma = checkbox("figma")!;
  expect(figma.disabled).toBe(true);
  expect(document.getElementById(figma.getAttribute("aria-describedby")!)?.textContent).toBe("Its plugin is off: turn it on in Plugins first");
  // Turned off, it is stored under its tools' prefix, the name its deny rule takes.
  await act(async () => checkbox("stripe")!.click());
  expect(payloadOf().extensions).toEqual({ mcpOff: ["plugin_stripe_stripe"] });
});

it("searches a long list, and keeps the keys typed there from the canvas", async () => {
  const skills = Array.from({ length: 9 }, (_, i) => item(`skill-${i + 1}`));
  serveExtensions(() => ({ ...EXTENSIONS, skills }));
  await mountTerminal(terminal());
  await openTab("Skills");
  const search = host.querySelector<HTMLInputElement>("input[aria-label='Search skills']")!;
  const seen: string[] = [];
  host.addEventListener("keydown", (e) => seen.push(e.key));
  // Backspace on the canvas would delete the terminal.
  for (const key of ["Backspace", "Delete", "a"]) search.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  expect(seen).toEqual([]);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "skill-3");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect([...host.querySelectorAll("[data-extension]")].map((row) => row.getAttribute("data-extension"))).toEqual(["skill-3"]);
  // Escape clears the search, and stays in the field too.
  await act(async () => search.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  expect(seen).toEqual([]);
  expect(host.querySelectorAll("[data-extension]")).toHaveLength(9);
  expect(nodesStore.getState().nodes.t1).toBeDefined();
});

const buttonText = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text);
const onCount = () => host.querySelector("[role='tabpanel'][data-state='active'] p[role='status']")?.textContent;
/** The terminal's changes stored from now on, one entry each. */
function watchStores() {
  const stored: unknown[] = [];
  const stop = nodesStore.subscribe((state, previous) => {
    if (state.nodes.t1 !== previous.nodes.t1) stored.push(state.nodes.t1);
  });
  return { stored, stop };
}
/** Types into a list's search, as the field's own input event does. */
async function search(value: string) {
  const field = host.querySelector<HTMLInputElement>("input[aria-label^='Search']")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("turns every skill off, then on, in one change each, leaving one the user's settings turn off as it is", async () => {
  serveExtensions(() => ({ ...EXTENSIONS, skills: [item("commit"), item("deploy"), item("review", { enabled: false })] }));
  await mountTerminal(terminal());
  await openTab("Skills");
  expect(onCount()).toBe("2 of 3 on");
  // Everything a choice can turn on is on: nothing to select.
  expect(buttonText("Select all")!.disabled).toBe(true);
  expect(buttonText("Unselect all")!.disabled).toBe(false);
  // The button's name is its text: in the panel's toolbar it is its word alone, no icon beside it.
  expect(buttonText("Unselect all")!.textContent).toBe("Unselect all");
  expect(buttonText("Unselect all")!.querySelector("svg")).toBeNull();

  const { stored, stop } = watchStores();
  await act(async () => buttonText("Unselect all")!.click());
  expect(payloadOf().extensions).toEqual({ skillsOff: ["commit", "deploy"] });
  expect(stored).toHaveLength(1);
  expect(noteChoiceChange).toHaveBeenCalledTimes(1);
  expect(noteChoiceChange).toHaveBeenCalledWith("t1", undefined);
  expect(onCount()).toBe("0 of 3 on");
  expect(buttonText("Unselect all")!.disabled).toBe(true);
  expect(checkbox("review")!.getAttribute("aria-checked")).toBe("false");

  await act(async () => buttonText("Select all")!.click());
  // Back to the user's setup: nothing stored, and "review" still off.
  expect(payloadOf().extensions).toBeUndefined();
  expect(stored).toHaveLength(2);
  expect(noteChoiceChange).toHaveBeenCalledTimes(2);
  expect(noteChoiceChange).toHaveBeenLastCalledWith("t1", { skillsOff: ["commit", "deploy"] });
  expect(checkbox("review")!.getAttribute("aria-checked")).toBe("false");
  expect(onCount()).toBe("2 of 3 on");
  stop();
});

it("turns every plugin on or off, one the user's settings leave off included", async () => {
  serveExtensions(() => ({ ...EXTENSIONS, plugins: [item("codex@openai", { name: "codex" }), item("figma@claude", { name: "figma", enabled: false })] }));
  await mountTerminal(terminal());
  await openTab("Plugins");
  expect(onCount()).toBe("1 of 2 on");
  await act(async () => buttonText("Select all")!.click());
  expect(payloadOf().extensions).toEqual({ plugins: { "figma@claude": true } });
  expect(onCount()).toBe("2 of 2 on");
  expect(buttonText("Select all")!.disabled).toBe(true);
  // figma goes back to what the settings give, and drops out of the choice.
  await act(async () => buttonText("Unselect all")!.click());
  expect(payloadOf().extensions).toEqual({ plugins: { "codex@openai": false } });
  expect(checkbox("codex")!.getAttribute("aria-checked")).toBe("false");
  expect(checkbox("figma")!.getAttribute("aria-checked")).toBe("false");
  expect(buttonText("Unselect all")!.disabled).toBe(true);
  expect(noteChoiceChange).toHaveBeenCalledTimes(2);
});

it("switches only the items a search shows, and counts those", async () => {
  const skills = Array.from({ length: 9 }, (_, i) => item(`skill-${i + 1}`));
  serveExtensions(() => ({ ...EXTENSIONS, skills }));
  await mountTerminal(terminal({ extensions: { skillsOff: ["skill-5"] } }));
  await openTab("Skills");
  expect(onCount()).toBe("8 of 9 on");
  await search("skill-3");
  expect(onCount()).toBe("1 shown, 1 on");
  await act(async () => buttonText("Unselect all")!.click());
  expect(payloadOf().extensions).toEqual({ skillsOff: ["skill-5", "skill-3"] });
  expect(onCount()).toBe("1 shown, 0 on");
  expect(buttonText("Unselect all")!.disabled).toBe(true);
  // Nothing shown: nothing to count or switch.
  await search("nothing like it");
  expect(buttonText("Select all")).toBeUndefined();
  await search("");
  expect(onCount()).toBe("7 of 9 on");
  expect(buttonText("Select all")!.disabled).toBe(false);
});

it("disables both when a choice can switch nothing shown, and keeps the keyboard on the canvas", async () => {
  serveExtensions(() => ({ ...EXTENSIONS, skills: [item("commit", { enabled: false }), item("review", { enabled: false })] }));
  await mountTerminal(terminal());
  await openTab("Skills");
  expect(onCount()).toBe("0 of 2 on");
  expect(buttonText("Select all")!.disabled).toBe(true);
  expect(buttonText("Unselect all")!.disabled).toBe(true);
  // A press on the toolbar, a disabled button's included, doesn't take the focus.
  const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  buttonText("Select all")!.dispatchEvent(press);
  expect(press.defaultPrevented).toBe(true);
  await act(async () => buttonText("Select all")!.click());
  expect(payloadOf().extensions).toBeUndefined();
  expect(noteChoiceChange).not.toHaveBeenCalled();
});

it("scrolls a list under the wheel rather than the canvas, unless Ctrl zooms", async () => {
  serveExtensions();
  await mountTerminal(terminal());
  await openTab("Skills");
  const wheels: WheelEvent[] = [];
  host.addEventListener("wheel", (e) => wheels.push(e));
  const row = host.querySelector("[data-extension='commit']")!;
  row.dispatchEvent(new WheelEvent("wheel", { deltaY: 40, bubbles: true }));
  expect(wheels).toHaveLength(0);
  // happy-dom's WheelEvent is no MouseEvent: it drops ctrlKey from its init.
  const zoom = new WheelEvent("wheel", { deltaY: 40, bubbles: true });
  Object.defineProperty(zoom, "ctrlKey", { value: true });
  row.dispatchEvent(zoom);
  expect(wheels).toHaveLength(1);
});

it("says when a list cannot be read, reads it again, and says when it is empty", async () => {
  let fail = true;
  serveExtensions(() => {
    if (fail) throw new Error("no access");
    return { ...EXTENSIONS, agents: [] };
  });
  await mountTerminal(terminal());
  await openTab("Sub-agents");
  expect(host.querySelector("[role='alert']")?.textContent).toContain("Could not read the list");
  expect(host.querySelector("[role='alert']")?.textContent).toContain("Check that the folder can be read, then try again");
  expect(host.querySelector("[role='alert']")?.textContent).toContain("no access");
  const retry = [...host.querySelectorAll("button")].find((b) => b.textContent === "Try again")!;
  // The retry does not take the keyboard off the canvas.
  const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  retry.dispatchEvent(press);
  expect(press.defaultPrevented).toBe(true);
  fail = false;
  await act(async () => retry.click());
  await settle();
  expect(listCalls).toHaveLength(2);
  expect(host.textContent).toContain("No sub-agent files in api or your Claude folder");
  expect(host.textContent).not.toContain("Changes apply");
});

it("offers to restart a running terminal whose choice is no longer the one it started with", async () => {
  serveExtensions();
  terminalStatusStore.getState().set("t1", { state: "running" });
  await mountTerminal(terminal({ sessionId: CONVERSATION }));
  await openTab("Skills");
  expect(restartNow()).toBeUndefined();
  await act(async () => checkbox("commit")!.click());
  expect(restartNow()).toBeDefined();
  // A list's switch restarts it when the panel folds, one restart for the list read through; "Restart now" does it at once.
  expect(host.textContent).toContain("Restarts with the new settings when this panel closes");
  // Back to what it started with: nothing to restart.
  await act(async () => checkbox("commit")!.click());
  expect(restartNow()).toBeUndefined();
  await act(async () => checkbox("commit")!.click());
  await act(async () => restartNow()!.click());
  expect(resumeTerminal).toHaveBeenCalledWith("t1");
  expect(restartNow()).toBeUndefined();
});

// The fleet: a node of its own, its Claude session nested in its payload.
const fleetSession = (overrides: Partial<TerminalPayload> = {}): TerminalPayload =>
  terminal({ name: "Fleet", title: "Fleet", role: "orchestrator", cwd: "D:/work/api", ...overrides });
const fleetOf = () => (nodesStore.getState().nodes.f1 as { payload: FleetPayload }).payload;

/** Selects the fleet alone and, unless told not to, opens its panel from its header's Edit. */
async function mountFleet(payload: FleetPayload = { name: "Fleet", session: fleetSession() }, opened = true) {
  nodesStore.setState({
    nodes: {
      f1: { workspaceId: "w", kind: "fleet", payload },
      t1: { workspaceId: "w", kind: "terminal", payload: terminal() },
    },
  });
  canvasStore.setState({ drawnSelection: [], view: { ...EMPTY_VIEW, mode: null, selectedIds: ["f1"] } });
  await act(async () => root.render(<SelectionPanel />));
  if (opened) await act(async () => editTab()!.click());
}

it("gives a Fleet its header's Edit, named after it, and opens its panel from there", async () => {
  await mountFleet(undefined, false);
  expect(editTab()!.getAttribute("aria-label")).toBe("Edit Fleet");
  expect(field("Name")).toBeNull();
  await act(async () => editTab()!.click());
  expect(host.textContent).toContain("Edit Fleet");
  expect(field("Name")!.value).toBe("Fleet");
  // Its session's folder and model, shown; no copy of a fleet,
  // and neither permissions nor an account: a fleet is the manager, its own rules come with its role.
  expect(host.querySelector("[data-folder]")?.textContent).toBe("D:/work/api");
  expect(select("Model")!.textContent).toBe("Your plan's default model");
  expect(select("Shell")).not.toBeNull();
  expect(select("Permissions")).toBeNull();
  expect(button("Close the Fleet")).toBeNull();
  expect(button("Duplicate")).toBeNull();
  expect(host.textContent).toContain("Runs with");
  // Said in the fleet's words, never the code's.
  expect(host.textContent?.toLowerCase()).not.toContain("orchestrator");
  expect(tabs().map((b) => b.textContent)).toEqual(["General", "Skills", "Plugins", "MCP", "Sub-agents"]);
});

it("renames a fleet on its node; its X closes the panel, not the fleet", async () => {
  await mountFleet();
  await typeInto(field("Name")!, "  Atlas ");
  expect(fleetOf().name).toBe("Atlas");
  // Its session keeps the name it had: only the node was renamed.
  expect(fleetOf().session?.name).toBe("Fleet");
  await typeInto(field("Name")!, "   ");
  expect(fleetOf().name).toBe("Atlas");
  await act(async () => button("Close the panel")!.click());
  expect(editPanelStore.getState().openFor).toBeNull();
  expect(requestCloseFleet).not.toHaveBeenCalled();
  expect(requestClose).not.toHaveBeenCalled();
});

it("keeps a fleet in its project: its folder has no Change button, and says why", async () => {
  await mountFleet();
  expect(button("Change folder")).toBeNull();
  expect(host.textContent).toContain("Missions branch from this project");
  expect(button("Copy the path")).not.toBeNull();
  await act(async () => canvasStore.setState({ view: { ...canvasStore.getState().view, selectedIds: ["t1"] } }));
  await act(async () => editTab()!.click());
  expect(button("Change folder")).not.toBeNull();
});

it("sends a fleet's model back to the default on its session, not on the node", async () => {
  await mountFleet({ name: "Fleet", session: fleetSession({ model: "claude-haiku-5-5" }) });
  expect(select("Model")!.textContent).toBe("Haiku 5.5");
  await pick("Model", "Your plan's default model");
  expect(fleetOf().session?.model).toBeUndefined();
  expect("model" in fleetOf()).toBe(false);
  expect(fleetOf().name).toBe("Fleet");
});

it("keeps a fleet's extension choices in its session, each toggle on top of the last", async () => {
  serveExtensions(() => ({ ...EXTENSIONS, skills: [item("commit"), item("deploy"), item("review")] }));
  await mountFleet();
  await openTab("Skills");
  // Read from the fleet's session: its folder, and its profile's.
  expect(listCalls).toEqual([{ cwd: "D:/work/api", configDir: null }]);
  await act(async () => checkbox("commit")!.click());
  await act(async () => checkbox("deploy")!.click());
  expect(fleetOf().session?.extensions).toEqual({ skillsOff: ["commit", "deploy"] });
  // Nothing lands on the node itself, and the rest of the node is as it was.
  expect("extensions" in fleetOf()).toBe(false);
  expect(fleetOf().name).toBe("Fleet");
  expect(fleetOf().session).toMatchObject({ cwd: "D:/work/api", role: "orchestrator", agent: "claude" });
  expect(noteChoiceChange).toHaveBeenNthCalledWith(1, "f1", undefined);
  expect(checkbox("commit")!.getAttribute("aria-checked")).toBe("false");
  // A choice already stored in the session is the one a toggle starts from.
  await act(async () => checkbox("commit")!.click());
  expect(fleetOf().session?.extensions).toEqual({ skillsOff: ["deploy"] });
  await act(async () => checkbox("deploy")!.click());
  expect(fleetOf().session?.extensions).toBeUndefined();
});

/** dummyPlane's own server, as Rust lists it: once, fixed. */
const OWN_SERVER_ROW = item("dummyplane", { source: "app", fixed: "own" });

it("lists the mission's own MCP server once, fixed and on, so it cannot be switched off from the MCP tab", async () => {
  serveExtensions(() => ({ ...EXTENSIONS, mcp: [OWN_SERVER_ROW, item("dummyplane", { description: "http · 127.0.0.1" }), item("DummyPlane"), item("github")] }));
  await mountFleet();
  await openTab("MCP");
  expect([...host.querySelectorAll("[data-extension]")].map((row) => row.getAttribute("data-extension"))).toEqual(["dummyplane", "github"]);
  const own = checkbox("dummyplane")!;
  expect(own.disabled).toBe(true);
  expect(own.getAttribute("aria-checked")).toBe("true");
  expect(document.getElementById(own.getAttribute("aria-describedby")!)?.textContent).toBe("The Fleet's mission server is always on");
  expect(host.querySelector("[data-extension='dummyplane']")?.textContent).toContain("dummyPlane");
  // "Unselect all" turns off what can be switched: the mission's server is not.
  await act(async () => buttonText("Unselect all")!.click());
  expect(fleetOf().session?.extensions).toEqual({ mcpOff: ["github"] });
  expect(onCount()).toBe("1 of 2 on");
});

it("shows a terminal's own dummyPlane server in its words, not the fleet's", async () => {
  serveExtensions(() => ({ ...EXTENSIONS, mcp: [OWN_SERVER_ROW, item("dummyplane"), item("github")] }));
  await mountTerminal(terminal());
  await openTab("MCP");
  expect([...host.querySelectorAll("[data-extension]")].map((row) => row.getAttribute("data-extension"))).toEqual(["dummyplane", "github"]);
  expect(host.querySelector("[data-extension='dummyplane']")?.textContent).toContain("dummyPlane's tools: always on");
  expect(host.textContent).not.toContain("mission server");
});

it("lists claude.ai skills, commands and a plugin's skills, the plugin's fixed to its plugin, and says what isn't listed", async () => {
  serveExtensions(() => ({
    ...EXTENSIONS,
    skills: [
      item("anthropic-skills:pdf", { name: "pdf", source: "synced" }),
      item("chatlog", { source: "project", description: "Saves the chat log" }),
      item("codex:rescue", { source: "plugin", fixed: "plugin", plugin: "codex@openai" }),
    ],
    plugins: [item("codex@openai", { name: "codex" })],
  }));
  await mountTerminal(terminal());
  await openTab("Skills");
  expect(host.querySelector("[data-extension='anthropic-skills:pdf']")?.textContent).toContain("claude.ai");
  expect(host.textContent).toContain("Claude Code's bundled skills aren't listed here");
  const rescue = checkbox("codex:rescue")!;
  expect(rescue.disabled).toBe(true);
  expect(rescue.getAttribute("aria-checked")).toBe("true");
  expect(document.getElementById(rescue.getAttribute("aria-describedby")!)?.textContent).toBe("Comes with its plugin: switch the plugin in Plugins");
  // A claude.ai skill turns off under the name Claude's overrides take.
  await act(async () => checkbox("pdf")!.click());
  expect(payloadOf().extensions).toEqual({ skillsOff: ["anthropic-skills:pdf"] });
  // The plugin turned off for this terminal takes its skills with it.
  await openTab("Plugins");
  expect(host.textContent).toContain("run /plugin in a terminal");
  await act(async () => checkbox("codex")!.click());
  await openTab("Skills");
  expect(checkbox("codex:rescue")!.getAttribute("aria-checked")).toBe("false");
});

it("renames a fleet that has no session yet, with nothing else to edit", async () => {
  serveExtensions();
  await mountFleet({ name: "Fleet" });
  expect(tabs()).toHaveLength(0);
  expect(host.querySelector("[data-folder]")).toBeNull();
  expect(host.textContent).not.toContain("Skills, plugins and MCP servers can be chosen");
  await typeInto(field("Name")!, "Atlas");
  expect(fleetOf().name).toBe("Atlas");
  expect(host.textContent).not.toContain("Runs with");
  await settle();
  expect(listCalls).toEqual([]);
});

it("offers a running Fleet to restart on the choice it was changed to, in its own words", async () => {
  serveExtensions();
  terminalStatusStore.getState().set("f1", { state: "running" });
  await mountFleet();
  await openTab("Skills");
  expect(host.textContent).toContain("Changes apply when the Fleet restarts");
  await act(async () => checkbox("commit")!.click());
  await act(async () => restartNow()!.click());
  expect(resumeTerminal).toHaveBeenCalledWith("f1");
});

const changeButton = () => button("Change folder");
/** Presses "Change folder" and lets the picker answer. */
async function pickFolder(answer: string | null) {
  open.mockResolvedValue(answer);
  await act(async () => changeButton()!.click());
}

it("changes a terminal's folder with the native picker, from where it is now", async () => {
  await mountTerminal(terminal({ model: "claude-haiku-5-5", permission: "edits", sessionId: "old-conversation" }));
  expect(changeButton()!.textContent).toBe("Change folder");
  await pickFolder("D:\\work\\web");
  expect(open).toHaveBeenCalledWith({ directory: true, defaultPath: "D:/work/api", title: "Working folder" });
  expect(payloadOf().cwd).toBe("D:\\work\\web");
  expect(host.querySelector("[data-folder]")?.textContent).toBe("D:\\work\\web");
  // The model and what it may do are still its own: only the folder, and the conversation that went with it, changed.
  expect(payloadOf()).toMatchObject({ model: "claude-haiku-5-5", permission: "edits", name: "Batman", title: "Batman · api" });
});

it("starts a new conversation for a Claude terminal in a new folder, and says so when it moves", async () => {
  const info = vi.spyOn(toast, "info");
  await mountTerminal(terminal({ sessionId: "old-conversation", steps: [{ title: "Plan", state: "fait" }] }));
  // Not a standing note under the path: said once, when it happens.
  expect(host.textContent).not.toContain("New folder, new conversation");
  await pickFolder("D:/work/web");
  const { sessionId, steps } = payloadOf();
  expect(sessionId).toMatch(/^[0-9a-f-]{36}$/);
  expect(sessionId).not.toBe("old-conversation");
  expect(steps).toBeUndefined();
  expect(info).toHaveBeenCalledWith("New folder, new conversation", { description: "Claude keeps each conversation with its folder" });
  info.mockRestore();
});

it("moves another agent without a conversation, and has nothing to say about one", async () => {
  const info = vi.spyOn(toast, "info");
  await mountTerminal(terminal({ agent: "codex" }));
  await pickFolder("D:/work/web");
  expect(payloadOf().cwd).toBe("D:/work/web");
  expect("sessionId" in payloadOf()).toBe(false);
  expect(info).not.toHaveBeenCalled();
  info.mockRestore();
});

it("keeps the conversation when the folder picked is the one it is in, whatever the slashes or the case", async () => {
  await mountTerminal(terminal({ sessionId: "old-conversation" }));
  await pickFolder("d:\\WORK\\api\\");
  expect(payloadOf().cwd).toBe("D:/work/api");
  expect(payloadOf().sessionId).toBe("old-conversation");
  // A cancelled picker answers nothing.
  await pickFolder(null);
  expect(payloadOf().cwd).toBe("D:/work/api");
  expect(payloadOf().sessionId).toBe("old-conversation");
});

it("offers to restart a running terminal that was moved, in its Folder row, and not a stopped one", async () => {
  const restartIn = (folder: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === `Restart in ${folder}`);
  await mountTerminal(terminal({ sessionId: "old-conversation" }));
  await pickFolder("D:/work/web");
  expect(restartIn("web")).toBeUndefined();
  expect(restartNow()).toBeUndefined();
  // It starts in web: its start keeps that folder.
  await act(async () => {
    nodesStore.getState().update("t1", { launched: launchSettingsOf(payloadOf()) });
    terminalStatusStore.getState().set("t1", { state: "running" });
  });
  await pickFolder("D:/work/docs");
  expect(host.querySelector("[data-folder-move]")?.textContent).toContain("Still running in web");
  // One offer, the Folder row's: it restarts with every setting stored.
  expect(restartNow()).toBeUndefined();
  await act(async () => restartIn("docs")!.click());
  expect(resumeTerminal).toHaveBeenCalledWith("t1");
});

const mission = (state: "en_cours" | "terminee") => ({
  state,
  maxAgents: 3,
  members: [{ nodeId: "t1", name: "Batman", task: "", budgetMin: 10, linked: false, branch: "m/batman", worktree: "D:/wt/batman" }],
});
async function inMission(state: "en_cours" | "terminee") {
  await act(async () => nodesStore.setState({ nodes: { ...nodesStore.getState().nodes, o1: { workspaceId: "w", kind: "fleet", payload: { name: "Fleet", mission: mission(state) } } } }));
}

it("keeps the folder of an agent whose mission is running in its worktree, and frees it when the mission ends", async () => {
  await mountTerminal(terminal({ cwd: "D:/wt/batman" }));
  await inMission("en_cours");
  expect(changeButton()).toBeNull();
  expect(host.textContent).toContain("Fixed while its mission runs: this agent works in its own worktree");
  expect(host.textContent).not.toContain("New folder, new conversation");
  await inMission("terminee");
  expect(changeButton()).not.toBeNull();
});

it("edits the agent's name only: no session name or title field, and the stored title is kept", async () => {
  terminalStatusStore.getState().set("t1", { state: "running" });
  await mountTerminal(terminal());
  expect(field("Name")!.value).toBe("Batman");
  expect(host.querySelectorAll("input")).toHaveLength(1);
  expect(host.textContent).not.toContain("Session name");
  expect(host.textContent).not.toContain("Title");
  // Claude still gets the stored title when a new conversation starts (`-n`).
  expect(payloadOf().title).toBe("Batman · api");
});

it("shows the shell a terminal will start with, among the ones the machine has", async () => {
  agentsStore.setState({ shells: ["default", "powershell", "gitbash"] });
  await mountTerminal(terminal({ shell: "gitbash" }));
  const shell = host.querySelector<HTMLElement>("button[role='combobox'][aria-label='Shell']")!;
  expect(shell.textContent).toBe("Git Bash");
  agentsStore.setState({ shells: [] });
});

it("offers WSL to a Shell terminal, never to an agent's", async () => {
  agentsStore.setState({ shells: ["powershell", "cmd", "wsl"] });
  try {
    await mountTerminal(terminal({ agent: "shell", title: "Shell · api", shell: "powershell" }));
    expect(await optionsOf("Shell")).toEqual(["PowerShell", "Command Prompt", "WSL"]);
    await mountTerminal(terminal({ shell: "powershell" }));
    expect(await optionsOf("Shell")).toEqual(["PowerShell", "Command Prompt"]);
  } finally {
    agentsStore.setState({ shells: [] });
  }
});

/** Opens the Shell dropdown with the keyboard and picks a shell by its label, as a user does. */
const pickShell = (label: string) => pick("Shell", label);

it("picks the shell of the next launch, on a terminal and on a fleet's session", async () => {
  // Radix scrolls the chosen option into view; happy-dom has no layout to do it with.
  const scrollIntoView = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = () => undefined;
  agentsStore.setState({ shells: ["default", "powershell", "gitbash"] });
  try {
    await mountTerminal(terminal({ shell: "default" }));
    await pickShell("PowerShell");
    expect(payloadOf().shell).toBe("powershell");
    await mountFleet();
    await pickShell("Git Bash");
    expect(fleetOf().session?.shell).toBe("gitbash");
    expect("shell" in fleetOf()).toBe(false);
  } finally {
    Element.prototype.scrollIntoView = scrollIntoView;
    agentsStore.setState({ shells: [] });
  }
});

const statusGroup = () => host.querySelector<HTMLElement>("[role='group'][aria-label='Status']")!;

it("says where the agent stands now: its dot and word, the step under way, its last report and what it spent", async () => {
  terminalStatusStore.getState().set("t1", { state: "running" });
  agentActivityStore.setState({ activities: { t1: { activity: "working", since: Date.now() } } });
  usageStore.setState({ sessions: { s1: reported() } });
  const steps = [
    { title: "Plan", state: "fait" as const },
    { title: "Build", state: "en_cours" as const },
    { title: "Ship", state: "a_venir" as const },
  ];
  await mountTerminal(terminal({ steps, lastReport: { status: "blocked", summary: "Waiting for the API key" } }));
  // The same dot and word as its header's.
  expect(statusGroup().querySelector("[data-status='working']")).not.toBeNull();
  expect(statusGroup().textContent).toContain("Working");
  expect(host.querySelector("[data-step]")?.textContent).toBe("Step 2 of 3: Build");
  // The agent's own words, drawn as Markdown under their label.
  const summary = host.querySelector("[data-report-summary]")!;
  expect(summary.querySelector("span")?.textContent).toBe("Last report");
  expect(summary.querySelector("p")?.textContent).toBe("Waiting for the API key");
  expect(statusGroup().textContent).toContain("67.8 k tokens · 7 % context");
});

it("counts the steps done once none is under way, and shows no spending for a stopped agent", async () => {
  usageStore.setState({ sessions: { s1: reported() } });
  await mountTerminal(terminal({ steps: [{ title: "Plan", state: "fait" }, { title: "Ship", state: "a_venir" }] }));
  expect(host.querySelector("[data-step]")?.textContent).toBe("1 of 2 steps done");
  expect(statusGroup().textContent).toContain("Stopped");
  expect(statusGroup().textContent).not.toContain("tokens");
  expect(host.querySelector("[data-report-summary]")).toBeNull();
});

it("picks Claude's output style for this terminal alone, among Claude Code's own and its folders', and restarts a running one", async () => {
  serveLaunchDefaults({ outputStyles: [{ name: "Pirate Talk", description: "Answers like a pirate", source: "project" }] });
  terminalStatusStore.getState().set("t1", { state: "running" });
  await mountTerminal(started(terminal()));
  await answered();
  // None chosen, and its settings name none: Claude's standard style.
  expect(select("Output style")!.textContent).toBe("Default");
  expect(await optionsOf("Output style")).toEqual(["Default", "Concise", "Explanatory", "Learning", "Proactive", "Pirate Talk"]);
  expect(restartNow()).toBeUndefined();
  await pick("Output style", "Pirate Talk");
  expect(payloadOf().outputStyle).toBe("Pirate Talk");
  // A style of its folders says what it is, under the choice.
  expect(host.textContent).toContain("Answers like a pirate");
  // A launch setting like its model: the running session restarts on it.
  expect(restartNow()).toBeDefined();
  await pick("Output style", "Explanatory");
  expect(payloadOf().outputStyle).toBe("Explanatory");
  expect(host.textContent).not.toContain("Answers like a pirate");
  await pick("Output style", "Default");
  expect(payloadOf().outputStyle).toBeUndefined();
  expect(restartNow()).toBeUndefined();
});

it("names the style Claude's settings give, and offers its standard one over it", async () => {
  serveLaunchDefaults({ outputStyle: "Concise" });
  await mountTerminal(terminal());
  await answered();
  expect(select("Output style")!.textContent).toBe("Concise · your settings");
  expect(await optionsOf("Output style")).toEqual(["Concise · your settings", "Default · over your settings", "Concise", "Explanatory", "Learning", "Proactive"]);
  await pick("Output style", "Default · over your settings");
  expect(payloadOf().outputStyle).toBe("default");
  // A stored style its folders no longer hold stays offered, as it is named.
  serveLaunchDefaults({});
  await mountTerminal(terminal({ cwd: "D:/work/web", outputStyle: "Gone" }));
  await answered();
  expect(select("Output style")!.textContent).toBe("Gone");
  expect(await optionsOf("Output style")).toEqual(["Default", "Gone", "Concise", "Explanatory", "Learning", "Proactive"]);
});

it("offers the installed answer-style plugins beside Claude's styles, and stores the one picked as that plugin's ruleset", async () => {
  serveLaunchDefaults({
    answerStyles: [
      { plugin: "caveman@caveman", name: "caveman", description: "Ultra-compressed communication mode" },
      { plugin: "i-have-adhd@i-have-adhd", name: "i-have-adhd" },
    ],
  });
  terminalStatusStore.getState().set("t1", { state: "running" });
  await mountTerminal(started(terminal()));
  await answered();
  expect(await optionsOf("Output style")).toEqual(["Default", "Concise", "Explanatory", "Learning", "Proactive", "caveman · plugin", "i-have-adhd · plugin"]);
  await pick("Output style", "caveman · plugin");
  expect(payloadOf().outputStyle).toBe("skill:caveman@caveman");
  // Nothing of the plugin is switched for it: its rules are told to this session at its launch.
  expect(payloadOf().extensions).toBeUndefined();
  expect(select("Output style")!.textContent).toBe("caveman · plugin");
  expect(host.textContent).toContain("Ultra-compressed communication mode");
  // A launch setting like any style: the running session restarts on it.
  expect(restartNow()).toBeDefined();
  await pick("Output style", "i-have-adhd · plugin");
  expect(payloadOf().outputStyle).toBe("skill:i-have-adhd@i-have-adhd");
  expect(host.textContent).not.toContain("Ultra-compressed communication mode");
  // A plugin uninstalled since stays named, off the list.
  serveLaunchDefaults({});
  await mountTerminal(terminal({ cwd: "D:/work/web", outputStyle: "skill:caveman@caveman" }));
  await answered();
  expect(select("Output style")!.textContent).toBe("caveman · plugin");
  expect(await optionsOf("Output style")).toEqual(["Default", "caveman · plugin", "Concise", "Explanatory", "Learning", "Proactive"]);
});

it("says when an answer-style plugin is also switched on as a plugin: its own hooks apply whatever is chosen", async () => {
  const note = () => host.querySelector("[data-style-plugin-on]")?.textContent;
  // Its project's settings turn caveman on: "Default" here would not stop it, so the row says it.
  serveLaunchDefaults({ answerStyles: [{ plugin: "caveman@caveman", name: "caveman", pluginOn: true }, { plugin: "i-have-adhd@i-have-adhd", name: "i-have-adhd" }] });
  await mountTerminal(terminal());
  await answered();
  expect(select("Output style")!.textContent).toBe("Default");
  expect(note()).toBe("The caveman plugin is also on here: its own hooks apply whatever is chosen. Switch it in Plugins");
  // Switched off for this terminal in its Plugins tab: nothing left to say.
  await act(async () => nodesStore.getState().update("t1", { extensions: { plugins: { "caveman@caveman": false } } }));
  expect(note()).toBeUndefined();
  // Switched on for this terminal alone: said the same way.
  await act(async () => nodesStore.getState().update("t1", { extensions: { plugins: { "i-have-adhd@i-have-adhd": true, "caveman@caveman": false } } }));
  expect(note()).toBe("The i-have-adhd plugin is also on here: its own hooks apply whatever is chosen. Switch it in Plugins");
});

it("offers a plugin's own output styles only while that plugin is on for the terminal", async () => {
  const style = { name: "styleplug:Fancy Pants", description: "Speaks fancily", source: "plugin" as const, plugin: "styleplug@market", pluginOn: false };
  serveLaunchDefaults({ outputStyles: [style] });
  await mountTerminal(terminal());
  await answered();
  expect(await optionsOf("Output style")).not.toContain("styleplug:Fancy Pants");
  // Turned on for this terminal alone, in its Plugins tab: Claude then has the style, under its plugin's name.
  await act(async () => nodesStore.getState().update("t1", { extensions: { plugins: { "styleplug@market": true } } }));
  expect(await optionsOf("Output style")).toContain("styleplug:Fancy Pants");
  await pick("Output style", "styleplug:Fancy Pants");
  expect(payloadOf().outputStyle).toBe("styleplug:Fancy Pants");
  expect(host.textContent).toContain("Speaks fancily");
  // On by the user's settings but off for this terminal: not offered there.
  serveLaunchDefaults({ outputStyles: [{ ...style, pluginOn: true }] });
  await mountTerminal(terminal({ cwd: "D:/work/web", extensions: { plugins: { "styleplug@market": false } } }));
  await answered();
  expect(await optionsOf("Output style")).not.toContain("styleplug:Fancy Pants");
  await mountTerminal(terminal({ cwd: "D:/work/app" }));
  await answered();
  expect(await optionsOf("Output style")).toContain("styleplug:Fancy Pants");
});

it("has no output style row for a Fleet, a Manager or another CLI: their launch takes none", async () => {
  await mountTerminal(terminal({ agent: "codex" }));
  expect(select("Output style")).toBeNull();
  await mountTerminal(terminal({ role: "manager", fleet: "f1" }));
  expect(select("Output style")).toBeNull();
  await mountFleet();
  expect(select("Model")).not.toBeNull();
  expect(select("Output style")).toBeNull();
});

it("picks what Claude may do unasked at the next launch, and says what it opens", async () => {
  terminalStatusStore.getState().set("t1", { state: "running" });
  await mountTerminal(started(terminal()));
  // None given: Claude as the user set it up, nothing to say.
  expect(select("Permissions")!.textContent).toBe("Claude's settings");
  expect(await optionsOf("Permissions")).toEqual(["Claude's settings", "Ask first", "Edit files", "Edit and run"]);
  expect(host.textContent).not.toContain("git push blocked");
  await pick("Permissions", "Edit and run");
  expect(payloadOf().permission).toBe("work");
  expect(host.textContent).toContain("Commands run unasked; network and accounts open · git push blocked");
  expect(restartNow()).toBeDefined();
  await pick("Permissions", "Edit files");
  expect(payloadOf().permission).toBe("edits");
  expect(host.textContent).toContain("Asks before a command · git push blocked");
  // And back: none given again, the push block gone with it, and nothing left to restart.
  await pick("Permissions", "Claude's settings");
  expect("permission" in payloadOf() ? payloadOf().permission : undefined).toBeUndefined();
  expect(host.textContent).not.toContain("git push blocked");
  expect(restartNow()).toBeUndefined();
  // Codex has it too, in the same three words, and its own settings when none is given; the account is Claude's alone.
  await mountTerminal(terminal({ agent: "codex" }));
  expect(select("Permissions")!.textContent).toBe("Codex's settings");
  // No model list answered here: a name to type, as for a CLI that lists none.
  expect(field("Model")).not.toBeNull();
  expect(select("Account")).toBeNull();
});

it("picks the account of the next launch, with a new conversation, once there are profiles to pick from", async () => {
  await mountTerminal(terminal({ sessionId: "old-conversation" }));
  expect(select("Account")).toBeNull();
  const info = vi.spyOn(toast, "info");
  await act(async () => accountsStore.setState({ profiles: [{ id: "work", name: "Work", configDir: "C:/claude-work" }], loaded: true }));
  expect(select("Account")!.textContent).toBe("Default");
  await pick("Account", "Work");
  expect(payloadOf().accountId).toBe("work");
  expect(payloadOf().sessionId).not.toBe("old-conversation");
  expect(info).toHaveBeenCalledWith("New account, new conversation", { description: "Claude keeps each conversation with its account" });
  await pick("Account", "Default");
  expect(payloadOf().accountId).toBeUndefined();
  info.mockRestore();
});

it("keeps the account and the permissions of an agent whose mission is running: they are its mission's", async () => {
  accountsStore.setState({ profiles: [{ id: "work", name: "Work", configDir: "C:/claude-work" }], loaded: true });
  await mountTerminal(terminal({ cwd: "D:/wt/batman", permission: "edits" }));
  await inMission("en_cours");
  expect(select("Account")!.disabled).toBe(true);
  expect(select("Permissions")!.disabled).toBe(true);
  await inMission("terminee");
  expect(select("Permissions")!.disabled).toBe(false);
});

it("says nothing of what an earlier run reported once the terminal starts Claude again", async () => {
  usageStore.setState({ sessions: { s1: reported({ model: { id: "claude-opus-5-6", name: "Opus 5.6" }, at: 10 }) } });
  terminalStatusStore.getState().set("t1", { state: "running" });
  await act(async () => markLaunch("t1", 20));
  await mountTerminal(terminal());
  expect(host.querySelector("[data-running-model]")).toBeNull();
  expect(statusGroup().textContent).not.toContain("tokens");
  // Its own first status line.
  await act(async () => usageStore.setState({ sessions: { ...usageStore.getState().sessions, s2: reported({ sessionId: "s2", at: 30 }) } }));
  expect(host.querySelector("[data-running-model]")?.textContent).toBe("Running Sonnet 5.6");
  expect(statusGroup().textContent).toContain("67.8 k tokens");
});

it("turns Remote Control on and off from its box, the same switch as the header's phone", async () => {
  await mountTerminal(terminal());
  const box = () => host.querySelector<HTMLButtonElement>("button[role='switch'][aria-label='Remote Control']")!;
  expect(box().getAttribute("aria-checked")).toBe("false");
  await act(async () => box().click());
  expect(setRemoteControl).toHaveBeenCalledWith("t1", true);
  await act(async () => nodesStore.getState().update("t1", { remoteControl: true }));
  expect(box().getAttribute("aria-checked")).toBe("true");
  // A stopped session gets it when it starts.
  expect(host.textContent).toContain("At next start");
  await act(async () => box().click());
  expect(setRemoteControl).toHaveBeenLastCalledWith("t1", false);
  // Only Claude has it.
  await mountTerminal(terminal({ agent: "codex" }));
  expect(host.querySelector("button[aria-label='Remote Control']")).toBeNull();
});

describe("the model router's switch and the Edit panel", () => {
  const routerSwitch = () => host.querySelector<HTMLButtonElement>("button[role='switch'][aria-label='Model router']");

  it("is a row of an agent's, the same switch as in its foot, so that the Chat view has it", async () => {
    await mountTerminal(terminal({}));
    expect(routerSwitch()!.getAttribute("aria-checked")).toBe("false");
    expect(host.textContent).toContain("Picks the model of its sub-agents");
    expect(host.textContent).not.toContain("Follow Settings");
    await act(async () => routerSwitch()!.click());
    expect(routerSwitch()!.getAttribute("aria-checked")).toBe("true");
    expect((nodesStore.getState().nodes.t1?.payload as TerminalPayload).router).toBe(true);
    await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Follow Settings")!.click());
    expect((nodesStore.getState().nodes.t1?.payload as TerminalPayload).router).toBeUndefined();
  });

  it("is greyed with the foot's reason where there is nothing to route, and a shell has none", async () => {
    for (const [payload, why] of [[{ agent: "gemini" }, "Gemini can't open sub-agents"], [{ role: "manager", fleet: "o1" }, "A Manager opens no sub-agents"]] as [Partial<TerminalPayload>, string][]) {
      await mountTerminal(terminal(payload));
      expect(routerSwitch()!.hasAttribute("disabled"), why).toBe(true);
      expect(routerSwitch()!.getAttribute("aria-checked"), why).toBe("false");
      expect(host.textContent).toContain(why);
    }
    await mountTerminal(terminal({ agent: "shell" }));
    expect(routerSwitch()).toBeNull();
  });

  // One switch, one place: the mission panel's labelled row is the Fleet's, so its Edit panel, standing beside it, does not repeat it (audit 3 D-3).
  it("is not in a Fleet's either: it is the mission panel's row, never a second copy beside it", async () => {
    await mountFleet();
    expect(routerSwitch()).toBeNull();
    expect(host.textContent).not.toContain("Model router");
  });

  it("is not in a Codex Fleet's either", async () => {
    await mountFleet({ name: "Fleet", session: fleetSession({ agent: "codex" }) });
    expect(routerSwitch()).toBeNull();
  });
});

describe("the Edit panel of a Shell terminal an agent was started in", () => {
  const CONVERSATION = "0b9c4b5e-6f1a-4c39-9d2e-8f6c2d1a7e10";
  const routerSwitch = () => host.querySelector<HTMLButtonElement>("button[role='switch'][aria-label='Model router']");
  const startedByHand = (agent: "claude" | "codex") =>
    act(async () => void agentStartedInShell("t1", { nodeId: "t1", agent, pid: 4242, sessionId: CONVERSATION }));

  it("shows a shell's options alone, then the agent's once Claude runs in it: model, effort, permissions and Remote Control", async () => {
    terminalStatusStore.getState().set("t1", { state: "running" });
    await mountTerminal(started(terminal({ agent: "shell", title: "Shell · api" })));
    expect(select("Model")).toBeNull();
    expect(select("Permissions")).toBeNull();
    expect(checkbox("Remote Control")).toBeNull();
    // A shell has nothing to route.
    expect(routerSwitch()).toBeNull();
    expect(host.textContent).not.toContain("Effort");
    expect(select("Shell")).not.toBeNull();

    await startedByHand("claude");
    // Claude's own Edit panel: its tabs, and its settings, with nothing to restart: the process runs as the shell started it.
    expect(tabs().map((b) => b.textContent)).toEqual(["General", "Skills", "Plugins", "MCP", "Sub-agents"]);
    expect(select("Model")).not.toBeNull();
    expect(host.textContent).toContain("Effort");
    expect(select("Permissions")).not.toBeNull();
    expect(checkbox("Remote Control")).not.toBeNull();
    expect(routerSwitch()).not.toBeNull();
    expect(restartNow()).toBeUndefined();
    // Where it runs and who it is are the terminal's own.
    expect(host.querySelector("[data-folder]")?.textContent).toBe("D:/work/api");
    expect(field("Name")!.value).toBe("Batman");
  });

  it("offers the restart only once a setting is changed, which starts Claude with it", async () => {
    terminalStatusStore.getState().set("t1", { state: "running" });
    await mountTerminal(started(terminal({ agent: "shell", title: "Shell · api" })));
    await startedByHand("claude");
    expect(restartNow()).toBeUndefined();
    await pick("Permissions", "Edit files");
    expect(restartNow()).toBeDefined();
  });

  it("shows Claude's own rows nowhere on a Codex terminal, and its model and permissions", async () => {
    terminalStatusStore.getState().set("t1", { state: "running" });
    await mountTerminal(started(terminal({ agent: "shell", title: "Shell · api" })));
    await startedByHand("codex");
    expect(routerSwitch()).not.toBeNull();
    expect(select("Account")).toBeNull();
    expect(host.querySelector("button[aria-label='Remote Control']")).toBeNull();
    expect(field("Model")).not.toBeNull();
    expect(select("Permissions")).not.toBeNull();
    expect(host.querySelector("[data-not-on]")).not.toBeNull();
  });

  it("goes back to a shell's options when the user turns it back to a shell", async () => {
    terminalStatusStore.getState().set("t1", { state: "running" });
    await mountTerminal(started(terminal({ agent: "shell", title: "Shell · api" })));
    await startedByHand("claude");
    expect(select("Model")).not.toBeNull();
    await act(async () => nodesStore.getState().update("t1", switchedAgent(sessionOf(nodesStore.getState().nodes.t1)!, "shell")));
    expect(select("Model")).toBeNull();
    expect(routerSwitch()).toBeNull();
    expect((nodesStore.getState().nodes.t1 as { payload: TerminalPayload }).payload.fromShell).toBeUndefined();
  });
});

const pressEscape = (target: Element) => act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));

it("closes the Edit panel with Escape and gives its Edit the keyboard; one pressed in a field stays the field's", async () => {
  await mountTerminal(terminal());
  const inField = host.querySelector("input")!;
  await pressEscape(inField);
  expect(editButton("t1")!.getAttribute("aria-expanded")).toBe("true");
  await pressEscape(editButton("t1")!);
  expect(editButton("t1")!.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(editButton("t1"));
});

it("closes it with Escape pressed on the canvas too, where a mouse press on its Edit leaves the keyboard", async () => {
  await mountTerminal(terminal());
  const canvas = document.body.appendChild(document.createElement("div"));
  canvas.className = "excalidraw-container";
  await pressEscape(canvas);
  expect(editButton("t1")!.getAttribute("aria-expanded")).toBe("false");
  canvas.remove();
});

const wire = (id: string) => ({ ...box(id, "arrow"), customData: { dummyplane: { kind: "wire" } } }) as unknown as ExcalidrawElement;

it("stays away when only wires are selected, and comes with a drawing among them", async () => {
  await mount({}, [wire("w1")]);
  expect(host.innerHTML).toBe("");
  await act(async () => canvasStore.setState({ drawnSelection: [wire("w1"), box("a")] }));
  expect(button("Stroke: Ink")).not.toBeNull();
});
