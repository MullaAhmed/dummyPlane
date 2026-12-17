// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { agentChanged, type AgentChange } from "@/agents/agentChanges";
import { arrangedElements } from "@/agents/arrange";
import { anchorsOf } from "@/agents/attachments";
import { frameAround, overlap } from "@/agents/groupLayout";
import { createGroupFrame } from "@/canvas/groups";
import { createNodeElement, NODE_SIZE, nodeKindOf } from "@/canvas/nodeElement";
import { answer } from "@/mcp/router";
import { readOutputPayload, type OutputPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { OUTPUT_HEIGHT, OUTPUT_WIDTH, planSize, sizeAsked } from "./size";

vi.mock("@excalidraw/excalidraw", () => ({ newElementWith: (e: object, patch: object) => ({ ...e, ...patch }) }));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
vi.mock("@/agents/agentChanges", () => ({ agentChanged: vi.fn() }));

let scene: ExcalidrawElement[] = [];
let shown = true;
const write = vi.fn((elements: readonly ExcalidrawElement[]) => (scene = [...elements]));
vi.mock("@/agents/sceneAccess", () => ({ sceneAccess: vi.fn(() => ({ shown, elements: () => scene, write })) }));

beforeAll(async () => {
  await Promise.all([import("@/openui/plainText"), import("@/openui/kit/KitOutputView")]);
}, 60_000);

const UI = 'root = Stack([TextContent("Tests")])';
const { width: WIDTH, height: HEIGHT } = NODE_SIZE.output;

const show = async (args: Record<string, unknown>, from = "batman") => {
  const result = (await answer({ callId: 1, nodeId: from, method: "tools/call", params: { name: "show_output", arguments: { title: "T", ui: UI, ...args } } })) as {
    content: { text: string }[];
    isError?: boolean;
  };
  const text = result.content[0].text;
  return { text, isError: result.isError, id: /output ([\w-]{36}) /.exec(text)?.[1] ?? "" };
};
const at = (id: string) => scene.find((e) => e.id === id && !e.isDeleted)!;
const size = (id: string) => [at(id).width, at(id).height];
const payload = (id: string) => nodesStore.getState().nodes[id].payload as OutputPayload;
const put = (id: string, patch: object) => (scene = scene.map((e) => (e.id === id ? ({ ...e, ...patch } as ExcalidrawElement) : e)));
const undo = () => (vi.mocked(agentChanged).mock.lastCall![0] as AgentChange).undo!();

/** No two nodes stand on each other, no node of another group under a frame, and each frame holds its members. */
function expectTidy() {
  const live = scene.filter((e) => !e.isDeleted);
  const nodes = live.filter((e) => nodeKindOf(e) !== null);
  for (const [i, a] of nodes.entries()) for (const b of nodes.slice(i + 1)) expect(overlap(a, b), `${a.id} on ${b.id}`).toBe(0);
  for (const frame of live.filter((e) => e.type === "frame"))
    for (const node of nodes) {
      if (node.frameId !== frame.id) expect(overlap(node, frame), `${node.id} under ${frame.id}`).toBe(0);
      else expect([node.x >= frame.x, node.y >= frame.y, node.x + node.width <= frame.x + frame.width, node.y + node.height <= frame.y + frame.height], node.id).toEqual([true, true, true, true]);
    }
}

/** `ids` in a group whose frame fits them. */
function group(...ids: string[]): string {
  const frame = createGroupFrame(frameAround(ids.map(at)), "Justice League", { role: "general", pantheon: "dc" });
  scene = [...scene.map((e) => (ids.includes(e.id) ? ({ ...e, frameId: frame.id } as ExcalidrawElement) : e)), frame];
  return frame.id;
}

async function terminal(id: string, center: { x: number; y: number }) {
  await nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { title: id, name: id, agent: "claude", cwd: "C:/code", shell: "default", command: "" } });
  scene.push({ ...createNodeElement("terminal", center), id } as unknown as ExcalidrawElement);
}

beforeEach(async () => {
  mockIPC(() => undefined);
  vi.clearAllMocks();
  scene = [];
  nodesStore.setState({ nodes: {} });
  await terminal("batman", { x: 0, y: 0 });
  await terminal("robin", { x: 4000, y: 0 });
});

describe("the size asked for", () => {
  it("is kept between the limits, a side left out stays out, and a height of 0 is the content's", () => {
    expect(sizeAsked({})).toEqual({});
    expect(sizeAsked({ width: 900 })).toEqual({ width: 900 });
    expect(sizeAsked({ width: "900", height: 400.4 })).toEqual({ width: 900, height: 400 });
    expect(sizeAsked({ width: 10, height: 9999 })).toEqual({ width: OUTPUT_WIDTH.min, height: OUTPUT_HEIGHT.max });
    expect(sizeAsked({ width: 9999, height: 1 })).toEqual({ width: OUTPUT_WIDTH.max, height: OUTPUT_HEIGHT.min });
    expect(sizeAsked({ height: 0 })).toEqual({ height: 0 });
  });

  it("is refused when it is no number of pixels", () => {
    for (const width of ["wide", "90%", NaN, Infinity, -5, {}, true]) expect(sizeAsked({ width }), String(width)).toEqual({ wrong: "width" });
    expect(sizeAsked({ width: 600, height: "auto" })).toEqual({ wrong: "height" });
  });

  it("changes no side a person sized", () => {
    const marks = { autoWidth: 560, autoHeight: 300 };
    expect(planSize({ width: 560, height: 300 }, marks, { width: 900, height: 700 })).toMatchObject({ width: 900, height: 700, kept: [], marks: { autoWidth: 900, autoHeight: 700, heightFixed: true } });
    expect(planSize({ width: 610, height: 300 }, marks, { width: 900, height: 700 })).toMatchObject({ width: 610, height: 700, kept: ["width"], marks: { autoWidth: 560 } });
    expect(planSize({ width: 560, height: 333 }, marks, { width: 900, height: 700 })).toMatchObject({ width: 900, height: 333, kept: ["height"], marks: { autoHeight: 300 } });
  });
});

describe("a new output with a size", () => {
  it("has the width asked and goes on following its content", async () => {
    const { id, text } = await show({ width: 900 });
    expect(size(id)).toEqual([900, HEIGHT]);
    expect(payload(id)).toMatchObject({ autoWidth: 900, autoHeight: HEIGHT });
    expect(payload(id).heightFixed).toBeUndefined();
    expect(text).toContain("It is 900 px wide and as tall as its content.");
    expectTidy();
  });

  it("keeps the height asked, remembered through a save", async () => {
    const { id, text } = await show({ width: 400, height: 900 });
    expect(size(id)).toEqual([400, 900]);
    expect(text).toContain("It is 400 px wide and 900 px tall.");
    expect(readOutputPayload(JSON.parse(JSON.stringify(payload(id))))).toMatchObject({ autoWidth: 400, autoHeight: 900, heightFixed: true });
  });

  it("is as every output when none is asked, and says nothing of it", async () => {
    const { id, text } = await show({});
    expect(size(id)).toEqual([WIDTH, HEIGHT]);
    expect(text).not.toContain("px");
  });

  it("is not shown for a size that is none, and says what to give", async () => {
    const { text, isError } = await show({ width: "wide" });
    expect(isError).toBe(true);
    expect(text).toContain("width is not a number of pixels");
    expect(text).toContain("400 to 1200");
    expect(write).not.toHaveBeenCalled();
  });

  it("stands clear in its agent's group, whose frame holds it, at the largest size", async () => {
    group("batman");
    const first = await show({ width: 1200, height: 1200 });
    const second = await show({ width: 1200, height: 1200, new: true });
    expect([size(first.id), size(second.id)]).toEqual([[1200, 1200], [1200, 1200]]);
    expectTidy();
  });
});

describe("an output sized where it stands", () => {
  it("keeps its place while nothing is in its way, and its wire follows it", async () => {
    const { id } = await show({});
    const { x, y } = at(id);
    const { text } = await show({ width: 900, height: 700 });
    expect(text).toContain("updated in place");
    expect(text).toContain("It is 900 px wide and 700 px tall.");
    expect([at(id).x, at(id).y, ...size(id)]).toEqual([x, y, 900, 700]);
    const wire = scene.find((e) => e.type === "arrow" && !e.isDeleted) as ExcalidrawArrowElement;
    expect([wire.startBinding?.elementId, wire.endBinding?.elementId]).toEqual(["batman", id]);
    expectTidy();
  });

  it("goes clear of an output below it and of another group, the frame holding all of them", async () => {
    group("batman");
    const first = await show({});
    const second = await show({ new: true });
    expect(at(second.id).y).toBeGreaterThan(at(first.id).y);
    // Robin's group stands a little right of Batman's, where the frame will grow.
    const frame = at(at("batman").frameId!);
    put("robin", { x: frame.x + frame.width + 120, y: frame.y + 60 });
    group("robin");
    expectTidy();
    await show({ output: first.id, width: 1100, height: 1000 });
    expect(size(first.id)).toEqual([1100, 1000]);
    expect(at(first.id).frameId).toBe(at("batman").frameId);
    expectTidy();
  });

  it("moves nothing and writes no scene when no size is passed, or the same one again", async () => {
    const { id } = await show({ width: 800, height: 600 });
    const before = scene;
    write.mockClear();
    await show({});
    expect(payload(id)).toMatchObject({ autoWidth: 800, autoHeight: 600, heightFixed: true });
    await show({ width: 800, height: 600 });
    expect(write).not.toHaveBeenCalled();
    expect(scene).toBe(before);
  });

  it("gives the height back to the content with 0", async () => {
    const { id } = await show({ height: 900 });
    const { text } = await show({ height: 0 });
    expect(text).toContain("as tall as its content");
    expect(payload(id)).toMatchObject({ autoHeight: 900, heightFixed: false });
    expect(size(id)).toEqual([WIDTH, 900]);
  });

  it("leaves the side the user dragged, and tells the agent", async () => {
    const { id } = await show({});
    put(id, { width: 700 });
    const { text } = await show({ width: 900, height: 600 });
    expect(size(id)).toEqual([700, 600]);
    expect(text).toContain("It is 700 px wide and 600 px tall. The user set its width by hand: it stays as the user left it.");
    expectTidy();
  });

  it("sizes an output from before this, made at the size every output had", async () => {
    const { id } = await show({});
    nodesStore.setState((s) => ({ nodes: { ...s.nodes, [id]: { ...s.nodes[id], payload: { title: "T", source: "batman", ui: UI, updatedAt: 1 } as OutputPayload } } }) as never);
    await show({ width: 900 });
    expect(size(id)).toEqual([900, HEIGHT]);
    expect(payload(id).autoWidth).toBe(900);
  });
});

describe("the layouts that come after", () => {
  // Off screen, where Arrange writes through the scene access, not Excalidraw's api.
  beforeEach(() => void (shown = false));
  afterEach(() => void (shown = true));
  const arrange = (args: Record<string, unknown>) =>
    answer({ callId: 1, nodeId: "batman", method: "tools/call", params: { name: "arrange_group", arguments: args } }) as Promise<{ isError?: boolean; content: { text: string }[] }>;
  /** Sized as the app set it: no layout resized it, or the next call would take it for the user's doing. */
  const expectOurs = (id: string) => expect(size(id)).toEqual([payload(id).autoWidth, payload(id).autoHeight]);

  it.each(["grid", "row", "column", "tree"])("Arrange (%s) keeps the sizes and stands everything clear, with the largest output and the smallest in the group", async (layout) => {
    const frameId = group("batman");
    const first = await show({ width: 1200, height: 1200 });
    const second = await show({ width: 400, height: 200, new: true });
    // Pulled apart inside the frame, so there is something to arrange.
    put(second.id, { y: at(second.id).y + 300 });
    put(frameId, { height: at(frameId).height + 400 });
    put("robin", { x: at(frameId).x + at(frameId).width + 400, y: 0 });
    write.mockClear();
    const arranged = await arrange({ group: frameId, layout });
    expect(write).toHaveBeenCalled();
    expect(arranged.isError, arranged.content[0].text).toBeUndefined();
    expect([size(first.id), size(second.id)]).toEqual([[1200, 1200], [400, 200]]);
    expectOurs(first.id);
    expectTidy();
    // Sized again where Arrange put it.
    await show({ output: second.id, width: 1000, height: 900 });
    expect(size(second.id)).toEqual([1000, 900]);
    expectTidy();
  });

  it("the whole canvas arranged, and another output shown after, stand clear of a sized one", async () => {
    group("batman");
    const { id } = await show({ width: 1100, height: 1000 });
    const done = arrangedElements({ elements: scene, parentOf: () => null, isMinimized: () => false, attachedTo: anchorsOf(scene), aspect: 16 / 10 });
    if (done) scene = done.elements;
    expect(size(id)).toEqual([1100, 1000]);
    expectTidy();
    await show({ new: true, width: 900 });
    expectTidy();
  });
});

describe("the user's Undo of a sized update", () => {
  it("puts back the size with the content, the height fitted since included", async () => {
    const { id } = await show({});
    const before = payload(id);
    await show({ title: "v2", width: 900 });
    // The node follows its content at the new width.
    put(id, { height: 420 });
    nodesStore.getState().update(id, { autoHeight: 420 });
    expect(await undo()).toEqual({ done: true });
    expect(size(id)).toEqual([WIDTH, HEIGHT]);
    expect(payload(id)).toMatchObject({ title: "T", autoWidth: before.autoWidth, autoHeight: before.autoHeight });
  });

  it("leaves a side the user dragged since", async () => {
    const { id } = await show({});
    await show({ title: "v2", width: 900, height: 700 });
    put(id, { width: 1000 });
    expect(await undo()).toEqual({ done: true });
    expect(size(id)).toEqual([1000, HEIGHT]);
    expect(payload(id).title).toBe("T");
  });

  it("leaves the size alone when the update asked for none", async () => {
    const { id } = await show({});
    await show({ title: "v2" });
    put(id, { width: 700, height: 333 });
    expect(await undo()).toEqual({ done: true });
    expect(size(id)).toEqual([700, 333]);
  });
});
