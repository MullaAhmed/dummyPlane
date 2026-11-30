import { describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { createGroupFrame, framesFromScene, groupMemberIds, type Rect } from "@/canvas/groups";
import { createNodeElement } from "@/canvas/nodeElement";
import { panelSections } from "./agentsView";
import { withNewNest } from "./nests";
import { resolveTargets, selectionChips, selectionTargets, targetOptions } from "./targets";

vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn().mockResolvedValue(undefined), saveNode: vi.fn().mockResolvedValue(undefined) }));

/** A group of groups where groups are counted and reached: its label, `@`, the command bar, the Agents panel. */

const terminal = (id: string, x: number, frameId: string) => ({ ...(createNodeElement("terminal", { x: 0, y: 0 }) as unknown as ExcalidrawElement), id, x, y: 100, frameId }) as ExcalidrawElement;
const group = (id: string, rect: Rect) => ({ ...(createGroupFrame(rect, `Team ${id}`, { role: "general", pantheon: "norse" }) as unknown as ExcalidrawElement), id }) as ExcalidrawElement;

function nested() {
  const scene = [terminal("x", 32, "a"), terminal("x2", 800, "a"), group("a", { x: 0, y: 0, width: 1600, height: 600 }), terminal("y", 1832, "b"), group("b", { x: 1800, y: 0, width: 800, height: 600 })];
  const { elements, frame } = withNewNest(scene, ["a", "b"], "greek");
  return { elements: elements.map((e) => (e.id === frame.id ? ({ ...e, name: "Heroes" } as ExcalidrawElement) : e)), nestId: frame.id };
}

describe("a group of groups, counted and reached", () => {
  it("knows its groups in the scene's frames, and counts their agents as its own", () => {
    const { elements, nestId } = nested();
    const frames = framesFromScene(elements);
    const nest = frames.find((f) => f.id === nestId)!;
    expect([nest.nest, nest.memberIds]).toEqual([true, []]);
    expect(frames.filter((f) => f.nestOf === nestId).map((f) => f.id)).toEqual(["a", "b"]);
    expect(groupMemberIds(nest, frames)).toEqual(["x", "x2", "y"]);
    expect(groupMemberIds(frames.find((f) => f.id === "a")!, frames)).toEqual(["x", "x2"]);
    // Deleted (a link kept for an undo): no group is in it.
    const deleted = framesFromScene(elements.map((e) => (e.id === nestId ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e)));
    expect(deleted.some((f) => f.nestOf)).toBe(false);
  });

  it("is reached by @ with its groups' agents, and its line counts them; selected, it reaches them too", () => {
    const { elements, nestId } = nested();
    const frames = framesFromScene(elements);
    const agents = ["x", "x2", "y"].map((id) => ({ id, name: id.toUpperCase(), groupName: id === "y" ? "Team b" : "Team a" }));
    const option = targetOptions(agents, frames).find((o) => o.target.kind === "group" && o.target.id === nestId)!;
    expect([option.label, option.detail]).toEqual(["@heroes", "3 agents"]);
    expect(resolveTargets([{ kind: "group", id: nestId }], { all: ["x", "x2", "y"], groups: frames }, [])).toEqual(["x", "x2", "y"]);
    expect(selectionTargets([nestId], frames, ["x", "x2", "y"])).toEqual(["x", "x2", "y"]);
    expect(selectionChips([nestId, "y"], frames, ["x", "x2", "y"])).toEqual([{ kind: "group", id: nestId }]);
  });

  it("is no section of the Agents panel, which lists its groups, each with its agents", () => {
    const { elements } = nested();
    const frames = framesFromScene(elements);
    const agents = ["x", "x2", "y"].map((id) => ({ id, name: id, agent: "claude" as const, state: "idle" as const }));
    expect(panelSections(agents, frames, "all").map((s) => [s.name, s.agents.length])).toEqual([
      ["Team a", 2],
      ["Team b", 1],
    ]);
  });
});
