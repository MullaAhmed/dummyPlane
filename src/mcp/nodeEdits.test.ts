// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { agentChanged, type AgentChange } from "@/agents/agentChanges";
import { quietlyRemoved } from "@/agents/nodeRemoval";
import { withWire } from "@/agents/wires";
import { createGroupFrame } from "@/canvas/groups";
import { createNodeElement, type NodeKind } from "@/canvas/nodeElement";
import { withNoteLink } from "@/nodes/note/link";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { reachable } from "./reach";
import { answer } from "./router";

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
  convertToExcalidrawElements: vi.fn(() => []),
}));
vi.mock("@/nodes/terminal/registry", () => ({ terminalText: vi.fn(() => "") }));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
vi.mock("@/agents/agentChanges", () => ({ agentChanged: vi.fn() }));

/**
 * The scene of each workspace, as `sceneAccess` reads it: one per workspace, so that what another tab or project holds
 * is told from what the caller's own holds (one scene for every workspace would prove nothing about reach).
 */
let scenes: Record<string, ExcalidrawElement[]> = {};
vi.mock("@/agents/sceneAccess", () => ({
  sceneAccess: vi.fn((workspaceId: string) => (scenes[workspaceId] ? { shown: false, elements: () => scenes[workspaceId], write: (elements: ExcalidrawElement[]) => (scenes[workspaceId] = [...elements]) } : null)),
}));

type Result = { content: { text: string }[]; isError?: boolean };
const call = (nodeId: string, name: string, args: Record<string, unknown> = {}) => answer({ callId: 1, nodeId, method: "tools/call", params: { name, arguments: args } }) as Promise<Result>;
const textOf = (result: Result) => result.content[0].text;
const names = async (nodeId: string) => ((await answer({ callId: 1, nodeId, method: "tools/list", params: {} })) as { tools: { name: string }[] }).tools.map((t) => t.name);
/** The lines list_nodes answers. */
const linesOf = (result: Result): Record<string, unknown>[] => JSON.parse(textOf(result).slice(textOf(result).indexOf("[")));
const byId = (lines: Record<string, unknown>[], id: string) => lines.find((l) => l.id === id);

const node = (kind: NodeKind, id: string, x: number, extra: Partial<ExcalidrawElement> = {}) => ({ ...createNodeElement(kind, { x, y: 0 }), id, ...extra }) as unknown as ExcalidrawElement;
const drawn = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, type: "rectangle", x: 5000, y: 5000, width: 120, height: 60, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", strokeStyle: "solid", groupIds: [], frameId: null, isDeleted: false, version: 1, versionNonce: 1, boundElements: null, ...extra }) as unknown as ExcalidrawElement;

const terminalRecord = (workspaceId: string, name: string, extra: Partial<TerminalPayload> = {}): NodeRecord => ({
  workspaceId,
  kind: "terminal",
  payload: { title: name, name, agent: "claude", cwd: "C:/code", shell: "default", command: "", ...extra },
});

let frame: ExcalidrawElement;

beforeEach(async () => {
  mockIPC(() => undefined);
  vi.mocked(agentChanged).mockClear();
  quietlyRemoved.clear();
  nodesStore.setState({ nodes: {} });
  const create = nodesStore.getState().create;
  await create("batman", terminalRecord("w1", "Batman"));
  await create("robin", terminalRecord("w1", "Robin"));
  await create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef" } });
  await create("boss", terminalRecord("w1", "Manager", { role: "manager", fleet: "chef" }));
  await create("out1", { workspaceId: "w1", kind: "output", payload: { title: "Results", source: "batman", ui: "root = Stack([])", updatedAt: 1 } });
  await create("bd1", { workspaceId: "w1", kind: "kanban", payload: { title: "Sprint", columns: [], cards: { c1: { id: "c1", title: "Login", notes: "", priority: "none" } } } as never });
  await create("f1", { workspaceId: "w1", kind: "file", payload: { path: "docs/plan.md" } });
  await create("n1", { workspaceId: "w1", kind: "note", payload: { text: "Remember to run the migration before the demo, and tell Robin." } });
  await create("zed", terminalRecord("w2", "Zed"));
  await create("out2", { workspaceId: "w2", kind: "output", payload: { title: "Elsewhere", source: "zed", ui: "root = Stack([])", updatedAt: 1 } });

  frame = createGroupFrame({ x: 0, y: 0, width: 2000, height: 600 }, "API", { role: "general", pantheon: "dc" }) as unknown as ExcalidrawElement;
  scenes = {
    w1: [
      frame,
      node("terminal", "batman", 0),
      node("terminal", "robin", 800, { frameId: frame.id }),
      node("fleet", "chef", 0, { x: 0, y: 3000 }),
      node("terminal", "boss", 0, { x: 0, y: 6000 }),
      node("output", "out1", 2400),
      node("kanban", "bd1", 3200),
      node("file", "f1", 4000),
      node("note", "n1", 0, { customData: { kind: "note", ...withNoteLink(undefined, { of: "batman", x: "right", dx: 16, y: "top", dy: 0 }) } }),
      // An agent's drawing (the mark and the Excalidraw group of its id) and a sketch of the user's, with its label.
      drawn("d1a", { groupIds: ["d1"], customData: { dummyplane: { kind: "drawing", drawing: "d1", drawnBy: "batman", title: "Plan" } } }),
      drawn("s1", { x: 9000, boundElements: [{ type: "text", id: "s1-label" }] }),
      drawn("s1-label", { type: "text", x: 9010, containerId: "s1", text: "Idea", originalText: "Idea", fontSize: 20, boundElements: null }),
    ],
    w2: [node("terminal", "zed", 0), node("output", "out2", 800)],
  };
});

describe("list_nodes", () => {
  it("is in the lists of an agent and of a Fleet, never of a Manager", async () => {
    expect(await names("batman")).toContain("list_nodes");
    expect(await names("chef")).toContain("list_nodes");
    expect(await names("boss")).not.toContain("list_nodes");
    expect((await call("boss", "list_nodes")).isError).toBe(true);
  });

  it("lists every kind on the caller's canvas, one line each, with its link", async () => {
    const result = await call("batman", "list_nodes");
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toMatch(/^\d+ on your canvas:/);
    const lines = linesOf(result);
    expect(byId(lines, "batman")).toMatchObject({ kind: "terminal", name: "Batman", link: "dummyplane://terminal/batman" });
    expect(typeof byId(lines, "batman")!.state).toBe("string");
    expect(byId(lines, "robin")).toMatchObject({ kind: "terminal", name: "Robin", group: "API" });
    expect(byId(lines, "chef")).toMatchObject({ kind: "fleet", name: "Chef", link: "dummyplane://orchestrator/chef" });
    expect(byId(lines, "out1")).toMatchObject({ kind: "output", title: "Results", by: "Batman", link: "dummyplane://output/out1" });
    expect(byId(lines, "bd1")).toMatchObject({ kind: "board", title: "Sprint", cards: 1, link: "dummyplane://kanban/bd1" });
    expect(byId(lines, "f1")).toMatchObject({ kind: "file", path: "docs/plan.md" });
    expect(byId(lines, "n1")).toMatchObject({ kind: "note", host: "Batman", text: expect.stringContaining("Remember to run the migration") });
    expect(byId(lines, frame.id)).toMatchObject({ kind: "group", name: "API", members: 1 });
    expect(byId(lines, "d1")).toMatchObject({ kind: "drawing", title: "Plan", by: "you" });
    expect(byId(lines, "s1")).toMatchObject({ kind: "sketch", text: "Idea" });
    // By kind, in a fixed order.
    const order = ["terminal", "fleet", "output", "board", "file", "note", "group", "drawing", "sketch"];
    const kinds = lines.map((l) => l.kind as string);
    expect(kinds).toEqual([...kinds].sort((a, b) => order.indexOf(a) - order.indexOf(b)));
    expect(new Set(kinds)).toEqual(new Set(order));
  });

  it("lists nothing of another workspace: no node, no output, no id of its own", async () => {
    const text = textOf(await call("batman", "list_nodes"));
    for (const id of ["zed", "out2", "Elsewhere", "Zed"]) expect(text).not.toContain(id);
    // And the other way round.
    const zed = linesOf(await call("zed", "list_nodes"));
    expect(zed.map((l) => l.id).sort()).toEqual(["out2", "zed"]);
  });

  it("leaves out a node whose record belongs to another workspace, and one that is deleted", async () => {
    await nodesStore.getState().create("robin", terminalRecord("w2", "Robin"));
    scenes.w1 = scenes.w1.map((e) => (e.id === "f1" ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e));
    const ids = linesOf(await call("batman", "list_nodes")).map((l) => l.id);
    expect(ids).not.toContain("robin");
    expect(ids).not.toContain("f1");
    expect(ids).toContain("batman");
  });

  it("answers a Fleet as an agent", async () => {
    const lines = linesOf(await call("chef", "list_nodes"));
    expect(byId(lines, "batman")).toBeDefined();
    expect(byId(lines, "zed")).toBeUndefined();
  });

  it("lists one kind alone, and refuses an unknown one, or one that is not text", async () => {
    const outputs = linesOf(await call("batman", "list_nodes", { kind: "output" }));
    expect(outputs.map((l) => l.id)).toEqual(["out1"]);
    expect(textOf(await call("batman", "list_nodes", { kind: "output" }))).toMatch(/^1 output on your canvas:/);
    const unknown = await call("batman", "list_nodes", { kind: "teapot" });
    expect(unknown.isError).toBe(true);
    expect(textOf(unknown)).toContain('Unknown kind "teapot"');
    expect((await call("batman", "list_nodes", { kind: 4 })).isError).toBe(true);
    scenes.w1 = scenes.w1.filter((e) => e.id !== "f1");
    expect(textOf(await call("batman", "list_nodes", { kind: "file" }))).toBe("No file on your canvas.");
  });

  it("refuses a caller that is off its canvas, or whose canvas is not loaded", async () => {
    scenes.w1 = scenes.w1.map((e) => (e.id === "batman" ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e));
    expect(textOf(await call("batman", "list_nodes"))).toContain("no longer on the canvas");
    delete scenes.w1;
    expect(textOf(await call("robin", "list_nodes"))).toContain("not loaded");
  });
});

describe("read_node of a group", () => {
  it("reads a group of the caller's own workspace, and nothing of another's", async () => {
    expect(textOf(await call("batman", "read_node", { link: frame.id }))).toContain('Group "API", with 1 agent:');
    expect(textOf(await call("chef", "read_node", { link: `dummyplane://group/${frame.id}` }))).toContain("- Robin (robin)");
    expect(textOf(await call("zed", "read_node", { link: frame.id }))).toContain("Nothing in dummyPlane answers to");
    expect(textOf(await call("zed", "read_node", { link: `dummyplane://group/${frame.id}` }))).toContain("Nothing in dummyPlane answers to");
  });
});

describe("reachable", () => {
  it("holds for the live nodes, groups and drawn elements of the caller's own workspace", () => {
    for (const id of ["robin", "chef", "out1", "n1", frame.id, "d1a", "d1", "s1"]) expect(reachable("batman", id)).toBe(true);
    expect(reachable("chef", "batman")).toBe(true);
  });

  it("fails for another workspace's nodes, a deleted element, an unknown id and a caller that is no terminal or Fleet", () => {
    expect(reachable("batman", "zed")).toBe(false);
    expect(reachable("batman", "out2")).toBe(false);
    expect(reachable("zed", "batman")).toBe(false);
    expect(reachable("batman", "nobody")).toBe(false);
    // A drawing's id goes with its members.
    scenes.w1 = scenes.w1.map((e) => (e.id === "d1a" ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e));
    expect(reachable("batman", "d1")).toBe(false);
    expect(reachable("out1", "batman")).toBe(false);
    expect(reachable("nobody", "batman")).toBe(false);
    scenes.w1 = scenes.w1.map((e) => (e.id === "robin" ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e));
    expect(reachable("batman", "robin")).toBe(false);
  });

  it("fails for a node whose record is another workspace's, even when its element stands in the caller's scene", async () => {
    await nodesStore.getState().create("robin", terminalRecord("w2", "Robin"));
    expect(reachable("batman", "robin")).toBe(false);
  });

  it("fails when the caller's canvas is not loaded", () => {
    delete scenes.w1;
    expect(reachable("batman", "robin")).toBe(false);
  });
});

describe("delete_node", () => {
  const told = () => vi.mocked(agentChanged).mock.calls[vi.mocked(agentChanged).mock.calls.length - 1][0] as AgentChange;
  const standing = (id: string) => scenes.w1.some((e) => e.id === id && !e.isDeleted);
  const nothingChanged = (before: ExcalidrawElement[]) => {
    expect(scenes.w1).toBe(before);
    expect(agentChanged).not.toHaveBeenCalled();
  };

  it("is in the lists of an agent and of a Fleet, never of a Manager", async () => {
    expect(await names("batman")).toContain("delete_node");
    expect(await names("chef")).toContain("delete_node");
    expect(await names("boss")).not.toContain("delete_node");
    expect((await call("boss", "delete_node", { node: "out1" })).isError).toBe(true);
  });

  it("deletes an output with its wire, whoever showed it, and tells the user once with an Undo that brings both back", async () => {
    scenes.w1 = withWire(scenes.w1, "batman", "out1") as ExcalidrawElement[];
    const wire = () => scenes.w1.find((e) => e.type === "arrow")!;
    // Robin deletes Batman's output.
    const result = await call("robin", "delete_node", { node: "out1" });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe('Output "Results" deleted. The user can put it back with Undo.');
    expect(standing("out1")).toBe(false);
    expect(wire().isDeleted).toBe(true);
    expect(nodesStore.getState().isClosed("out1")).toBe(true);
    expect(agentChanged).toHaveBeenCalledTimes(1);
    expect(told()).toMatchObject({ agentId: "robin", workspaceId: "w1", nodeId: "out1", text: 'Robin deleted output "Results"' });
    expect(await told().undo!()).toEqual({ done: true });
    expect(standing("out1")).toBe(true);
    expect(wire().isDeleted).toBe(false);
    expect(nodesStore.getState().isClosed("out1")).toBe(false);
    // Again: back already, nothing more to put back.
    expect(await told().undo!()).toEqual({ done: true });
  });

  it("takes an output by its link too, and a Fleet deletes as an agent does", async () => {
    const result = await call("chef", "delete_node", { node: "dummyplane://output/out1" });
    expect(result.isError).toBeUndefined();
    expect(standing("out1")).toBe(false);
    expect(told()).toMatchObject({ agentId: "chef", text: 'Chef deleted output "Results"' });
  });

  it("leaves the group frame and its other members as they were, and its Undo puts the output back into the frame", async () => {
    scenes.w1 = scenes.w1.map((e) => (e.id === "out1" ? ({ ...e, frameId: frame.id } as ExcalidrawElement) : e));
    const others = scenes.w1.filter((e) => e.id !== "out1" && !e.isDeleted);
    await call("batman", "delete_node", { node: "out1" });
    // Every other element is the one it was: same object, so same version and same frame.
    for (const element of others) expect(scenes.w1.find((e) => e.id === element.id)).toBe(element);
    expect(scenes.w1.find((e) => e.id === "out1")).toMatchObject({ isDeleted: true, frameId: frame.id });
    // The frame still lists robin as its member, and the group reads as it did.
    expect(linesOf(await call("batman", "list_nodes")).find((l) => l.id === frame.id)).toMatchObject({ kind: "group", members: 1 });
    await told().undo!();
    expect(scenes.w1.find((e) => e.id === "out1")).toMatchObject({ isDeleted: false, frameId: frame.id });
  });

  it("deletes a quick note, telling its first words, and a note with no text as a plain one", async () => {
    const result = await call("batman", "delete_node", { node: "n1" });
    expect(textOf(result)).toBe('Quick note "Remember to run the…" deleted. The user can put it back with Undo.');
    expect(standing("n1")).toBe(false);
    expect(told().text).toBe('Batman deleted a quick note ("Remember to run the…")');
    // The note's own toast on screen is skipped: this change is told once. Off screen, no id is left waiting to be skipped.
    expect(quietlyRemoved.size).toBe(0);
    expect(await told().undo!()).toEqual({ done: true });
    expect(standing("n1")).toBe(true);

    await nodesStore.getState().create("n2", { workspaceId: "w1", kind: "note", payload: { text: "" } });
    scenes.w1 = [...scenes.w1, node("note", "n2", 100)];
    expect(textOf(await call("batman", "delete_node", { node: "n2" }))).toBe("Quick note deleted. The user can put it back with Undo.");
    expect(told().text).toBe("Batman deleted a quick note");
  });

  it("deletes a file node, leaving the file, and says so", async () => {
    const result = await call("batman", "delete_node", { node: "f1" });
    expect(textOf(result)).toBe('File node "plan.md" deleted: the file itself is untouched. The user can put it back with Undo.');
    expect(told().text).toBe('Batman deleted file node "plan.md"');
    expect(standing("f1")).toBe(false);
    await told().undo!();
    expect(standing("f1")).toBe(true);
  });

  it("says in part when the canvas is not loaded at its Undo", async () => {
    await call("batman", "delete_node", { node: "out1" });
    const gone = scenes.w1;
    delete scenes.w1;
    expect(await told().undo!()).toEqual({ done: false, why: "the canvas is not loaded" });
    scenes.w1 = gone;
  });

  it("names the right tool for an agent, a Fleet, a board, a group and a drawing, and changes nothing", async () => {
    const before = scenes.w1;
    const refusal = async (id: string) => {
      const result = await call("batman", "delete_node", { node: id });
      expect(result.isError).toBe(true);
      return textOf(result);
    };
    expect(await refusal("robin")).toContain("close_agent");
    expect(await refusal("chef")).toContain("never deletes a Fleet");
    expect(await refusal("bd1")).toContain("delete_board");
    expect(await refusal(frame.id)).toContain("delete_group");
    expect(await refusal("d1")).toContain("erase_drawing");
    expect(await refusal("s1")).toContain("erase_drawing");
    // Not even its own terminal.
    expect(await refusal("batman")).toContain("close_agent");
    nothingChanged(before);
    // A node of a kind with no row of its own (git): told as a node, not as a drawing.
    scenes.w1 = [...before, node("git", "g1", 7000)];
    expect(await refusal("g1")).toBe('"g1" is a git node: delete_node deletes an output, a quick note or a file node (list_nodes lists them).');
    expect(agentChanged).not.toHaveBeenCalled();
  });

  it("refuses what is out of reach: another workspace's node, an unknown id, a node gone", async () => {
    const before = scenes.w1;
    for (const id of ["out2", "zed", "nowhere", "dummyplane://output/out2"]) {
      const result = await call("batman", "delete_node", { node: id });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("is not on your canvas");
    }
    expect(standing("out1")).toBe(true);
    expect(scenes.w2.find((e) => e.id === "out2")!.isDeleted).toBeFalsy();
    scenes.w1 = scenes.w1.map((e) => (e.id === "f1" ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e));
    expect(textOf(await call("batman", "delete_node", { node: "f1" }))).toContain("is not on your canvas");
    expect(agentChanged).not.toHaveBeenCalled();
    expect(before).not.toBe(scenes.w1);
  });

  it("asks for the node, as text, and refuses a caller off its canvas", async () => {
    for (const args of [{}, { node: "" }, { node: "  " }]) expect(textOf(await call("batman", "delete_node", args))).toContain("Give the node");
    expect(textOf(await call("batman", "delete_node", { node: 4 }))).toContain("node is text");
    scenes.w1 = scenes.w1.map((e) => (e.id === "batman" ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e));
    expect(textOf(await call("batman", "delete_node", { node: "out1" }))).toContain("no longer on the canvas");
    expect(agentChanged).not.toHaveBeenCalled();
  });
});
