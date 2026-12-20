// @vitest-environment happy-dom
import { RESUME_OFFER_ROOM, resumeOfferStore } from "./ResumeAllToast";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { canvasStore } from "@/canvas/canvasStore";
import { focusNode } from "@/canvas/focusNode";
import { requestUi } from "@/commands/uiRequests";
import { errorToasts } from "@/lib/errorToast.testkit";
import { FLOAT_INSET, LANE_BOTTOM, LANE_RIGHT, LANE_TOP } from "@/shell/layout";
import type { Activity } from "@/ipc/activity";
import { NEW_MISSION } from "@/mission/mission";
import { goToPlane } from "@/notifications/go";
import type { TerminalPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { projectsStore, type Project } from "@/store/projects";
import { terminalStatusStore, type TerminalStatus } from "@/store/terminalStatus";
import { rememberWorkspaceProjects, workspaceProjectsStore } from "@/store/workspaceProjects";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { agentsPanelStore, showAgents } from "./agentsPanelState";
import { AgentsPanel } from "./AgentsPanel";
import { newConsole, placeFleet } from "./quickActions";

// Excalidraw does not load under Vitest (roughjs); the panel only reaches it through menu actions.
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("./quickActions", () => ({ newConsole: vi.fn(), placeFleet: vi.fn() }));
vi.mock("@/canvas/focusNode", () => ({ focusNode: vi.fn() }));
// A click on another project's row goes there: `goToPlane` is the waiting chip's, tested on its own.
vi.mock("@/notifications/go", () => ({ goToPlane: vi.fn(async () => undefined) }));
// A spy that still answers: the panel's own ＋ menus take the request, as in the app.
vi.mock("@/commands/uiRequests", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/commands/uiRequests")>();
  return { ...actual, requestUi: vi.fn(actual.requestUi) };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

const project = (id: string, name: string, position: number): Project => ({ id, name, path: `C:/code/${name}`, position, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 });
const tab = (id: string, projectId: string, name: string, position: number, kind: Workspace["kind"] = "canvas"): Workspace => ({ id, projectId, name, position, pantheon: null, kind, folder: null });

/** dummyPlane is open on its canvas "Canvas", with a second one; example-project is the project of w9, "Elsewhere". */
const PROJECTS = [project("p1", "dummyPlane", 0), project("p2", "example-project", 1), project("p3", "another-example", 2)];
const TABS = [tab("w1", "p1", "Canvas", 0), tab("w2", "p1", "Second", 1)];
/** What Rust answers: the other projects' tabs, and the project of an agent whose canvas is not known. */
const SAVED_TABS: Record<string, Workspace[]> = { p2: [tab("w9", "p2", "Elsewhere", 0)] };
let projectAnswers: Record<string, string>;
let ipcCalls: [string, unknown][];

const realOpen = projectsStore.getState().open;
const realSelect = workspacesStore.getState().select;

beforeEach(async () => {
  vi.clearAllMocks();
  projectAnswers = {};
  ipcCalls = [];
  mockIPC((cmd, args) => {
    ipcCalls.push([cmd, args]);
    if (cmd === "load_workspace") return { elementsJson: null, appStateJson: null, files: [], nodes: [] };
    if (cmd === "list_workspaces") return SAVED_TABS[(args as { projectId: string }).projectId] ?? [];
    if (cmd === "projects_of_nodes") return projectAnswers;
    return cmd.startsWith("list_") ? [] : undefined;
  });
  agentsPanelStore.setState({ open: true, filter: "all", view: "agents" });
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.setState({ statuses: {} });
  agentActivityStore.setState({ activities: {} });
  projectsStore.setState({ projects: PROJECTS, activeId: "p1", view: "project", open: realOpen });
  workspaceProjectsStore.setState({ projectOf: {} });
  workspacesStore.setState({ projectId: "p1", workspaces: TABS, activeId: "w1", lastCanvasId: "w1", status: "ready", select: realSelect });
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
/** Lets what the panel reads (another project's tabs, a project's lookup) come back. */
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
/** The ids of the rows that go to another canvas or project. */
const sessionRows = () => [...host.querySelectorAll<HTMLElement>("[data-session-row]")].map((row) => row.dataset.sessionRow);
const projectSection = (id: string) => host.querySelector<HTMLElement>(`[data-project="${id}"]`);
const toggle = (id: string) => host.querySelector<HTMLButtonElement>(`[data-project-toggle="${id}"]`)!;
const expanded = () => [...host.querySelectorAll<HTMLElement>("[data-project-toggle]")].map((t) => [t.dataset.projectToggle, t.getAttribute("aria-expanded")]);
const agentRowOf = (name: string) => [...host.querySelectorAll<HTMLElement>("[data-agent-row]")].find((row) => row.querySelector("button")!.textContent === name)!;

/** The tab of the Agents | Workspaces switch: Radix takes a press, not a click. */
const switchTo = (view: "agents" | "workspaces") =>
  act(async () => host.querySelector(`[data-view="${view}"]`)!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 })));
const openSearch = () => click(byLabel("Search"));
const typeSearch = (value: string) =>
  act(async () => {
    const input = host.querySelector<HTMLInputElement>('[role="searchbox"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const menuItem = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === text)!;
const openMoreActions = () => act(async () => byLabel("More actions")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));

it("stands in the right lane, under the tabs, down to the lane's foot, with the switch, the line's actions and the foot's", () => {
  const panel = host.firstElementChild as HTMLElement;
  expect([panel.style.right, panel.style.top]).toEqual([`${LANE_RIGHT}px`, `${LANE_TOP}px`]);
  expect(panel.className).toContain("w-84");
  // A sidebar: the lane's whole height, not as tall as its content.
  expect(panel.style.height).toBe(`calc(100% - ${LANE_TOP + LANE_BOTTOM}px)`);
  expect(panel.style.maxHeight).toBe("");
  expect(panel.getAttribute("aria-label")).toBe("Agents");
  for (const label of ["Add to canvas", "New console", "New fleet", "Pause all", "Resume all", "More actions", "Search", "Close the panel"]) {
    expect(byLabel(label), label).not.toBeNull();
  }
  expect(host.querySelector("[data-new-agent]")!.textContent).toBe("New agent");
  expect([...host.querySelectorAll("[data-view]")].map((v) => v.textContent)).toEqual(["Agents", "Workspaces"]);
});

it("starts New console at the center of the view, the click not taken for a point", async () => {
  await act(async () => byLabel("New console")!.click());
  expect(newConsole).toHaveBeenCalledWith();
});

it("starts a team with a Fleet, where Compose a group was: New fleet places one at the center of the view", async () => {
  expect(byLabel("Compose a group")).toBeNull();
  await act(async () => byLabel("New fleet")!.click());
  expect(placeFleet).toHaveBeenCalledWith();
});

it("filters on the store's filter: All, Waiting, Working, Ready and, while an agent is stopped, Stopped, in that order, no Active", async () => {
  const filters = [...host.querySelectorAll<HTMLButtonElement>("[data-filter]")];
  expect(filters.map((f) => f.textContent?.replace(/\d+$/, ""))).toEqual(["All", "Waiting", "Working", "Ready", "Stopped"]);
  expect(host.querySelector('[data-filter="active"]')).toBeNull();
  await act(async () => filters[3].click());
  expect(agentsPanelStore.getState().filter).toBe("done");
  expect(filters[3].dataset.on).toBe("true");
  // One filter is always on: pressing it again keeps it.
  await act(async () => filters[3].click());
  expect(agentsPanelStore.getState().filter).toBe("done");
});

it("counts and lists the agents by Waiting, Working and Ready; one that starts, or whose activity is unknown, shows under All only", async () => {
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
  // Dee (Ready) and Eve (Done) are at rest: the Ready filter; Ada's process ended: Stopped, counted apart (audit 3 F-64). Gus (activity unknown) and Hal (starting) are in All alone.
  expect(counts()).toEqual(["All8", "Waiting1", "Working2", "Ready2", "Stopped1"]);
  // "Active": the agents that run with the agent in them: Bob, Cy, Fay at work or waiting, Dee at rest, Gus not known yet.
  expect(host.querySelector("[data-sidebar-lead]")!.textContent).toBe("Active 5");
  const shown = async (filter: string) => {
    await act(async () => agentsPanelStore.setState({ filter: filter as "all" }));
    return agentRows();
  };
  expect(await shown("waiting")).toEqual(["Cy"]);
  expect(await shown("working")).toEqual(["Bob", "Fay"]);
  expect(await shown("done")).toEqual(["Dee", "Eve"]);
  expect(await shown("stopped")).toEqual(["Ada"]);
  expect(await shown("all")).toHaveLength(8);
  // The rows say the same, by their dot and by their word at the end: Eve is Done, Dee Ready, Fay Working again.
  const word = (name: string) => agentRowOf(name).querySelector("[data-row-actions]")!.previousElementSibling!.firstElementChild!.textContent;
  const dot = (name: string) => agentRowOf(name).querySelector("[data-status]")!.getAttribute("data-status");
  expect([word("Eve"), word("Dee"), word("Fay")]).toEqual(["Done", "Ready", "Working"]);
  expect([dot("Eve"), dot("Dee"), dot("Fay")]).toEqual(["done", "idle", "working"]);
});

it("leads each agent row with its dot, then its name and CLI's mark, and ends it with its state's word", async () => {
  await seed("bob", "Bob", "w1", { state: "running" }, "waiting");
  await act(async () => canvasStore.getState().setNodeIds(["ada", "bob"]));
  const row = agentRowOf("Bob");
  const button = row.querySelector("button")!;
  // In the button, in this order: the dot (named by the word beside it, so hidden), the name, the CLI's mark.
  const parts = [...button.children].map((c) => c.tagName.toLowerCase() + (c.getAttribute("data-status") ? `:${c.getAttribute("data-status")}` : ""));
  expect(parts).toEqual(["span:waiting", "span", "svg"]);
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

it("says No agent, not No agent in this filter, for an empty open project while another project's agents run", async () => {
  await seed("eve", "Eve", "w9", { state: "running" }, "working");
  await act(async () => canvasStore.getState().setNodeIds([]));
  const open = host.querySelector('[data-project="p1"]')!;
  expect(open.textContent).toContain("No agent");
  expect(open.textContent).not.toContain("No agent in this filter");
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

it("stops above the Resume offer instead of sitting under it", async () => {
  const panel = host.firstElementChild as HTMLElement;
  const before = panel.style.height;
  expect(before).toBe(`calc(100% - ${LANE_TOP + LANE_BOTTOM}px)`);
  await act(async () => resumeOfferStore.setState({ open: true }));
  expect(panel.style.height).toBe(`calc(100% - ${LANE_TOP + RESUME_OFFER_ROOM + FLOAT_INSET}px)`);
  expect(panel.style.height).not.toBe(before);
  await act(async () => resumeOfferStore.setState({ open: false }));
  expect(panel.style.height).toBe(before);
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

/* ---- The sessions tree: projects, other canvases ---- */

it("lists the projects with the open one first and unfolded, the others folded, each with the figure of the rows it shows", async () => {
  // Eve runs in example-project; Fay's process there ended: a stopped agent of another project is not listed.
  await seed("eve", "Eve", "w9", { state: "running" }, "idle");
  await seed("fay", "Fay", "w9", { state: "stopped" });
  await settle();
  expect([...host.querySelectorAll("[data-project]")].map((p) => (p as HTMLElement).dataset.project)).toEqual(["p1", "p2", "p3"]);
  expect(host.querySelector("[data-open-project]")).toBe(projectSection("p1"));
  expect(expanded()).toEqual([
    ["p1", "true"],
    ["p2", "false"],
    ["p3", "false"],
  ]);
  // The name, then the figure; the toggle names both for a screen reader.
  expect(toggle("p1").textContent).toBe("dummyPlane1");
  expect(toggle("p1").getAttribute("aria-label")).toBe("dummyPlane, 1 agent");
  expect(toggle("p2").textContent).toBe("example-project1");
  expect(toggle("p2").getAttribute("aria-label")).toBe("example-project, 1 agent");
  expect(toggle("p3").getAttribute("aria-label")).toBe("another-example, 0 agents");
  // Folded, they list nothing; the open project lists its agents.
  expect(sessionRows()).toEqual([]);
  expect(agentRows()).toEqual(["Ada"]);
  // The filters count every agent of the tree, Eve's and Fay's apart (Fay is not in it).
  expect([...host.querySelectorAll("[data-filter]")].map((f) => f.textContent)).toEqual(["All2", "Waiting0", "Working0", "Ready1", "Stopped1"]);
});

it("unfolds another project to its running agents, each with its canvas, and folds it again", async () => {
  await seed("eve", "Eve", "w9", { state: "running" }, "idle");
  await seed("fay", "Fay", "w9", { state: "stopped" });
  await settle();
  await click(toggle("p2"));
  expect(toggle("p2").getAttribute("aria-expanded")).toBe("true");
  // Eve alone, her canvas named from the tabs Rust listed for that project; not Fay, whose process ended.
  expect(sessionRows()).toEqual(["eve"]);
  const row = host.querySelector<HTMLElement>('[data-session-row="eve"]')!;
  expect(row.closest("[data-project]")).toBe(projectSection("p2"));
  expect(row.querySelector("[data-workspace-name]")!.textContent).toBe("Elsewhere");
  expect(row.textContent).toContain("Eve");
  // Its dot is named for a screen reader: the row has no word of its own.
  expect(row.querySelector("[data-status]")!.getAttribute("aria-label")).toBe("Ready");
  await click(toggle("p2"));
  expect(sessionRows()).toEqual([]);
  // A project with no agent running unfolds to nothing.
  await click(toggle("p3"));
  expect(toggle("p3").getAttribute("aria-expanded")).toBe("true");
  expect(sessionRows()).toEqual([]);
});

it("goes to another project's agent from its row: its project, its canvas and its node, by goToPlane", async () => {
  await seed("eve", "Eve", "w9", { state: "running" }, "idle");
  await settle();
  await click(toggle("p2"));
  await click(host.querySelector('[data-session-row="eve"]'));
  expect(goToPlane).toHaveBeenCalledTimes(1);
  expect(goToPlane).toHaveBeenCalledWith({ projectId: "p2", workspaceId: "w9", nodeId: "eve" }, "Eve");
});

it("lists an agent of the open project's other canvas in a section of that canvas, with its state's word, and goes there by goToPlane", async () => {
  await seed("dee", "Dee", "w2", { state: "running" }, "working");
  await seed("cy", "Cy", "w2", { state: "stopped" });
  await settle();
  // The other canvases' agents, stopped ones too (they are the project's own), after the canvas on screen's.
  expect(agentRows()).toEqual(["Ada"]);
  expect(sessionRows()).toEqual(["dee", "cy"]);
  // A section per canvas: the canvas's name and its row count, rows named by their state, not by a canvas they all share.
  const section = host.querySelector<HTMLElement>('[data-canvas-section="w2"]')!;
  expect(section.closest("[data-project]")).toBe(projectSection("p1"));
  const head = section.querySelector<HTMLButtonElement>('[data-section="canvas:w2"]')!;
  expect(head.textContent).toBe("Second2");
  expect(head.getAttribute("aria-expanded")).toBe("true");
  expect([...section.querySelectorAll<HTMLElement>("[data-session-row]")].map((r) => r.dataset.sessionRow)).toEqual(["dee", "cy"]);
  const row = host.querySelector<HTMLElement>('[data-session-row="dee"]')!;
  expect(row.querySelector("[data-workspace-name]")).toBeNull();
  expect(row.textContent).toBe("DeeWorking");
  expect(host.querySelector('[data-session-row="cy"]')!.textContent).toBe("CyStopped");
  // The canvas on screen is no section of its own: it is the project's groups.
  expect(host.querySelector('[data-canvas-section="w1"]')).toBeNull();
  // The figure and the Working filter count it.
  expect(toggle("p1").getAttribute("aria-label")).toBe("dummyPlane, 3 agents");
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

it("gives each canvas of the open project its own section, in its tab's order", async () => {
  workspacesStore.setState({ workspaces: [...TABS, tab("w3", "p1", "Third", 2)] });
  await seed("fay", "Fay", "w3", { state: "running" }, "idle");
  await seed("dee", "Dee", "w2", { state: "running" }, "working");
  await settle();
  expect([...host.querySelectorAll<HTMLElement>("[data-canvas-section]")].map((s) => s.dataset.canvasSection)).toEqual(["w2", "w3"]);
  expect(sessionRows()).toEqual(["dee", "fay"]);
});

it("lists another project's agents by name, each with its canvas", async () => {
  await seed("zed", "Zed", "w9", { state: "running" }, "idle");
  await seed("abe", "Abe", "w9", { state: "running" }, "working");
  await settle();
  await click(toggle("p2"));
  expect(sessionRows()).toEqual(["abe", "zed"]);
  expect([...host.querySelectorAll("[data-workspace-name]")].map((n) => n.textContent)).toEqual(["Elsewhere", "Elsewhere"]);
  // Another project is no canvas's sections.
  expect(projectSection("p2")!.querySelector("[data-canvas-section]")).toBeNull();
});

it("asks which project an agent's canvas is of when it is not known, and lists it there once told", async () => {
  await seed("gus", "Gus", "w10", { state: "running" }, "idle");
  await settle();
  // Not known: in no project of the tree, and Rust is asked.
  expect(toggle("p2").getAttribute("aria-label")).toBe("example-project, 0 agents");
  expect(ipcCalls.filter(([cmd]) => cmd === "projects_of_nodes")).toEqual([["projects_of_nodes", { nodeIds: ["gus"] }]]);
  expect(host.querySelector('[data-filter="all"]')!.textContent).toBe("All1");
  // It is told: Gus joins example-project.
  await act(async () => rememberWorkspaceProjects([["w10", "p2"]]));
  expect(toggle("p2").getAttribute("aria-label")).toBe("example-project, 1 agent");
  expect(host.querySelector('[data-filter="all"]')!.textContent).toBe("All2");
});

it("opens another project and then its ＋ menu from that project's ＋; the open project's ＋ is the canvas's", async () => {
  expect(byLabel("New agent in dummyPlane")).toBeNull();
  expect(host.querySelector('[data-project="p1"] [aria-label="Add to canvas"]')).not.toBeNull();
  const open = vi.fn(async (id: string) => projectsStore.setState({ activeId: id }));
  projectsStore.setState({ open });
  await click(byLabel("New agent in example-project"));
  expect(open).toHaveBeenCalledWith("p2");
  expect(requestUi).toHaveBeenCalledWith({ kind: "agentMenu", view: "agents" });
  // The project opens first: its ＋ menu is the one of the project on screen.
  expect(open.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(requestUi).mock.invocationCallOrder[0]);
});

it("shows the project's canvas before asking for its ＋ menu when it comes back on its Code tab: the tool rail's menu answers on a canvas only", async () => {
  const select = vi.fn();
  const open = vi.fn(async (id: string) => {
    projectsStore.setState({ activeId: id });
    workspacesStore.setState({
      projectId: id,
      workspaces: [
        { id: "x1", projectId: id, name: "Main", position: 0, pantheon: null, kind: "canvas", folder: null },
        { id: "x2", projectId: id, name: "Code", position: 1, pantheon: null, kind: "code", folder: null },
      ],
      activeId: "x2",
      lastCanvasId: null,
      status: "ready",
      select,
    });
  });
  projectsStore.setState({ open });
  await click(byLabel("New agent in example-project"));
  expect(select).toHaveBeenCalledWith("x1");
  expect(select.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(requestUi).mock.invocationCallOrder[0]);
});

it("asks for no menu when another project was asked for while this one opened", async () => {
  const open = vi.fn(async () => projectsStore.setState({ activeId: "p3" }));
  projectsStore.setState({ open });
  await click(byLabel("New agent in example-project"));
  expect(open).toHaveBeenCalledWith("p2");
  expect(requestUi).not.toHaveBeenCalled();
});

it("says so, and asks for no menu, when the project does not open from its ＋", async () => {
  const error = vi.spyOn(toast, "error").mockImplementation(() => "");
  const open = vi.fn(async () => {
    throw new Error("folder gone");
  });
  projectsStore.setState({ open });
  await click(byLabel("New agent in another-example"));
  expect(open).toHaveBeenCalledWith("p3");
  expect(requestUi).not.toHaveBeenCalled();
  expect(errorToasts(error).map((t) => t.title)).toEqual(["Could not open another-example"]);
});

it("collapses and expands the whole tree from the line's menu: projects, groups and Fleets", async () => {
  await seed("eve", "Eve", "w9", { state: "running" }, "idle");
  await seed("dee", "Dee", "w2", { state: "running" }, "working");
  await nodesStore.getState().create("atlas", { workspaceId: "w1", kind: "fleet", payload: { name: "Atlas" } });
  terminalStatusStore.getState().set("atlas", { state: "running" });
  await act(async () => canvasStore.getState().setNodeIds(["ada", "atlas"]));
  await settle();
  expect(agentRows()).toEqual(["Ada"]);
  expect(host.querySelector('[data-fleet-row="atlas"]')).not.toBeNull();
  expect(sessionRows()).toEqual(["dee"]);
  // A group the person folded by hand.
  await click(host.querySelector('[data-section="outside"]'));
  expect(agentRows()).toEqual([]);
  await openMoreActions();
  await click(menuItem("Collapse all"));
  expect(expanded()).toEqual([
    ["p1", "false"],
    ["p2", "false"],
    ["p3", "false"],
  ]);
  expect(agentRows()).toEqual([]);
  expect(host.querySelector("[data-fleet-row]")).toBeNull();
  expect(sessionRows()).toEqual([]);
  await openMoreActions();
  await click(menuItem("Expand all"));
  // Every project unfolded, the other one's agents listed; the group, folded before, back open, and the Fleets with it.
  expect(expanded()).toEqual([
    ["p1", "true"],
    ["p2", "true"],
    ["p3", "true"],
  ]);
  expect(agentRows()).toEqual(["Ada"]);
  expect(sessionRows()).toEqual(["dee", "eve"]);
  expect(host.querySelector('[data-fleet-row="atlas"]')).not.toBeNull();
  // The other canvas's section folds with the rest, and opens with it.
  expect(host.querySelector('[data-section="canvas:w2"]')!.getAttribute("aria-expanded")).toBe("true");
  await click(host.querySelector('[data-section="canvas:w2"]'));
  await openMoreActions();
  await click(menuItem("Collapse all"));
  await openMoreActions();
  await click(menuItem("Expand all"));
  expect(host.querySelector('[data-section="canvas:w2"]')!.getAttribute("aria-expanded")).toBe("true");
  expect(sessionRows()).toEqual(["dee", "eve"]);
});

it("keeps what the person folded while the Workspaces view is shown", async () => {
  await click(toggle("p1"));
  expect(agentRows()).toEqual([]);
  await switchTo("workspaces");
  await switchTo("agents");
  expect(toggle("p1").getAttribute("aria-expanded")).toBe("false");
});

/* ---- The two views ---- */

it("switches to the open project's workspaces, with what each holds; the active one is the current page, a click shows another", async () => {
  workspacesStore.setState({ workspaces: [...TABS, tab("w3", "p1", "Code", 2, "code")] });
  await seed("bob", "Bob", "w1", { state: "running" }, "working");
  await seed("dee", "Dee", "w2", { state: "running" }, "waiting");
  await act(async () => canvasStore.getState().setNodeIds(["ada", "bob"]));
  expect(host.querySelector("[data-sidebar-lead]")!.textContent).toBe("Active 2");
  const select = vi.fn();
  workspacesStore.setState({ select });
  await switchTo("workspaces");
  expect(agentsPanelStore.getState().view).toBe("workspaces");
  // The agents tree gives its place to the tabs; the line names the project instead of counting agents.
  expect(host.querySelector("[data-sessions-tree]")).toBeNull();
  expect(host.querySelector("[data-filter]")).toBeNull();
  expect(host.querySelector("[data-sidebar-lead]")!.textContent).toBe("dummyPlane");
  expect(byLabel("Pause all")).toBeNull();
  const rows = [...host.querySelectorAll<HTMLElement>("[data-workspace-row]")];
  expect(rows.map((r) => r.dataset.workspaceRow)).toEqual(["w1", "w2", "w3"]);
  expect(rows.map((r) => r.textContent)).toEqual(["CanvasOn screen2 · 1 working", "Second1 · 1 waiting", "Code"]);
  expect(rows.map((r) => r.getAttribute("aria-current"))).toEqual(["page", null, null]);
  await click(rows[1]);
  expect(select).toHaveBeenCalledWith("w2");
  // The title bar's Working count opens the panel on the Agents view, whatever the sidebar showed.
  await act(async () => showAgents("working"));
  expect(agentsPanelStore.getState()).toMatchObject({ open: true, filter: "working", view: "agents" });
  expect(host.querySelector("[data-sessions-tree]")).not.toBeNull();
  expect(host.querySelector<HTMLElement>('[data-filter="working"]')!.dataset.on).toBe("true");
  expect(host.querySelector("[data-workspace-row]")).toBeNull();
});

it("follows the tab on screen in the Workspaces view", async () => {
  await switchTo("workspaces");
  const current = () => [...host.querySelectorAll("[data-workspace-row]")].filter((r) => r.getAttribute("aria-current") === "page").map((r) => (r as HTMLElement).dataset.workspaceRow);
  expect(current()).toEqual(["w1"]);
  await act(async () => workspacesStore.setState({ activeId: "w2" }));
  expect(current()).toEqual(["w2"]);
});

/* ---- The search ---- */

it("searches agents by their name, their canvas's name and their project's name, one field for the view", async () => {
  await seed("dee", "Dee", "w2", { state: "running" }, "working");
  await seed("eve", "Eve", "w9", { state: "running" }, "idle");
  await settle();
  // Closed, there is no field; the toggle opens it with the keyboard in it.
  expect(host.querySelector('[role="searchbox"]')).toBeNull();
  expect(byLabel("Search")!.getAttribute("aria-expanded")).toBe("false");
  await openSearch();
  const field = host.querySelector<HTMLInputElement>('[role="searchbox"]')!;
  expect(field.getAttribute("aria-label")).toBe("Search agents, canvases, projects");
  expect(document.activeElement).toBe(field);
  expect(byLabel("Search")!.getAttribute("aria-expanded")).toBe("true");

  // By name: the canvas on screen's agent; the other projects with no match leave the tree.
  await typeSearch("ada");
  expect(agentRows()).toEqual(["Ada"]);
  expect(sessionRows()).toEqual([]);
  expect(projectSection("p2")).toBeNull();
  expect(projectSection("p3")).toBeNull();
  expect(projectSection("p1")).not.toBeNull();
  // By canvas: the open project's other canvas.
  await typeSearch("second");
  expect(agentRows()).toEqual([]);
  expect(sessionRows()).toEqual(["dee"]);
  // By name, case ignored, an agent of the open project's other canvas.
  await typeSearch("DEE");
  expect(sessionRows()).toEqual(["dee"]);
  // By another project's canvas: the folded project unfolds on its match.
  await typeSearch("elsewhere");
  expect(toggle("p2").getAttribute("aria-expanded")).toBe("true");
  expect(sessionRows()).toEqual(["eve"]);
  expect(host.querySelector('[data-project="p1"]')!.textContent).toContain("Nothing matches");
  // By project: its agents all show, unfolded.
  await typeSearch("example-pro");
  expect(toggle("p2").getAttribute("aria-expanded")).toBe("true");
  expect(sessionRows()).toEqual(["eve"]);
  // A project that matches by its name alone stays listed, folded: it has nothing to show.
  await typeSearch("another");
  expect(toggle("p3").getAttribute("aria-expanded")).toBe("false");
  expect(projectSection("p2")).toBeNull();
  // The figures of the filters are the tree's, the search aside.
  expect(host.querySelector('[data-filter="all"]')!.textContent).toBe("All3");
});

it("says Nothing matches in the open project when no agent does, and leaves the other projects out", async () => {
  await seed("eve", "Eve", "w9", { state: "running" }, "idle");
  await settle();
  await openSearch();
  await typeSearch("zzz");
  expect(agentRows()).toEqual([]);
  expect(projectSection("p1")!.textContent).toContain("Nothing matches");
  expect(projectSection("p2")).toBeNull();
  expect(projectSection("p3")).toBeNull();
  // Not "No agent": the project has agents, the search hides them all.
  expect(host.textContent).not.toContain("No agent");
  expect(toggle("p1").getAttribute("aria-label")).toBe("dummyPlane, 0 agents");
});

it("closes the search with Escape (not the panel), clears it and gives the keyboard back to its toggle", async () => {
  await seed("eve", "Eve", "w9", { state: "running" }, "idle");
  await settle();
  await openSearch();
  await typeSearch("eve");
  expect(sessionRows()).toEqual(["eve"]);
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
  // Cleared: the tree is whole again, the other projects folded as before.
  expect(agentRows()).toEqual(["Ada"]);
  expect(sessionRows()).toEqual([]);
  expect(projectSection("p2")).not.toBeNull();
  expect(toggle("p2").getAttribute("aria-expanded")).toBe("false");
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

it("searches the workspaces by their name in the Workspaces view, and says when none matches", async () => {
  await switchTo("workspaces");
  await openSearch();
  expect(host.querySelector<HTMLInputElement>('[role="searchbox"]')!.getAttribute("aria-label")).toBe("Search workspaces");
  await typeSearch("sec");
  expect([...host.querySelectorAll<HTMLElement>("[data-workspace-row]")].map((r) => r.dataset.workspaceRow)).toEqual(["w2"]);
  await typeSearch("zzz");
  expect(host.querySelector("[data-workspace-row]")).toBeNull();
  expect(host.textContent).toContain("Nothing matches");
});
