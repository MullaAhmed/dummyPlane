// @vitest-environment happy-dom
import { RESUME_OFFER_ROOM, resumeOfferStore } from "./ResumeAllToast";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { canvasStore } from "@/canvas/canvasStore";
import { focusNode } from "@/canvas/focusNode";
import { requestUi } from "@/commands/uiRequests";
import { FLOAT_INSET, LANE_BOTTOM, LANE_RIGHT, LANE_TOP } from "@/shell/layout";
import type { Activity } from "@/ipc/activity";
import { NEW_MISSION } from "@/mission/mission";
import { goToPlane } from "@/notifications/go";
import type { TerminalPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { projectsStore, type Project } from "@/store/projects";
import { terminalStatusStore, type TerminalStatus } from "@/store/terminalStatus";
import { uiStore } from "@/store/ui";
import { rememberWorkspaceProjects, workspaceProjectsStore } from "@/store/workspaceProjects";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { agentsPanelStore, setAgentsPanel } from "./agentsPanelState";
import { AgentsPanel } from "./AgentsPanel";
import { newConsole, placeFleet } from "./quickActions";

// Excalidraw does not load under Vitest (roughjs); the panel only reaches it through menu actions.
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("./quickActions", () => ({ newConsole: vi.fn(), placeFleet: vi.fn() }));
vi.mock("@/canvas/focusNode", () => ({ focusNode: vi.fn() }));
// A click on another canvas's row goes there: `goToPlane` is the waiting chip's, tested on its own.
vi.mock("@/notifications/go", () => ({ goToPlane: vi.fn(async () => undefined) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

const project = (id: string, name: string, position: number): Project => ({ id, name, path: `C:/code/${name}`, position, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 });
const tab = (id: string, projectId: string, name: string, position: number, kind: Workspace["kind"] = "canvas"): Workspace => ({ id, projectId, name, position, pantheon: null, kind, folder: null });

/** dummyPlane is open on its canvas "Canvas", with a second one; example-project is the project of w9, another one's canvas. */
const PROJECTS = [project("p1", "dummyPlane", 0), project("p2", "example-project", 1), project("p3", "another-example", 2)];
const TABS = [tab("w1", "p1", "Canvas", 0), tab("w2", "p1", "Second", 1)];
beforeEach(async () => {
  vi.clearAllMocks();
  mockIPC((cmd) => {
    if (cmd === "load_workspace") return { elementsJson: null, appStateJson: null, files: [], nodes: [] };
    return cmd.startsWith("list_") ? [] : undefined;
  });
  agentsPanelStore.setState({ open: true, view: "agents", filter: "all" });
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.setState({ statuses: {} });
  agentActivityStore.setState({ activities: {} });
  projectsStore.setState({ projects: PROJECTS, activeId: "p1", view: "project" });
  workspaceProjectsStore.setState({ projectOf: {} });
  workspacesStore.setState({ projectId: "p1", workspaces: TABS, activeId: "w1", lastCanvasId: "w1", status: "ready" });
  rememberWorkspaceProjects([["w9", "p2"]]);
  await nodesStore.getState().create("ada", {
    workspaceId: "w1",
    kind: "terminal",
    payload: { title: "Ada", name: "Ada", agent: "claude", cwd: "C:/code", shell: "default", command: "" },
  });
  terminalStatusStore.getState().set("ada", { state: "stopped" });
  canvasStore.getState().setNodeIds(["ada"]);
  canvasStore.setState({ frames: [] });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<AgentsPanel />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
  vi.restoreAllMocks();
  agentActivityStore.setState({ activities: {} });
});

const byLabel = (label: string) => host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
const click = (element: Element | null) => act(async () => (element as HTMLElement).click());
/** Lets what the panel reads (the other canvases' scenes) come back. */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

const claude = (name: string, extra: Partial<TerminalPayload> = {}, agent: TerminalPayload["agent"] = "claude"): TerminalPayload => ({ title: name, name, agent, cwd: "C:/code", shell: "default", command: "", ...extra });

/** A terminal in `workspaceId`; its process and activity as given. */
async function seed(id: string, name: string, workspaceId: string, status: TerminalStatus, activity?: Activity, extra: Partial<TerminalPayload> = {}, agent: TerminalPayload["agent"] = "claude") {
  await nodesStore.getState().create(id, { workspaceId, kind: "terminal", payload: claude(name, extra, agent) });
  terminalStatusStore.getState().set(id, status);
  if (activity) agentActivityStore.getState().apply({ nodeId: id, activity, since: 1 });
}

/** The names of the agent rows of the canvas on screen, in the tree's order. */
const agentRows = () => [...host.querySelectorAll("[data-agent-row]")].map((row) => row.querySelector("button")!.textContent);
/** The ids of the rows that go to another canvas. */
const sessionRows = () => [...host.querySelectorAll<HTMLElement>("[data-session-row]")].map((row) => row.dataset.sessionRow);
const agentRowOf = (name: string) => [...host.querySelectorAll<HTMLElement>("[data-agent-row]")].find((row) => row.querySelector("button")!.textContent === name)!;

const openSearch = () => click(byLabel("Search"));
const typeSearch = (value: string) =>
  act(async () => {
    const input = host.querySelector<HTMLInputElement>('[role="searchbox"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const menuItem = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === text)!;
const openMoreActions = () => act(async () => byLabel("More actions")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));

it("hangs in the right lane, under the bars, as tall as its content up to the lane's foot, with its head's actions and the foot's", () => {
  const panel = host.firstElementChild as HTMLElement;
  expect([panel.style.right, panel.style.top]).toEqual([`${LANE_RIGHT}px`, `${LANE_TOP}px`]);
  expect(panel.className).toContain("w-84");
  // A dropdown: capped at the lane's height, never stretched to it.
  expect(panel.style.maxHeight).toBe(`calc(100% - ${LANE_TOP + LANE_BOTTOM}px)`);
  expect(panel.style.height).toBe("");
  // The list is the part that scrolls; the switch, the head, the filters and the foot keep their height.
  const list = host.querySelector<HTMLElement>("[data-sessions-tree]")!;
  const view = list.parentElement!;
  expect(view.getAttribute("role")).toBe("tabpanel");
  const tabs = view.parentElement!;
  for (const box of [tabs, view]) expect(box.className.split(/\s+/)).toEqual(expect.arrayContaining(["min-h-0", "flex-1"]));
  expect(list.className.split(/\s+/)).toEqual(expect.arrayContaining(["min-h-0", "flex-1", "overflow-y-auto"]));
  const fixed = [...view.children, ...[...tabs.children].filter((c) => c !== view && c.getAttribute("role") !== "tabpanel"), ...[...panel.children].filter((c) => c !== tabs)];
  for (const part of fixed.filter((c) => c !== list)) expect(part.className, part.tagName).toContain("shrink-0");
  expect(panel.getAttribute("aria-label")).toBe("Agents");
  for (const label of ["New agent", "New Fleet", "Pause all", "Resume all", "More actions", "Search", "Close the panel"]) {
    expect(byLabel(label), label).not.toBeNull();
  }
  expect(host.querySelector("[data-new-agent]")!.textContent).toBe("New agent");
});

it("heads with the switch and Close, then what runs, Pause all, Resume all, the menu and Search", () => {
  const tabs = [...host.querySelectorAll<HTMLElement>('[role="tab"]')];
  expect(tabs.map((t) => t.textContent)).toEqual(["Here", "Elsewhere"]);
  expect(tabs[0].getAttribute("aria-selected")).toBe("true");
  expect(host.querySelector('[role="tablist"]')!.parentElement!.querySelector('[aria-label="Close the panel"]')).not.toBeNull();
  const head = host.querySelector("[data-sidebar-lead]")!.parentElement!;
  expect(head.querySelector("[data-sidebar-lead]")!.textContent).toBe("Active 0");
  expect([...head.querySelectorAll("button[aria-label]")].map((b) => b.getAttribute("aria-label"))).toEqual(["Pause all", "Resume all", "More actions", "Search"]);
  expect(host.textContent).not.toContain("Workspaces");
});

it("starts New agent at the center of the view, the click not taken for a point", async () => {
  await act(async () => byLabel("New agent")!.click());
  expect(newConsole).toHaveBeenCalledWith();
});

it("starts a team with a Fleet, where Compose a group was: New fleet places one at the center of the view", async () => {
  expect(byLabel("Compose a group")).toBeNull();
  await act(async () => byLabel("New Fleet")!.click());
  expect(placeFleet).toHaveBeenCalledWith();
});

it("filters on the store's filter: All, Waiting, Working, Done, in that order, no Active", async () => {
  const filters = [...host.querySelectorAll<HTMLButtonElement>("[data-filter]")];
  expect(filters.map((f) => f.textContent?.replace(/\d+$/, ""))).toEqual(["All", "Needs you", "Working", "Done"]);
  expect(host.querySelector('[data-filter="active"]')).toBeNull();
  await act(async () => filters[3].click());
  expect(agentsPanelStore.getState().filter).toBe("done");
  expect(filters[3].dataset.on).toBe("true");
  // One filter is always on: pressing it again keeps it.
  await act(async () => filters[3].click());
  expect(agentsPanelStore.getState().filter).toBe("done");
});

it("counts and lists the agents by Waiting, Working and Done; one that starts, or whose activity is unknown, shows under All only", async () => {
  const states: [string, string, TerminalStatus, Activity | null, Partial<TerminalPayload>?][] = [
    ["bob", "Bob", { state: "running" }, "working"],
    ["cy", "Cy", { state: "running" }, "waiting"],
    ["dee", "Dee", { state: "running" }, "idle"],
    // Reported done, its activity not known: finished all the same.
    ["eve", "Eve", { state: "running" }, null, { lastReport: { status: "done", summary: "Shipped" } }],
    // Reported done but at work again: Working.
    ["fay", "Fay", { state: "running" }, "working", { lastReport: { status: "done", summary: "Shipped" } }],
    ["gus", "Gus", { state: "running" }, null],
    ["hal", "Hal", { state: "starting" }, null],
  ];
  for (const [id, name, status, activity, extra] of states) await seed(id, name, "w1", status, activity ?? undefined, extra);
  await act(async () => canvasStore.getState().setNodeIds(["ada", ...states.map(([id]) => id)]));
  const counts = () => [...host.querySelectorAll<HTMLButtonElement>("[data-filter]")].map((f) => f.textContent);
  // Dee (Ready) and Eve (Done) are at rest and Ada's process ended: the Done filter. Gus (activity unknown) and Hal (starting) are in All alone.
  expect(counts()).toEqual(["All8", "Needs you1", "Working2", "Done3"]);
  // "Active": the agents that run with the agent in them: Bob, Cy, Fay at work or waiting, Dee at rest, Gus not known yet.
  expect(host.querySelector("[data-sidebar-lead]")!.textContent).toBe("Active 5");
  const shown = async (filter: string) => {
    await act(async () => agentsPanelStore.setState({ filter: filter as "all" }));
    return agentRows();
  };
  expect(await shown("waiting")).toEqual(["Cy"]);
  expect(await shown("working")).toEqual(["Bob", "Fay"]);
  expect(await shown("done")).toEqual(["Ada", "Dee", "Eve"]);
  expect(await shown("all")).toHaveLength(8);
  // The rows say the same, by their dot and by their word at the end: Eve is Done, Dee Ready, Fay Working again.
  const word = (name: string) => agentRowOf(name).querySelector("[data-row-actions]")!.previousElementSibling!.firstElementChild!.textContent;
  const dot = (name: string) => agentRowOf(name).querySelector("[data-status]")!.getAttribute("data-status");
  expect([word("Eve"), word("Dee"), word("Fay")]).toEqual(["Done", "Ready", "Working"]);
  expect([dot("Eve"), dot("Dee"), dot("Fay")]).toEqual(["done", "idle", "working"]);
});

it("leads each agent row with its dot, then its CLI's mark and name, and ends it with its state's word", async () => {
  await seed("bob", "Bob", "w1", { state: "running" }, "waiting");
  await act(async () => canvasStore.getState().setNodeIds(["ada", "bob"]));
  const row = agentRowOf("Bob");
  const button = row.querySelector("button")!;
  // In the button, in this order: the dot (named by the word beside it, so hidden), the CLI's mark, the name.
  const parts = [...button.children].map((c) => c.tagName.toLowerCase() + (c.getAttribute("data-status") ? `:${c.getAttribute("data-status")}` : ""));
  expect(parts).toEqual(["span:waiting", "svg", "span"]);
  expect(button.querySelector("[data-status]")!.getAttribute("aria-hidden")).toBe("true");
  // The word, once, at the row's end, without a dot of its own: the dot leads the row.
  const status = row.querySelector("[data-row-actions]")!.previousElementSibling!;
  expect(status.firstElementChild!.textContent).toBe("Waiting");
  expect(status.querySelector("[data-status]")).toBeNull();
  expect(row.querySelectorAll("[data-status]")).toHaveLength(1);
});

it("wraps its filters rather than clipping one, and says when a filter hides every agent", async () => {
  const row = host.querySelector("[data-filter]")!.parentElement!;
  expect(row.className).toContain("flex-wrap");
  await act(async () => agentsPanelStore.setState({ filter: "working" }));
  expect(host.textContent).toContain("No agent in this filter");
  await act(async () => canvasStore.getState().setNodeIds([]));
  await act(async () => agentsPanelStore.setState({ filter: "all" }));
  expect(host.textContent).toContain("No agent");
  expect(host.textContent).not.toContain("dans ce filtre");
});

it("lists and counts the open project's agents alone on its first tab: no other project's agent, and no row for a project", async () => {
  // Eve works in another project; Gus stands on a canvas whose project is not known.
  await seed("eve", "Eve", "w9", { state: "running" }, "working");
  await seed("gus", "Gus", "w10", { state: "running" }, "waiting");
  await settle();
  expect(agentRows()).toEqual(["Ada"]);
  expect(sessionRows()).toEqual([]);
  expect([...host.querySelectorAll("[data-filter]")].map((f) => f.textContent)).toEqual(["All1", "Needs you0", "Working0", "Done1"]);
  expect(host.querySelector("[data-sidebar-lead]")!.textContent).toBe("Active 0");
  // ("dummyPlane" is another project's name too: the ones elsewhere are what may not show.)
  for (const { name } of PROJECTS) expect(host.querySelector("[data-sessions-tree]")!.textContent, name).not.toContain(name);
  // An empty project says No agent, not No agent in this filter, whatever runs elsewhere.
  await act(async () => canvasStore.getState().setNodeIds([]));
  await act(async () => nodesStore.setState({ nodes: Object.fromEntries(Object.entries(nodesStore.getState().nodes).filter(([id]) => id !== "ada")) }));
  expect(host.querySelector("[data-sessions-tree]")!.textContent).toBe("No agent");
});

it("offers a group's menu on its header, on hover; No group has none", async () => {
  expect(host.querySelector('[aria-label="Group menu"]')).toBeNull();
  await act(async () =>
    canvasStore.setState({
      frames: [{ id: "g1", name: "Backend", x: 0, y: 0, width: 10, height: 10, group: { role: "general", pantheon: "egypt" }, memberIds: ["ada"] }],
    }),
  );
  const menu = host.querySelector<HTMLButtonElement>('[aria-label="Group menu"]')!;
  expect(menu.closest("[data-group-header]")!.querySelector("[data-section]")!.textContent).toContain("Backend");
  expect(menu.className).toContain("group-hover/section:opacity-100");
  await act(async () => menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect([...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent)).toContain("Rename the group");
});

it("marks a group by its role's bar and each agent, Fleets too, by its status dot: the round dot is an agent's alone", async () => {
  await nodesStore.getState().create("atlas", { workspaceId: "w1", kind: "fleet", payload: { name: "Atlas" } });
  terminalStatusStore.getState().set("atlas", { state: "running" });
  agentActivityStore.getState().apply({ nodeId: "atlas", activity: "working", since: 1 });
  await act(async () => {
    canvasStore.getState().setNodeIds(["ada", "atlas"]);
    canvasStore.setState({ frames: [{ id: "g1", name: "Backend", x: 0, y: 0, width: 10, height: 10, group: { role: "backend", pantheon: "egypt" }, memberIds: ["ada"] }] });
  });
  const header = host.querySelector<HTMLElement>('[data-section="g1"]')!;
  // The group's colour as the terminal header draws a role: a 2px bar, hidden beside the group's name.
  const bar = header.querySelector<HTMLElement>('[aria-hidden] > [class~="w-0.5"]')!;
  expect(bar.style.backgroundColor).not.toBe("");
  expect(header.querySelector(".rounded-full")).toBeNull();
  // The Fleet's row leads with the dot and ends on the word its node's header shows.
  const fleet = host.querySelector<HTMLElement>('[data-fleet-row="atlas"]')!;
  expect(fleet.querySelector("[data-status]")?.getAttribute("data-status")).toBe("working");
  expect(fleet.textContent).toBe("AtlasWorking");
  await click(fleet);
  expect(focusNode).toHaveBeenCalledWith("atlas");
});

it("gives a Fleet's row the word its header shows: its open mission's, while the Fleet itself rests", async () => {
  await nodesStore.getState().create("atlas", { workspaceId: "w1", kind: "fleet", payload: { name: "Atlas", mission: { ...NEW_MISSION, name: "Auth", state: "en_cours", members: [] } as never } });
  terminalStatusStore.getState().set("atlas", { state: "running" });
  agentActivityStore.getState().apply({ nodeId: "atlas", activity: "idle", since: 1 });
  await act(async () => canvasStore.getState().setNodeIds(["ada", "atlas"]));
  const fleet = () => host.querySelector<HTMLElement>('[data-fleet-row="atlas"]')!;
  expect(fleet().textContent).toBe("AtlasIn progress");
  // The Working filter counts it and lists it: the counts, the filters and the row say the same.
  const working = () => host.querySelector<HTMLElement>('[data-filter="working"]')!;
  expect(working().textContent).toMatch(/1$/);
  await act(async () => agentActivityStore.getState().apply({ nodeId: "atlas", activity: "working", since: 2 }));
  expect(fleet().textContent).toBe("AtlasWorking");
});

it("folds a group and closes", async () => {
  expect(agentRows()).toEqual(["Ada"]);
  await act(async () => host.querySelector<HTMLButtonElement>("[data-section]")!.click());
  expect(agentRows()).toEqual([]);
  await act(async () => byLabel("Close the panel")!.click());
  expect(agentsPanelStore.getState().open).toBe(false);
});

it("gives Close's keyboard back to what opened the panel, else to the rail's Agents button", async () => {
  const toggle = document.createElement("button");
  toggle.setAttribute("data-agents-toggle", "");
  document.body.append(toggle);
  const terminal = document.createElement("textarea");
  document.body.append(terminal);
  // Opened from the palette while a terminal had the keyboard: Close gives it back there.
  await act(async () => root.render(null));
  terminal.focus();
  await act(async () => root.render(<AgentsPanel />));
  byLabel("Close the panel")!.focus();
  await act(async () => byLabel("Close the panel")!.click());
  expect(document.activeElement).toBe(terminal);
  // Open when the app started, nothing had the keyboard: the rail's button takes it.
  await act(async () => root.render(null));
  terminal.blur();
  await act(async () => root.render(<AgentsPanel />));
  byLabel("Close the panel")!.focus();
  await act(async () => byLabel("Close the panel")!.click());
  expect(document.activeElement).toBe(toggle);
  toggle.remove();
  terminal.remove();
});

it("leaves a group's Add an agent to its own list (GroupAgentMenu), which a group the panel does not list needs too", async () => {
  await act(async () =>
    canvasStore.setState({
      frames: [{ id: "g1", name: "Backend", x: 0, y: 0, width: 10, height: 10, group: { role: "general", pantheon: "egypt" }, memberIds: ["ada"] }],
    }),
  );
  await act(async () => requestUi({ kind: "groupAgentMenu", id: "g1", at: { x: 5, y: 5 } }));
  // Not the panel's to answer: nothing opens here.
  expect(document.querySelector('[role="menu"]')).toBeNull();
});

it("caps itself above the Resume offer instead of reaching under it", async () => {
  const panel = host.firstElementChild as HTMLElement;
  const before = panel.style.maxHeight;
  expect(before).toBe(`calc(100% - ${LANE_TOP + LANE_BOTTOM}px)`);
  await act(async () => resumeOfferStore.setState({ open: true }));
  expect(panel.style.maxHeight).toBe(`calc(100% - ${LANE_TOP + RESUME_OFFER_ROOM + FLOAT_INSET}px)`);
  expect(panel.style.maxHeight).not.toBe(before);
  expect(panel.style.height).toBe("");
  await act(async () => resumeOfferStore.setState({ open: false }));
  expect(panel.style.maxHeight).toBe(before);
});

it("gives each agent row Center and Close on hover and on keyboard focus", () => {
  const row = agentRowOf("Ada");
  const labels = [...row.querySelectorAll("button[aria-label]")].map((b) => b.getAttribute("aria-label"));
  expect(labels.some((l) => /^Center /.test(l!))).toBe(true);
  expect(labels.some((l) => /^Close /.test(l!))).toBe(true);
  const actions = row.querySelector<HTMLElement>("[data-row-actions]")!;
  expect(actions.className.split(/\s+/)).toEqual(expect.arrayContaining(["opacity-0", "group-hover:opacity-100", "group-focus-within:opacity-100", "group-focus-within:transition-none"]));
});

it("swaps an agent row's status for its actions in one cell on hover: the name never moves (no display change)", () => {
  const row = agentRowOf("Ada");
  const actions = row.querySelector<HTMLElement>("[data-row-actions]")!;
  const status = actions.previousElementSibling as HTMLElement;
  const cell = actions.parentElement!;
  expect(cell.className.split(/\s+/)).toContain("grid");
  expect(status.parentElement).toBe(cell);
  for (const layer of [status, actions]) {
    expect(layer.className.split(/\s+/), "both layers in the cell's one area").toContain("[grid-area:1/1]");
    // A fade on the pointer's hover, never a display or width change.
    expect(layer.className).not.toMatch(/\b(hidden|group-hover:flex|group-hover:hidden)\b/);
    expect(layer.className).toContain("transition-[opacity]");
  }
  expect(status.className).toContain("group-hover:opacity-0");
  // The status layer holds the word alone: the row's dot leads the row, outside the cell the actions replace.
  expect(status.textContent).toBe("Stopped");
  expect(status.querySelector("[data-status]")).toBeNull();
  expect(row.querySelector("[data-status]")!.closest("[data-row-actions]")).toBeNull();
  // Faded out, the status paints above the actions (opacity below 1 stacks it) and took their clicks: Center did
  // nothing (12 Nov). Whichever layer is hidden lets the pointer through.
  expect(status.className.split(/\s+/)).toEqual(expect.arrayContaining(["group-hover:pointer-events-none", "group-focus-within:pointer-events-none"]));
  expect(actions.className.split(/\s+/)).toEqual(expect.arrayContaining(["pointer-events-none", "group-hover:pointer-events-auto", "group-focus-within:pointer-events-auto"]));
});

it("centers the agent from its row's Center action", async () => {
  const row = agentRowOf("Ada");
  const center = [...row.querySelectorAll<HTMLButtonElement>("button[aria-label]")].find((b) => /^Center /.test(b.getAttribute("aria-label")!))!;
  await act(async () => center.click());
  expect(focusNode).toHaveBeenCalledTimes(1);
});

it("names each row's CLI only in a group that mixes CLIs", async () => {
  const words = () => [...host.querySelectorAll("[data-agent-word]")].map((w) => w.textContent!.trim());
  expect(words(), "one CLI: no repeated word").toEqual([]);
  await seed("bo", "Bo", "w1", { state: "stopped" }, undefined, {}, "codex");
  await act(async () => canvasStore.getState().setNodeIds(["ada", "bo"]));
  expect(words()).toEqual(["Claude", "Codex"]);
  await act(async () => canvasStore.getState().setNodeIds(["ada"]));
  expect(words()).toEqual([]);
});

it("greys Pause all and Resume all, with why, while no agent could be paused or resumed", async () => {
  const button = (label: string) => byLabel(label) as HTMLButtonElement;
  // Ada is stopped: nothing to pause nor to resume.
  expect(button("Pause all").disabled).toBe(true);
  expect(button("Resume all").disabled).toBe(true);
  await act(async () => {
    terminalStatusStore.getState().set("ada", { state: "running" });
    agentActivityStore.getState().apply({ nodeId: "ada", activity: "working", since: 1 });
  });
  expect(button("Pause all").disabled).toBe(false);
  expect(button("Resume all").disabled).toBe(true);
  await act(async () => agentActivityStore.getState().apply({ nodeId: "ada", activity: "idle", since: 2 }));
  expect(button("Pause all").disabled).toBe(true);
  expect(button("Resume all").disabled).toBe(false);
});

/* ---- The project's other canvases ---- */

it("lists an agent of another canvas in a section of that canvas, with its state's word, and goes there by goToPlane", async () => {
  await seed("dee", "Dee", "w2", { state: "running" }, "working");
  await seed("cy", "Cy", "w2", { state: "stopped" });
  await settle();
  // The other canvases' agents, stopped ones too (they are the project's own), after the canvas on screen's.
  expect(agentRows()).toEqual(["Ada"]);
  expect(sessionRows()).toEqual(["dee", "cy"]);
  // A section per canvas: the canvas's name and its row count, rows named by their state.
  const section = host.querySelector<HTMLElement>('[data-canvas-section="w2"]')!;
  expect(section.parentElement).toBe(host.querySelector("[data-sessions-tree]"));
  const head = section.querySelector<HTMLButtonElement>('[data-section="canvas:w2"]')!;
  expect(head.textContent).toBe("Second2");
  expect(head.getAttribute("aria-expanded")).toBe("true");
  expect([...section.querySelectorAll<HTMLElement>("[data-session-row]")].map((r) => r.dataset.sessionRow)).toEqual(["dee", "cy"]);
  const row = host.querySelector<HTMLElement>('[data-session-row="dee"]')!;
  expect(row.textContent).toBe("DeeWorking");
  expect(host.querySelector('[data-session-row="cy"]')!.textContent).toBe("CyStopped");
  // The canvas on screen is no section of its own: it is the groups.
  expect(host.querySelector('[data-canvas-section="w1"]')).toBeNull();
  // The filters count them.
  expect(host.querySelector('[data-filter="all"]')!.textContent).toBe("All3");
  expect(host.querySelector('[data-filter="working"]')!.textContent).toBe("Working1");
  await click(row);
  expect(goToPlane).toHaveBeenCalledWith({ projectId: "p1", workspaceId: "w2", nodeId: "dee" }, "Dee");
  // The section folds with its head, its count staying.
  await click(head);
  expect(head.getAttribute("aria-expanded")).toBe("false");
  expect(sessionRows()).toEqual([]);
  expect(head.textContent).toBe("Second2");
  await click(head);
  expect(sessionRows()).toEqual(["dee", "cy"]);
});

it("gives each other canvas its own section, in its tab's order", async () => {
  workspacesStore.setState({ workspaces: [...TABS, tab("w3", "p1", "Third", 2)] });
  await seed("fay", "Fay", "w3", { state: "running" }, "idle");
  await seed("dee", "Dee", "w2", { state: "running" }, "working");
  await settle();
  expect([...host.querySelectorAll<HTMLElement>("[data-canvas-section]")].map((s) => s.dataset.canvasSection)).toEqual(["w2", "w3"]);
  expect(sessionRows()).toEqual(["dee", "fay"]);
});

it("collapses and expands the whole tree from the head's menu: groups, Fleets and canvases", async () => {
  await seed("dee", "Dee", "w2", { state: "running" }, "working");
  await nodesStore.getState().create("atlas", { workspaceId: "w1", kind: "fleet", payload: { name: "Atlas" } });
  terminalStatusStore.getState().set("atlas", { state: "running" });
  await act(async () => canvasStore.getState().setNodeIds(["ada", "atlas"]));
  await settle();
  const sections = () => [...host.querySelectorAll<HTMLElement>("[data-section]")].map((s) => [s.dataset.section, s.getAttribute("aria-expanded")]);
  const all = (open: string) => [["outside", open], ["fleets", open], ["canvas:w2", open]];
  expect(sections()).toEqual(all("true"));
  // A group the person folded by hand.
  await click(host.querySelector('[data-section="outside"]'));
  expect(agentRows()).toEqual([]);
  await openMoreActions();
  await click(menuItem("Collapse all"));
  expect(sections()).toEqual(all("false"));
  expect(agentRows()).toEqual([]);
  expect(host.querySelector("[data-fleet-row]")).toBeNull();
  expect(sessionRows()).toEqual([]);
  await openMoreActions();
  await click(menuItem("Expand all"));
  expect(sections()).toEqual(all("true"));
  expect(agentRows()).toEqual(["Ada"]);
  expect(sessionRows()).toEqual(["dee"]);
  expect(host.querySelector('[data-fleet-row="atlas"]')).not.toBeNull();
});

/* ---- The search ---- */

it("searches agents by their name, their CLI and their canvas's name, not their project's", async () => {
  await seed("dee", "Dee", "w2", { state: "running" }, "working");
  await seed("eve", "Eve", "w9", { state: "running" }, "idle");
  await settle();
  // Closed, there is no field; the toggle opens it with the keyboard in it.
  expect(host.querySelector('[role="searchbox"]')).toBeNull();
  expect(byLabel("Search")!.getAttribute("aria-expanded")).toBe("false");
  await openSearch();
  const field = host.querySelector<HTMLInputElement>('[role="searchbox"]')!;
  expect(field.getAttribute("aria-label")).toBe("Search agents and tabs");
  expect(document.activeElement).toBe(field);
  expect(byLabel("Search")!.getAttribute("aria-expanded")).toBe("true");

  await typeSearch("ada");
  expect(agentRows()).toEqual(["Ada"]);
  expect(sessionRows()).toEqual([]);
  // By canvas: the other canvas.
  await typeSearch("second");
  expect(agentRows()).toEqual([]);
  expect(sessionRows()).toEqual(["dee"]);
  // By name, case ignored, an agent of the other canvas.
  await typeSearch("DEE");
  expect(sessionRows()).toEqual(["dee"]);
  // Neither the project's name nor another project's agent matches. Not "No agent": the search hides them.
  for (const query of ["dummyplane", "eve"]) {
    await typeSearch(query);
    expect(host.querySelector("[data-sessions-tree]")!.textContent, query).toBe("Nothing matches");
  }
  // The figures of the filters are the project's, the search aside.
  expect(host.querySelector('[data-filter="all"]')!.textContent).toBe("All2");
});

it("closes the search with Escape (not the panel), clears it and gives the keyboard back to its toggle", async () => {
  await openSearch();
  await typeSearch("zzz");
  expect(agentRows()).toEqual([]);
  const field = host.querySelector<HTMLInputElement>('[role="searchbox"]')!;
  const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  const outside = vi.fn();
  document.addEventListener("keydown", outside);
  await act(async () => field.dispatchEvent(escape));
  document.removeEventListener("keydown", outside);
  expect(host.querySelector('[role="searchbox"]')).toBeNull();
  // The field's Escape is its own: it went no further than the field.
  expect(outside).not.toHaveBeenCalled();
  expect(agentsPanelStore.getState().open).toBe(true);
  // Cleared: the tree is whole again.
  expect(agentRows()).toEqual(["Ada"]);
  expect(document.activeElement).toBe(byLabel("Search"));
});

it("closes the search from its own button, and from the toggle", async () => {
  await openSearch();
  await typeSearch("zzz");
  await click(byLabel("Close the search"));
  expect(host.querySelector('[role="searchbox"]')).toBeNull();
  expect(agentRows()).toEqual(["Ada"]);
  await openSearch();
  await click(byLabel("Search"));
  expect(host.querySelector('[role="searchbox"]')).toBeNull();
});

/* ---- The other projects ---- */

const openTab = () => act(async () => host.querySelector<HTMLElement>('[data-view="projects"]')!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));

it("lists the other projects with an active agent on its second tab, under the same filters, and goes there by goToPlane", async () => {
  await seed("eve", "Eve", "w9", { state: "running" }, "working");
  await seed("fay", "Fay", "w9", { state: "running" }, "waiting");
  await seed("ida", "Ida", "w9", { state: "running" }, "idle");
  await settle();
  expect(host.querySelector('[data-view="projects"]')!.textContent).toBe("Elsewhere2");
  await openTab();
  expect(agentsPanelStore.getState().view).toBe("projects");
  const section = host.querySelector<HTMLElement>('[data-project-section="p2"]')!;
  expect(section.querySelector('[data-section="project:p2"]')!.textContent).toBe("example-project3");
  expect(sessionRows()).toEqual(["fay", "eve", "ida"]);
  expect(host.querySelector('[data-project-section="p3"]')).toBeNull();
  expect([...host.querySelectorAll("[data-filter]")].map((f) => f.textContent)).toEqual(["All3", "Needs you1", "Working1", "Done1"]);
  expect(host.querySelector("[data-sidebar-lead]")!.textContent).toBe("Active 3");
  // What acts on the canvas on screen is the first tab's; the fold menu is both's.
  for (const label of ["Pause all", "Resume all"]) expect(byLabel(label), label).toBeNull();
  expect(byLabel("More actions")).not.toBeNull();
  await click(host.querySelector('[data-filter="done"]'));
  expect(sessionRows()).toEqual(["ida"]);
  await click(host.querySelector('[data-filter="all"]'));
  // Its acts are at the end of its row: they are done from here, the project never opened.
  const acts = [...host.querySelector('[data-session-row="eve"]')!.parentElement!.querySelectorAll<HTMLElement>("[data-row-actions] button")];
  expect(acts.map((button) => button.getAttribute("aria-label"))).toContain("Close Eve");
  await click(acts.at(-1)!);
  await vi.waitFor(() => expect(uiStore.getState().closing?.agents ?? (nodesStore.getState().isClosed("eve") ? ["eve"] : [])).toEqual(["eve"]));
  expect(goToPlane).not.toHaveBeenCalled();
  uiStore.getState().setClosing(null);
  await click(host.querySelector('[data-session-row="eve"]'));
  expect(goToPlane).toHaveBeenCalledWith({ projectId: "p2", workspaceId: "w9", nodeId: "eve" }, "Eve");
  // Folded, and still folded after the other tab and back.
  await click(host.querySelector('[data-section="project:p2"]'));
  expect(sessionRows()).toEqual([]);
  await act(async () => agentsPanelStore.setState({ view: "agents" }));
  await act(async () => agentsPanelStore.setState({ view: "projects" }));
  expect(sessionRows()).toEqual([]);
});

it("collapses and expands the tab on screen alone", async () => {
  await seed("eve", "Eve", "w9", { state: "running" }, "working");
  await settle();
  await openTab();
  await openMoreActions();
  await click(menuItem("Collapse all"));
  expect(sessionRows()).toEqual([]);
  await act(async () => agentsPanelStore.setState({ view: "agents" }));
  expect(agentRows()).toEqual(["Ada"]);
  await openMoreActions();
  await click(menuItem("Expand all"));
  await act(async () => agentsPanelStore.setState({ view: "projects" }));
  expect(sessionRows()).toEqual([]);
});

it("says when no agent is active elsewhere, when the filter hides them all, and when the search does", async () => {
  await openTab();
  const list = () => host.querySelector("[data-sessions-tree]")!.textContent;
  expect(list()).toBe("No active agent in another project");
  expect(host.querySelector('[data-view="projects"]')!.textContent).toBe("Elsewhere");
  await seed("eve", "Eve", "w9", { state: "running" }, "working");
  await settle();
  await click(host.querySelector('[data-filter="waiting"]'));
  expect(list()).toBe("No agent in this filter");
  await click(host.querySelector('[data-filter="all"]'));
  await openSearch();
  expect(host.querySelector('[role="searchbox"]')!.getAttribute("aria-label")).toBe("Search agents and projects");
  await typeSearch("zzz");
  expect(list()).toBe("Nothing matches");
});

it("comes back on this project's agents when reopened", async () => {
  await openTab();
  await act(async () => byLabel("Close the panel")!.click());
  await act(async () => setAgentsPanel(true));
  expect(agentsPanelStore.getState()).toMatchObject({ open: true, view: "agents", filter: "all" });
});

const escape = (element: Element) => act(async () => void element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
const tick = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

it("takes the keyboard when the search opens it, and Escape closes it and gives the keyboard back", async () => {
  await act(async () => root.unmount());
  const field = document.body.appendChild(document.createElement("textarea"));
  field.focus();
  setAgentsPanel(false);
  setAgentsPanel(true);
  root = createRoot(host);
  await act(async () => root.render(<AgentsPanel />));
  await tick();
  const inside = document.activeElement!;
  expect(host.contains(inside)).toBe(true);
  const heard = vi.fn();
  document.body.addEventListener("keydown", heard);
  await escape(inside);
  expect(agentsPanelStore.getState().open).toBe(false);
  expect(document.activeElement).toBe(field);
  expect(heard).not.toHaveBeenCalled();
  document.body.removeEventListener("keydown", heard);
  field.remove();
});

it("leaves the keyboard where it is as it comes back of itself, and an Escape in a field of its own is the field's", async () => {
  const field = document.body.appendChild(document.createElement("textarea"));
  field.focus();
  await tick();
  expect(document.activeElement).toBe(field);
  await escape(field);
  expect(agentsPanelStore.getState().open).toBe(true);
  field.remove();
});
