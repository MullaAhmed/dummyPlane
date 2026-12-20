// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { agentChanged, type AgentChange } from "@/agents/agentChanges";
import { frameAround } from "@/agents/groupLayout";
import { withNewNest } from "@/agents/nests";
import { quietlyRemoved } from "@/agents/nodeRemoval";
import { staleWireBindings, withWire } from "@/agents/wires";
import { arrangeLayoutStore } from "@/app/arrangeLayoutSetting";
import { canvasStore } from "@/canvas/canvasStore";
import { createGroupFrame, withGroupFolded } from "@/canvas/groups";
import { createNodeElement, type NodeKind } from "@/canvas/nodeElement";
import { withNoteLink } from "@/nodes/note/link";
import { stopTerminal } from "@/nodes/terminal/registry";
import type { TerminalPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { reachable } from "./reach";
import { answer } from "./router";

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
  convertToExcalidrawElements: vi.fn(() => []),
}));
// delete_group stops the agents it closes (its test makes a stop end the process) and frees their terminals off screen.
vi.mock("@/nodes/terminal/registry", () => ({ terminalText: vi.fn(() => ""), stopTerminal: vi.fn(), disposeTerminal: vi.fn() }));
// Nobody is at a terminal: what keeps an agent open is its own state alone.
vi.mock("@/agents/finishedStop", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agents/finishedStop")>()), takenOver: vi.fn(() => false) }));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
// Whether a chat's project lets agents use the browser: the engine's to say.
const browsing = vi.hoisted(() => ({ on: false }));
vi.mock("@/nodes/browser/allowed", () => ({ agentsMayBrowse: vi.fn(async () => browsing.on) }));
vi.mock("@/agents/agentChanges", () => ({ agentChanged: vi.fn() }));

/**
 * The scene of each workspace, as `sceneAccess` reads it: one per workspace, so that what another tab or project holds
 * is told from what the caller's own holds (one scene for every workspace would prove nothing about reach).
 */
let scenes: Record<string, ExcalidrawElement[]> = {};
/** The scene of w1 shown on the canvas: its access then reads and writes through the canvas' API, as the real one does. */
let onScreen = false;
/** How many times a scene was written, off screen (`write`) or on it (the API's `updateScene`). */
let writes = 0;
vi.mock("@/agents/sceneAccess", () => ({
  sceneAccess: vi.fn((workspaceId: string) => {
    if (!scenes[workspaceId]) return null;
    const shown = onScreen && workspaceId === "w1";
    return {
      shown,
      elements: () => scenes[workspaceId],
      write: (elements: ExcalidrawElement[]) => {
        if (shown) return canvasStore.getState().api!.updateScene({ elements, captureUpdate: "immediately" } as never);
        writes++;
        scenes[workspaceId] = [...elements];
      },
    };
  }),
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
    expect(told()).toMatchObject({ agentId: "robin", workspaceId: "w1", nodeId: "out1", text: { who: "Robin", what: "Results", did: "deleted the output" } });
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
    expect(told()).toMatchObject({ agentId: "chef", text: { who: "Chef", what: "Results", did: "deleted the output" } });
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
    expect(told().text).toEqual({ who: "Batman", what: "Remember to run the…", did: "deleted the quick note" });
    // The note's own toast on screen is skipped: this change is told once. Off screen, no id is left waiting to be skipped.
    expect(quietlyRemoved.size).toBe(0);
    expect(await told().undo!()).toEqual({ done: true });
    expect(standing("n1")).toBe(true);

    await nodesStore.getState().create("n2", { workspaceId: "w1", kind: "note", payload: { text: "" } });
    scenes.w1 = [...scenes.w1, node("note", "n2", 100)];
    expect(textOf(await call("batman", "delete_node", { node: "n2" }))).toBe("Quick note deleted. The user can put it back with Undo.");
    expect(told().text).toEqual({ who: "Batman", what: "Quick note", did: "deleted the quick note" });
  });

  it("deletes a file node, leaving the file, and says so", async () => {
    const result = await call("batman", "delete_node", { node: "f1" });
    expect(textOf(result)).toBe('File node "plan.md" deleted: the file itself is untouched. The user can put it back with Undo.');
    expect(told().text).toEqual({ who: "Batman", what: "plan.md", did: "took it off the canvas" });
    expect(standing("f1")).toBe(false);
    await told().undo!();
    expect(standing("f1")).toBe(true);
  });

  it("says in part when the canvas is not loaded at its Undo", async () => {
    await call("batman", "delete_node", { node: "out1" });
    const gone = scenes.w1;
    delete scenes.w1;
    expect(await told().undo!()).toEqual({ done: false, why: "The canvas is not loaded" });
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
    expect(await refusal("g1")).toBe('"g1" is a git node: delete_node deletes an output, a quick note, a file node or a browser node (list_nodes lists them).');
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

/*
 * The group tools: create_group, update_group, arrange_group. Each block builds its own scene, spaced out (terminals
 * 1000 or more apart, so that nothing stands in the way of a group unless a test puts it there), and writes its own records.
 */

/** A node of `kind` centered on (cx, cy), with the id its record goes by. */
const at = (kind: NodeKind, id: string, cx: number, cy = 0, extra: Partial<ExcalidrawElement> = {}) =>
  ({ ...createNodeElement(kind, { x: cx, y: cy }), id, ...extra }) as unknown as ExcalidrawElement;

/** `members` made children of a new group frame named `name`, fitted around them as the user's Group does; the frame comes last. */
function groupAround(name: string, members: ExcalidrawElement[], pantheon = "dc") {
  const frame = createGroupFrame(frameAround(members), name, { role: "general", pantheon }) as unknown as ExcalidrawElement;
  return { frame, elements: [...members.map((m) => ({ ...m, frameId: frame.id }) as ExcalidrawElement), frame] };
}

/** A quick note of Batman's, right of him. */
const noteOfBatman = () => at("note", "n1", 0, 0, { x: 376, y: -220, customData: { kind: "note", ...withNoteLink(undefined, { of: "batman", x: "right", dx: 16, y: "top", dy: 0 }) } });
/** An agent's drawing, far from everything. */
const planDrawing = () => drawn("d1a", { groupIds: ["d1"], customData: { dummyplane: { kind: "drawing", drawing: "d1", drawnBy: "batman", title: "Plan" } } });

const moreAgents = async () => {
  const create = nodesStore.getState().create;
  for (const [id, name] of [["kid", "Kid"], ["ace", "Ace"], ["rex", "Rex"]]) await create(id, terminalRecord("w1", name));
};
const outputOf = (title: string, source: string): NodeRecord => ({ workspaceId: "w1", kind: "output", payload: { title, source, ui: "root = Stack([])", updatedAt: 1 } });

const lastChange = () => vi.mocked(agentChanged).mock.calls[vi.mocked(agentChanged).mock.calls.length - 1][0] as AgentChange;
const elementOf = (id: string) => scenes.w1.find((e) => e.id === id)!;
/** A frame's name (the element type of a scene has none on its other kinds). */
const nameOf = (e: ExcalidrawElement) => (e as { name?: string }).name;
const rectOf = (e: ExcalidrawElement) => ({ x: e.x, y: e.y, width: e.width, height: e.height });
const dummyplaneOf = (e: ExcalidrawElement) => (e.customData?.dummyplane ?? {}) as Record<string, unknown>;
const within = (child: ExcalidrawElement, frame: ExcalidrawElement) =>
  child.x >= frame.x && child.y >= frame.y && child.x + child.width <= frame.x + frame.width && child.y + child.height <= frame.y + frame.height;
const liveFrames = () => scenes.w1.filter((e) => e.type === "frame" && !e.isDeleted);
const specOf = async (nodeId: string, tool: string) => ((await answer({ callId: 1, nodeId, method: "tools/list", params: {} })) as { tools: { name: string; inputSchema: Record<string, unknown> }[] }).tools.find((t) => t.name === tool);

/** A tool call that is refused with `text` and changes nothing: the scene is the array it was, and nobody is told. */
async function refusedWith(nodeId: string, tool: string, args: Record<string, unknown>, text: string | RegExp) {
  const before = scenes.w1;
  const result = await call(nodeId, tool, args);
  expect(result.isError, textOf(result)).toBe(true);
  if (typeof text === "string") expect(textOf(result)).toContain(text);
  else expect(textOf(result)).toMatch(text);
  expect(scenes.w1).toBe(before);
  expect(writes).toBe(0);
  expect(agentChanged).not.toHaveBeenCalled();
}

/** The canvas of w1 on screen: its scene is read and written through the API, as the real access does. */
const fakeApi = {
  getSceneElementsIncludingDeleted: () => scenes.w1,
  getSceneElements: () => scenes.w1.filter((e) => !e.isDeleted),
  updateScene: vi.fn((scene: { elements?: readonly ExcalidrawElement[]; captureUpdate?: unknown }) => {
    if (!scene.elements) return;
    writes++;
    scenes.w1 = [...scene.elements];
  }),
  getAppState: () => ({ width: 1600, height: 1000 }),
};
function showCanvas() {
  onScreen = true;
  fakeApi.updateScene.mockClear();
  canvasStore.setState({ api: fakeApi as unknown as ExcalidrawImperativeAPI });
}

beforeEach(() => {
  writes = 0;
  onScreen = false;
  arrangeLayoutStore.setState({ layout: "grid" });
});
afterEach(() => {
  onScreen = false;
  canvasStore.setState({ api: null });
  arrangeLayoutStore.setState(arrangeLayoutStore.getInitialState());
});

describe("create_group", () => {
  /** Batman and Robin side by side, Kid and Ace under them, a Fleet, a Manager, Batman's quick note and an agent's drawing, far from each other. */
  beforeEach(async () => {
    await moreAgents();
    scenes.w1 = [
      at("terminal", "batman", 0),
      at("terminal", "robin", 1200),
      at("terminal", "kid", 0, 1500),
      at("terminal", "ace", 1200, 1500),
      at("fleet", "chef", 6000),
      at("terminal", "boss", 6000, 3000),
      noteOfBatman(),
      planDrawing(),
    ];
  });

  it("is in the lists of an agent and of a Fleet, never of a Manager, and asks for a title and members", async () => {
    expect(await names("batman")).toContain("create_group");
    expect(await names("chef")).toContain("create_group");
    expect(await names("boss")).not.toContain("create_group");
    expect((await call("boss", "create_group", { title: "Core", members: ["batman", "robin"] })).isError).toBe(true);
    expect((await specOf("batman", "create_group"))!.inputSchema).toMatchObject({ required: ["title", "members"] });
    expect(agentChanged).not.toHaveBeenCalled();
  });

  it("makes a group of two loose agents where they stand, named as asked, and tells the user once, with an Undo that takes it back", async () => {
    const before = scenes.w1;
    const stood = { batman: rectOf(elementOf("batman")), robin: rectOf(elementOf("robin")) };
    const result = await call("batman", "create_group", { title: "Core", members: ["batman", "robin"] });
    expect(result.isError).toBeUndefined();
    expect(liveFrames()).toHaveLength(1);
    const [frame] = liveFrames();
    expect(nameOf(frame)).toBe("Core");
    expect(dummyplaneOf(frame)).toMatchObject({ kind: "group", role: "general" });
    expect(textOf(result)).toBe(`Group "Core" made (id ${frame.id}) with Batman, Robin. The user was told once and can take it back with Undo.`);
    expect(elementOf("batman").frameId).toBe(frame.id);
    expect(elementOf("robin").frameId).toBe(frame.id);
    // Nothing moves; what stood beside Batman stays in no frame.
    expect(rectOf(elementOf("batman"))).toEqual(stood.batman);
    expect(rectOf(elementOf("robin"))).toEqual(stood.robin);
    expect(elementOf("n1").frameId).toBeNull();
    expect(elementOf("kid").frameId).toBeNull();
    expect(scenes.w1).not.toBe(before);
    expect(writes).toBe(1);
    expect(agentChanged).toHaveBeenCalledTimes(1);
    expect(lastChange()).toMatchObject({ agentId: "batman", workspaceId: "w1", nodeId: frame.id, text: { who: "Batman", what: "Core", did: "grouped 2 agents" } });
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect(elementOf(frame.id).isDeleted).toBe(true);
    expect(elementOf("batman").frameId).toBeNull();
    expect(elementOf("robin").frameId).toBeNull();
    expect(rectOf(elementOf("robin"))).toEqual(stood.robin);
  });

  it("takes the title trimmed, members by name and by link, and a Fleet calls it as an agent does", async () => {
    const result = await call("chef", "create_group", { title: "  Core  ", members: ["Batman", "dummyplane://terminal/robin"] });
    expect(result.isError).toBeUndefined();
    const [frame] = liveFrames();
    expect(nameOf(frame)).toBe("Core");
    expect(textOf(result)).toContain("with Batman, Robin.");
    expect(elementOf("batman").frameId).toBe(frame.id);
    expect(elementOf("robin").frameId).toBe(frame.id);
    expect(lastChange()).toMatchObject({ agentId: "chef", text: { who: "Chef", what: "Core", did: "grouped 2 agents" } });
    // One name, spelt in any case, and a member named twice is one.
    await call("batman", "create_group", { title: "Pair", members: ["KID", "kid", "dummyplane://terminal/ace"] });
    expect(liveFrames()).toHaveLength(2);
    expect(lastChange().text).toEqual({ who: "Batman", what: "Pair", did: "grouped 2 agents" });
  });

  it("takes in an output of one of them that stands away, beside its agent, and still counts agents", async () => {
    await nodesStore.getState().create("out1", outputOf("Results", "batman"));
    scenes.w1 = [...scenes.w1, at("output", "out1", 9000)];
    const stood = rectOf(elementOf("out1"));
    const result = await call("batman", "create_group", { title: "Core", members: ["batman", "robin"] });
    expect(result.isError).toBeUndefined();
    const [frame] = liveFrames();
    expect(elementOf("out1").frameId).toBe(frame.id);
    expect(within(elementOf("out1"), frame)).toBe(true);
    expect(textOf(result)).toContain('output "Results"');
    expect(textOf(result)).toContain("Batman");
    expect(textOf(result)).toContain("Robin");
    expect(lastChange().text).toEqual({ who: "Batman", what: "Core", did: "grouped 2 agents" });
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect(elementOf("out1")).toMatchObject({ frameId: null, ...stood });
    expect(elementOf(frame.id).isDeleted).toBe(true);
  });

  it("leaves a Fleet and a quick note out of the group, and says so", async () => {
    const result = await call("batman", "create_group", { title: "Core", members: ["batman", "robin", "chef", "n1"] });
    expect(result.isError).toBeUndefined();
    const [frame] = liveFrames();
    expect(textOf(result)).toBe(
      `Group "Core" made (id ${frame.id}) with Batman, Robin. Left out: Chef (a Fleet is wired to its groups, never in one), a quick note (it stays beside its agent). The user was told once and can take it back with Undo.`,
    );
    expect(elementOf("chef").frameId).toBeNull();
    expect(elementOf("n1").frameId).toBeNull();
    expect(lastChange().text).toEqual({ who: "Batman", what: "Core", did: "grouped 2 agents" });
  });

  it("refuses a Fleet and a quick note alone: they are left out, so there is nothing to group", async () => {
    await refusedWith("batman", "create_group", { title: "Core", members: ["chef", "n1"] }, "A group holds one node at least");
  });

  it("gives the new group its agents' set of names, the one their own names come from, even when another group of the canvas has it", async () => {
    const existing = groupAround("API", [elementOf("kid"), elementOf("ace")], "dc");
    scenes.w1 = [...scenes.w1.filter((e) => e.id !== "kid" && e.id !== "ace"), ...existing.elements];
    // Batman and Robin: DC's names. The agents who join "Core" later are named from DC too, as its title says.
    await call("batman", "create_group", { title: "Core", members: ["batman", "robin"] });
    const made = liveFrames().find((f) => nameOf(f) === "Core")!;
    expect(dummyplaneOf(made).pantheon).toBe("dc");
    expect(dummyplaneOf(elementOf(existing.frame.id)).pantheon).toBe("dc");
    // The other group is as it was.
    expect(elementOf("kid").frameId).toBe(existing.frame.id);
  });

  it("gives a group of agents whose names no set holds the next set of names: not the pantheon of a group the canvas has", async () => {
    const existing = groupAround("API", [elementOf("batman"), elementOf("robin")], "dc");
    scenes.w1 = [...scenes.w1.filter((e) => e.id !== "batman" && e.id !== "robin"), ...existing.elements];
    await call("batman", "create_group", { title: "Core", members: ["kid", "ace"] });
    const made = liveFrames().find((f) => nameOf(f) === "Core")!;
    expect(typeof dummyplaneOf(made).pantheon).toBe("string");
    expect(dummyplaneOf(made).pantheon).not.toBe("dc");
  });

  it("makes a group of groups of two group ids, and tells it so", async () => {
    const api = groupAround("API", [elementOf("robin")]);
    const web = groupAround("Web", [elementOf("ace")], "marvel");
    scenes.w1 = [...scenes.w1.filter((e) => e.id !== "robin" && e.id !== "ace"), ...api.elements, ...web.elements];
    const result = await call("batman", "create_group", { title: "Platform", members: [api.frame.id, web.frame.id] });
    expect(result.isError).toBeUndefined();
    const nest = liveFrames().find((f) => nameOf(f) === "Platform")!;
    expect(nest).toBeDefined();
    expect(liveFrames()).toHaveLength(3);
    expect(dummyplaneOf(nest).holds).toEqual([api.frame.id, web.frame.id]);
    expect(textOf(result)).toBe(`Group "Platform" made (id ${nest.id}) with "API", "Web". The user was told once and can take it back with Undo.`);
    // Each group keeps its own agents.
    expect(elementOf("robin").frameId).toBe(api.frame.id);
    expect(elementOf("ace").frameId).toBe(web.frame.id);
    expect(lastChange()).toMatchObject({ agentId: "batman", nodeId: nest.id, text: { who: "Batman", what: "Platform", did: "grouped 2 groups" } });
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect(elementOf(nest.id).isDeleted).toBe(true);
    expect(dummyplaneOf(elementOf(api.frame.id)).nest).toBeUndefined();
  });

  it("refuses without a title or members, or with arguments that are not text, and writes nothing", async () => {
    await refusedWith("batman", "create_group", { members: ["batman", "robin"] }, "Give the group's name (title)");
    await refusedWith("batman", "create_group", { title: "  ", members: ["batman", "robin"] }, "Give the group's name (title)");
    await refusedWith("batman", "create_group", { title: 4, members: ["batman", "robin"] }, "title is text: give it as a string");
    await refusedWith("batman", "create_group", { title: "Core" }, "Give the nodes to group (members)");
    await refusedWith("batman", "create_group", { title: "Core", members: [] }, "Give the nodes to group (members)");
    await refusedWith("batman", "create_group", { title: "Core", members: ["  "] }, "Give the nodes to group (members)");
    await refusedWith("batman", "create_group", { title: "Core", members: [4, "robin"] }, "members is a list of nodes");
    await refusedWith("batman", "create_group", { title: "Core", members: { id: "robin" } }, "members is a list of nodes");
  });

  it("refuses a member of another workspace, one that is gone, and an unknown name, as not on the canvas", async () => {
    for (const member of ["zed", "Zed", "dummyplane://terminal/zed", "out2", "nobody"]) {
      await refusedWith("batman", "create_group", { title: "Core", members: ["batman", member] }, "is not on your canvas");
    }
    scenes.w1 = scenes.w1.map((e) => (e.id === "robin" ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e));
    await refusedWith("batman", "create_group", { title: "Core", members: ["batman", "robin"] }, "is not on your canvas");
  });

  it("refuses a member that stands in a group already, and says which", async () => {
    const api = groupAround("API", [elementOf("robin")]);
    scenes.w1 = [...scenes.w1.filter((e) => e.id !== "robin"), ...api.elements];
    await refusedWith("batman", "create_group", { title: "Core", members: ["batman", "robin"] }, 'Robin stands in group "API" already');
    // Its group's frame is no member for a plain group either.
    await refusedWith("batman", "create_group", { title: "Core", members: ["batman", api.frame.id] }, "A group or a frame is among the members");
  });

  it("refuses a group that a terminal it did not name would stand in, between the members", async () => {
    // Batman and Ace make a box that Robin and Kid stand in.
    await refusedWith("batman", "create_group", { title: "Core", members: ["batman", "ace"] }, "A node or a group you did not name stands where the new group's frame would go");
    // Name them all and it is a group.
    const result = await call("batman", "create_group", { title: "Core", members: ["batman", "robin", "kid", "ace"] });
    expect(result.isError).toBeUndefined();
    expect(lastChange().text).toEqual({ who: "Batman", what: "Core", did: "grouped 4 agents" });
  });

  it("refuses drawings alone: a group holds one node at least", async () => {
    await refusedWith("batman", "create_group", { title: "Core", members: ["d1"] }, "A group holds one node at least");
    await refusedWith("batman", "create_group", { title: "Core", members: ["d1a"] }, "A group holds one node at least");
  });

  it("refuses a group id with a loose agent, and a single group id, for the reasons they are", async () => {
    const api = groupAround("API", [elementOf("robin")]);
    const web = groupAround("Web", [elementOf("ace")], "marvel");
    scenes.w1 = [...scenes.w1.filter((e) => e.id !== "robin" && e.id !== "ace"), ...api.elements, ...web.elements];
    await refusedWith("batman", "create_group", { title: "Platform", members: [api.frame.id, web.frame.id, "kid"] }, "Groups and nodes in no group are mixed");
    await refusedWith("batman", "create_group", { title: "Platform", members: [api.frame.id] }, "A group or a frame is among the members");
    await refusedWith("batman", "create_group", { title: "Platform", members: [api.frame.id, "kid"] }, "A group or a frame is among the members");
    // A group of groups, or a group in one, is no member of another.
    const nest = withNewNest(scenes.w1, [api.frame.id, web.frame.id], "olympus");
    scenes.w1 = nest.elements;
    await refusedWith("batman", "create_group", { title: "More", members: [nest.frame.id, api.frame.id] }, "groups nest one level only");
  });

  it("refuses a caller that is off its canvas, or whose canvas is not loaded", async () => {
    scenes.w1 = scenes.w1.map((e) => (e.id === "batman" ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e));
    await refusedWith("batman", "create_group", { title: "Core", members: ["robin", "kid"] }, "no longer on the canvas");
    delete scenes.w1;
    expect(textOf(await call("robin", "create_group", { title: "Core", members: ["kid"] }))).toContain("not loaded");
    expect(agentChanged).not.toHaveBeenCalled();
  });

  it("says in part what an Undo could not put back: an agent changed again since keeps its group", async () => {
    await call("batman", "create_group", { title: "Core", members: ["batman", "robin"] });
    const [frame] = liveFrames();
    scenes.w1 = scenes.w1.map((e) => (e.id === "robin" ? ({ ...e, version: e.version + 1 } as ExcalidrawElement) : e));
    expect(await lastChange().undo!()).toEqual({ done: false, why: "1 element changed again since" });
    expect(elementOf("robin").frameId).toBe(frame.id);
    expect(elementOf("batman").frameId).toBeNull();
    expect(elementOf(frame.id).isDeleted).toBe(true);
  });

  it("works the same on the canvas on screen: one write through its API, and an Undo through it", async () => {
    showCanvas();
    const result = await call("batman", "create_group", { title: "Core", members: ["batman", "robin"] });
    expect(result.isError).toBeUndefined();
    const [frame] = liveFrames();
    expect(fakeApi.updateScene).toHaveBeenCalledTimes(1);
    expect(fakeApi.updateScene.mock.calls[0][0]).toMatchObject({ captureUpdate: "immediately" });
    expect(elementOf("robin").frameId).toBe(frame.id);
    expect(agentChanged).toHaveBeenCalledTimes(1);
    expect(lastChange()).toMatchObject({ agentId: "batman", workspaceId: "w1", nodeId: frame.id, text: { who: "Batman", what: "Core", did: "grouped 2 agents" } });
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect(fakeApi.updateScene).toHaveBeenCalledTimes(2);
    expect(elementOf(frame.id).isDeleted).toBe(true);
    expect(elementOf("robin").frameId).toBeNull();
  });
});

describe("update_group", () => {
  let api: ReturnType<typeof groupAround>;
  let web: ReturnType<typeof groupAround>;

  /** Group "API" of Robin and Ace in cells (0, 0) and (1, 0), group "Web" of Rex; Batman, Kid and a Fleet loose, far from them. */
  beforeEach(async () => {
    await moreAgents();
    api = groupAround("API", [at("terminal", "robin", 1200), at("terminal", "ace", 1952)]);
    web = groupAround("Web", [at("terminal", "rex", 6000, 1500)], "marvel");
    scenes.w1 = [at("terminal", "batman", 0), at("terminal", "kid", 6000), at("fleet", "chef", 9000), at("terminal", "boss", 9000, 3000), noteOfBatman(), planDrawing(), ...api.elements, ...web.elements];
  });

  /** A group "Solo" of Robin alone (and what `more` adds), Batman, Kid and an output of Robin's loose. */
  const solo = async (more: ExcalidrawElement[] = []) => {
    await nodesStore.getState().create("outR", outputOf("Notes", "robin"));
    const group = groupAround("Solo", [at("terminal", "robin", 1200), ...more]);
    scenes.w1 = [at("terminal", "batman", 0), at("terminal", "kid", 6000), ...group.elements];
    return group;
  };

  it("is in the lists of an agent and of a Fleet, never of a Manager", async () => {
    expect(await names("batman")).toContain("update_group");
    expect(await names("chef")).toContain("update_group");
    expect(await names("boss")).not.toContain("update_group");
    expect((await call("boss", "update_group", { group: "API", title: "Core" })).isError).toBe(true);
    expect((await specOf("batman", "update_group"))!.inputSchema).toMatchObject({ required: ["group"] });
    expect(agentChanged).not.toHaveBeenCalled();
  });

  it("refuses a node it cannot place, an empty frame having nothing to stand beside, and writes and tells nothing, a rename asked with it included", async () => {
    // A group frame left with no member (a partial Undo can leave one).
    const empty = createGroupFrame({ x: 0, y: 4000, width: 900, height: 700 }, "Empty", { role: "general", pantheon: "olympus" }) as unknown as ExcalidrawElement;
    await nodesStore.getState().create("outK", outputOf("Loose", "kid"));
    scenes.w1 = [...scenes.w1, empty, at("output", "outK", 3000, 6000)];
    const before = scenes.w1;
    const result = await call("batman", "update_group", { group: "Empty", title: "Full", add: ["outK"] });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('output "Loose" cannot join group "Empty": it holds no node to stand beside. Nothing was changed.');
    expect(scenes.w1).toBe(before);
    expect(writes).toBe(0);
    expect(agentChanged).not.toHaveBeenCalled();
  });

  it("adds an agent whose frame was deleted since as a loose one", async () => {
    const gone = { ...(createGroupFrame({ x: 6000, y: -500, width: 900, height: 900 }, "Old", { role: "general", pantheon: "olympus" }) as unknown as ExcalidrawElement), isDeleted: true } as ExcalidrawElement;
    scenes.w1 = [gone, ...scenes.w1.map((e) => (e.id === "kid" ? ({ ...e, frameId: gone.id } as ExcalidrawElement) : e))];
    const result = await call("batman", "update_group", { group: "API", add: ["Kid"] });
    expect(result.isError).toBeUndefined();
    expect(elementOf("kid").frameId).toBe(api.frame.id);
    expect(lastChange().text).toEqual({ who: "Batman", what: "API", did: "added Kid" });
  });

  it("renames a group, tells the user once, and its Undo gives the name back", async () => {
    const before = scenes.w1;
    const result = await call("batman", "update_group", { group: "API", title: "Core" });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe('Done: you renamed group "API" to "Core". The user was told once and can put it back with Undo.');
    expect(nameOf(elementOf(api.frame.id))).toBe("Core");
    // Every other element is the one it was.
    for (const e of before) if (e.id !== api.frame.id) expect(elementOf(e.id)).toBe(e);
    expect(writes).toBe(1);
    expect(agentChanged).toHaveBeenCalledTimes(1);
    expect(lastChange()).toMatchObject({ agentId: "batman", workspaceId: "w1", nodeId: api.frame.id, text: { who: "Batman", what: "Core", did: "renamed it, was API" } });
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect(nameOf(elementOf(api.frame.id))).toBe("API");
  });

  it("finds the group by its name in any case, by its id, and by its link", async () => {
    await call("batman", "update_group", { group: "api", title: "One" });
    expect(nameOf(elementOf(api.frame.id))).toBe("One");
    await call("batman", "update_group", { group: api.frame.id, title: "Two" });
    expect(nameOf(elementOf(api.frame.id))).toBe("Two");
    await call("batman", "update_group", { group: `dummyplane://group/${api.frame.id}`, title: "Three" });
    expect(nameOf(elementOf(api.frame.id))).toBe("Three");
    await call("batman", "update_group", { group: " THREE ", title: " Four " });
    expect(nameOf(elementOf(api.frame.id))).toBe("Four");
    expect(agentChanged).toHaveBeenCalledTimes(4);
    expect(lastChange().text).toEqual({ who: "Batman", what: "Four", did: "renamed it, was Three" });
  });

  it("answers that it is so already: the same name, or members already in", async () => {
    await refusedWith("batman", "update_group", { group: "API", title: "API" }, 'Group "API" is so already: nothing changed.');
    await refusedWith("batman", "update_group", { group: "API", title: "  API " }, 'Group "API" is so already: nothing changed.');
    await refusedWith("batman", "update_group", { group: "API", add: ["robin", "ace"] }, 'Group "API" is so already: nothing changed.');
    await refusedWith("batman", "update_group", { group: "API", title: "API", add: ["robin"] }, "is so already");
  });

  it("refuses a blank title, nothing to change, and arguments that are not text", async () => {
    await refusedWith("batman", "update_group", { group: "API", title: "   " }, "title is blank");
    await refusedWith("batman", "update_group", { group: "API", title: "" }, "title is blank");
    await refusedWith("batman", "update_group", { group: "API" }, "Nothing to change: give title, add or remove.");
    await refusedWith("batman", "update_group", { group: "API", add: [], remove: [] }, "Nothing to change");
    await refusedWith("batman", "update_group", {}, "Give the group (group)");
    await refusedWith("batman", "update_group", { group: "  ", title: "Core" }, "Give the group (group)");
    await refusedWith("batman", "update_group", { group: 4, title: "Core" }, "group is text: give it as a string");
    await refusedWith("batman", "update_group", { group: "API", title: 4 }, "title is text: give it as a string");
    await refusedWith("batman", "update_group", { group: "API", add: [4] }, "add is a list of nodes");
    await refusedWith("batman", "update_group", { group: "API", remove: { id: "robin" } }, "remove is a list of nodes");
  });

  it("adds a loose agent from far away into the group's next free cell, the frame grown, and its Undo puts it back where it stood", async () => {
    const stood = rectOf(elementOf("kid"));
    const frameWas = rectOf(elementOf(api.frame.id));
    const result = await call("batman", "update_group", { group: "API", add: ["kid"] });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe('Done: you added Kid to "API". The user was told once and can put it back with Undo.');
    const kid = elementOf("kid");
    const frame = elementOf(api.frame.id);
    expect(kid.frameId).toBe(api.frame.id);
    expect(kid.x).not.toBe(stood.x);
    expect(within(kid, frame)).toBe(true);
    expect(frame.height).toBeGreaterThan(frameWas.height);
    // The members stood where they were.
    expect(rectOf(elementOf("robin"))).toEqual(rectOf(api.elements[0]));
    expect(writes).toBe(1);
    expect(lastChange()).toMatchObject({ agentId: "batman", workspaceId: "w1", nodeId: api.frame.id, text: { who: "Batman", what: "API", did: "added Kid" } });
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect(elementOf("kid")).toMatchObject({ frameId: null, ...stood });
    expect(rectOf(elementOf(api.frame.id))).toEqual(frameWas);
  });

  it("brings an agent's loose output along with it", async () => {
    await nodesStore.getState().create("outK", outputOf("Kid's notes", "kid"));
    scenes.w1 = [...scenes.w1, at("output", "outK", 6000, -1500)];
    const result = await call("batman", "update_group", { group: "API", add: ["kid"] });
    expect(textOf(result)).toContain('added Kid to "API"');
    expect(elementOf("kid").frameId).toBe(api.frame.id);
    expect(elementOf("outK").frameId).toBe(api.frame.id);
    expect(within(elementOf("outK"), elementOf(api.frame.id))).toBe(true);
    expect(lastChange().text).toEqual({ who: "Batman", what: "API", did: "added Kid" });
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect(elementOf("outK").frameId).toBeNull();
    expect(elementOf("kid").frameId).toBeNull();
  });

  it("adds an output whose agent is a member right beside that agent, and an Undo puts it back", async () => {
    const group = await solo();
    scenes.w1 = [...scenes.w1, at("output", "outR", 6000, 3000)];
    const robin = elementOf("robin");
    const stood = rectOf(elementOf("outR"));
    const result = await call("batman", "update_group", { group: "Solo", add: ["outR"] });
    expect(textOf(result)).toBe('Done: you added output "Notes" to "Solo". The user was told once and can put it back with Undo.');
    const output = elementOf("outR");
    expect(output.frameId).toBe(group.frame.id);
    expect(output).toMatchObject({ x: robin.x + robin.width + 32, y: robin.y });
    expect(within(output, elementOf(group.frame.id))).toBe(true);
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect(elementOf("outR")).toMatchObject({ frameId: null, ...stood });
  });

  it("takes one of two agents out: it stays where it stands, the frame fits the one left", async () => {
    const stood = rectOf(elementOf("robin"));
    const result = await call("batman", "update_group", { group: "API", remove: ["robin"] });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe('Done: you took Robin out of "API". The user was told once and can put it back with Undo.');
    expect(elementOf("robin")).toMatchObject({ frameId: null, ...stood });
    expect(elementOf("ace").frameId).toBe(api.frame.id);
    const frame = elementOf(api.frame.id);
    expect(frame.isDeleted).toBe(false);
    expect(rectOf(frame)).toEqual(rectOf(groupAround("API", [at("terminal", "ace", 1952)]).frame));
    expect(lastChange()).toMatchObject({ agentId: "batman", nodeId: api.frame.id, text: { who: "Batman", what: "API", did: "took out Robin" } });
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect(elementOf("robin").frameId).toBe(api.frame.id);
    expect(rectOf(elementOf(api.frame.id))).toEqual(rectOf(api.frame));
  });

  it("takes the last agent out: the group goes with it, and an Undo brings both back", async () => {
    const group = await solo();
    const result = await call("batman", "update_group", { group: "Solo", remove: ["Robin"] });
    expect(textOf(result)).toBe('Done: you took Robin out of "Solo" (the group went with its last agent). The user was told once and can put it back with Undo.');
    expect(elementOf(group.frame.id).isDeleted).toBe(true);
    expect(elementOf("robin").frameId).toBeNull();
    expect(lastChange().text).toEqual({ who: "Batman", what: "Solo", did: "took out Robin, the group is gone" });
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect(elementOf(group.frame.id).isDeleted).toBe(false);
    expect(elementOf("robin").frameId).toBe(group.frame.id);
  });

  it("marks an output taken out while its agent stays as kept out, so that no regrouping pulls it back", async () => {
    const group = await solo([at("output", "outR", 1872, 40)]);
    const stood = rectOf(elementOf("outR"));
    const result = await call("batman", "update_group", { group: "Solo", remove: ["outR"] });
    expect(textOf(result)).toBe('Done: you took output "Notes" out of "Solo". The user was told once and can put it back with Undo.');
    expect(elementOf("outR")).toMatchObject({ frameId: null, ...stood });
    expect(elementOf("outR").customData?.keptOut).toBe(true);
    expect(elementOf("robin").frameId).toBe(group.frame.id);
    expect(elementOf(group.frame.id).isDeleted).toBe(false);
    expect(lastChange().text).toEqual({ who: "Batman", what: "Solo", did: "took out an output" });
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect(elementOf("outR").frameId).toBe(group.frame.id);
    expect(elementOf("outR").customData?.keptOut).toBeUndefined();
  });

  it("takes a drawing out of the group too, told as a drawing, and the agents and the frame stay", async () => {
    scenes.w1 = scenes.w1.map((e) => (e.id === "d1a" ? ({ ...e, frameId: api.frame.id } as ExcalidrawElement) : e));
    const stood = rectOf(elementOf("d1a"));
    const result = await call("batman", "update_group", { group: "API", remove: ["d1a"] });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe('Done: you took drawing d1a out of "API". The user was told once and can put it back with Undo.');
    expect(elementOf("d1a")).toMatchObject({ frameId: null, ...stood });
    expect(elementOf("robin").frameId).toBe(api.frame.id);
    expect(lastChange().text).toEqual({ who: "Batman", what: "API", did: "took out a drawing" });
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect(elementOf("d1a").frameId).toBe(api.frame.id);
  });

  it("renames, adds and takes out in one call: one write, one change told, one Undo", async () => {
    const result = await call("batman", "update_group", { group: "API", title: "Core", add: ["Kid"], remove: ["dummyplane://terminal/robin"] });
    expect(result.isError).toBeUndefined();
    const text = 'renamed group "API" to "Core", added Kid to it and took Robin out of it';
    expect(textOf(result)).toBe(`Done: you ${text}. The user was told once and can put it back with Undo.`);
    expect(writes).toBe(1);
    expect(agentChanged).toHaveBeenCalledTimes(1);
    expect(lastChange()).toMatchObject({ agentId: "batman", nodeId: api.frame.id, text: { who: "Batman", what: "Core", did: "renamed it, was API, added Kid, took out Robin" } });
    expect(nameOf(elementOf(api.frame.id))).toBe("Core");
    expect(elementOf("kid").frameId).toBe(api.frame.id);
    expect(elementOf("robin").frameId).toBeNull();
    expect(elementOf("ace").frameId).toBe(api.frame.id);
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect(nameOf(elementOf(api.frame.id))).toBe("API");
    expect(elementOf("kid").frameId).toBeNull();
    expect(elementOf("robin").frameId).toBe(api.frame.id);
  });

  it("lets agents join with their spawn family, and refuses one that would leave its family behind", async () => {
    await nodesStore.getState().create("kidsub", terminalRecord("w1", "Kidsub", { spawnedBy: "kid" }));
    scenes.w1 = [...scenes.w1, at("terminal", "kidsub", 6000, -1500)];
    await refusedWith("batman", "update_group", { group: "API", add: ["kid"] }, "Kid would leave its spawn family");
    await refusedWith("batman", "update_group", { group: "API", add: ["Kidsub"] }, "Kidsub would leave its spawn family");
    const result = await call("batman", "update_group", { group: "API", add: ["kid", "kidsub"] });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toContain('added Kid and Kidsub to "API"');
    expect(elementOf("kid").frameId).toBe(api.frame.id);
    expect(elementOf("kidsub").frameId).toBe(api.frame.id);
    expect(within(elementOf("kidsub"), elementOf(api.frame.id))).toBe(true);
    expect(agentChanged).toHaveBeenCalledTimes(1);
  });

  it("refuses nodes it cannot put in a group, whatever else the call says, and writes nothing", async () => {
    // Out of reach: another workspace's, an unknown name.
    for (const add of ["zed", "Zed", "out2", "nobody"]) await refusedWith("batman", "update_group", { group: "API", add: [add] }, "is not on your canvas");
    await refusedWith("batman", "update_group", { group: "API", remove: ["zed"] }, "is not on your canvas");
    // In another group, or in a frame the user drew.
    await refusedWith("batman", "update_group", { group: "API", add: ["rex"] }, 'Rex stands in group "Web" already');
    await refusedWith("batman", "update_group", { group: "API", title: "Core", add: ["kid", "rex"] }, 'Rex stands in group "Web" already');
    const drawnFrame = { ...(createGroupFrame({ x: 5000, y: 5000, width: 900, height: 700 }, "Sketch", { role: "general", pantheon: "dc" }) as unknown as ExcalidrawElement), customData: undefined } as ExcalidrawElement;
    scenes.w1 = [...scenes.w1.map((e) => (e.id === "kid" ? ({ ...e, frameId: drawnFrame.id } as ExcalidrawElement) : e)), drawnFrame];
    await refusedWith("batman", "update_group", { group: "API", add: ["kid"] }, "Kid stands in a frame the user drew");
    // A Fleet, a quick note, a Manager.
    await refusedWith("batman", "update_group", { group: "API", add: ["chef"] }, "Chef is a Fleet: a Fleet is wired to its groups, never put in one.");
    await refusedWith("batman", "update_group", { group: "API", add: ["n1"] }, "A quick note stays beside its agent, in no group");
    await refusedWith("batman", "update_group", { group: "API", add: ["boss"] }, "Manager is a mission's Manager: it stays in its mission's group.");
    // Drawings and frames are not nodes.
    await refusedWith("batman", "update_group", { group: "API", add: ["d1"] }, '"d1" is not a node a group takes');
    await refusedWith("batman", "update_group", { group: "API", add: ["d1a"] }, '"d1a" is not a node a group takes');
    await refusedWith("batman", "update_group", { group: "API", add: [web.frame.id] }, `"${web.frame.id}" is not a node a group takes`);
  });

  it("refuses a node in add and in remove, and one to take out that is no member", async () => {
    await refusedWith("batman", "update_group", { group: "API", add: ["kid"], remove: ["kid"] }, "Kid is in add and in remove");
    await refusedWith("batman", "update_group", { group: "API", add: ["dummyplane://terminal/kid"], remove: ["Kid"] }, "Kid is in add and in remove");
    await refusedWith("batman", "update_group", { group: "API", remove: ["kid"] }, 'Kid is not in group "API": nothing to take out.');
    await refusedWith("batman", "update_group", { group: "API", remove: ["rex"] }, 'Rex is not in group "API": nothing to take out.');
    await refusedWith("batman", "update_group", { group: "API", remove: ["d1"] }, '"d1" is not in group "API"');
  });

  it("refuses to add to or take from a group of groups, which holds groups only", async () => {
    const nest = withNewNest(scenes.w1, [api.frame.id, web.frame.id], "olympus");
    scenes.w1 = nest.elements;
    await refusedWith("batman", "update_group", { group: nest.frame.id, add: ["kid"] }, "is a group of groups: it holds groups, never a node");
    await refusedWith("batman", "update_group", { group: nest.frame.id, remove: ["robin"] }, "is a group of groups");
    // It can be renamed.
    const result = await call("batman", "update_group", { group: nest.frame.id, title: "Platform" });
    expect(result.isError).toBeUndefined();
    expect(nameOf(elementOf(nest.frame.id))).toBe("Platform");
  });

  it("refuses to add to or take from a mission's group, which its Manager runs, but lets it be renamed", async () => {
    await nodesStore.getState().create("mf", { workspaceId: "w1", kind: "fleet", payload: { name: "Mission fleet", mission: { state: "en_cours", maxAgents: 2, members: [], frameId: api.frame.id } } } as never);
    const text = '"API" is a mission\'s group: its Manager runs who is in it. Nothing was changed.';
    await refusedWith("batman", "update_group", { group: "API", add: ["kid"] }, text);
    await refusedWith("batman", "update_group", { group: "API", remove: ["robin"] }, text);
    await refusedWith("batman", "update_group", { group: "API", title: "Core", add: ["kid"] }, text);
    const result = await call("batman", "update_group", { group: "API", title: "Core" });
    expect(result.isError).toBeUndefined();
    expect(nameOf(elementOf(api.frame.id))).toBe("Core");
  });

  it("refuses a group that is not there, that several bear the name of, and a node's id given as a group", async () => {
    await refusedWith("batman", "update_group", { group: "Nope", title: "Core" }, 'No group of your canvas is named or has the id "Nope"');
    await refusedWith("batman", "update_group", { group: "dummyplane://group/nope", title: "Core" }, "No group of your canvas");
    // Another workspace's group is no group of this canvas.
    await refusedWith("zed", "update_group", { group: api.frame.id, title: "Core" }, "No group of your canvas");
    // A node's id is no group; nor a drawing's.
    await refusedWith("batman", "update_group", { group: "robin", title: "Core" }, '"robin" is not a group');
    await refusedWith("batman", "update_group", { group: "d1", title: "Core" }, '"d1" is not a group');
    const twin = groupAround("API", [at("terminal", "kid", 6000)], "olympus");
    scenes.w1 = [...scenes.w1.filter((e) => e.id !== "kid"), ...twin.elements];
    await refusedWith("batman", "update_group", { group: "API", title: "Core" }, `Several groups are named "API": give one's id (${api.frame.id}, ${twin.frame.id}).`);
    // By its id it is one.
    const result = await call("batman", "update_group", { group: twin.frame.id, title: "Core" });
    expect(result.isError).toBeUndefined();
    expect(nameOf(elementOf(twin.frame.id))).toBe("Core");
  });

  it("refuses a caller that is off its canvas, or whose canvas is not loaded", async () => {
    scenes.w1 = scenes.w1.map((e) => (e.id === "batman" ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e));
    await refusedWith("batman", "update_group", { group: "API", title: "Core" }, "no longer on the canvas");
    delete scenes.w1;
    expect(textOf(await call("robin", "update_group", { group: "API", title: "Core" }))).toContain("not loaded");
    expect(agentChanged).not.toHaveBeenCalled();
  });

  it("says in part what an Undo could not put back: a member changed again since keeps its place", async () => {
    await call("batman", "update_group", { group: "API", add: ["kid"], remove: ["robin"] });
    scenes.w1 = scenes.w1.map((e) => (e.id === "kid" ? ({ ...e, version: e.version + 1 } as ExcalidrawElement) : e));
    expect(await lastChange().undo!()).toEqual({ done: false, why: "1 element changed again since" });
    expect(elementOf("kid").frameId).toBe(api.frame.id);
    expect(elementOf("robin").frameId).toBe(api.frame.id);
  });

  it("works the same on the canvas on screen: an add and a take-out are one write through its API, and one Undo", async () => {
    showCanvas();
    const stood = rectOf(elementOf("kid"));
    const result = await call("batman", "update_group", { group: "API", add: ["kid"], remove: ["robin"] });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe('Done: you added Kid to "API" and took Robin out of it. The user was told once and can put it back with Undo.');
    expect(fakeApi.updateScene).toHaveBeenCalledTimes(1);
    expect(fakeApi.updateScene.mock.calls[0][0]).toMatchObject({ captureUpdate: "immediately" });
    expect(elementOf("kid").frameId).toBe(api.frame.id);
    expect(elementOf("robin").frameId).toBeNull();
    expect(agentChanged).toHaveBeenCalledTimes(1);
    expect(lastChange().text).toEqual({ who: "Batman", what: "API", did: "added Kid, took out Robin" });
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect(fakeApi.updateScene).toHaveBeenCalledTimes(2);
    expect(elementOf("kid")).toMatchObject({ frameId: null, ...stood });
    expect(elementOf("robin").frameId).toBe(api.frame.id);
  });
});

describe("arrange_group", () => {
  let group: ExcalidrawElement;
  const MEMBERS = ["robin", "ace"];
  const stood = () => Object.fromEntries(scenes.w1.map((e) => [e.id, rectOf(e)]));

  /** Group "API" in a big frame, Robin and Ace in it far from where the grid would put them; Batman loose, far away. */
  beforeEach(async () => {
    await moreAgents();
    group = createGroupFrame({ x: 0, y: 0, width: 4200, height: 3000 }, "API", { role: "general", pantheon: "dc" }) as unknown as ExcalidrawElement;
    scenes.w1 = [at("terminal", "batman", -3000), at("fleet", "chef", -3000, 3000), at("terminal", "robin", 500, 400, { frameId: group.id }), at("terminal", "ace", 3000, 2200, { frameId: group.id }), group];
  });

  it("is in the lists of an agent and of a Fleet, never of a Manager", async () => {
    expect(await names("batman")).toContain("arrange_group");
    expect(await names("chef")).toContain("arrange_group");
    expect(await names("boss")).not.toContain("arrange_group");
    expect((await call("boss", "arrange_group", { group: "API" })).isError).toBe(true);
    const spec = (await specOf("batman", "arrange_group"))!.inputSchema as { required: string[]; properties: { layout: { enum: string[] } } };
    expect(spec.required).toEqual(["group"]);
    expect(spec.properties.layout.enum).toEqual(["grid", "row", "column", "columns-2", "columns-3", "columns-4", "tree"]);
  });

  it("arranges the group's members in the layout setting, tells the user once, and its Undo puts the positions back", async () => {
    const before = scenes.w1;
    const was = stood();
    const result = await call("batman", "arrange_group", { group: "API" });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe('Group "API" arranged (grid). The user was told once and can put it back with Undo.');
    const frame = elementOf(group.id);
    for (const id of MEMBERS) {
      expect(rectOf(elementOf(id))).not.toEqual(was[id]);
      expect(within(elementOf(id), frame)).toBe(true);
      expect(elementOf(id).frameId).toBe(group.id);
    }
    // Two agents of a grid stand in one column.
    expect(elementOf("robin").x).toBe(elementOf("ace").x);
    expect(elementOf("robin").y).not.toBe(elementOf("ace").y);
    // What stands outside is left alone.
    expect(elementOf("batman")).toBe(before.find((e) => e.id === "batman"));
    expect(writes).toBe(1);
    expect(agentChanged).toHaveBeenCalledTimes(1);
    expect(lastChange()).toMatchObject({ agentId: "batman", workspaceId: "w1", nodeId: group.id, text: { who: "Batman", what: "API", did: "arranged it as a grid" } });
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect(stood()).toEqual(was);
    expect(elementOf(group.id).customData).toEqual(group.customData);
  });

  it("lays the members out in the layout asked for, and says so in the toast and in the answer", async () => {
    const was = stood();
    const result = await call("batman", "arrange_group", { group: "api", layout: " ROW " });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe('Group "API" arranged (row). The user was told once and can put it back with Undo.');
    expect(lastChange().text).toEqual({ who: "Batman", what: "API", did: "arranged it as one row" });
    expect(elementOf("robin").y).toBe(elementOf("ace").y);
    expect(elementOf("robin").x).not.toBe(elementOf("ace").x);
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect(stood()).toEqual(was);
    // The same group in a column.
    await call("chef", "arrange_group", { group: group.id, layout: "column" });
    expect(elementOf("robin").x).toBe(elementOf("ace").x);
    expect(lastChange()).toMatchObject({ agentId: "chef", text: { who: "Chef", what: "API", did: "arranged it as one column" } });
  });

  it("gives an agent and the one it opened their own layout back as a tree, and names it the tree", async () => {
    nodesStore.getState().update("ace", { spawnedBy: "robin" });
    await call("batman", "arrange_group", { group: "API", layout: "column" });
    expect(elementOf("ace").x).toBe(elementOf("robin").x);
    const result = await call("batman", "arrange_group", { group: "API", layout: "tree" });
    expect(textOf(result)).toBe('Group "API" arranged (tree). The user was told once and can put it back with Undo.');
    expect(elementOf("ace").x).toBeGreaterThan(elementOf("robin").x + elementOf("robin").width);
    expect(elementOf("ace").y).toBe(elementOf("robin").y);
  });

  it("follows the user's Arrange layout setting when it is given none, and names it", async () => {
    arrangeLayoutStore.setState({ layout: "row" });
    const result = await call("batman", "arrange_group", { group: "API" });
    expect(textOf(result)).toBe('Group "API" arranged (row). The user was told once and can put it back with Undo.');
    expect(elementOf("robin").y).toBe(elementOf("ace").y);
    expect(lastChange().text).toEqual({ who: "Batman", what: "API", did: "arranged it as one row" });
  });

  it("says it is arranged already, and tells nobody, when called again", async () => {
    await call("batman", "arrange_group", { group: "API", layout: "row" });
    expect(agentChanged).toHaveBeenCalledTimes(1);
    const arranged = scenes.w1;
    const writesBefore = writes;
    const again = await call("batman", "arrange_group", { group: "API", layout: "row" });
    expect(again.isError).toBeUndefined();
    expect(textOf(again)).toBe('Group "API" is arranged already: nothing moved.');
    expect(scenes.w1).toBe(arranged);
    expect(writes).toBe(writesBefore);
    expect(agentChanged).toHaveBeenCalledTimes(1);
  });

  it("refuses a layout it does not know, a layout or a group that is not text, and a group that is none", async () => {
    await refusedWith("batman", "arrange_group", { group: "API", layout: "zigzag" }, 'Unknown layout "zigzag": give one of grid, row, column, columns-2, columns-3, columns-4, tree.');
    await refusedWith("batman", "arrange_group", { group: "API", layout: 4 }, "layout is text: give it as a string");
    await refusedWith("batman", "arrange_group", {}, "Give the group (group)");
    await refusedWith("batman", "arrange_group", { group: 4 }, "group is text: give it as a string");
    await refusedWith("batman", "arrange_group", { group: "Nope" }, 'No group of your canvas is named or has the id "Nope"');
    await refusedWith("batman", "arrange_group", { group: "robin" }, '"robin" is not a group');
    await refusedWith("zed", "arrange_group", { group: group.id }, "No group of your canvas");
  });

  it("refuses a caller that is off its canvas, or whose canvas is not loaded", async () => {
    scenes.w1 = scenes.w1.map((e) => (e.id === "batman" ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e));
    await refusedWith("batman", "arrange_group", { group: "API" }, "no longer on the canvas");
    delete scenes.w1;
    expect(textOf(await call("robin", "arrange_group", { group: "API" }))).toContain("not loaded");
    expect(agentChanged).not.toHaveBeenCalled();
  });

  it("says in part what an Undo could not put back: a member moved again since stays where it is", async () => {
    const was = stood();
    await call("batman", "arrange_group", { group: "API" });
    const arranged = rectOf(elementOf("robin"));
    scenes.w1 = scenes.w1.map((e) => (e.id === "robin" ? ({ ...e, version: e.version + 1 } as ExcalidrawElement) : e));
    expect(await lastChange().undo!()).toEqual({ done: false, why: "1 element changed again since" });
    expect(rectOf(elementOf("robin"))).toEqual(arranged);
    expect(rectOf(elementOf("ace"))).toEqual(was.ace);
  });

  it("works the same on the canvas on screen: one undoable write through its API, and an Undo through it", async () => {
    showCanvas();
    const was = stood();
    const result = await call("batman", "arrange_group", { group: "API", layout: "row" });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe('Group "API" arranged (row). The user was told once and can put it back with Undo.');
    expect(fakeApi.updateScene).toHaveBeenCalledTimes(1);
    expect(fakeApi.updateScene.mock.calls[0][0]).toMatchObject({ captureUpdate: "immediately" });
    expect(elementOf("robin").y).toBe(elementOf("ace").y);
    expect(agentChanged).toHaveBeenCalledTimes(1);
    expect(lastChange()).toMatchObject({ agentId: "batman", workspaceId: "w1", nodeId: group.id, text: { who: "Batman", what: "API", did: "arranged it as one row" } });
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect(fakeApi.updateScene).toHaveBeenCalledTimes(2);
    expect(stood()).toEqual(was);
    // Called again once arranged: nothing to write.
    await call("batman", "arrange_group", { group: "API", layout: "row" });
    await call("batman", "arrange_group", { group: "API", layout: "row" });
    expect(fakeApi.updateScene).toHaveBeenCalledTimes(3);
    expect(agentChanged).toHaveBeenCalledTimes(2);
  });
});

describe("ungroup", () => {
  let api: ReturnType<typeof groupAround>;

  /** Group "API" of Robin and Ace, with an output of Robin's beside him; Batman loose, far from it. */
  beforeEach(async () => {
    await moreAgents();
    await nodesStore.getState().create("outR", outputOf("Notes", "robin"));
    api = groupAround("API", [at("terminal", "robin", 1200), at("terminal", "ace", 1952), at("output", "outR", 2700)]);
    scenes.w1 = [at("terminal", "batman", 0, 3000), ...api.elements];
  });

  it("is in the lists of an agent and of a Fleet, never of a Manager", async () => {
    expect(await names("batman")).toContain("ungroup");
    expect(await names("chef")).toContain("ungroup");
    expect(await names("boss")).not.toContain("ungroup");
    expect((await call("boss", "ungroup", { group: "API" })).isError).toBe(true);
    expect((await specOf("batman", "ungroup"))!.inputSchema).toMatchObject({ required: ["group"] });
    expect(agentChanged).not.toHaveBeenCalled();
  });

  it("takes the group apart, whoever made it: the frame goes, its members stay where they stand, open; told once, and its Undo puts it back", async () => {
    const stood = { robin: rectOf(elementOf("robin")), outR: rectOf(elementOf("outR")) };
    const result = await call("batman", "ungroup", { group: "API" });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe('Group "API" ungrouped: its frame is gone, and what it held stays where it stands, open, in no group. The user was told once and can put it back with Undo.');
    expect(writes).toBe(1);
    expect(elementOf(api.frame.id).isDeleted).toBe(true);
    for (const id of ["robin", "ace", "outR"]) expect(elementOf(id)).toMatchObject({ frameId: null, isDeleted: false });
    expect(rectOf(elementOf("robin"))).toEqual(stood.robin);
    expect(rectOf(elementOf("outR"))).toEqual(stood.outR);
    expect(stopTerminal).not.toHaveBeenCalled();
    expect(agentChanged).toHaveBeenCalledTimes(1);
    expect(lastChange()).toMatchObject({ agentId: "batman", workspaceId: "w1", nodeId: api.frame.id, text: { who: "Batman", what: "API", did: "ungrouped it" } });
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect(elementOf(api.frame.id).isDeleted).toBe(false);
    for (const id of ["robin", "ace", "outR"]) expect(elementOf(id).frameId).toBe(api.frame.id);
  });

  it("unlocks a folded group's agents as it frees them", async () => {
    scenes.w1 = scenes.w1.map((e) =>
      e.id === api.frame.id ? ({ ...e, customData: withGroupFolded(e.customData, true) } as ExcalidrawElement) : e.frameId === api.frame.id && e.id !== "outR" ? ({ ...e, locked: true } as ExcalidrawElement) : e,
    );
    expect((await call("batman", "ungroup", { group: api.frame.id })).isError).toBeUndefined();
    expect(elementOf("robin")).toMatchObject({ frameId: null, locked: false });
    expect(elementOf("ace")).toMatchObject({ frameId: null, locked: false });
  });

  it("takes a group of groups apart alone: its groups stay, each whole", async () => {
    const web = groupAround("Web", [at("terminal", "rex", 6000, 1500)], "marvel");
    const nest = withNewNest([...scenes.w1, ...web.elements], [api.frame.id, web.frame.id], "olympus");
    scenes.w1 = nest.elements;
    const result = await call("batman", "ungroup", { group: nest.frame.id });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toContain("its groups stay, each whole");
    expect(elementOf(nest.frame.id).isDeleted).toBe(true);
    expect(elementOf(api.frame.id).isDeleted).toBe(false);
    expect(elementOf(web.frame.id).isDeleted).toBe(false);
    expect(dummyplaneOf(elementOf(api.frame.id)).nest).toBeUndefined();
    expect(elementOf("robin").frameId).toBe(api.frame.id);
    expect(elementOf("rex").frameId).toBe(web.frame.id);
  });

  it("refuses a mission's group, which closes with its mission, and writes nothing", async () => {
    await nodesStore.getState().create("mf", { workspaceId: "w1", kind: "fleet", payload: { name: "Mission fleet", mission: { state: "en_cours", maxAgents: 2, members: [], frameId: api.frame.id } } } as never);
    await refusedWith("batman", "ungroup", { group: "API" }, '"API" is a mission\'s group: it closes with its mission, and its Manager runs it. Nothing was changed.');
  });

  it("refuses no group, a group that is not there or another workspace's, and a caller off its canvas", async () => {
    await refusedWith("batman", "ungroup", {}, "Give the group (group)");
    await refusedWith("batman", "ungroup", { group: 3 }, "group is text");
    await refusedWith("batman", "ungroup", { group: "Nope" }, 'No group of your canvas is named or has the id "Nope"');
    await refusedWith("zed", "ungroup", { group: api.frame.id }, "No group of your canvas");
    await refusedWith("batman", "ungroup", { group: "robin" }, '"robin" is not a group');
    scenes.w1 = scenes.w1.map((e) => (e.id === "batman" ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e));
    await refusedWith("batman", "ungroup", { group: "API" }, "no longer on the canvas");
  });

  it("works the same on the canvas on screen: one write through its API, and an Undo through it", async () => {
    showCanvas();
    expect((await call("batman", "ungroup", { group: "API" })).isError).toBeUndefined();
    expect(fakeApi.updateScene).toHaveBeenCalledTimes(1);
    expect(elementOf(api.frame.id).isDeleted).toBe(true);
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect(fakeApi.updateScene).toHaveBeenCalledTimes(2);
    expect(elementOf("robin").frameId).toBe(api.frame.id);
  });
});

describe("delete_group", () => {
  let team: ReturnType<typeof groupAround>;
  const done = { status: "done" as const, summary: "ok" };
  const stopped = () => vi.mocked(stopTerminal).mock.calls.map(([id]) => id);
  /** An agent of w1, running: a sub-agent of `parent` (none: the user's own), idle on its report when `reported`, else at work. */
  const agent = async (id: string, name: string, parent: string | null, reported = true) => {
    await nodesStore.getState().create(id, terminalRecord("w1", name, { ...(parent ? { spawnedBy: parent } : {}), ...(reported ? { lastReport: done } : {}) }));
    terminalStatusStore.getState().set(id, { state: "running" });
    agentActivityStore.getState().apply({ nodeId: id, activity: reported ? "idle" : "working", since: 0 });
  };
  /** The wire bound to `a` and `b`. */
  const wireOf = (a: string, b: string) =>
    scenes.w1.find((e) => {
      const ends = [(e as { startBinding?: { elementId: string } }).startBinding?.elementId, (e as { endBinding?: { elementId: string } }).endBinding?.elementId];
      return e.type === "arrow" && ends.includes(a) && ends.includes(b);
    })!;
  const lists = (id: string, wireId: string) => (elementOf(id).boundElements ?? []).some((b) => b.id === wireId);

  /** Group "Team" of Batman's reported sub-agents Kid and Ace, with an output of Kid's wired to Kid (as show_output wires it); Batman loose, wired to Kid. */
  beforeEach(async () => {
    vi.mocked(stopTerminal).mockReset();
    vi.mocked(stopTerminal).mockImplementation((id: string) => terminalStatusStore.getState().set(id, { state: "stopped" }));
    terminalStatusStore.getState().set("batman", { state: "running" });
    await agent("kid", "Kid", "batman");
    await agent("ace", "Ace", "batman");
    await nodesStore.getState().create("outK", outputOf("Notes", "kid"));
    team = groupAround("Team", [at("terminal", "kid", 1200), at("terminal", "ace", 1952), at("output", "outK", 2700)]);
    scenes.w1 = withWire(withWire([at("terminal", "batman", 0, 3000), ...team.elements], "batman", "kid", undefined, true), "kid", "outK") as ExcalidrawElement[];
  });

  it("is in the lists of an agent and of a Fleet, never of a Manager", async () => {
    expect(await names("batman")).toContain("delete_group");
    expect(await names("chef")).toContain("delete_group");
    expect(await names("boss")).not.toContain("delete_group");
    expect((await call("boss", "delete_group", { group: "Team" })).isError).toBe(true);
    expect((await specOf("batman", "delete_group"))!.inputSchema).toMatchObject({ required: ["group"] });
    expect(stopped()).toEqual([]);
  });

  it("closes a group of the caller's finished sub-agents: they stop, its output is freed, not deleted; told once, and its Undo brings it back, its agents stopped", async () => {
    const wire = wireOf("batman", "kid");
    const shown = wireOf("kid", "outK");
    const stood = rectOf(elementOf("outK"));
    const result = await call("batman", "delete_group", { group: "Team" });
    expect(result.isError, textOf(result)).toBeUndefined();
    expect(textOf(result)).toBe(
      'Group "Team" deleted, closing Kid, Ace. These stay on the canvas, in no group: output "Notes". The user was told once and can bring it back with Undo, its agents stopped: a process cannot come back, so the user resumes them.',
    );
    expect(stopped()).toEqual(["kid", "ace"]);
    expect(elementOf(team.frame.id).isDeleted).toBe(true);
    expect(elementOf("kid").isDeleted).toBe(true);
    expect(elementOf("ace").isDeleted).toBe(true);
    expect(elementOf(wire.id).isDeleted).toBe(true);
    expect(elementOf(shown.id).isDeleted).toBe(true);
    expect(elementOf("outK")).toMatchObject({ isDeleted: false, frameId: null, ...stood });
    // The wires that went are off the lists of what stays, as Excalidraw's own delete takes them off: the wire upkeep has
    // nothing to strip, so nothing it would change since makes the Undo leave the output out.
    expect(lists("outK", shown.id)).toBe(false);
    expect(lists("batman", wire.id)).toBe(false);
    expect(staleWireBindings(scenes.w1)).toEqual([]);
    expect(elementOf("batman").isDeleted).toBe(false);
    expect(nodesStore.getState().isClosed("kid")).toBe(true);
    expect(agentChanged).toHaveBeenCalledTimes(1);
    expect(lastChange()).toMatchObject({ agentId: "batman", workspaceId: "w1", nodeId: team.frame.id, text: { who: "Batman", what: "Team", did: "deleted the group, closed 2 agents" } });

    expect(await lastChange().undo!()).toEqual({ done: true });
    expect(elementOf(team.frame.id).isDeleted).toBe(false);
    for (const id of ["kid", "ace", "outK"]) expect(elementOf(id)).toMatchObject({ isDeleted: false, frameId: team.frame.id });
    for (const id of [wire.id, shown.id]) expect(elementOf(id).isDeleted).toBe(false);
    expect([lists("outK", shown.id), lists("batman", wire.id), lists("kid", wire.id), lists("kid", shown.id)]).toEqual([true, true, true, true]);
    expect(nodesStore.getState().isClosed("kid")).toBe(false);
    expect(nodesStore.getState().isClosed("ace")).toBe(false);
    // Back stopped: the Undo starts nothing.
    expect(terminalStatusStore.getState().statuses.kid?.state).toBe("stopped");
  });

  it("closes a group with a sub-agent that stopped before reporting, and one of a sub-agent's own", async () => {
    await agent("rex", "Rex", "kid", false);
    terminalStatusStore.getState().set("rex", { state: "stopped" });
    scenes.w1 = [...scenes.w1.filter((e) => e.id !== team.frame.id), { ...at("terminal", "rex", 1200, 1500), frameId: team.frame.id } as ExcalidrawElement, { ...team.frame, height: team.frame.height + 1500 } as ExcalidrawElement];
    const result = await call("batman", "delete_group", { group: "Team" });
    expect(result.isError, textOf(result)).toBeUndefined();
    expect(elementOf("rex").isDeleted).toBe(true);
    expect(lastChange().text).toEqual({ who: "Batman", what: "Team", did: "deleted the group, closed 3 agents" });
  });

  it("refuses a group holding the caller, the user's agent, one at work and a Fleet, naming each and suggesting ungroup: nothing stopped or written", async () => {
    await agent("busy", "Busy", "batman", false);
    await agent("robin", "Robin", null);
    const members = [at("terminal", "kid", 1200), at("terminal", "batman", 1952), at("terminal", "robin", 2704), at("terminal", "busy", 3456), at("fleet", "chef", 4208), at("output", "outK", 4960)];
    const mixed = groupAround("Mixed", members);
    scenes.w1 = [...mixed.elements];
    const result = await call("batman", "delete_group", { group: "Mixed" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      [
        'Group "Mixed" was not deleted: deleting it closes every agent in it, and these would not be closed:',
        "- Chef (chef): a Fleet: an agent never closes one",
        "- Batman (batman): that is you: you never close yourself",
        "- Robin (robin): not a sub-agent of yours (the user's agent, or another agent's): close_agent closes only the agents you opened with spawn_agent, and theirs",
        "- Busy (busy): it stays open: at work",
        "Nothing was stopped or changed. To take the group away and leave its agents open, use ungroup.",
      ].join("\n"),
    );
    expect(stopped()).toEqual([]);
    expect(writes).toBe(0);
    expect(scenes.w1.every((e) => !e.isDeleted)).toBe(true);
    expect(agentChanged).not.toHaveBeenCalled();
  });

  it("refuses a group holding a sub-agent resting with no report, a mission's team agent and a Manager", async () => {
    await agent("idle", "Idle", "batman", false);
    agentActivityStore.getState().apply({ nodeId: "idle", activity: "idle", since: 0 });
    await agent("mate", "Mate", "batman");
    await nodesStore.getState().create("mf", { workspaceId: "w1", kind: "fleet", payload: { name: "Mission fleet", mission: { state: "en_cours", maxAgents: 2, members: [{ nodeId: "mate", name: "Mate" }], frameId: "elsewhere" } } } as never);
    nodesStore.getState().update("boss", { spawnedBy: "batman" });
    const odd = groupAround("Odd", [at("terminal", "idle", 1200), at("terminal", "mate", 1952), at("terminal", "boss", 2704)]);
    scenes.w1 = [at("terminal", "batman", 0, 3000), ...odd.elements];
    const result = await call("batman", "delete_group", { group: "Odd" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("- Idle (idle): it has not reported and has not stopped");
    expect(textOf(result)).toContain("- Mate (mate): a mission's team agent: its Manager closes it");
    expect(textOf(result)).toContain("- Manager (boss): a mission's Manager: its Fleet's mission closes it");
    expect(stopped()).toEqual([]);
    expect(writes).toBe(0);
  });

  it("refuses a mission's group, and a group of groups that holds one, before anything stops", async () => {
    await nodesStore.getState().create("mf", { workspaceId: "w1", kind: "fleet", payload: { name: "Mission fleet", mission: { state: "en_cours", maxAgents: 2, members: [], frameId: team.frame.id } } } as never);
    await refusedWith("batman", "delete_group", { group: "Team" }, '"Team" is a mission\'s group: it closes with its mission, and its Manager runs it. Nothing was changed.');
    await agent("rex", "Rex", "batman");
    const web = groupAround("Web", [at("terminal", "rex", 6000, 1500)], "marvel");
    const nest = withNewNest([...scenes.w1, ...web.elements], [team.frame.id, web.frame.id], "olympus");
    scenes.w1 = nest.elements;
    await refusedWith("batman", "delete_group", { group: nest.frame.id }, "is a mission's group");
    expect(stopped()).toEqual([]);
  });

  it("closes each group of a group of groups, and the group of groups with them", async () => {
    await agent("rex", "Rex", "batman");
    const web = groupAround("Web", [at("terminal", "rex", 6000, 1500)], "marvel");
    const nest = withNewNest([...scenes.w1, ...web.elements], [team.frame.id, web.frame.id], "olympus");
    scenes.w1 = nest.elements;
    const result = await call("batman", "delete_group", { group: nest.frame.id });
    expect(result.isError, textOf(result)).toBeUndefined();
    expect(stopped().sort()).toEqual(["ace", "kid", "rex"]);
    for (const id of [nest.frame.id, team.frame.id, web.frame.id, "kid", "ace", "rex"]) expect(elementOf(id).isDeleted).toBe(true);
    expect(elementOf("outK")).toMatchObject({ isDeleted: false, frameId: null });
    expect(await lastChange().undo!()).toEqual({ done: true });
    for (const id of [nest.frame.id, team.frame.id, web.frame.id, "kid", "ace", "rex"]) expect(elementOf(id).isDeleted).toBe(false);
    expect(elementOf("rex").frameId).toBe(web.frame.id);
  });

  it("closes nothing when an agent joins the group while its agents stop: it was not checked", async () => {
    await agent("robin", "Robin", null);
    vi.mocked(stopTerminal).mockImplementation((id: string) => {
      terminalStatusStore.getState().set(id, { state: "stopped" });
      // The user drags Robin into the group meanwhile.
      if (!scenes.w1.some((e) => e.id === "robin")) scenes.w1 = [...scenes.w1, { ...at("terminal", "robin", 1200, 1500), frameId: team.frame.id } as ExcalidrawElement];
    });
    const result = await call("batman", "delete_group", { group: "Team" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('Group "Team" changed while its agents stopped: nothing was closed. Look at it again (read_node), then call delete_group again.');
    expect(writes).toBe(0);
    expect(elementOf(team.frame.id).isDeleted).toBe(false);
    expect(elementOf("robin").isDeleted).toBe(false);
    expect(agentChanged).not.toHaveBeenCalled();
  });

  it("closes nothing when an agent does not stop in time, and says which", async () => {
    vi.mocked(stopTerminal).mockImplementation((id: string) => {
      if (id === "kid") terminalStatusStore.getState().set(id, { state: "stopped" });
    });
    vi.useFakeTimers();
    try {
      const pending = call("batman", "delete_group", { group: "Team" });
      await vi.advanceTimersByTimeAsync(6000);
      const result = await pending;
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe('Ace did not stop in time: group "Team" was not deleted, and nothing was closed. They are stopping; call delete_group again in a moment.');
    } finally {
      vi.useRealTimers();
    }
    expect(writes).toBe(0);
    expect(agentChanged).not.toHaveBeenCalled();
  });

  it("deletes a group of items alone, closing nobody", async () => {
    await nodesStore.getState().create("outB", outputOf("Plan", "batman"));
    const items = groupAround("Docs", [at("output", "outB", 6000), at("file", "f1", 6800)]);
    scenes.w1 = [...scenes.w1, ...items.elements];
    const result = await call("batman", "delete_group", { group: "Docs" });
    expect(textOf(result)).toBe('Group "Docs" deleted. These stay on the canvas, in no group: output "Plan", file node "plan.md". The user was told once and can bring it back with Undo.');
    expect(stopped()).toEqual([]);
    expect(lastChange().text).toEqual({ who: "Batman", what: "Docs", did: "deleted the group" });
    expect(elementOf("outB")).toMatchObject({ isDeleted: false, frameId: null });
  });

  it("refuses no group, a group that is not there, and a caller off its canvas, stopping nothing", async () => {
    await refusedWith("batman", "delete_group", {}, "Give the group (group)");
    await refusedWith("batman", "delete_group", { group: "Nope" }, 'No group of your canvas is named or has the id "Nope"');
    await refusedWith("zed", "delete_group", { group: team.frame.id }, "No group of your canvas");
    scenes.w1 = scenes.w1.map((e) => (e.id === "batman" ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e));
    await refusedWith("batman", "delete_group", { group: "Team" }, "no longer on the canvas");
    expect(stopped()).toEqual([]);
  });

  it("lists a wire it brings back on an end that changed since, which its Undo leaves as it is", async () => {
    const wire = wireOf("batman", "kid");
    await call("batman", "delete_group", { group: "Team" });
    scenes.w1 = scenes.w1.map((e) => (e.id === "batman" ? ({ ...e, x: e.x + 500, version: e.version + 1 } as ExcalidrawElement) : e));
    expect(await lastChange().undo!()).toEqual({ done: false, why: "1 element changed again since" });
    expect(elementOf("kid").isDeleted).toBe(false);
    expect(elementOf(wire.id).isDeleted).toBe(false);
    expect(lists("batman", wire.id)).toBe(true);
  });

  it("says in part what its Undo could not put back: an output moved since stays where it is", async () => {
    await call("batman", "delete_group", { group: "Team" });
    scenes.w1 = scenes.w1.map((e) => (e.id === "outK" ? ({ ...e, x: e.x + 500, version: e.version + 1 } as ExcalidrawElement) : e));
    expect(await lastChange().undo!()).toEqual({ done: false, why: "1 element changed again since" });
    expect(elementOf("outK").frameId).toBeNull();
    expect(elementOf("kid")).toMatchObject({ isDeleted: false, frameId: team.frame.id });
  });

  it("takes the notes of its agents with them, written or empty, and its Undo brings them back with their rows saved", async () => {
    const savedRows: unknown[] = [];
    mockIPC((cmd, args) => {
      if (cmd === "save_node") savedRows.push((args as { id: unknown }).id);
      return undefined;
    });
    await nodesStore.getState().create("kidNote", { workspaceId: "w1", kind: "note", payload: { text: "check the guard" } });
    await nodesStore.getState().create("aceNote", { workspaceId: "w1", kind: "note", payload: { text: "" } });
    const noteBeside = (id: string, host: string) => node("note", id, 0, { customData: { kind: "note", ...withNoteLink(undefined, { of: host, x: "right", dx: 16, y: "top", dy: 0 }) } });
    scenes.w1 = [...scenes.w1, noteBeside("kidNote", "kid"), noteBeside("aceNote", "ace"), noteBeside("batNote", "batman")];
    const result = await call("batman", "delete_group", { group: "Team" });
    expect(result.isError, textOf(result)).toBeUndefined();
    expect([elementOf("kidNote").isDeleted, elementOf("aceNote").isDeleted]).toEqual([true, true]);
    expect(elementOf("kidNote").customData?.leftWithHost).toBe(true);
    // Batman stays, and so does its note.
    expect(elementOf("batNote").isDeleted).toBe(false);
    savedRows.length = 0;
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect([elementOf("kid").isDeleted, elementOf("kidNote").isDeleted, elementOf("aceNote").isDeleted]).toEqual([false, false, false]);
    expect(elementOf("kidNote").customData?.leftWithHost).toBeUndefined();
    await vi.waitFor(() => expect(savedRows).toEqual(expect.arrayContaining(["kid", "ace", "kidNote", "aceNote"])));
  });

  it("works the same on the canvas on screen: one write through its API, and an Undo through it", async () => {
    showCanvas();
    const result = await call("batman", "delete_group", { group: "Team" });
    expect(result.isError, textOf(result)).toBeUndefined();
    expect(fakeApi.updateScene).toHaveBeenCalledTimes(1);
    expect(elementOf("kid").isDeleted).toBe(true);
    expect(elementOf("outK").frameId).toBeNull();
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect(fakeApi.updateScene).toHaveBeenCalledTimes(2);
    expect(elementOf("kid")).toMatchObject({ isDeleted: false, frameId: team.frame.id });
  });
});

describe("a chat's browser node", () => {
  beforeEach(async () => {
    browsing.on = false;
    await nodesStore.getState().create("web", { workspaceId: "w1", kind: "browser", payload: { chatId: "batman", title: "Private page" } });
    scenes.w1 = [...scenes.w1, node("browser", "web", 4800)];
  });

  it("is named by list_nodes and read_node, never with the page it shows", async () => {
    const listed = await call("batman", "list_nodes", { kind: "browser" });
    expect(linesOf(listed)).toEqual([{ id: "web", kind: "browser", of: "Batman", link: "dummyplane://browser/web" }]);
    const read = textOf(await call("batman", "read_node", { link: "dummyplane://browser/web" }));
    expect(read).toContain("The browser of Batman");
    expect(textOf(listed) + read).not.toContain("Private page");
  });

  it("is not closed while the browser is off in its project", async () => {
    const result = await call("batman", "delete_node", { node: "web" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("only the user closes it");
    expect(scenes.w1.find((e) => e.id === "web")!.isDeleted).toBe(false);
  });

  it("is taken off where the browser is on, its chat left as it is, with an Undo", async () => {
    browsing.on = true;
    expect((await call("batman", "delete_node", { node: "web" })).isError).toBeUndefined();
    expect(scenes.w1.find((e) => e.id === "web")!.isDeleted).toBe(true);
    expect(scenes.w1.find((e) => e.id === "batman")!.isDeleted).toBe(false);
    expect(agentChanged).toHaveBeenCalledOnce();
  });
});
