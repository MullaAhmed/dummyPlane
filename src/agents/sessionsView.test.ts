import { describe, expect, it } from "vitest";
import type { SceneFrame } from "@/canvas/groups";
import type { AgentId } from "@/ipc/pty";
import type { TerminalPayload } from "@/nodes/types";
import type { AgentActivity } from "@/store/agentActivity";
import type { NodeRecord } from "@/store/nodes";
import type { TerminalStatus } from "@/store/terminalStatus";
import { elsewhereProjects, sessionsTree, type ElsewhereInput, type SessionsInput } from "./sessionsView";

const terminal = (workspaceId: string, name: string, agent: AgentId = "claude", extra: Partial<TerminalPayload> = {}): NodeRecord => ({
  workspaceId,
  kind: "terminal",
  payload: { title: name, name, agent, cwd: "C:/code", shell: "default", command: "", ...extra },
});
const fleet = (workspaceId: string, name: string): NodeRecord => ({ workspaceId, kind: "fleet", payload: { name } });

const running = (activity?: AgentActivity["activity"]): [TerminalStatus, AgentActivity | undefined] => [{ state: "running" }, activity ? { activity, since: 1 } : undefined];

/*
 * The scene: the open project's canvases w1 (on screen) and w2, and a Code tab w3. w9 is another project's canvas, w10
 * one that stands on no tab.
 */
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
  gus: terminal("w10", "Gus"),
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
  ivy: running("working"),
});
// Cy and "gone" have no process: no status says stopped.

function input(over: Partial<SessionsInput> = {}): SessionsInput {
  return {
    workspaces,
    sceneWorkspaceId: "w1",
    sceneNodeIds: ["ada", "bob", "atlas", "install", "console", "note"],
    frames,
    nodes,
    isClosed: (id) => id === "gone",
    statuses,
    activities,
    filter: "all",
    query: "",
    ...over,
  };
}

const names = (rows: { name: string }[]) => rows.map((r) => r.name);
const everyRow = (tree: ReturnType<typeof sessionsTree>) => [...tree.sections.flatMap((s) => s.agents), ...tree.fleets, ...tree.others];

describe("sessionsTree", () => {
  it("lists the canvas on screen by group, its Fleets apart, then the other canvases' agents in their tab's order", () => {
    const tree = sessionsTree(input());
    // Bob is in the group Backend; Ada, and the console, outside every group.
    expect(tree.sections.map((s) => [s.id, names(s.agents)])).toEqual([
      ["g1", ["Bob"]],
      [null, ["Ada", "Console"]],
    ]);
    expect(tree.fleets.map((f) => [f.id, f.name, f.state])).toEqual([["atlas", "Atlas", "idle"]]);
    expect(tree.allFleets).toBe(1);
    // The other canvas: every agent of it, stopped too, a Fleet among them, each naming its canvas.
    expect(tree.others.map((r) => [r.id, r.name, r.state, r.workspaceId, r.workspaceName, r.fleet])).toEqual([
      ["cy", "Cy", "stopped", "w2", "Second", false],
      ["dee", "Dee", "working", "w2", "Second", false],
      ["atlas2", "Hera", "idle", "w2", "Second", true],
    ]);
    // The rows it lists: 3 in the scene's groups, 1 Fleet, 3 on the other canvas.
    expect(tree.shown).toBe(7);
  });

  it("orders the other canvases' agents by their tabs, not by when they came into memory", () => {
    const tabs = [...workspaces, { id: "w4", name: "Third", kind: "canvas" as const }];
    const more = { zed: terminal("w4", "Zed"), ...nodes };
    expect(names(sessionsTree(input({ workspaces: tabs, nodes: more })).others)).toEqual(["Cy", "Dee", "Hera", "Zed"]);
  });

  it("leaves out another project's agents, even running ones: no row, no count", () => {
    const tree = sessionsTree(input());
    const ids = everyRow(tree).map((r) => r.id);
    for (const left of ["eve", "gus"]) expect(ids, left).not.toContain(left);
    const alone = sessionsTree(input({ nodes: Object.fromEntries(Object.entries(nodes).filter(([id]) => id !== "eve" && id !== "gus")) }));
    expect([tree.counts, tree.active, tree.total]).toEqual([alone.counts, alone.active, alone.total]);
  });

  it("leaves out a closed node, a one-shot command, a node that is no terminal nor Fleet and a tab that is no canvas", () => {
    const tree = sessionsTree(input());
    const ids = everyRow(tree).map((r) => r.id);
    for (const left of ["gone", "install", "note", "ivy"]) expect(ids, left).not.toContain(left);
    // Nor does any of them count.
    expect(tree.total).toBe(7);
    expect(ids).toHaveLength(7);
  });

  it("leaves out a node of the canvas on screen that its scene does not hold (yet): its group is the scene's alone", () => {
    const tree = sessionsTree(input({ sceneNodeIds: ["ada"] }));
    expect(tree.sections.map((s) => names(s.agents))).toEqual([["Ada"]]);
    expect(tree.fleets).toEqual([]);
    // Bob stands on the canvas on screen, not in its scene: not listed as another canvas's row either.
    expect(tree.others.map((r) => r.id)).toEqual(["cy", "dee", "atlas2"]);
  });

  it("reads each agent as the panel does: a console is never at work, a Fleet at rest rests, a stopped agent is stopped", () => {
    const tree = sessionsTree(input());
    const agents = tree.sections.flatMap((s) => s.agents);
    const state = (name: string) => agents.find((a) => a.name === name)?.state;
    expect([state("Ada"), state("Bob"), state("Console")]).toEqual(["working", "waiting", "active"]);
    expect(tree.fleets[0].state).toBe("idle");
    expect(tree.others[0].state).toBe("stopped");
    // A running agent carries since; a stopped one none.
    expect(agents.find((a) => a.name === "Ada")!.since).toBe(1);
    expect(tree.others[0].since).toBeUndefined();
  });

  it("puts an agent whose row reads Failed or Blocked under Waiting, until it works again", () => {
    const reported = (status: "done" | "failed" | "blocked", extra: Partial<TerminalPayload> = {}) => terminal("w1", "Ada", "claude", { lastReport: { status, summary: "", at: 1 }, ...extra } as Partial<TerminalPayload>);
    const place = (ada: NodeRecord, status: TerminalStatus, activity?: AgentActivity["activity"]) => {
      const one = sessionsTree(input({ nodes: { ada }, sceneNodeIds: ["ada"], frames: [], statuses: { ada: status }, activities: activity ? { ada: { activity, since: 1 } } : {} }));
      return (["waiting", "working", "done"] as const).filter((filter) => one.counts[filter] > 0);
    };
    expect(place(reported("failed"), { state: "running" }, "idle")).toEqual(["waiting"]);
    expect(place(reported("failed"), { state: "running" }, "working")).toEqual(["working"]);
    expect(place(reported("blocked"), { state: "running" }, "idle")).toEqual(["waiting"]);
    expect(place(reported("blocked"), { state: "running" }, "working")).toEqual(["working"]);
    expect(place(reported("done"), { state: "running" }, "idle")).toEqual(["done"]);
    // Asleep it still reads its report; stopped by the user it reads Stopped.
    expect(place(reported("failed", { stoppedFinished: true }), { state: "stopped" })).toEqual(["waiting"]);
    expect(place(reported("failed"), { state: "stopped" })).toEqual(["done"]);
    // Its process did not start, or broke off.
    expect(place(terminal("w1", "Ada"), { state: "error", message: "no such folder" })).toEqual(["waiting"]);
    expect(place(terminal("w1", "Ada"), { state: "exited", code: 1 })).toEqual(["waiting"]);
    // A console is no agent: it never asks for the person.
    expect(place(terminal("w1", "Console", "shell"), { state: "exited", code: 1 })).toEqual(["done"]);
  });

  it("counts every agent of the project, whatever the filter and the search: counts, active, total", () => {
    const tree = sessionsTree(input());
    // Ada, Bob, Console, Atlas on screen; Cy, Dee, Hera on w2.
    expect(tree.total).toBe(7);
    // Waiting: Bob. Working: Ada, Dee. Done: Atlas and Hera at rest, Cy stopped. The console is active: under All alone.
    expect(tree.counts).toEqual({ all: 7, waiting: 1, working: 2, done: 3 });
    // Active: the agents that run with the agent in them (no console, no stopped one): Ada, Bob, Atlas, Dee, Hera.
    expect(tree.active).toBe(5);
    const narrowed = sessionsTree(input({ filter: "working", query: "ada" }));
    expect([narrowed.counts, narrowed.active, narrowed.total]).toEqual([tree.counts, tree.active, tree.total]);
  });

  it("filters the rows, groups, Fleets and other canvases alike", () => {
    const working = sessionsTree(input({ filter: "working" }));
    expect(working.sections.map((s) => [s.id, names(s.agents)])).toEqual([[null, ["Ada"]]]);
    expect(working.fleets).toEqual([]);
    expect(names(working.others)).toEqual(["Dee"]);
    expect(working.shown).toBe(2);
    // A section's figures still count its members whatever the filter.
    expect(working.sections[0]).toMatchObject({ members: 2, working: 1 });
    expect(sessionsTree(input({ filter: "done" })).fleets.map((f) => f.id)).toEqual(["atlas"]);
    expect(names(sessionsTree(input({ filter: "done" })).others)).toEqual(["Cy", "Hera"]);
  });

  it("searches an agent's name, its CLI and its canvas's name, ignoring case and the field's blanks", () => {
    const rows = (query: string) => names(everyRow(sessionsTree(input({ query }))));
    expect(rows("  ADA ")).toEqual(["Ada"]);
    expect(rows("hera")).toEqual(["Hera"]);
    // Its CLI: Codex is Bob's alone.
    expect(rows("codex")).toEqual(["Bob"]);
    // Its canvas: Second holds Cy, Dee and Hera; the scene's is Canvas.
    expect(rows("second")).toEqual(["Cy", "Dee", "Hera"]);
    expect(rows("canvas")).toEqual(["Bob", "Ada", "Console", "Atlas"]);
    expect(rows("zzz")).toEqual([]);
    expect(sessionsTree(input({ query: "zzz" }))).toMatchObject({ shown: 0, total: 7 });
  });

  it("combines the filter and the search", () => {
    const tree = sessionsTree(input({ filter: "working", query: "second" }));
    expect(names(tree.others)).toEqual(["Dee"]);
    expect(tree.sections).toEqual([]);
  });
});

describe("elsewhereProjects", () => {
  const project = (id: string, name: string) => ({ id, name, path: `C:/code/${name}`, position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 });
  const away: Record<string, NodeRecord> = {
    eve: terminal("w9", "Eve"),
    fay: terminal("w9", "Fay"),
    ida: terminal("w9", "Ida"),
    old: terminal("w9", "Old"),
    shell: terminal("w9", "Console", "shell"),
    gus: terminal("w10", "Gus", "codex"),
    hal: terminal("w11", "Hal"),
  };
  // Ida's turn is over, Old has no process. p4's only agent is stopped, its only other node a console at work.
  const quiet = { jo: terminal("w12", "Jo"), box: terminal("w12", "Box", "shell") };
  const runs = live({ eve: running("working"), fay: running("waiting"), ida: running("idle"), shell: running("working"), gus: running("working"), hal: running("waiting"), box: running("working") });
  const elsewhere = (over: Partial<ElsewhereInput> = {}) =>
    elsewhereProjects({
      projects: [project("p1", "open"), project("p3", "third"), project("p2", "second"), project("p4", "quiet")],
      openProjectId: "p1",
      workspaces,
      nodes: { ...nodes, ...away, ...quiet },
      isClosed: () => false,
      ...runs,
      projectOf: { w9: "p2", w10: "p3", w12: "p4" },
      filter: "all",
      query: "",
      ...over,
    });
  const listedRows = (e: ReturnType<typeof elsewhereProjects>) => e.projects.map((p) => [p.id, names(p.rows)]);

  it("lists each other project with an active agent, in the picker's order, with its running agents, none stopped: waiting, working, then at rest", () => {
    const e = elsewhere();
    expect(listedRows(e)).toEqual([
      ["p3", ["Gus"]],
      ["p2", ["Fay", "Eve", "Console", "Ida"]],
    ]);
    // The same figures as the first tab's, over those projects: the console is under All alone, p4 is not counted.
    expect(e.counts).toEqual({ all: 5, waiting: 1, working: 2, done: 1 });
    expect([e.active, e.total]).toEqual([4, 5]);
    // Hal's canvas has no known project yet: asked for.
    expect(e.unplaced).toEqual([{ id: "hal", workspaceId: "w11", projectId: null }]);
  });

  it("filters the rows by the panel's filter, the figures whole", () => {
    expect(listedRows(elsewhere({ filter: "working" }))).toEqual([
      ["p3", ["Gus"]],
      ["p2", ["Eve"]],
    ]);
    expect(listedRows(elsewhere({ filter: "done" }))).toEqual([["p2", ["Ida"]]]);
    expect(elsewhere({ filter: "done" }).counts).toEqual(elsewhere().counts);
  });

  it("leaves out the open project's agents and a closed node", () => {
    expect(listedRows(elsewhere({ openProjectId: "p2", isClosed: (id) => id === "gus" }))).toEqual([]);
  });

  it("searches the project's name, the agent's and its CLI's, the figures whole", () => {
    expect(listedRows(elsewhere({ query: "second" }))).toEqual([["p2", ["Fay", "Eve", "Console", "Ida"]]]);
    expect(listedRows(elsewhere({ query: "eve" }))).toEqual([["p2", ["Eve"]]]);
    expect(listedRows(elsewhere({ query: "codex" }))).toEqual([["p3", ["Gus"]]]);
    expect(elsewhere({ query: "zzz" })).toMatchObject({ projects: [], total: 5 });
  });
});

describe("the sub-agents an agent runs itself", () => {
  const input: SessionsInput = {
    workspaces,
    sceneWorkspaceId: "w1",
    sceneNodeIds: ["ada", "bob"],
    frames,
    nodes,
    isClosed: () => false,
    statuses: { ada: { state: "running" }, bob: { state: "running" } },
    activities: { ada: { activity: "idle", since: 1 }, bob: { activity: "idle", since: 1 } },
    subagents: {
      ada: [
        { id: "s1", name: "Explore · Find it", state: "working" },
        { id: "s2", name: "Plan", state: "idle" },
      ],
    },
    filter: "all",
    query: "",
  };
  const rows = (tree: ReturnType<typeof sessionsTree>) => tree.sections.flatMap((s) => s.agents.flatMap((a) => [a.name, ...(a.subagents ?? []).map((sub) => sub.name)]));

  it("lists them under it and counts them", () => {
    const tree = sessionsTree(input);
    expect(rows(tree)).toEqual(expect.arrayContaining(["Ada", "Explore · Find it", "Plan", "Bob"]));
    expect(tree.counts.working).toBe(1);
    expect(tree.active).toBe(3);
  });

  it("keeps a resting agent listed for its running sub-agent, under Working and in a search", () => {
    expect(rows(sessionsTree({ ...input, filter: "working" }))).toEqual(["Ada", "Explore · Find it"]);
    expect(rows(sessionsTree({ ...input, query: "find it" }))).toEqual(["Ada", "Explore · Find it"]);
  });
});
