import { describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { createGroupFrame, framesFromScene, type Rect } from "@/canvas/groups";
import { createNodeElement, NODE_SIZE } from "@/canvas/nodeElement";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { arrangedElements } from "./arrange";
import { anchorsOf } from "./attachments";
import { coveredTakenIn, gatheredForArrange, looseRelatives, standingInside } from "./groupGather";
import { withGroupItemsKept } from "./groupItemsWatch";
import { groupingOf } from "./selectionGroup";
import { spawnedBy } from "./spawnTree";
import { withRoomForGroups } from "./groupRoom";
import { withMemberLeft } from "./groups";
import { PADDING_TOP } from "./groupLayout";
import { linkFor, withNoteLink } from "@/nodes/note/link";

vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn().mockResolvedValue(undefined), saveNode: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
}));

/**
 * What belongs to a group comes into it (./groupGather.ts): the user's "Throne of Glass" left Cyborg's sub-agent Celaena
 * out of the group, on its frame's edge, and its Arrange did nothing at all.
 */

const { width: W, height: H } = NODE_SIZE.terminal;
type Kind = "terminal" | "output" | "note";
const node = (kind: Kind, id: string, x: number, y: number, frameId: string | null = null, customData?: Record<string, unknown>) =>
  ({ ...(createNodeElement(kind, { x: 0, y: 0 }) as unknown as ExcalidrawElement), id, x, y, frameId, ...(customData ? { customData: { kind, ...customData } } : {}) }) as ExcalidrawElement;
const group = (id: string, rect: Rect) => ({ ...(createGroupFrame(rect, id, { role: "general", pantheon: "throne-of-glass" }) as unknown as ExcalidrawElement), id }) as ExcalidrawElement;
const get = (elements: readonly ExcalidrawElement[], id: string) => elements.find((e) => e.id === id)!;
const members = (elements: readonly ExcalidrawElement[], frameId: string) => framesFromScene(elements).find((f) => f.id === frameId)!.memberIds;

function terminal(spawnedBy?: string) {
  const payload: TerminalPayload = { title: "", name: "", agent: "claude", cwd: "/", shell: "default", command: "", ...(spawnedBy ? { spawnedBy } : {}) };
  return { workspaceId: "w", kind: "terminal" as const, payload };
}
const output = (source: string) => ({ workspaceId: "w", kind: "output" as const, payload: { title: "Settings design audit", source, content: "" } }) as never;

/** The user's group: Cyborg and Rowan in it, Cyborg's other sub-agent Celaena out of it on its top-right edge. */
function throneOfGlass() {
  nodesStore.setState({ nodes: { cyborg: terminal(), rowan: terminal("cyborg"), celaena: terminal("cyborg"), flash: terminal(), out: output("flash") } });
  const frame = group("g", { x: 5612, y: -866, width: 3040, height: 2032 });
  return {
    frame,
    scene: [
      node("terminal", "cyborg", 5658, -800, "g"),
      node("terminal", "rowan", 6724, -44, "g", { pinned: true }),
      node("terminal", "flash", 5636, -158 + 600, "g"),
      // Flash's output, which the user once took out of the frame: under it again since, as no member.
      node("output", "out", 6380, 330, null, { keptOut: true }),
      frame,
      node("terminal", "celaena", 7724, -860, null, { pinned: true }),
    ],
  };
}

describe("looseRelatives", () => {
  it("are the terminals in no frame of the families of the group's agents", () => {
    const { scene } = throneOfGlass();
    expect(looseRelatives(scene, "g", spawnedBy).map((e) => e.id)).toEqual(["celaena"]);
  });
});

describe("a group's Arrange gathers what belongs to it first", () => {
  it("lays the group out with its loose sub-agent in it, where it did nothing at all before", () => {
    const { scene } = throneOfGlass();
    const result = arrangedElements({ elements: scene, parentOf: spawnedBy, isMinimized: () => false, attachedTo: anchorsOf(scene), only: ["g"], clearTreeMarks: true });
    expect(result).not.toBeNull();
    const after = result!.elements;
    expect(members(after, "g").sort()).toEqual(["celaena", "cyborg", "flash", "rowan"]);
    // The frame now fits its members (its own Arrange), far smaller than the 3040 x 2032 it was.
    const frame = get(after, "g");
    expect(frame.width * frame.height).toBeLessThan(3040 * 2032);
    for (const id of ["celaena", "cyborg", "flash", "rowan"]) {
      const e = get(after, id);
      expect(e.x >= frame.x && e.y >= frame.y && e.x + e.width <= frame.x + frame.width && e.y + e.height <= frame.y + frame.height, id).toBe(true);
    }
    // The output the user took out of the frame stays out, and out from under it: right of the frame.
    const out = get(after, "out");
    expect(out.frameId).toBeNull();
    expect(out.x).toBeGreaterThanOrEqual(frame.x + frame.width);
  });

  it("takes in an output of its agent the frame covers, the user never having taken it out", () => {
    const { scene } = throneOfGlass();
    const plain = scene.map((e) => (e.id === "out" ? ({ ...e, customData: { kind: "output" } } as ExcalidrawElement) : e));
    const after = arrangedElements({ elements: plain, parentOf: spawnedBy, isMinimized: () => false, attachedTo: anchorsOf(plain), only: ["g"], clearTreeMarks: true })!.elements;
    expect(get(after, "out").frameId).toBe("g");
  });

  it("brings a quick note left far apart back beside its agent, so it no longer widens the grid", () => {
    const { scene } = throneOfGlass();
    nodesStore.setState({ nodes: { ...nodesStore.getState().nodes } });
    const note = node("note", "n", 5658 + W + 832, -962, null, { note: { of: "cyborg", x: "right", dx: 832, y: "top", dy: -162 }, agentNote: true });
    const gathered = gatheredForArrange([...scene, note], ["g"], spawnedBy, anchorsOf([...scene, note]))!;
    expect(gathered.changed.has("n")).toBe(true);
    const back = get(gathered.elements, "n");
    expect(back.x - (5658 + W)).toBeLessThan(120);
  });

  it("leaves a group alone when nothing of it stands outside", () => {
    nodesStore.setState({ nodes: { a: terminal() } });
    const frame = group("g", { x: 0, y: 0, width: 2000, height: 1200 });
    expect(gatheredForArrange([node("terminal", "a", 32, 48, "g"), frame], ["g"], spawnedBy, () => null)).toBeNull();
  });
});

describe("a frame that grows takes in what it reaches of its own", () => {
  it("takes in the sub-agent of one of its agents the growth now covers, which nothing would move out of its way", () => {
    nodesStore.setState({ nodes: { p: terminal(), kid: terminal("p"), u: terminal() } });
    const frame = group("g", { x: 0, y: 0, width: 800, height: 600 });
    const before = [node("terminal", "p", 32, 48, "g"), frame, node("terminal", "kid", 900, 48), node("terminal", "u", 900, 2000)];
    const grown = { ...frame, width: 2000, height: 2600 } as ExcalidrawElement;
    const after = withRoomForGroups(before, [before[0], grown, before[2], before[3]]);
    expect(get(after, "kid").frameId).toBe("g");
    // An unrelated agent under the growth moves out of its way instead.
    expect(get(after, "u").frameId).toBeNull();
    expect(get(after, "u").x).toBeGreaterThanOrEqual(2000);
  });

  it("is null when the frames grew over nothing of their own", () => {
    nodesStore.setState({ nodes: { p: terminal() } });
    const frame = group("g", { x: 0, y: 0, width: 800, height: 600 });
    expect(coveredTakenIn([node("terminal", "p", 32, 48, "g"), frame], [node("terminal", "p", 32, 48, "g"), { ...frame, width: 900 } as ExcalidrawElement], spawnedBy, () => null)).toBeNull();
  });
});

describe('"Group" on a selection', () => {
  it("takes a selected agent's loose sub-agents with it: a family stays in one group", () => {
    nodesStore.setState({ nodes: { cyborg: terminal(), rowan: terminal("cyborg"), celaena: terminal("cyborg"), flash: terminal() } });
    const scene = [node("terminal", "flash", 0, 0), node("terminal", "cyborg", 0, H + 56), node("terminal", "rowan", W + 32, H + 56), node("terminal", "celaena", W + 32, 2 * (H + 56))];
    // The user selects Flash, Cyborg and Rowan, not Celaena.
    const grouping = groupingOf(scene, ["flash", "cyborg", "rowan"]);
    expect(grouping.blocked).toBeNull();
    expect(grouping.members.map((m) => m.id).sort()).toEqual(["celaena", "cyborg", "flash", "rowan"]);
  });
});

describe("what stands in a group's frame and is its own", () => {
  it("joins it on the next change: the sub-agent on the frame's top edge, the output under it, not a stranger", () => {
    const { scene } = throneOfGlass();
    nodesStore.setState({ nodes: { ...nodesStore.getState().nodes, stranger: terminal() } });
    const withStranger = [...scene, node("terminal", "stranger", 7000, 600)];
    const plain = withStranger.map((e) => (e.id === "out" ? ({ ...e, customData: { kind: "output" } } as ExcalidrawElement) : e));
    expect([...standingInside(plain, spawnedBy, anchorsOf(plain))].sort()).toEqual([
      ["celaena", "g"],
      ["out", "g"],
    ]);
    // The drag watch applies it, even with nothing dragged (a canvas opened as the user left it).
    const next = withGroupItemsKept(plain, plain);
    expect(members(next, "g").sort()).toEqual(["celaena", "cyborg", "flash", "rowan"]);
    expect(get(next, "out").frameId).toBe("g");
    expect(get(next, "stranger").frameId).toBeNull();
    // One the user took out of the frame (marked kept out) stays out.
    expect([...standingInside(withStranger, spawnedBy, anchorsOf(withStranger)).keys()]).toEqual(["celaena"]);
  });

  it('never takes back what "Remove from group" took out, though it still stands under the frame that fits the rest', () => {
    nodesStore.setState({ nodes: { a: terminal(), kid: terminal("a"), b: terminal(), out: output("a") } });
    const frame = group("g", { x: 0, y: 0, width: 2 * W + 3 * 32, height: 3 * (H + 56) + 48 });
    // A column a, kid, b: kid between the two, a's output beside it.
    const scene = [node("terminal", "a", 32, 48, "g"), node("terminal", "kid", 32, 48 + H + 56, "g"), node("terminal", "b", 32, 48 + 2 * (H + 56), "g"), node("output", "out", W + 64, 48 + H + 56, "g"), frame];
    let next: readonly ExcalidrawElement[] = withMemberLeft(scene, "kid")!;
    next = withMemberLeft(next, "out")!;
    expect(get(next, "kid").frameId).toBeNull();
    expect(get(next, "kid").customData?.keptOut).toBe(true);
    const watched = withGroupItemsKept(next, next);
    expect(get(watched, "kid").frameId).toBeNull();
    expect(get(watched, "out").frameId).toBeNull();
  });
});

describe("a quick note brought back beside its agent in the group's Arrange", () => {
  it("stands right of its agent, its top level with the agent's, and the agent's column starts at the frame's top", () => {
    const { scene } = throneOfGlass();
    const cyborg = get(scene, "cyborg");
    // Cyborg's note, 832 px off to the right, inside the frame among the others.
    const far = { x: cyborg.x + cyborg.width + 832, y: cyborg.y, width: 280, height: 200 };
    const note = { ...node("note", "note-cyborg", far.x, far.y), customData: withNoteLink({ kind: "note" }, linkFor("cyborg", far, cyborg)) } as ExcalidrawElement;
    const withNote = [...scene, note];
    const after = arrangedElements({ elements: withNote, parentOf: spawnedBy, isMinimized: () => false, attachedTo: anchorsOf(withNote), only: ["g"], clearTreeMarks: true })!.elements;
    const frame = get(after, "g");
    const moved = get(after, "cyborg");
    // No band of air over the column: the note did not go out above the frame and take Cyborg's piece down with it.
    expect(moved.y - frame.y).toBe(PADDING_TOP);
    expect(get(after, "note-cyborg").y).toBe(moved.y);
    expect(get(after, "note-cyborg").x).toBeGreaterThan(moved.x + moved.width);
    expect(get(after, "note-cyborg").frameId).toBeNull();
  });
});
