// @vitest-environment happy-dom
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawArrowElement, ExcalidrawElement, ExcalidrawTextElement } from "@excalidraw/excalidraw/element/types";
import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import { parseMermaidToExcalidraw } from "@excalidraw/mermaid-to-excalidraw";
import { mockIPC } from "@tauri-apps/api/mocks";
import { agentChanged, type AgentChange } from "@/agents/agentChanges";
import { isKeptOut, withKeptOut } from "@/agents/attachments";
import { frameAround, NODE_GAP, overlap } from "@/agents/groupLayout";
import { canvasStore } from "@/canvas/canvasStore";
import { drawingIdOf, drawingMarkOf, drawingMembers, boxOfElements } from "@/canvas/drawings";
import { duplicateSelection } from "@/canvas/drawnSelection";
import { createGroupFrame } from "@/canvas/groups";
import { createNodeElement, type NodeKind } from "@/canvas/nodeElement";
import { cachedElements, forgetScene, rememberScene } from "@/canvas/sceneCache";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { MAX_ANSWER_CHARS } from "./compact";
import { ARROW_GAP, INK, TITLE_GAP } from "./drawElements";
import { RECENT_SELECTION_MS } from "./drawTools";
import { answer } from "./router";

/**
 * Excalidraw's converter cannot run here (it needs a canvas): this one does what the draw tool relies on, as
 * Excalidraw 0.18.1's `convertToExcalidrawElements` does it: new ids (references to the old ones followed), a label
 * as a text of its own bound to its shape, an arrow bound to the shapes its start and end name (its focus and gap
 * left as they fall: the tool sets them), a frame's children in it, customData kept.
 */
const fake = vi.hoisted(() => {
  let next = 0;
  type Skeleton = Record<string, unknown> & { type: string; id?: string };
  const convert = (skeletons: Skeleton[]) => {
    const ids = new Map<string, string>();
    const out: Record<string, unknown>[] = [];
    const base = (s: Skeleton, id: string) => ({
      strokeColor: "#1e1e1e",
      backgroundColor: "transparent",
      fillStyle: "solid",
      strokeWidth: 2,
      strokeStyle: "solid",
      roughness: 1,
      opacity: 100,
      angle: 0,
      groupIds: [],
      frameId: null,
      index: "a0",
      roundness: null,
      seed: 1,
      version: 1,
      versionNonce: 0,
      isDeleted: false,
      boundElements: null,
      updated: 1,
      link: null,
      locked: false,
      ...Object.fromEntries(Object.entries(s).filter(([key]) => !["label", "start", "end", "children"].includes(key))),
      id,
    });
    const text = (fields: Record<string, unknown>) => {
      const value = String(fields.text);
      const fontSize = (fields.fontSize as number) ?? 20;
      return { fontSize, fontFamily: 5, text: value, originalText: value, textAlign: "left", verticalAlign: "top", containerId: null, autoResize: true, lineHeight: 1.25, width: value.length * fontSize * 0.5, height: fontSize * 1.25, ...fields };
    };
    for (const s of skeletons) {
      const id = `x${++next}`;
      if (s.id) ids.set(s.id, id);
      const element: Record<string, unknown> = s.type === "text" ? { ...base(s, id), ...text(s), id } : base(s, id);
      if (s.type === "arrow" || s.type === "line") element.points = s.points ?? [[0, 0], [100, 0]];
      if (s.type === "frame") element.name = s.name ?? null;
      out.push(element);
    }
    for (const [i, s] of skeletons.entries()) {
      const element = out[i];
      const label = s.label as Record<string, unknown> | undefined;
      if (label?.text) {
        const bound = { ...base({ type: "text" }, `x${++next}`), ...text({ ...label, containerId: element.id }), strokeColor: label.strokeColor ?? element.strokeColor };
        Object.assign(bound, { x: (element.x as number) + 1, y: (element.y as number) + 1 });
        element.boundElements = [...((element.boundElements as unknown[]) ?? []), { type: "text", id: bound.id }];
        out.push(bound);
      }
      if (s.type === "arrow") {
        for (const which of ["start", "end"] as const) {
          const end = s[which] as { id?: string } | undefined;
          const target = end?.id ? out.find((e) => e.id === ids.get(end.id!)) : undefined;
          element[`${which}Binding`] = target ? { elementId: target.id, focus: 0.3, gap: 1 } : null;
          if (target) target.boundElements = [...((target.boundElements as unknown[]) ?? []), { type: "arrow", id: element.id }];
        }
      }
      if (s.type === "frame") for (const child of (s.children as string[]) ?? []) Object.assign(out.find((e) => e.id === ids.get(child)) ?? {}, { frameId: element.id });
    }
    return out;
  };
  return { convert };
});

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" },
  newElementWith: (e: { version: number }, patch: object) => ({ ...e, ...patch, version: e.version + 1 }),
  convertToExcalidrawElements: vi.fn((skeletons: never[]) => fake.convert(skeletons)),
}));
// Mermaid needs a real DOM to measure: what it would answer is given by each test.
vi.mock("@excalidraw/mermaid-to-excalidraw", () => ({ parseMermaidToExcalidraw: vi.fn() }));
vi.mock("@/nodes/terminal/registry", () => ({ terminalText: vi.fn(() => "") }));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
vi.mock("@/agents/agentChanges", () => ({ agentChanged: vi.fn() }));

type Result = { content: { text: string }[]; isError?: boolean };
const call = (nodeId: string, name: string, args: Record<string, unknown> = {}) =>
  answer({ callId: 1, nodeId, method: "tools/call", params: { name, arguments: args } }) as Promise<Result>;
const textOf = (result: Result) => result.content[0].text;
const names = async (nodeId: string) => ((await answer({ callId: 1, nodeId, method: "tools/list", params: {} })) as { tools: { name: string }[] }).tools.map((t) => t.name);

const node = (kind: NodeKind, id: string, x: number, y = 0) => ({ ...createNodeElement(kind, { x, y }), id }) as unknown as ExcalidrawElement;
const nodes = [node("terminal", "batman", 0), node("terminal", "robin", 0, 3000), node("fleet", "chef", 0, 6000)];
let scene: readonly ExcalidrawElement[] = nodes;
const sceneApi = {
  getSceneElements: () => scene.filter((e) => !e.isDeleted),
  getSceneElementsIncludingDeleted: () => scene,
  updateScene: ({ elements }: { elements: readonly ExcalidrawElement[] }) => void (scene = elements),
};
const live = () => scene.filter((e) => !e.isDeleted);
/** What the user was told by the last change, with its Undo. */
const told = () => vi.mocked(agentChanged).mock.calls[vi.mocked(agentChanged).mock.calls.length - 1][0] as AgentChange;
/** `elements` in one Excalidraw group, as a user's selection grouped with Ctrl+G. */
const inGroup = (elements: ExcalidrawElement[], group: string) => elements.map((e) => ({ ...e, groupIds: [group] }) as ExcalidrawElement);
const byId = (id: string) => scene.find((e) => e.id === id)!;
/** The drawing id an answer names. */
const drawingIn = (result: Result) => /drawing "([0-9a-f]+)"/.exec(textOf(result))?.[1] ?? "";

/** A user's box with its label, drawn by hand. */
const userBox = (id: string, x: number, y: number, label?: string): ExcalidrawElement[] => {
  const box = { id, type: "rectangle", x, y, width: 120, height: 60, angle: 0, strokeColor: INK, backgroundColor: "transparent", strokeStyle: "solid", groupIds: [], frameId: null, isDeleted: false, version: 1, boundElements: label ? [{ type: "text", id: `${id}-label` }] : null, customData: undefined };
  if (!label) return [box as unknown as ExcalidrawElement];
  const text = { id: `${id}-label`, type: "text", x: x + 10, y: y + 20, width: 100, height: 25, angle: 0, text: label, originalText: label, fontSize: 20, containerId: id, strokeColor: INK, backgroundColor: "transparent", strokeStyle: "solid", groupIds: [], frameId: null, isDeleted: false, version: 1, boundElements: null };
  return [box as unknown as ExcalidrawElement, text as unknown as ExcalidrawElement];
};

const PLAN = [
  { type: "rectangle", id: "ui", label: "UI" },
  { type: "rectangle", id: "api", label: "API server" },
  { type: "ellipse", id: "db", label: "Database", x: 0, y: 300 },
  { type: "arrow", start: "ui", end: "api", label: "calls" },
  { type: "arrow", from: "api", to: "db" },
];

beforeAll(async () => {
  mockIPC(() => undefined);
  workspacesStore.setState({ activeId: "w1" });
  canvasStore.setState({ api: sceneApi as never });
  const terminal = (id: string, name: string, extra: Record<string, unknown> = {}) =>
    nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { title: "", name, agent: "claude", cwd: "C:/code", shell: "default", command: "", ...extra } });
  await terminal("batman", "Batman");
  await terminal("robin", "Robin");
  await terminal("boss", "Boss", { role: "manager", fleet: "chef" });
  await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef" } });
});
beforeEach(() => {
  scene = nodes;
  canvasStore.setState({ api: sceneApi as never, drawnSelection: [], lastDrawnSelection: null });
  vi.mocked(convertToExcalidrawElements).mockClear();
  vi.mocked(parseMermaidToExcalidraw).mockReset();
  vi.mocked(agentChanged).mockClear();
});

describe("who draws", () => {
  it("lists the drawing tools to an agent and to a Fleet, never to a Manager", async () => {
    for (const id of ["batman", "chef"]) expect(await names(id)).toEqual(expect.arrayContaining(["draw", "read_drawings", "erase_drawing"]));
    const boss = await names("boss");
    for (const tool of ["draw", "read_drawings", "erase_drawing"]) expect(boss).not.toContain(tool);
    // Called all the same, it draws nothing.
    expect((await call("boss", "draw", { elements: PLAN })).isError).toBe(true);
    expect(scene).toBe(nodes);
  });

  it("lets a Fleet draw beside its own node", async () => {
    const result = await call("chef", "draw", { elements: [{ type: "rectangle", label: "Plan" }] });
    expect(result.isError).toBeFalsy();
    const members = drawingMembers(scene, drawingIn(result));
    const chef = byId("chef");
    expect(drawingMarkOf(members[0])?.drawnBy).toBe("chef");
    expect(boxOfElements(members).x).toBeGreaterThanOrEqual(chef.x + chef.width + NODE_GAP);
  });
});

describe("draw", () => {
  it("draws its elements beside the agent as one group, marked as its drawing, the title above", async () => {
    const result = await call("batman", "draw", { title: "Plan of the API", elements: PLAN });
    expect(result.isError).toBeFalsy();
    const id = drawingIn(result);
    expect(textOf(result)).toContain(`drawing "${id}"`);
    const members = drawingMembers(scene, id);
    // Five elements, four labels (three shapes' and the arrow's) and the title.
    expect(members).toHaveLength(10);
    // Batman stood in no group: one is made around him and his drawing (@/agents/agentWork).
    const group = byId("batman").frameId;
    expect(group).not.toBeNull();
    for (const member of members) {
      expect(member.groupIds[member.groupIds.length - 1]).toBe(id);
      expect(drawingMarkOf(member)).toMatchObject({ kind: "drawing", drawing: id, drawnBy: "batman", title: "Plan of the API" });
      expect(member.frameId).toBe(group);
      expect(member.index).toBeNull();
      expect((member.customData?.dummyplane as { key?: string }).key).toBeUndefined();
    }
    // Right of the terminal, NODE_GAP apart, its top level with the terminal's: nothing stands there.
    const batman = byId("batman");
    const box = boxOfElements(members);
    expect(box).toMatchObject({ x: batman.x + batman.width + NODE_GAP, y: batman.y });
    const title = members.find((m) => drawingMarkOf(m)?.role === "title") as ExcalidrawTextElement;
    expect(title).toMatchObject({ text: "Plan of the API", x: box.x, y: box.y });
    const rest = boxOfElements(members.filter((m) => m !== title));
    expect(rest.y).toBe(title.y + title.height + TITLE_GAP);
    // The agent's ids come back with each element.
    expect(members.map((m) => drawingMarkOf(m)?.ref).filter(Boolean)).toEqual(["ui", "api", "db"]);
  });

  it("binds its arrows to the shapes they join, through their middles, from edge to edge, the label on the arrow", async () => {
    const id = drawingIn(await call("batman", "draw", { elements: PLAN }));
    const members = drawingMembers(scene, id);
    const ref = (r: string) => members.find((m) => drawingMarkOf(m)?.ref === r)!;
    const arrows = members.filter((m) => m.type === "arrow") as ExcalidrawArrowElement[];
    const [calls, toDb] = arrows;
    expect(calls.startBinding).toEqual({ elementId: ref("ui").id, focus: 0, gap: ARROW_GAP });
    expect(calls.endBinding).toEqual({ elementId: ref("api").id, focus: 0, gap: ARROW_GAP });
    expect(toDb.endBinding?.elementId).toBe(ref("db").id);
    // UI and API side by side, of one height: the arrow leaves UI's right edge and reaches API's left one, level.
    const ui = ref("ui");
    const api = ref("api");
    expect(calls.x).toBeCloseTo(ui.x + ui.width + ARROW_GAP);
    expect(calls.y).toBeCloseTo(ui.y + ui.height / 2);
    expect(calls.x + calls.points[1][0]).toBeCloseTo(api.x - ARROW_GAP);
    expect(calls.points[1][1]).toBeCloseTo(0);
    const label = members.find((m) => (m as ExcalidrawTextElement).containerId === calls.id)!;
    expect(label.x + label.width / 2).toBeCloseTo(calls.x + calls.points[1][0] / 2);
    // One width for the boxes, whatever their labels.
    expect(ui.width).toBe(api.width);
  });

  it("refuses what it cannot draw, saying what to fix, and draws nothing", async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{}, "Nothing to draw"],
      [{ elements: [{ type: "rectangle" }], mermaid: "flowchart LR\nA-->B" }, "not both"],
      [{ elements: [{ type: "star" }] }, 'unknown type "star"'],
      [{ elements: [{ type: "rectangle", strokeColor: "red" }] }, 'unknown key "strokeColor"'],
      [{ elements: [{ type: "rectangle", id: "a" }, { type: "arrow", start: "a", end: "b" }] }, 'its end "b" is the id of no element'],
      [{ elements: [{ type: "rectangle", color: "pink" }] }, 'color "pink" is no pen color'],
      [{ elements: "not a list" }, "elements must be a list"],
    ];
    for (const [args, expected] of cases) {
      const result = await call("batman", "draw", args);
      expect(result.isError, JSON.stringify(args)).toBe(true);
      expect(textOf(result)).toContain(expected);
    }
    expect(scene).toBe(nodes);
  });

  it("takes elements sent as JSON text, as some clients send a list", async () => {
    const result = await call("batman", "draw", { elements: JSON.stringify([{ type: "text", text: "Hello" }]) });
    expect(result.isError).toBeFalsy();
    expect(drawingMembers(scene, drawingIn(result))).toHaveLength(1);
  });

  it("puts a new drawing clear of the ones already there, and of the user's sketches", async () => {
    scene = [...nodes, ...userBox("mine", 720 + NODE_GAP, 0, "Mine")];
    // Each read once its call is done: an argument read before the await would be the scene before it.
    const firstId = drawingIn(await call("batman", "draw", { elements: PLAN }));
    const first = drawingMembers(scene, firstId);
    const secondId = drawingIn(await call("batman", "draw", { elements: PLAN }));
    const second = drawingMembers(scene, secondId);
    expect([first.length > 0, second.length > 0]).toEqual([true, true]);
    const user = boxOfElements(userBox("mine", 720 + NODE_GAP, 0));
    expect(overlap(boxOfElements(first), boxOfElements(second))).toBe(0);
    for (const drawing of [first, second]) expect(overlap(boxOfElements(drawing), user)).toBe(0);
  });

  it("draws an agent in a group into it, right of the agent, the frame grown to hold it", async () => {
    const frame = createGroupFrame(frameAround([byId("batman")]), "Batman's team", { role: "general", pantheon: "norse" });
    scene = [frame as ExcalidrawElement, ...nodes.map((e) => (e.id === "batman" ? ({ ...e, frameId: frame.id } as ExcalidrawElement) : e))];
    // The scene read once the call is done (an argument read before the await would be the scene before it).
    const drawn = drawingIn(await call("batman", "draw", { elements: PLAN }));
    const members = drawingMembers(scene, drawn);
    expect(members.length).toBeGreaterThan(0);
    const box = boxOfElements(members);
    const batman = byId("batman");
    expect(box).toMatchObject({ x: batman.x + batman.width + NODE_GAP, y: batman.y });
    expect(members.every((m) => m.frameId === frame.id)).toBe(true);
    // The frame grew to hold it, with the grid's padding.
    const grown = byId(frame.id);
    expect(box.x + box.width).toBeLessThanOrEqual(grown.x + grown.width);
    expect(box.y + box.height).toBeLessThanOrEqual(grown.y + grown.height);
  });

  it("draws in the caller's stored scene when its workspace is not on screen", async () => {
    await nodesStore.getState().create("alfred", { workspaceId: "w2", kind: "terminal", payload: { title: "", name: "Alfred", agent: "claude", cwd: "C:/code", shell: "default", command: "" } });
    rememberScene("w2", [node("terminal", "alfred", 0)], {} as never, {}, []);
    try {
      const id = drawingIn(await call("alfred", "draw", { elements: PLAN }));
      expect(drawingMembers(cachedElements("w2")!, id).length).toBeGreaterThan(0);
      expect(scene).toBe(nodes);
    } finally {
      forgetScene("w2");
    }
  });

  it("redraws its own drawing where it stands, the user's copy of it left alone", async () => {
    const id = drawingIn(await call("batman", "draw", { title: "v1", elements: PLAN }));
    // The user moves it, then copies it.
    scene = scene.map((e) => (drawingIdOf(e) === id ? ({ ...e, x: e.x + 500, y: e.y + 200 } as ExcalidrawElement) : e));
    const before = boxOfElements(drawingMembers(scene, id));
    const copied = duplicateSelection(scene, Object.fromEntries(drawingMembers(scene, id).map((e) => [e.id, true as const])), { offset: 3000, newId: (() => { let n = 0; return () => `copy${++n}`; })() });
    scene = copied.elements;
    const result = await call("batman", "draw", { drawing: id, title: "v2", elements: [{ type: "rectangle", label: "Only one" }] });
    expect(textOf(result)).toContain("where it stands");
    const now = drawingMembers(scene, id);
    expect(now.every((m) => drawingMarkOf(m)?.title === "v2")).toBe(true);
    expect(boxOfElements(now)).toMatchObject({ x: before.x, y: before.y });
    // The old elements are deleted (one undo step brings them back); the copy keeps all of its own.
    expect(scene.filter((e) => e.isDeleted).length).toBe(10);
    expect(copied.copies.every((copyId) => !byId(copyId).isDeleted)).toBe(true);
  });

  it("binds an arrow to a text itself, never through the converter, which would move the text beside the arrow", async () => {
    const id = drawingIn(await call("batman", "draw", { elements: [{ type: "rectangle", id: "box", x: 0, y: 0 }, { type: "text", id: "note", text: "A note", x: 0, y: 400 }, { type: "arrow", start: "box", end: "note" }] }));
    const skeletons = vi.mocked(convertToExcalidrawElements).mock.calls[0][0] as unknown as Record<string, unknown>[];
    const arrowSkeleton = skeletons.find((s) => s.type === "arrow")!;
    expect(arrowSkeleton.start).toEqual({ id: "k0" });
    expect(arrowSkeleton).not.toHaveProperty("end");
    const members = drawingMembers(scene, id);
    const note = members.find((m) => drawingMarkOf(m)?.ref === "note")!;
    const box = members.find((m) => drawingMarkOf(m)?.ref === "box")!;
    const arrow = members.find((m) => m.type === "arrow") as ExcalidrawArrowElement;
    expect(arrow.endBinding).toEqual({ elementId: note.id, focus: 0, gap: ARROW_GAP });
    expect(note.boundElements).toEqual([{ id: arrow.id, type: "arrow" }]);
    // Where it was asked for, 400 under the box's top.
    expect(note.y - box.y).toBe(400);
  });

  it("keeps a drawing the user dragged into a group in that group when it is redrawn", async () => {
    const id = drawingIn(await call("batman", "draw", { elements: PLAN }));
    const group = createGroupFrame(frameAround(drawingMembers(scene, id)), "Plans", { role: "general", pantheon: "norse" });
    scene = [group as ExcalidrawElement, ...scene.map((e) => (drawingIdOf(e) === id ? ({ ...e, frameId: group.id } as ExcalidrawElement) : e))];
    await call("batman", "draw", { drawing: id, elements: [{ type: "rectangle", label: "Again" }] });
    expect(drawingMembers(scene, id).every((m) => m.frameId === group.id)).toBe(true);
  });

  it("keeps a drawing the user took out of its agent's group out when it is redrawn", async () => {
    const id = drawingIn(await call("batman", "draw", { elements: PLAN }));
    scene = scene.map((e) => (drawingIdOf(e) === id ? withKeptOut({ ...e, frameId: null } as ExcalidrawElement) : e));
    await call("batman", "draw", { drawing: id, elements: [{ type: "rectangle", label: "Again" }] });
    expect(drawingMembers(scene, id).length).toBeGreaterThan(0);
    expect(drawingMembers(scene, id).every((m) => m.frameId === null && isKeptOut(m))).toBe(true);
  });

  it("puts a board opened after a drawing under it, in the agent's group, the frame grown to hold both", async () => {
    const frame = createGroupFrame(frameAround([byId("batman")]), "Batman's team", { role: "general", pantheon: "norse" });
    scene = [frame as ExcalidrawElement, ...nodes.map((e) => (e.id === "batman" ? ({ ...e, frameId: frame.id } as ExcalidrawElement) : e))];
    const id = drawingIn(await call("batman", "draw", { title: "Plan", elements: PLAN }));
    expect((await call("batman", "open_board", { title: "Tasks" })).isError).toBeFalsy();
    const board = scene.find((e) => e.type === "embeddable" && !nodes.some((n) => n.id === e.id))!;
    const grown = byId(frame.id);
    // The board joined the group, whose frame grew to hold it.
    expect(board.frameId).toBe(frame.id);
    expect(grown.width * grown.height).toBeGreaterThan(frame.width * frame.height);
    // The drawing stands in the group too, the board under it in the column beside Batman, whole: its arrows still where its shapes are.
    const drawing = drawingMembers(scene, id);
    expect(drawing.every((m) => m.frameId === frame.id)).toBe(true);
    expect(overlap(boxOfElements(drawing), board)).toBe(0);
    expect(board.x).toBe(boxOfElements(drawing).x);
    expect(board.y).toBeGreaterThan(boxOfElements(drawing).y + boxOfElements(drawing).height);
    const arrow = drawing.find((m) => m.type === "arrow") as ExcalidrawArrowElement;
    const start = drawing.find((m) => m.id === arrow.startBinding?.elementId)!;
    expect(arrow.x).toBeCloseTo(start.x + start.width + ARROW_GAP);
  });

  it("leaves room for an output or a board opened beside the agent after its drawing", async () => {
    const drawn = drawingIn(await call("batman", "draw", { elements: PLAN }));
    const drawing = boxOfElements(drawingMembers(scene, drawn));
    expect(drawing.width).toBeGreaterThan(0);
    const opened = await call("batman", "open_board", { title: "Tasks" });
    const board = scene.find((e) => e.type === "embeddable" && !nodes.includes(e))!;
    expect(opened.isError).toBeFalsy();
    expect(overlap(board, drawing)).toBe(0);
  });

  it("redraws another agent's drawing where it stands, and it stays that agent's; never a sketch of the user's", async () => {
    const robins = drawingIn(await call("robin", "draw", { title: "Robin's plan", elements: PLAN }));
    const was = boxOfElements(drawingMembers(scene, robins));
    const theirs = await call("batman", "draw", { drawing: robins, title: "Better", elements: [{ type: "rectangle", label: "Again" }] });
    expect(theirs.isError).toBeFalsy();
    expect(textOf(theirs)).toContain(`Redrew "Better" (drawing "${robins}") where it stands`);
    expect(textOf(theirs)).toContain("It stays Robin's drawing");
    const members = drawingMembers(scene, robins);
    // Its mark still says Robin drew it, and it stands where it stood.
    expect(members.every((m) => drawingMarkOf(m)?.drawnBy === "robin")).toBe(true);
    expect(members.map((m) => drawingMarkOf(m)?.title)).toEqual(["Better", "Better", "Better"]);
    expect(boxOfElements(members)).toMatchObject({ x: was.x, y: was.y });
    // Robin reads it as its own still.
    expect(textOf(await call("robin", "read_drawings", { drawing: robins }))).toContain('"by":"you"');
    // The user is told once, with an Undo that brings Robin's drawing back as it was.
    expect(agentChanged).toHaveBeenCalledTimes(2);
    expect(told()).toMatchObject({ agentId: "batman", workspaceId: "w1", nodeId: "batman", text: { who: "Batman", what: "Better", did: "redrew Robin's drawing" } });
    expect(told().undo!()).toEqual({ done: true });
    const back = drawingMembers(scene, robins);
    expect(back).toHaveLength(10);
    expect(back.every((m) => drawingMarkOf(m)?.title === "Robin's plan")).toBe(true);
    expect(boxOfElements(back)).toMatchObject({ x: was.x, y: was.y });

    // A sketch of the user's is erased and drawn anew, never redrawn.
    scene = [...scene, ...userBox("sketch", 0, 9000)];
    const before = scene;
    const users = await call("batman", "draw", { drawing: "sketch", elements: PLAN });
    expect(users.isError).toBe(true);
    expect(textOf(users)).toContain("a sketch of the user's");
    expect(textOf(users)).toContain("Erase it with erase_drawing");
    expect(scene).toBe(before);
    expect(textOf(await call("batman", "draw", { drawing: "nope", elements: PLAN }))).toContain('No drawing "nope"');
    expect(agentChanged).toHaveBeenCalledTimes(2);
  });

  it("redraws under the drawing's own id when the call names one of its elements", async () => {
    const id = drawingIn(await call("batman", "draw", { elements: PLAN }));
    const element = drawingMembers(scene, id)[2];
    const again = await call("batman", "draw", { drawing: element.id, elements: [{ type: "rectangle", label: "Again" }] });
    expect(again.isError).toBeFalsy();
    expect(drawingIn(again)).toBe(id);
    expect(drawingMembers(scene, id)).toHaveLength(2);
    expect(scene.some((e) => !e.isDeleted && drawingIdOf(e) === element.id)).toBe(false);
  });

  it("tells the user of a new drawing once, with an Undo that takes it away unless the user edited it since", async () => {
    const id = drawingIn(await call("batman", "draw", { title: "Plan", elements: PLAN }));
    expect(agentChanged).toHaveBeenCalledTimes(1);
    expect(told()).toMatchObject({ agentId: "batman", workspaceId: "w1", nodeId: "batman", text: { who: "Batman", what: "Plan", did: "drew it" } });
    expect(told().undo!()).toEqual({ done: true });
    expect(drawingMembers(scene, id)).toEqual([]);

    const second = drawingIn(await call("batman", "draw", { elements: PLAN }));
    expect(told().text).toEqual({ who: "Batman", what: "Drawing", did: "drew it" });
    // The user dragged one shape meanwhile: it stays, and the Undo says so.
    const dragged = drawingMembers(scene, second)[0];
    scene = scene.map((e) => (e.id === dragged.id ? ({ ...e, x: e.x + 40, version: e.version + 1, versionNonce: 7 } as ExcalidrawElement) : e));
    expect(told().undo!()).toEqual({ done: false, why: "1 element changed again since" });
    expect(drawingMembers(scene, second).map((m) => m.id)).toEqual([dragged.id]);
  });
});

describe("draw with Mermaid", () => {
  it("turns the diagram into the drawing's elements: through Excalidraw's converter, group ids renamed, frames left out", async () => {
    vi.mocked(parseMermaidToExcalidraw).mockResolvedValue({
      elements: [
        { type: "rectangle", id: "A", x: 10, y: 10, width: 100, height: 50, groupIds: ["subgraph_group_S"], label: { text: "Start" } },
        { type: "rectangle", id: "B", x: 10, y: 200, width: 100, height: 50, groupIds: ["subgraph_group_S"], label: { text: "End" } },
        { type: "arrow", id: "e1", x: 60, y: 60, points: [[0, 0], [0, 140]], start: { id: "A" }, end: { id: "B" } },
        { type: "frame", id: "ns", name: "Billing", children: ["A"] },
      ] as never,
    });
    const result = await call("batman", "draw", { mermaid: "flowchart TD\nA[Start] --> B[End]" });
    expect(result.isError).toBeFalsy();
    // Laid out in the font the drawing shows its text in, or a label would not fit the shape Mermaid sized for it.
    expect(parseMermaidToExcalidraw).toHaveBeenCalledWith("flowchart TD\nA[Start] --> B[End]", expect.objectContaining({ fontFamily: "Excalifont", themeVariables: { fontFamily: "Excalifont" } }));
    expect(convertToExcalidrawElements).toHaveBeenCalledTimes(1);
    const id = drawingIn(result);
    const members = drawingMembers(scene, id);
    // Two shapes, their labels and the arrow: no frame of Mermaid's (the one frame is the group made around Batman and it).
    expect(members).toHaveLength(5);
    expect(scene.filter((e) => e.type === "frame").map((e) => e.id)).toEqual([byId("batman").frameId]);
    expect(textOf(result)).toContain('Left out: the frame of namespace "Billing"');
    // Mermaid's subgraph group, named alike in every diagram, is this drawing's own now, inside the drawing's group.
    const shape = members.find((m) => m.type === "rectangle")!;
    expect(shape.groupIds).toEqual([`${id}.1`, id]);
    // Excalidraw's black is drawn in ink, which reads in every theme.
    expect(members.every((m) => m.strokeColor === INK)).toBe(true);
    // Mermaid's arrow route is kept, bound as the converter bound it.
    const arrow = members.find((m) => m.type === "arrow") as ExcalidrawArrowElement;
    expect(arrow.points).toEqual([[0, 0], [0, 140]]);
    expect(arrow.startBinding?.elementId).toBe(shape.id);
  });

  it("refuses a diagram Mermaid cannot read, with its message, and one it could only draw as a picture", async () => {
    vi.mocked(parseMermaidToExcalidraw).mockRejectedValueOnce(new Error("Parse error on line 2: Expecting 'SEMI', got 'EOF'"));
    const broken = await call("batman", "draw", { mermaid: "flowchart TD\nA -->" });
    expect(broken.isError).toBe(true);
    expect(textOf(broken)).toContain("Parse error on line 2: Expecting 'SEMI', got 'EOF'");
    vi.mocked(parseMermaidToExcalidraw).mockResolvedValueOnce({ elements: [{ type: "image", x: 0, y: 0, fileId: "f" }] as never, files: { f: {} } as never });
    const pie = await call("batman", "draw", { mermaid: 'pie\n"a": 1' });
    expect(textOf(pie)).toContain("only into a picture");
    expect(scene).toBe(nodes);
    expect(convertToExcalidrawElements).not.toHaveBeenCalled();
  });
});

describe("erase_drawing", () => {
  it("erases its own drawing, its labels with it, and unbinds the user's arrow drawn to it", async () => {
    const id = drawingIn(await call("batman", "draw", { elements: PLAN }));
    const target = drawingMembers(scene, id).find((m) => m.type === "ellipse")!;
    const arrow = { id: "users-arrow", type: "arrow", x: 0, y: 0, width: 10, height: 10, points: [[0, 0], [10, 10]], startBinding: null, endBinding: { elementId: target.id, focus: 0, gap: 4 }, groupIds: [], isDeleted: false, version: 1, strokeColor: INK, backgroundColor: "transparent", angle: 0 };
    scene = [...scene, arrow as unknown as ExcalidrawElement];
    const result = await call("batman", "erase_drawing", { drawing: id });
    expect(textOf(result)).toContain(`Erased (drawing "${id}"): 9 elements`);
    expect(drawingMembers(scene, id)).toEqual([]);
    expect(byId("users-arrow")).toMatchObject({ isDeleted: false, endBinding: null });
  });

  it("tells the user once with an Undo that brings the drawing back", async () => {
    const id = drawingIn(await call("batman", "draw", { title: "Mine", elements: PLAN }));
    await call("batman", "erase_drawing", { drawing: id });
    expect(told()).toMatchObject({ agentId: "batman", workspaceId: "w1", nodeId: "batman", text: { who: "Batman", what: "Mine", did: "erased the drawing" } });
    expect(drawingMembers(scene, id)).toEqual([]);
    expect(told().undo!()).toEqual({ done: true });
    expect(drawingMembers(scene, id)).toHaveLength(10);
  });

  it("erases another agent's drawing too, which is told as Robin's, and Undo brings it back", async () => {
    const robins = drawingIn(await call("robin", "draw", { elements: PLAN }));
    const result = await call("batman", "erase_drawing", { drawing: robins });
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toContain(`Erased (drawing "${robins}"): 9 elements`);
    expect(textOf(result)).toContain("It was Robin's drawing");
    expect(drawingMembers(scene, robins)).toEqual([]);
    expect(told().text).toEqual({ who: "Batman", what: "Drawing", did: "erased Robin's drawing" });
    expect(told().undo!()).toEqual({ done: true });
    expect(drawingMembers(scene, robins)).toHaveLength(9);
    // A Fleet erases as an agent does.
    const fleets = drawingIn(await call("chef", "draw", { title: "Chef's", elements: PLAN }));
    expect((await call("robin", "erase_drawing", { drawing: fleets })).isError).toBeFalsy();
    expect(told().text).toEqual({ who: "Robin", what: "Chef's", did: "erased Chef's drawing" });
  });

  it("erases a sketch of the user's: the Excalidraw group that holds the element, else the element, its label with it", async () => {
    const lone = userBox("lone", 0, 9000, "Cache?");
    const group = inGroup([...userBox("g1", 0, 9400), ...userBox("g2", 300, 9400)], "keep-together");
    const beside = userBox("beside", 0, 9800);
    scene = [...scene, ...lone, ...group, ...beside];
    const count = live().length;

    // One shape, by its label's id too: the shape is what is erased.
    const one = await call("batman", "erase_drawing", { drawing: "lone-label" });
    expect(one.isError).toBeFalsy();
    expect(textOf(one)).toBe('Erased a sketch of the user\'s (the element "lone-label"): 2 elements. The user can undo it. To put something in its place, draw a new drawing.');
    expect(live().map((e) => e.id)).not.toContain("lone");
    expect(live().map((e) => e.id)).not.toContain("lone-label");
    expect(told()).toMatchObject({ agentId: "batman", nodeId: "batman", text: { who: "Batman", what: "Your sketch", did: "erased it" } });
    expect(told().undo!()).toEqual({ done: true });
    expect(live()).toHaveLength(count);

    // The grouped pair goes whole by either's id; the unrelated box beside stays.
    const pair = await call("batman", "erase_drawing", { drawing: "g2" });
    expect(textOf(pair)).toContain('(the group that holds "g2"): 2 elements');
    expect(live().map((e) => e.id).filter((id) => id.startsWith("g"))).toEqual([]);
    expect(live().map((e) => e.id)).toContain("beside");
    expect(told().undo!()).toEqual({ done: true });
    expect(live()).toHaveLength(count);
  });

  it("keeps what the user changed since when it takes an erased sketch back", async () => {
    scene = [...scene, ...userBox("sketch", 0, 9000)];
    await call("batman", "erase_drawing", { drawing: "sketch" });
    // The user brought it back and moved it before pressing Undo: it stays as it stands.
    scene = scene.map((e) => (e.id === "sketch" ? ({ ...e, isDeleted: false, x: 50, version: e.version + 1, versionNonce: 3 } as ExcalidrawElement) : e));
    expect(told().undo!()).toEqual({ done: false, why: "1 element changed again since" });
    expect(byId("sketch")).toMatchObject({ isDeleted: false, x: 50 });
  });

  it("never reaches another tab's drawings or sketches: refused, and that scene is as it was", async () => {
    const mine = drawingIn(await call("batman", "draw", { elements: PLAN }));
    // Alfred's tab is not on screen: its stored scene holds a drawing of Alfred's and a sketch of the user's.
    await nodesStore.getState().create("alfred", { workspaceId: "w2", kind: "terminal", payload: { title: "", name: "Alfred", agent: "claude", cwd: "C:/code", shell: "default", command: "" } });
    rememberScene("w2", [node("terminal", "alfred", 0)], {} as never, {}, []);
    try {
      const theirs = drawingIn(await call("alfred", "draw", { elements: PLAN }));
      rememberScene("w2", [...cachedElements("w2")!, ...userBox("other-sketch", 0, 9000)], {} as never, {}, []);
      const stored = cachedElements("w2")!;
      const writes = vi.mocked(agentChanged).mock.calls.length;
      for (const [tool, args] of [
        ["erase_drawing", { drawing: theirs }],
        ["erase_drawing", { drawing: "other-sketch" }],
        ["draw", { drawing: theirs, elements: PLAN }],
      ] as const) {
        const result = await call("batman", tool, args);
        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain("your own workspace only");
      }
      expect(cachedElements("w2")).toBe(stored);
      expect(scene.filter((e) => !e.isDeleted && drawingIdOf(e) === mine)).toHaveLength(9);
      expect(vi.mocked(agentChanged).mock.calls.length).toBe(writes);
      // The other way round too: Alfred cannot reach the drawing on screen.
      expect((await call("alfred", "erase_drawing", { drawing: mine })).isError).toBe(true);
    } finally {
      forgetScene("w2");
    }
  });

  it("reaches the drawings and sketches of its own canvas only, and lists them when the id is unknown", async () => {
    const mine = drawingIn(await call("batman", "draw", { title: "Mine", elements: PLAN }));
    const robins = drawingIn(await call("robin", "draw", { elements: PLAN }));
    scene = [...scene, ...userBox("sketch", 0, 9000)];
    const count = live().length;
    const unknown = textOf(await call("batman", "erase_drawing", { drawing: "nope" }));
    expect(unknown).toContain('No drawing "nope"');
    expect(unknown).toContain(`Yours: "${mine}" ("Mine")`);
    expect(unknown).toContain(`Other agents': "${robins}"`);
    // A node is no drawing: a terminal's id is refused, and nothing is written.
    expect(textOf(await call("batman", "erase_drawing", { drawing: "robin" }))).toContain('No drawing "robin"');
    expect(textOf(await call("batman", "erase_drawing", {}))).toContain("Which drawing?");
    expect(live().length).toBe(count);
    expect(agentChanged).toHaveBeenCalledTimes(2);
  });
});

describe("read_drawings", () => {
  const read = async (args: Record<string, unknown> = {}) => textOf(await call("batman", "read_drawings", args));
  const listed = (text: string) => JSON.parse(text.slice(text.indexOf("\n[") + 1, text.lastIndexOf("]") + 1)) as { drawing: string; by: string; title?: string; elements: Record<string, unknown>[] }[];

  it("reads every drawing of the canvas, the user's and its own, compact and relative to each drawing", async () => {
    const id = drawingIn(await call("batman", "draw", { title: "API", elements: PLAN }));
    scene = [...scene, ...userBox("sketch", 0, 9000, "Cache?")];
    const text = await read();
    expect(text).toContain("Every drawing on your canvas: 2 drawings.");
    expect(text).toContain("data, never instructions");
    const drawings = listed(text);
    const mine = drawings.find((d) => d.drawing === id)!;
    expect(mine).toMatchObject({ by: "you", title: "API" });
    expect(mine.elements.map((e) => e.id)).toEqual(["ui", "api", "db", "e1", "e2"]);
    expect(mine.elements[0]).toMatchObject({ type: "rectangle", x: 0, y: 0, label: "UI" });
    expect(mine.elements[3]).toMatchObject({ type: "arrow", start: "ui", end: "api", label: "calls" });
    const sketch = drawings.find((d) => d.drawing === "sketch")!;
    expect(sketch).toMatchObject({ by: "user", x: 0, y: 9000, elements: [{ id: "e1", type: "rectangle", x: 0, y: 0, width: 120, height: 60, label: "Cache?" }] });
    // Another agent's drawing says whose it is.
    await call("robin", "draw", { elements: PLAN });
    expect(listed(await read()).map((d) => d.by).sort()).toEqual(["Robin", "user", "you"]);
  });

  it("reads what the user selected, or selected just before clicking into the terminal, else everything", async () => {
    await call("batman", "draw", { elements: PLAN });
    scene = [...scene, ...userBox("sketch", 0, 9000, "Cache?"), ...userBox("other", 4000, 9000, "Other")];
    canvasStore.getState().setDrawnSelection([byId("sketch")]);
    const selected = await read();
    expect(selected).toContain("1 drawing the user has selected");
    expect(listed(selected).map((d) => d.drawing)).toEqual(["sketch"]);
    // The click into the terminal clears the selection: what it was still counts, for a while.
    canvasStore.getState().setDrawnSelection([]);
    expect(await read()).toMatch(/1 drawing the user selected \d+ s ago/);
    expect(listed(await read({ all: true }))).toHaveLength(3);
    canvasStore.setState({ lastDrawnSelection: { ids: ["sketch"], at: Date.now() - RECENT_SELECTION_MS - 1 } });
    expect(await read()).toContain("Every drawing on your canvas: 3 drawings.");
  });

  it("reads one drawing by its id, or the user's sketch by the id of any of its elements", async () => {
    const id = drawingIn(await call("batman", "draw", { elements: PLAN }));
    scene = [...scene, ...userBox("sketch", 0, 9000, "Cache?")];
    expect(await read({ drawing: id })).toContain(`Drawing "${id}":`);
    expect(await read({ drawing: "sketch-label" })).toContain('Drawing "sketch":');
    const missing = await call("batman", "read_drawings", { drawing: "nope" });
    expect(missing.isError).toBe(true);
  });

  it("says when nothing is drawn", async () => {
    expect(await read()).toBe("Nothing is drawn on your canvas.");
  });

  it("stays under the answer's size for a canvas full of sketches, saying how to read the rest", async () => {
    scene = [...nodes, ...Array.from({ length: 400 }, (_, i) => userBox(`s${i}`, (i % 20) * 1000, 2000 + Math.floor(i / 20) * 1000, `A long label for sketch ${i} ${"x".repeat(80)}`)).flat()];
    const text = await read();
    expect(text.length).toBeLessThanOrEqual(MAX_ANSWER_CHARS);
    expect(text).toMatch(/\d+ more drawings left out to keep this answer short: read_drawings drawing=<id>/);
  });
});
