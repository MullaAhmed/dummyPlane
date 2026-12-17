// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { createGroupFrame, framesFromScene, hiddenNodeIds, withGroupFolded } from "@/canvas/groups";
import { createNodeElement } from "@/canvas/nodeElement";
import { closedGroup, withMemberJoined, withMemberLeft } from "@/agents/groups";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { deciderHomeOf, withDeciderHomed } from "./deciderHome";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "i", NEVER: "n" }, newElementWith: (e: object, patch: object) => ({ ...e, ...patch }) }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

/** A terminal node of the scene, with the id given, in the frame given. */
const terminal = (id: string, x: number, frameId: string | null = null) => ({ ...createNodeElement("terminal", { x, y: 0 }), id, frameId }) as unknown as ExcalidrawElement;

const record = (extra: Record<string, unknown>): NodeRecord =>
  ({ workspaceId: "w1", kind: "terminal", payload: { title: "", name: "", agent: "claude", cwd: "C:/w1", shell: "default", command: "", ...extra } }) as never;

const group = (id: string, x: number, width = 1400) => ({ ...createGroupFrame({ x, y: -60, width, height: 900 }, id, { role: "general", pantheon: "norse" }), id }) as unknown as ExcalidrawElement;

const nodes: Record<string, NodeRecord> = {
  decider: record({ decider: true }),
  thor: record({ autonomous: true }),
  loki: record({ autonomous: true }),
  odin: record({ autonomous: true }),
  hela: record({}),
};
const none = { missionGroups: new Set<string>() };
const moves = { joined: withMemberJoined, left: withMemberLeft };

/** Group A holds Thor and Loki, group B holds Odin and Hela; the Decider stands outside both. */
const scene = () => [group("A", 0), terminal("thor", 40, "A"), terminal("loki", 700, "A"), group("B", 4000), terminal("odin", 4040, "B"), terminal("hela", 4700, "B"), terminal("decider", 9000)];

describe("deciderHomeOf", () => {
  it("is the group holding the most autonomous agents; a non-autonomous agent does not count", () => {
    expect(deciderHomeOf(scene(), nodes, "decider", none)).toBe("A");
  });

  it("keeps the Decider where it stands on a tie, else goes to the group of the agent that needed it", () => {
    const tie = scene().map((e) => (e.id === "loki" ? { ...e, isDeleted: true } : e));
    expect(deciderHomeOf(tie, nodes, "decider", { ...none, besideId: "odin" })).toBe("B");
    expect(deciderHomeOf(tie, nodes, "decider", none)).toBe("A");
    const standingInB = tie.map((e) => (e.id === "decider" ? { ...e, frameId: "B" } : e));
    expect(deciderHomeOf(standingInB, nodes, "decider", { ...none, besideId: "thor" })).toBe("B");
  });

  it("is none when no autonomous agent stands in a group", () => {
    const loose = [terminal("thor", 0), terminal("decider", 900)];
    expect(deciderHomeOf(loose, nodes, "decider", none)).toBeNull();
  });

  it("is never a folded group, a mission's group, nor a group of groups", () => {
    const folded = scene().map((e) => (e.id === "A" ? { ...e, customData: withGroupFolded(e.customData, true) } : e));
    expect(deciderHomeOf(folded, nodes, "decider", none)).toBe("B");
    expect(deciderHomeOf(scene(), nodes, "decider", { missionGroups: new Set(["A"]) })).toBe("B");
    const nest = scene().map((e) => (e.id === "A" ? { ...e, customData: { ...e.customData, dummyplane: { ...(e.customData?.dummyplane as object), holds: ["X"] } } } : e));
    expect(deciderHomeOf(nest, nodes, "decider", none)).toBe("B");
  });

  it("places a Decider about to open: it has no element yet", () => {
    expect(deciderHomeOf(scene(), nodes, null, { ...none, besideId: "odin" })).toBe("A");
  });
});

describe("withDeciderHomed", () => {
  it("moves the Decider into its group, and from one group to another when the agents move", () => {
    const joined = withDeciderHomed(scene(), nodes, "decider", none, moves);
    expect(joined.find((e) => e.id === "decider")?.frameId).toBe("A");

    // Thor and Loki switched off: Odin's group is now the one.
    const off = { ...nodes, thor: record({}), loki: record({}) };
    const moved = withDeciderHomed(joined, off, "decider", none, moves);
    expect(moved.find((e) => e.id === "decider")?.frameId).toBe("B");
  });

  it("changes nothing when it stands in its group, or no group holds an autonomous agent: the same array", () => {
    const joined = withDeciderHomed(scene(), nodes, "decider", none, moves);
    expect(withDeciderHomed(joined, nodes, "decider", none, moves)).toBe(joined);
    const loose = [terminal("thor", 0), terminal("decider", 900)];
    expect(withDeciderHomed(loose, nodes, "decider", none, moves)).toBe(loose);
  });
});

describe("a Decider in a group's frame", () => {
  it("is shown and folded with the group, and never one of its workers", () => {
    nodesStore.setState({ nodes });
    try {
      const joined = withDeciderHomed(scene(), nodes, "decider", none, moves);
      const a = framesFromScene(joined).find((f) => f.id === "A")!;
      expect(a.memberIds).toEqual(["thor", "loki"]);
      expect(a.deciderIds).toEqual(["decider"]);
      const folded = joined.map((e) => (e.id === "A" ? { ...e, customData: withGroupFolded(e.customData, true) } : e));
      expect([...hiddenNodeIds(framesFromScene(folded))]).toEqual(expect.arrayContaining(["thor", "loki", "decider"]));
    } finally {
      nodesStore.setState({ nodes: {} });
    }
  });

  it("is set free where it stands when the group closes, not closed with its workers", () => {
    nodesStore.setState({ nodes });
    try {
      const joined = withDeciderHomed(scene(), nodes, "decider", none, moves);
      const closed = closedGroup(joined, "A")!;
      expect([...closed.going].sort()).toEqual(["A", "loki", "thor"]);
      const after = closed.elements.find((e) => e.id === "decider")!;
      expect(after.isDeleted).toBe(false);
      expect(after.frameId).toBeNull();
    } finally {
      nodesStore.setState({ nodes: {} });
    }
  });
});
