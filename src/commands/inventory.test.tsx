// @vitest-environment happy-dom
/*
 * The inventory of every command and every menu entry, read from the code, so that a merge that drops one fails.
 *
 * Why: asks of the user were lost on merges (Arrange's options came back three times, the router switch went missing).
 * The other tests lock a menu's order or its wording; this one locks WHAT IS THERE: one list of ids per menu, in
 * inventory.expected.ts, one id per line, sorted. A failure prints, per menu, the ids ADDED and the ids REMOVED.
 *
 * What is read, and how:
 *  - the palette: every command of the registry (COMMANDS), one list per namespace (`terminal.*`, `group.*`…), and the
 *    lines it adds for the repo's data through the builders it calls (a fleet type, a preset, the loops);
 *  - the five radial rings (RINGS): the wedges, and the arc each opens (More's, Arrange's layouts, Other agent's agents);
 *  - the menus drawn in React (REACT_MENUS), rendered with the mocks the menus' own tests use and read off the page: a row of
 *    the registry is its command id (`data-command`), a row that names an agent or a layout is that id (`agent claude`,
 *    `layout tree`), any other row its visible name (it has no id), a submenu's rows `Name › row`.
 * A menu that depends on the moment is read in the state its name says. The ring's wedges whose command follows the
 * moment (Pause/Resume, the selection's Group/Ungroup/Paste, the default agent's launches) are the union of RING_STATES;
 * a terminal's More › Arrange is read for a terminal in a group (`group.arrange`), a loose one's is `scene.arrange`.
 *
 * Not read (outside the card's named scope: the rings, the terminal's and the Fleet's ⋯, the ＋ menu, the group menu, and
 * the lists the registry opens), though most could be, with the render setup of their own tests: the ＋ menu's Shell, Fleet
 * type and Ollama views, the workspace tabs' menu, the project card's and the project picker's, the pen and shapes menus,
 * the Kanban plan menu, the Output node's ⋯, the Remote Control, model-chip, template and New fleet menus, the agents
 * panel's rows. Settings > Menus is not built yet. The model router's switch of an agent is a control of its foot and of the
 * mission panel, not a menu row; the settings menu's own (`Model router`) is locked here, and "Follow Settings" of the ⋯.
 * A menu read here is one more entry of REACT_MENUS below and one more list in inventory.expected.ts.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { AgentMenu } from "@/agents/AgentMenu";
import { agentsStore } from "@/agents/agentsStore";
import { AGENTS } from "@/agents/catalog";
import { ArrangeLayoutMenu } from "@/agents/ArrangeLayoutMenu";
import { GroupAgentMenu } from "@/agents/GroupAgentMenu";
import { GroupMenu } from "@/agents/GroupMenu";
import { OtherAgentMenu } from "@/agents/OtherAgentMenu";
import { ARRANGE_LAYOUTS } from "@/agents/arrangeLayout";
import { messages } from "@/i18n";
import { loopCommands } from "@/loops/commands";
import { presetCommands } from "@/presets/commands";
import type { TeamPreset } from "@/presets/model";
import type { FleetType } from "@/fleetTypes/types";
import { SettingsMenu } from "@/shell/SettingsMenu";
import { shellMessages } from "@/shell/messages";
import type { UiRequest } from "./uiRequests";
import { requestUi } from "./uiRequests";
import { withFleetTypes } from "./catalog/fleetTypes";
import { arrangePetals } from "@/radial/petals";
import { canvasStore, EMPTY_VIEW } from "@/canvas/canvasStore";
import { AGENT_IDS, type AgentInfo } from "@/ipc/pty";
import { FleetNode } from "@/nodes/fleet/FleetNode";
import { TerminalHeader } from "@/nodes/terminal/TerminalHeader";
import type { FleetPayload, TerminalPayload } from "@/nodes/types";
import { RINGS, type RingKind, type RingSlot } from "@/radial/rings";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, sessionOf } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { NEW_MISSION } from "@/mission/mission";
import type { CommandContext } from "./command";
import { COMMANDS } from "./registry";
import { EXPECTED } from "./inventory.expected";

vi.mock("@excalidraw/excalidraw", () => ({}));
// The terminals' registry is the app's xterm: no terminal here, only the menus around it (as TerminalHeader's and FleetNode's tests).
vi.mock("@/nodes/terminal/registry", () => ({
  mountTerminal: vi.fn(),
  unmountTerminal: vi.fn(),
  layoutTerminal: vi.fn(),
  canvasMoved: vi.fn(),
  markForAutostart: vi.fn(),
  relaunchTerminal: vi.fn(),
  focusTerminal: vi.fn(),
  stopTerminal: vi.fn(),
  terminalText: vi.fn(() => ""),
  terminalSelection: vi.fn(() => ""),
  xtermOf: vi.fn(() => undefined),
}));
vi.mock("@/kanban/place", () => ({ placeKanban: vi.fn() }));
vi.mock("@/studio/placeMarkdown", () => ({ placeMarkdown: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(() => Promise.resolve(null)) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// ———————————————————————————————————————— the comparison

/** The ids of a list that `actual` has more of than `expected` (a repeat counts), in order. */
function surplus(actual: readonly string[], expected: readonly string[]): string[] {
  const left = new Map<string, number>();
  for (const id of expected) left.set(id, (left.get(id) ?? 0) + 1);
  const extra: string[] = [];
  for (const id of actual) {
    const n = left.get(id) ?? 0;
    if (n > 0) left.set(id, n - 1);
    else extra.push(id);
  }
  return extra;
}

/** What a changed menu says: the ids ADDED and REMOVED, and the one line that tells what to do. Null when it is as written. */
function inventoryMessage(menu: string, actual: readonly string[], expected: readonly string[] | undefined): string | null {
  const added = surplus(actual, expected ?? []);
  const removed = surplus(expected ?? [], actual);
  if (added.length === 0 && removed.length === 0) return null;
  const list = (ids: string[]) => (ids.length ? ids.map((id) => `\n      ${id}`).join("") : " (none)");
  return [
    `Menu "${menu}"${expected ? "" : " (not in the expected inventory: a new menu)"}:`,
    `  ADDED:${list(added)}`,
    `  REMOVED:${list(removed)}`,
    `  If this change is intended, update src/commands/inventory.expected.ts in the same commit: add or remove those ids.`,
  ].join("\n");
}

function expectInventory(menu: string, actual: readonly string[]) {
  const message = inventoryMessage(menu, [...actual].sort(), EXPECTED[menu]);
  if (message) throw new Error(`\n${message}\n`);
}

// ———————————————————————————————————————— the palette

/** The registry's namespaces: `terminal.next` is in `commands terminal.*`. */
const namespaceOf = (id: string) => `${id.includes(".") ? id.slice(0, id.indexOf(".")) : id}.*`;
const NAMESPACES = [...new Set(COMMANDS.map((c) => namespaceOf(c.id)))].sort();
const commandsMenu = (namespace: string) => `commands ${namespace}`;

// ———————————————————————————————————————— the rings

const ALL_AGENTS: AgentInfo[] = AGENT_IDS.map((id) => ({ id, available: true }));
const ring = (extra: Partial<CommandContext> = {}): CommandContext => ({
  project: true,
  workspaceId: "w1",
  terminalCount: 1,
  terminalId: "batman",
  at: { x: 0, y: 0 },
  groupId: "g1",
  fleetId: "chef",
  ...extra,
});

/** The ids a slot stands for in a context: its command's; none for More, which only opens its arc. */
function slotIds(slot: RingSlot, ctx: CommandContext): string[] {
  const { command } = slot;
  if (command === null) return [];
  if (typeof command === "function") return [command(ctx)];
  return [typeof command === "string" ? command : command.id];
}
/** A slot's name in an arc's key: its command, or `more`. */
const slotName = (slot: RingSlot, ctx: CommandContext) => slotIds(slot, ctx)[0] ?? "more";

/** The scene the selection ring reads: two terminals in a group, two loose, a drawing; what each state selects. */
const node = (id: string, frameId: string | null = null, kind = "terminal") => ({ id, type: "embeddable", isDeleted: false, frameId, groupIds: [], x: 0, y: 0, width: 720, height: 440, customData: { kind } });
const SCENE = [
  { id: "g1", type: "frame", isDeleted: false, frameId: null, groupIds: [], x: 0, y: 0, width: 2000, height: 900, customData: { dummyplane: { kind: "group", role: "general", pantheon: "egyptian" } } },
  node("a", "g1"),
  node("b", "g1"),
  { ...node("loose"), x: 10000 },
  { ...node("free"), x: 11000 },
  { id: "r3", type: "rectangle", isDeleted: false, frameId: null, groupIds: [], x: 0, y: 0, width: 10, height: 10 },
];
const selecting = (ids: string[]) =>
  canvasStore.setState({
    api: { getSceneElements: () => SCENE, getAppState: () => ({ selectedElementIds: Object.fromEntries(ids.map((id) => [id, true])) }) } as unknown as ExcalidrawImperativeAPI,
  });

/**
 * The states the rings are read in. Their wedges that follow the moment are the union of these: Pause and Resume,
 * the selection's Group, Ungroup or Paste, the launches of the default agent and the Other agent arc's list.
 */
const RING_STATES: { name: string; agents: AgentInfo[]; status: "stopped" | "running"; selected: string[] }[] = [
  // Every CLI installed, a terminal that is stopped (Pause), two in a group selected (Ungroup).
  { name: "all agents, stopped, a group's members", agents: ALL_AGENTS, status: "stopped", selected: ["a", "b"] },
  // The Shell alone (its second place is the custom agent), a terminal that runs (Resume), loose terminals selected (Group).
  { name: "shell alone, running, loose terminals", agents: [{ id: "shell", available: true }], status: "running", selected: ["loose", "free"] },
  // Nothing found (Other agent says so), a drawing selected (Paste).
  { name: "no agent, stopped, a drawing", agents: [], status: "stopped", selected: ["r3"] },
];

/** Every ring list, by menu name: `ring <kind>` (its wedges, More as `more`) and `ring <kind> › <wedge>` (the arc it opens). */
function collectRings(): Map<string, Set<string>> {
  const lists = new Map<string, Set<string>>();
  const add = (menu: string, ids: string[]) => {
    const set = lists.get(menu) ?? new Set<string>();
    for (const id of ids) set.add(id);
    lists.set(menu, set);
  };
  /** A ring's wedges, then each arc a wedge opens, down to the layouts of an Arrange in a More: `ring terminal › more › group.arrange`. */
  const walk = (menu: string, slots: readonly RingSlot[], ctx: CommandContext) => {
    add(menu, slots.map((slot) => slotName(slot, ctx)));
    for (const slot of slots) {
      if (!slot.arc) continue;
      // The arc opens in the context its command would run in (a node's Arrange: its group, else the whole canvas).
      const inside = slot.context?.(ctx) ?? ctx;
      walk(`${menu} › ${slotName(slot, ctx)}`, slot.arc(inside), inside);
    }
  };
  for (const state of RING_STATES) {
    agentsStore.setState({ agents: state.agents, loaded: true } as never);
    terminalStatusStore.getState().set("batman", state.status === "running" ? { state: "running" } : { state: "stopped" });
    selecting(state.selected);
    for (const kind of Object.keys(RINGS) as RingKind[]) {
      walk(`ring ${kind}`, RINGS[kind], ring({ selectionIds: kind === "selection" ? state.selected : undefined }));
    }
  }
  return lists;
}
const RINGS_LISTS = new Map<string, Set<string>>();

// ———————————————————————————————————————— the menus drawn in React

let root: Root | null = null;
const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 20)));

async function mount(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
  return host;
}
async function unmount() {
  if (root) await act(async () => root!.unmount());
  root = null;
  document.body.replaceChildren();
}
const press = (target: Element, key: string) => act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));

/**
 * A row that names an agent is that agent's id (`agent claude`), a row that names a layout the layout's (`layout tree`): the
 * lists hold the agents and the layouts, not the words that call them.
 */
function idOfName(name: string): string {
  const agent = AGENT_IDS.find((id) => AGENTS[id].label === name);
  if (agent) return `agent ${agent}`;
  const layouts = messages(shellMessages).settings.arrangeLayouts;
  const layout = ARRANGE_LAYOUTS.find((id) => layouts[id] === name);
  return layout ? `layout ${layout}` : name;
}

/** What a row is called here: its command's id when it is the registry's, else the visible name (its own words, not a hint beside it). */
function rowName(row: Element): string {
  const command = row.getAttribute("data-command") ?? row.querySelector("[data-command]")?.getAttribute("data-command");
  if (command) return command;
  const own = [...row.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent ?? "").join("").trim();
  return idOfName(own || (row.textContent ?? "").trim());
}

/** The rows of an open Radix menu, a submenu's as `Name › row`; the menu stays open. */
async function menuRows(menu: Element, prefix = ""): Promise<string[]> {
  const rows: string[] = [];
  for (const row of menu.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]')) {
    const name = `${prefix}${rowName(row)}`;
    if (row.getAttribute("aria-haspopup") === "menu") {
      await press(row, "ArrowRight");
      await settle();
      const sub = document.querySelector(`[role="menu"][aria-labelledby="${row.id}"]`);
      rows.push(name);
      if (sub) rows.push(...(await menuRows(sub, `${name} › `)));
    } else rows.push(name);
  }
  return rows;
}

/** Opens a menu by its trigger, as the keyboard does, and reads its rows. */
async function openRows(trigger: Element): Promise<string[]> {
  await press(trigger, "Enter");
  await settle();
  const menu = document.querySelector('[role="menu"]');
  if (!menu) throw new Error("the menu did not open");
  return menuRows(menu);
}

// Every Claude terminal holds its conversation's id from its creation: Resume and Latest are offered on that.
const claude = { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "", sessionId: "s-batman" } as const;
async function seedTerminal(payload: Partial<TerminalPayload>, state: "running" | "stopped") {
  await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: { ...claude, ...payload } as TerminalPayload });
  terminalStatusStore.getState().set("batman", state === "running" ? { state: "running" } : { state: "stopped" });
}
const inGroup = (id: string) => ({ id: "g1", name: "Serveurs", x: 0, y: 0, width: 10, height: 10, group: { role: "backend", pantheon: "egypt" }, memberIds: [id] });

/** The terminal's ⋯ in the state with the most rows: Claude, running, in a group, a model and its own router switch, a Duplicate offered. */
async function terminalMenuClaude(): Promise<string[]> {
  canvasStore.setState({ frames: [inGroup("batman")] as never });
  const payload = { ...claude, model: "claude-haiku-5-5", router: true } as TerminalPayload;
  await seedTerminal(payload, "running");
  const host = await mount(<TerminalHeader nodeId="batman" payload={payload} status={{ state: "running" }} onDuplicate={() => {}} onClose={() => {}} />);
  const rows = await openRows(host.querySelector('button[aria-label="More actions"]')!);
  await unmount();
  canvasStore.setState({ frames: [] });
  return rows;
}
/** The terminal's ⋯ of any other agent, stopped, in no group: it restarts with one row. */
async function terminalMenuShell(): Promise<string[]> {
  const payload = { ...claude, agent: "shell" } as TerminalPayload;
  await seedTerminal(payload, "stopped");
  const host = await mount(<TerminalHeader nodeId="batman" payload={payload} status={{ state: "stopped" }} />);
  const rows = await openRows(host.querySelector('button[aria-label="More actions"]')!);
  await unmount();
  return rows;
}
/** The terminal's Agent menu: the agents it switches to, and its Options. */
async function terminalAgentMenu(): Promise<string[]> {
  await seedTerminal({}, "stopped");
  const host = await mount(<TerminalHeader nodeId="batman" payload={claude as TerminalPayload} status={{ state: "stopped" }} />);
  const rows = await openRows(host.querySelector('button[aria-label="Agent"]')!);
  await unmount();
  return rows;
}

/** The Fleet's ⋯ in the state with the most rows: a Claude Fleet with Remote Control on and a Claude agent linked without it, a mission running, in a group. */
async function fleetMenu(): Promise<string[]> {
  mockIPC(() => undefined);
  await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef" } });
  await nodesStore.getState().create("t1", { workspaceId: "w1", kind: "terminal", payload: { name: "t1", agent: "claude" } as TerminalPayload });
  canvasStore.setState({
    nodeIds: ["chef"],
    view: EMPTY_VIEW,
    links: { chef: { groupIds: [], nodeIds: ["t1"] } },
    frames: [{ id: "g1", name: "Serveurs", x: 0, y: 0, width: 10, height: 10, group: { role: "backend", pantheon: "egypt" }, memberIds: [] }] as never,
    api: { getSceneElements: () => [{ id: "chef", frameId: "g1" }] } as never,
  });
  const host = await mount(<FleetNode nodeId="chef" />);
  // The session it is given when shown; then Remote Control on the Fleet, a mission under way.
  await act(async () =>
    nodesStore.getState().update("chef", {
      session: { ...sessionOf(nodesStore.getState().nodes.chef)!, agent: "claude", remoteControl: true },
      mission: { ...NEW_MISSION, name: "Auth", state: "en_cours", project: "C:/p", worktree: "C:/w", members: [] },
    } as Partial<FleetPayload>),
  );
  const rows = await openRows(host.querySelector('button[aria-label="Fleet menu"]')!);
  await unmount();
  canvasStore.setState({ nodeIds: [], frames: [], links: {}, api: null });
  return rows;
}

/** The ＋ menu, by the agents installed: its sections' rows by their own marks (`data-agent-pick`…), else their names. */
async function plusMenu(agents: AgentInfo[]): Promise<string[]> {
  mockIPC((cmd) => (cmd === "list_agents" ? agents : cmd === "list_shells" ? ["powershell"] : cmd === "npm_available" ? true : cmd === "list_ollama_models" ? [] : null));
  agentsStore.setState({ agents, shells: ["powershell"], loaded: true } as never);
  const host = await mount(<AgentMenu answersRequests trigger={() => <button type="button">open</button>} />);
  await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
  await settle();
  const rows: string[] = [];
  for (const section of document.querySelectorAll("[data-section]")) {
    const group = section.parentElement!;
    for (const button of group.querySelectorAll("button")) {
      const d = (button as HTMLElement).dataset;
      const mark =
        d.agentPick !== undefined ? `agent ${d.agentPick}` : d.fleetPick !== undefined ? "fleet" : d.installList !== undefined ? "install another agent" : d.managerPick !== undefined ? "manager" : d.markdownPick !== undefined ? "markdown" : null;
      const label = button.querySelector("span.min-w-0 > span:first-child")?.textContent?.trim() ?? (button.textContent ?? "").trim();
      rows.push(`${(section as HTMLElement).dataset.section} › ${mark ?? label}`);
    }
  }
  const options = document.querySelector<HTMLElement>("[data-launch-options]");
  if (options) rows.push(`footer › launch options`);
  await unmount();
  return rows;
}

/** The group menu, a Claude on this machine, no repo fleet types: Add an agent, Arrange and the rest, submenus open. */
async function groupMenu(): Promise<string[]> {
  mockIPC(() => []);
  agentsStore.setState({ agents: ALL_AGENTS, loaded: true } as never);
  canvasStore.setState({ frames: [{ id: "g", name: "G", x: 0, y: 0, width: 1, height: 1, group: { role: "general", pantheon: "greek" }, memberIds: [] }] as never });
  const host = await mount(<GroupMenu groupId="g" />);
  const rows = await openRows(host.querySelector("button")!);
  await unmount();
  canvasStore.setState({ frames: [] });
  return rows;
}

/**
 * A list the registry opens at a point of the canvas (src/agents/PointMenu.tsx), asked for as the palette and the rings ask:
 * its rows are radio items, each named by its first line (an agent's note under it is not its name).
 */
async function pointMenu(menu: React.ReactNode, request: UiRequest): Promise<string[]> {
  // The list looks for the agents of this machine as it opens: the look must find them all.
  mockIPC((cmd) => (cmd === "list_agents" ? ALL_AGENTS : cmd === "list_shells" ? ["powershell"] : []));
  agentsStore.setState({ agents: ALL_AGENTS, shells: ["powershell"], loaded: true } as never);
  await mount(menu);
  await act(async () => requestUi(request));
  await settle();
  const list = document.querySelector('[role="menu"]');
  if (!list) throw new Error("the list did not open");
  const rows = [...list.querySelectorAll('[role^="menuitem"]')].map((row) => idOfName(row.querySelector("span.min-w-0 > span")?.textContent?.trim() ?? (row.textContent ?? "").trim()));
  await unmount();
  return rows;
}
const AT = { x: 120, y: 80 };

/** The ＋ menu's "Install another agent" view: the agents not on this machine, one Install each (`data-install`). */
async function plusInstalls(): Promise<string[]> {
  const agents = AGENT_IDS.map((id) => ({ id, available: id === "claude" || id === "shell" || id === "custom" }));
  mockIPC((cmd) => (cmd === "list_agents" ? agents : cmd === "list_shells" ? ["powershell"] : cmd === "npm_available" ? true : cmd === "list_ollama_models" ? [] : null));
  agentsStore.setState({ agents, shells: ["powershell"], loaded: true } as never);
  const host = await mount(<AgentMenu answersRequests trigger={() => <button type="button">open</button>} />);
  await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
  await settle();
  await act(async () => document.querySelector<HTMLButtonElement>("[data-install-list]")!.click());
  await settle();
  const rows = [...document.querySelectorAll<HTMLElement>("[data-install]")].map((button) => `install ${button.dataset.install}`);
  await unmount();
  return rows;
}

/** The settings menu a click on the gear opens: the palettes, the switches (the model router's among them), Settings. */
async function settingsMenu(): Promise<string[]> {
  mockIPC((cmd) => (cmd === "get_setting" ? null : undefined));
  const host = await mount(<SettingsMenu trigger={<button type="button">Settings</button>} />);
  const rows = await openRows(host.querySelector("button")!);
  await unmount();
  return rows;
}

/**
 * What the palette adds to the registry's commands for the repo's data: a line per fleet type beside each way of making a
 * fleet, a line per preset, the loops'. Read through the builders the palette calls, for one type and one preset.
 */
function paletteExtras(): string[] {
  const type = { id: "audit", name: "Audit" } as FleetType;
  const preset = { id: "p1", name: "Team", agents: [] } as unknown as TeamPreset;
  const known = new Set(COMMANDS.map((c) => c.id));
  const fleetTypes = withFleetTypes(COMMANDS, [type]).map((c) => c.id);
  return [...fleetTypes, ...presetCommands([preset]).map((c) => c.id), ...loopCommands().map((c) => c.id)].filter((id) => !known.has(id));
}

// ———————————————————————————————————————— the tests

beforeAll(async () => {
  mockIPC(() => undefined);
  modelRouterStore.setState({ on: false, levels: {} });
  await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: { ...claude } as TerminalPayload });
  await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "chef" } });
  canvasStore.setState({ frames: [{ id: "g1", name: "Serveurs", x: 0, y: 0, width: 10, height: 10, group: { role: "backend", pantheon: "egypt" }, memberIds: ["batman"] }] as never });
  for (const [menu, ids] of collectRings()) RINGS_LISTS.set(menu, ids);
  canvasStore.setState({ frames: [], api: null });
  agentsStore.setState({ agents: [{ id: "claude", available: true }], loaded: true } as never);
});
afterEach(async () => {
  await unmount();
  nodesStore.setState({ nodes: {} });
  agentActivityStore.setState({ activities: {} });
});
afterAll(() => clearMocks());

describe("the palette: every command of the registry", () => {
  it.each(NAMESPACES)("%s", (namespace) => {
    expectInventory(
      commandsMenu(namespace),
      COMMANDS.filter((c) => namespaceOf(c.id) === namespace).map((c) => c.id),
    );
  });
});

describe("the palette's lines for the repo's data", () => {
  it("palette extras (one fleet type, one preset, the loops)", () => {
    expectInventory("palette extras (one fleet type, one preset, the loops)", paletteExtras());
  });
});

describe("the radial rings", () => {
  it("reads each ring and each arc it opens", () => {
    // The names of the lists are the code's too: an arc that appears or goes is a menu that does.
    const menus = new Set([...Object.keys(EXPECTED).filter((menu) => menu.startsWith("ring ")), ...RINGS_LISTS.keys()]);
    const changed = [...menus].flatMap((menu) => {
      const actual = [...(RINGS_LISTS.get(menu) ?? [])].sort();
      return inventoryMessage(menu, actual, EXPECTED[menu]) ?? [];
    });
    if (changed.length) throw new Error(`\n${changed.join("\n\n")}\n`);
  });
  it("gives Arrange's arc the layouts of the setting, one petal each", () => {
    const petals = arrangePetals(() => null)(ring()).map((slot) => slotName(slot, ring()));
    expect(petals).toEqual(ARRANGE_LAYOUTS.map((layout) => `radial.arrange.${layout}`));
  });
});

/** The menus drawn in React, each read in the state its name says. A menu added here is a list added to inventory.expected.ts. */
const REACT_MENUS: [name: string, read: () => Promise<string[]>][] = [
  ["terminal ⋯ (agent claude: running, in a group, a model and a router switch set, Duplicate offered)", terminalMenuClaude],
  ["terminal ⋯ (agent shell: stopped, in no group)", terminalMenuShell],
  ["terminal Agent menu", terminalAgentMenu],
  ["Fleet ⋯ (a claude Fleet: Remote Control on, a claude agent linked without it, a mission running, in a group)", fleetMenu],
  ["＋ menu (every agent installed)", () => plusMenu(ALL_AGENTS)],
  ["＋ menu (claude alone installed)", () => plusMenu(AGENT_IDS.map((id) => ({ id, available: id === "claude" || id === "shell" || id === "custom" })))],
  ["group menu (every agent installed, no repo fleet type)", groupMenu],
  ["＋ menu, Install another agent (claude alone installed)", plusInstalls],
  // The lists the registry and the rings open at a point of the canvas ("Choose a layout", "Start another agent", the group's "Add an agent").
  ["list Choose a layout (a scene)", () => pointMenu(<ArrangeLayoutMenu />, { kind: "arrangeMenu", workspaceId: "w1", target: { kind: "scene", only: [] }, at: AT })],
  ["list Start another agent (every agent installed)", () => pointMenu(<OtherAgentMenu />, { kind: "otherAgentMenu", at: AT, place: undefined })],
  ["list Add an agent of a group (every agent installed)", () => pointMenu(<GroupAgentMenu />, { kind: "groupAgentMenu", id: "g1", at: AT })],
  ["settings menu", settingsMenu],
];

describe("the menus drawn in React", () => {
  it.each(REACT_MENUS)("%s", async (name, read) => {
    expectInventory(name, await read());
  });
});

describe("the inventory itself", () => {
  it("lists exactly the menus the code has: none dropped, none new", () => {
    const read = new Set([...NAMESPACES.map(commandsMenu), ...RINGS_LISTS.keys(), ...REACT_MENUS.map(([name]) => name), "palette extras (one fleet type, one preset, the loops)"]);
    const written = new Set(Object.keys(EXPECTED));
    const added = [...read].filter((menu) => !written.has(menu)).sort();
    const removed = [...written].filter((menu) => !read.has(menu)).sort();
    if (added.length || removed.length) {
      throw new Error(
        [
          "",
          "The menus of the inventory changed:",
          `  ADDED menus:${added.map((m) => `\n      ${m}`).join("") || " (none)"}`,
          `  REMOVED menus:${removed.map((m) => `\n      ${m}`).join("") || " (none)"}`,
          "  If this change is intended, update src/commands/inventory.expected.ts in the same commit: add or remove those menus and their ids.",
          "",
        ].join("\n"),
      );
    }
  });

  it("keeps every written list sorted, one id per line, so a merge of two lists is a merge of lines", () => {
    const unsorted = Object.entries(EXPECTED)
      .filter(([, ids]) => [...ids].sort().join("\n") !== ids.join("\n"))
      .map(([menu]) => menu);
    expect(unsorted, "sort these lists in src/commands/inventory.expected.ts").toEqual([]);
  });

  it("says what changed in a menu: the ids added, the ids removed, and what to do", () => {
    const message = inventoryMessage("demo", ["a", "b", "d"], ["a", "c", "d"])!;
    expect(message).toContain("ADDED:\n      b");
    expect(message).toContain("REMOVED:\n      c");
    expect(message).toContain("If this change is intended, update src/commands/inventory.expected.ts in the same commit: add or remove those ids.");
    expect(inventoryMessage("demo", ["a", "b"], ["b", "a"])).toBeNull();
    // A row that appears twice is a change too.
    expect(inventoryMessage("demo", ["a", "a"], ["a"])).toContain("ADDED:\n      a");
  });
});
