// @vitest-environment happy-dom
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createGroupFrame } from "@/canvas/groups";
import { createNodeElement } from "@/canvas/nodeElement";
import { nodesStore } from "@/store/nodes";
import { nameAfterAgents } from "./naming";
import { createUnlinkWatch } from "./unlinkNotice";
import { withAgentLink } from "./wires";

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
}));

const agent = (name: string) => {
  const element = createNodeElement("terminal", { x: name.length * 2000, y: 0 }) as ExcalidrawElement;
  nodesStore.setState((s) => ({
    nodes: { ...s.nodes, [element.id]: { id: element.id, workspaceId: "w", kind: "terminal", payload: { agent: "claude", name } } as never },
  }));
  return element;
};

/** Two agents linked, in one group or not, with `others` in the group too; then the wire deleted. */
function unlink(grouped: boolean, others: string[] = []) {
  const said = vi.spyOn(toast, "success");
  const [a, b, ...rest] = ["Cyborg", "Robin", ...others].map(agent);
  const frame = createGroupFrame({ x: 0, y: 0, width: 9000, height: 900 }, "Cyborg & Robin", { role: "general", pantheon: "dc" }) as unknown as ExcalidrawElement;
  const nodes = [a, b, ...rest].map((e) => (grouped ? ({ ...e, frameId: frame.id } as ExcalidrawElement) : e));
  const before = withAgentLink(grouped ? [...nodes, frame] : nodes, a.id, b.id);
  const watch = createUnlinkWatch(before);
  watch(before);
  watch(before.map((e) => (e.type === "arrow" ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e)));
  return said.mock.calls;
}

afterEach(() => {
  vi.restoreAllMocks();
  nodesStore.setState({ nodes: {} });
});

describe("deleting the wire between two agents", () => {
  it("says they are still in one group, and offers Ungroup for the two alone", () => {
    const [[title, options]] = unlink(true);
    expect(title).toBe("Unlinked");
    expect(options?.description).toBe("Both are still in group Cyborg & Robin and can message each other");
    expect((options?.action as { label: string } | undefined)?.label).toBe("Ungroup");
  });

  it("offers no Ungroup where the group holds a third", () => {
    const [[, options]] = unlink(true, ["Raven"]);
    expect(options?.description).toContain("still in group");
    expect(options?.action).toBeUndefined();
  });

  it("says nothing of a sub-agent's wire, which is drawn again", () => {
    const said = vi.spyOn(toast, "success");
    const [parent, child] = ["Cyborg", "Robin"].map(agent);
    nodesStore.setState((s) => {
      const node = s.nodes[child.id] as { payload: object };
      return { nodes: { ...s.nodes, [child.id]: { ...node, payload: { ...node.payload, spawnedBy: parent.id } } as never } };
    });
    const before = withAgentLink([parent, child], parent.id, child.id);
    createUnlinkWatch(before)(before.map((e) => (e.type === "arrow" ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e)));
    expect(said).not.toHaveBeenCalled();
  });

  it("says only Unlinked for two that share no group", () => {
    const [[title, options]] = unlink(false);
    expect(title).toBe("Unlinked");
    expect(options?.description).toBeUndefined();
    expect(options?.action).toBeUndefined();
  });
});

describe("a new group's name", () => {
  it("is its agents'", () => {
    const ids = ["Cyborg", "Robin", "Raven", "Starfire"].map((name) => agent(name).id);
    expect(nameAfterAgents(ids.slice(0, 1))).toBe("Cyborg");
    expect(nameAfterAgents(ids.slice(0, 2))).toBe("Cyborg & Robin");
    expect(nameAfterAgents(ids.slice(0, 3))).toBe("Cyborg, Robin & Raven");
    expect(nameAfterAgents(ids)).toBe("Cyborg, Robin & 2 more");
    expect(nameAfterAgents(["a drawing"])).toBeNull();
  });
});
