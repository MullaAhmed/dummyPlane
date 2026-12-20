import { describe, expect, it } from "vitest";
import type { SceneFrame } from "@/canvas/groups";
import type { Project } from "@/ipc/db";
import type { AgentId } from "@/ipc/pty";
import type { TerminalPayload } from "@/nodes/types";
import type { AgentActivity } from "@/store/agentActivity";
import type { NodeRecord } from "@/store/nodes";
import type { TerminalStatus } from "@/store/terminalStatus";
import { sessionsTree, workspaceLines, type SessionsInput } from "./sessionsView";

const project = (id: string, name: string): Project => ({ id, name, path: `C:/code/${name}`, position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 });

const terminal = (workspaceId: string, name: string, agent: AgentId = "claude", extra: Partial<TerminalPayload> = {}): NodeRecord => ({
  workspaceId,
  kind: "terminal",
  payload: { title: name, name, agent, cwd: "C:/code", shell: "default", command: "", ...extra },
});
const fleet = (workspaceId: string, name: string): NodeRecord => ({ workspaceId, kind: "fleet", payload: { name } });

const running = (activity?: AgentActivity["activity"]): [TerminalStatus, AgentActivity | undefined] => [{ state: "running" }, activity ? { activity, since: 1 } : undefined];

/*
 * The scene: project p1 "dummyPlane" is open, with the canvases w1 (on screen), w2, and a Code tab w3. Projects p2
 * "example-project" and p3 "another-example" are the others; w9 is p2's canvas, w10 a canvas whose project is not known.
 */
const projects = [project("p2", "example-project"), project("p1", "dummyPlane"), project("p3", "another-example")];
const workspaces = [
  { id: "w1", name: "Canvas", kind: "canvas" as const },
  { id: "w2", name: "Second", kind: "canvas" as const },
  { id: "w3", name: "Code", kind: "code" as const },
];
const frames: SceneFrame[] = [{ id: "g1", name: "Backend", x: 0, y: 0, width: 10, height: 10, group: { role: "backend", pantheon: "egypt" }, memberIds: ["bob"] }];

const nodes: Record<string, NodeRecord> = {
  ada: terminal("w1", "Ada"),
  bob: terminal("w1", "Bob", "codex"),
  atlas: fleet("w1", "Atlas"),
  install: terminal("w1", "Install", "claude", { oneShot: true }),
  console: terminal("w1", "Console", "shell"),
  note: { workspaceId: "w1", kind: "note", payload: { text: "a note" } } as unknown as NodeRecord,
  cy: terminal("w2", "Cy"),
  dee: terminal("w2", "Dee"),
  gone: terminal("w2", "Gone"),
  atlas2: fleet("w2", "Hera"),
  eve: terminal("w9", "Eve"),
  fay: terminal("w9", "Fay"),
  gus: terminal("w10", "Gus"),
  hal: terminal("w11", "Hal"),
  ivy: terminal("w3", "Ivy"),
};

const live = (rows: Record<string, ReturnType<typeof running>>) => ({
  statuses: Object.fromEntries(Object.entries(rows).map(([id, [status]]) => [id, status])) as Record<string, TerminalStatus>,
  activities: Object.fromEntries(Object.entries(rows).flatMap(([id, [, activity]]) => (activity ? [[id, activity]] : []))) as Record<string, AgentActivity>,
});

const { statuses, activities } = live({
  ada: running("working"),
  bob: running("waiting"),
  atlas: running("idle"),
  install: running("working"),
  console: running("working"),
  dee: running("working"),
  atlas2: running("idle"),
  eve: running("idle"),
  gus: running("working"),
  hal: running("working"),
  ivy: running("working"),
});
// Cy, Fay and "gone" have no process: no status says stopped.

function input(over: Partial<SessionsInput> = {}): SessionsInput {
  return {
    projects,
    openProjectId: "p1",
    workspaces,
    sceneWorkspaceId: "w1",
    sceneNodeIds: ["ada", "bob", "atlas", "install", "console", "note"],
    frames,
    nodes,
    isClosed: (id) => id === "gone",
    statuses,
    activities,
    projectOf: { w1: "p1", w2: "p1", w3: "p1", w9: "p2", w11: "p1" },
    workspaceNames: { w9: "Elsewhere" },
    filter: "all",
    query: "",
    ...over,
  };
}

const branch = (tree: ReturnType<typeof sessionsTree>, id: string) => tree.branches.find((b) => b.id === id)!;
const names = (rows: { name: string }[]) => rows.map((r) => r.name);

describe("sessionsTree", () => {
  it("puts the open project first, then the others in the picker's order", () => {
    const tree = sessionsTree(input());
    expect(tree.branches.map((b) => [b.id, b.name, b.open])).toEqual([
      ["p1", "dummyPlane", true],
      ["p2", "example-project", false],
      ["p3", "another-example", false],
    ]);
  });

  it("lists the open project's canvas on screen by group, its Fleets apart, then its other canvases' agents in their tab's order", () => {
    const open = branch(sessionsTree(input()), "p1");
    // Bob is in the group Backend; Ada, and the console, outside every group.
    expect(open.sections.map((s) => [s.id, names(s.agents)])).toEqual([
      ["g1", ["Bob"]],
      [null, ["Ada", "Console"]],
    ]);
    expect(open.fleets.map((f) => [f.id, f.name, f.state])).toEqual([["atlas", "Atlas", "idle"]]);
    expect(open.allFleets).toBe(1);
    // The other canvas: every agent of it, stopped too, a Fleet among them, each naming its canvas.
    expect(open.others.map((r) => [r.id, r.name, r.state, r.workspaceId, r.workspaceName, r.fleet])).toEqual([
      ["cy", "Cy", "stopped", "w2", "Second", false],
      ["dee", "Dee", "working", "w2", "Second", false],
      ["atlas2", "Hera", "idle", "w2", "Second", true],
    ]);
    // Its figure is the rows it shows: 3 in the scene's groups, 1 Fleet, 3 on the other canvas.
    expect(open.shown).toBe(7);
  });

  it("lists another project's running agents only, with their canvas's name when it is known", () => {
    const tree = sessionsTree(input());
    const other = branch(tree, "p2");
    // Fay's process is not running: left out. Gus (project unknown) and Hal (the open project's, on no tab) are not Eve's project's.
    expect(other.others.map((r) => [r.id, r.workspaceId, r.workspaceName])).toEqual([["eve", "w9", "Elsewhere"]]);
    expect(other.shown).toBe(1);
    expect([other.sections, other.fleets, other.allFleets]).toEqual([[], [], 0]);
    // A canvas whose name is not read yet has none.
    const unnamed = branch(sessionsTree(input({ workspaceNames: {} })), "p2");
    expect(unnamed.others[0].workspaceName).toBeNull();
    // A project with no running agent is still listed, its figure 0.
    expect(branch(tree, "p3")).toMatchObject({ others: [], shown: 0 });
  });

  it("sorts another project's agents by name; the open project's other canvases stay in their tabs' order", () => {
    const more = { ...nodes, zed: terminal("w9", "Zed"), abe: terminal("w9", "Abe") };
    const withMore = { ...statuses, zed: { state: "running" as const }, abe: { state: "running" as const } };
    const tree = sessionsTree(input({ nodes: more, statuses: withMore }));
    expect(names(branch(tree, "p2").others)).toEqual(["Abe", "Eve", "Zed"]);
    expect(names(branch(tree, "p1").others)).toEqual(["Cy", "Dee", "Hera"]);
  });

  it("leaves a running agent whose canvas's project is not known out of the tree and asks for it", () => {
    const tree = sessionsTree(input());
    expect(tree.unplaced).toEqual([{ id: "gus", workspaceId: "w10", projectId: null }]);
    const everyRow = tree.branches.flatMap((b) => [...b.sections.flatMap((s) => s.agents), ...b.fleets, ...b.others]);
    expect(everyRow.map((r) => r.id)).not.toContain("gus");
    // Placed (the project map learned it), it comes into its project.
    const placed = sessionsTree(input({ projectOf: { w1: "p1", w2: "p1", w9: "p2", w10: "p3", w11: "p1" } }));
    expect(placed.unplaced).toEqual([]);
    expect(names(branch(placed, "p3").others)).toEqual(["Gus"]);
    expect(placed.total).toBe(tree.total + 1);
  });

  it("leaves out a closed node, a one-shot command, a node that is no terminal nor Fleet, a tab that is no canvas, and a canvas of the open project not on a tab", () => {
    const tree = sessionsTree(input());
    const everyRow = tree.branches.flatMap((b) => [...b.sections.flatMap((s) => s.agents), ...b.fleets, ...b.others]);
    const ids = everyRow.map((r) => r.id);
    for (const left of ["gone", "install", "note", "ivy", "hal"]) expect(ids, left).not.toContain(left);
    // Nor does any of them count.
    expect(tree.total).toBe(8);
    expect(ids).toHaveLength(8);
  });

  it("leaves out a node of the canvas on screen that its scene does not hold (yet): its group is the scene's alone", () => {
    const tree = sessionsTree(input({ sceneNodeIds: ["ada"] }));
    const open = branch(tree, "p1");
    expect(open.sections.map((s) => names(s.agents))).toEqual([["Ada"]]);
    expect(open.fleets).toEqual([]);
    // Bob stands on the canvas on screen, not in its scene: not listed as another canvas's row either.
    expect(open.others.map((r) => r.id)).toEqual(["cy", "dee", "atlas2"]);
  });

  it("reads each agent as the panel does: a console is never at work, a Fleet at rest rests, a stopped agent is stopped", () => {
    const open = branch(sessionsTree(input()), "p1");
    const state = (name: string) => open.sections.flatMap((s) => s.agents).find((a) => a.name === name)?.state;
    expect([state("Ada"), state("Bob"), state("Console")]).toEqual(["working", "waiting", "active"]);
    expect(open.fleets[0].state).toBe("idle");
    expect(open.others[0].state).toBe("stopped");
    // A running agent carries since; a stopped one none.
    const ada = open.sections.flatMap((s) => s.agents).find((a) => a.name === "Ada")!;
    expect(ada.since).toBe(1);
    expect(open.others[0].since).toBeUndefined();
  });

  it("counts every agent of the tree, whatever the filter and the search: counts, active, total", () => {
    const tree = sessionsTree(input());
    // Ada, Bob, Console, Atlas on screen; Cy, Dee, Hera on w2; Eve of p2.
    expect(tree.total).toBe(8);
    // Waiting: Bob. Working: Ada, Dee. Ready (idle): Atlas, Hera, Eve. Stopped: Cy. The console is active: under All alone.
    expect(tree.counts).toEqual({ all: 8, waiting: 1, working: 2, done: 3, stopped: 1 });
    // Active: the agents that run with the agent in them (no console, no stopped one): Ada, Bob, Atlas, Dee, Hera, Eve.
    expect(tree.active).toBe(6);
    const narrowed = sessionsTree(input({ filter: "working", query: "ada" }));
    expect([narrowed.counts, narrowed.active, narrowed.total]).toEqual([tree.counts, tree.active, tree.total]);
  });

  it("filters the rows of every project, groups and Fleets included", () => {
    const working = sessionsTree(input({ filter: "working" }));
    const open = branch(working, "p1");
    expect(open.sections.map((s) => [s.id, names(s.agents)])).toEqual([[null, ["Ada"]]]);
    expect(open.fleets).toEqual([]);
    expect(names(open.others)).toEqual(["Dee"]);
    expect(open.shown).toBe(2);
    expect(branch(working, "p2").shown).toBe(0);
    // A section's figures still count its members whatever the filter.
    expect(open.sections[0]).toMatchObject({ members: 2, working: 1 });
    const ready = sessionsTree(input({ filter: "done" }));
    expect(branch(ready, "p1").fleets.map((f) => f.id)).toEqual(["atlas"]);
    expect(names(branch(ready, "p2").others)).toEqual(["Eve"]);
    expect(names(branch(sessionsTree(input({ filter: "stopped" })), "p1").others)).toEqual(["Cy"]);
  });

  it("searches an agent's name, its CLI, its canvas's name and its project's name, ignoring case and the field's blanks", () => {
    const rows = (query: string, id = "p1") => {
      const b = branch(sessionsTree(input({ query })), id);
      return [...b.sections.flatMap((s) => names(s.agents)), ...b.fleets.map((f) => f.name), ...names(b.others)];
    };
    expect(rows("  ADA ")).toEqual(["Ada"]);
    expect(rows("hera")).toEqual(["Hera"]);
    // Its CLI: Codex is Bob's alone.
    expect(rows("codex")).toEqual(["Bob"]);
    // Its canvas: Second holds Cy, Dee and Hera; the scene's is Canvas.
    expect(rows("second")).toEqual(["Cy", "Dee", "Hera"]);
    expect(rows("canvas")).toEqual(["Bob", "Ada", "Console", "Atlas"]);
    // Its project: all of its rows.
    expect(rows("dummyplane")).toHaveLength(7);
    expect(rows("example-project", "p2")).toEqual(["Eve"]);
    expect(rows("elsewhere", "p2")).toEqual(["Eve"]);
  });

  it("drops a project the search does not match from the tree, but keeps the open one, and a project that matches by name even with no agent", () => {
    const none = sessionsTree(input({ query: "zzz" }));
    expect(none.branches.map((b) => [b.id, b.shown])).toEqual([["p1", 0]]);
    expect(none.total).toBe(8);
    const eve = sessionsTree(input({ query: "eve" }));
    expect(eve.branches.map((b) => [b.id, b.shown])).toEqual([
      ["p1", 0],
      ["p2", 1],
    ]);
    const byProject = sessionsTree(input({ query: "another-ex" }));
    expect(byProject.branches.map((b) => [b.id, b.shown])).toEqual([
      ["p1", 0],
      ["p3", 0],
    ]);
    // Without a search, every project is there.
    expect(sessionsTree(input()).branches).toHaveLength(3);
  });

  it("combines the filter and the search", () => {
    const tree = sessionsTree(input({ filter: "working", query: "second" }));
    expect(names(branch(tree, "p1").others)).toEqual(["Dee"]);
    expect(branch(tree, "p1").sections).toEqual([]);
    expect(tree.branches).toHaveLength(1);
  });

  it("always has the open project's branch, the canvas on screen in it, though the project's list is not read yet", () => {
    const tree = sessionsTree(input({ projects: [] }));
    expect(tree.branches).toHaveLength(1);
    expect(tree.branches[0]).toMatchObject({ id: "p1", name: "", open: true });
    expect(tree.branches[0].sections.flatMap((s) => names(s.agents))).toEqual(["Bob", "Ada", "Console"]);
    // A search that does not name it matches no row of it.
    expect(sessionsTree(input({ projects: [], query: "zzz" })).branches[0].shown).toBe(0);
  });
});

describe("workspaceLines", () => {
  const tabs = [...workspaces, { id: "w4", name: "Memory", kind: "notes" as const }, { id: "w5", name: "Settings", kind: "settings" as const }, { id: "w6", name: "Report", kind: "output" as const }];
  const lines = (query = "") => workspaceLines(tabs, nodes, (id) => id === "gone", statuses, activities, query);

  it("lists the tabs in their order, with the agents each canvas holds and how many work or wait", () => {
    const all = lines();
    expect(all.map((l) => [l.id, l.name, l.kind])).toEqual([
      ["w1", "Canvas", "canvas"],
      ["w2", "Second", "canvas"],
      ["w3", "Code", "code"],
      ["w4", "Memory", "notes"],
      ["w5", "Settings", "settings"],
      ["w6", "Report", "output"],
    ]);
    // w1: Ada (working), Bob (waiting), Atlas (a Fleet at rest) are agents; the console is no agent, the one-shot install is not listed.
    expect(all[0]).toMatchObject({ agents: 3, working: 1, waiting: 1, holdsAgents: true });
    // w2: Cy (stopped), Dee (working), Hera (a Fleet at rest); "gone" is closed.
    expect(all[1]).toMatchObject({ agents: 3, working: 1, waiting: 0, holdsAgents: true });
  });

  it("says which tabs hold agents: a canvas does, the code, notes, settings and outputs' tabs do not", () => {
    expect(lines().map((l) => l.holdsAgents)).toEqual([true, true, false, false, false, false]);
    // The Code tab's line holds none, even with a node of it in memory (Ivy): a tab that is no canvas counts no agent.
    expect(lines().find((l) => l.id === "w3")).toMatchObject({ holdsAgents: false, agents: 0, working: 0, waiting: 0 });
  });

  it("matches the search on a tab's name, ignoring case and blanks", () => {
    expect(lines(" SE ").map((l) => l.id)).toEqual(["w2", "w5"]);
    expect(lines("zzz")).toEqual([]);
    expect(lines("code").map((l) => l.id)).toEqual(["w3"]);
  });

  it("counts nothing for a tab with no node", () => {
    expect(workspaceLines([{ id: "w7", name: "Empty", kind: "canvas" }], {}, () => false, {}, {}, "")).toEqual([
      { id: "w7", name: "Empty", kind: "canvas", holdsAgents: true, agents: 0, working: 0, waiting: 0 },
    ]);
  });
});
