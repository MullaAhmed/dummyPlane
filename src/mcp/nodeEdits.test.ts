// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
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

/**
 * The scene of each workspace, as `sceneAccess` reads it: one per workspace, so that what another tab or project holds
 * is told from what the caller's own holds (one scene for every workspace would prove nothing about reach).
 */
let scenes: Record<string, ExcalidrawElement[]> = {};
vi.mock("@/agents/sceneAccess", () => ({
  sceneAccess: vi.fn((workspaceId: string) => (scenes[workspaceId] ? { shown: false, elements: () => scenes[workspaceId], write: vi.fn() } : null)),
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
