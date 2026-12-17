// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { mockIPC } from "@tauri-apps/api/mocks";
import { familiesSettled } from "@/agents/families";
import { BOARD, messyFamily, messyRecords, ROOT, SUBS } from "@/agents/familyFixture";
import { isHiddenWire } from "@/agents/wires";
import { canvasStore } from "@/canvas/canvasStore";
import { carriedCardReported } from "@/kanban/carriedCards";
import type { KanbanPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { answer } from "./router";

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" },
  newElementWith: (e: { version: number }, patch: object) => ({ ...e, ...patch, version: e.version + 1 }),
}));
vi.mock("@/nodes/terminal/registry", () => ({ terminalText: vi.fn(() => "") }));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
vi.mock("@/agents/agentChanges", () => ({ agentChanged: vi.fn() }));

/**
 * A wire is what gives an agent its board and the agents it may message. In a family's group most are not drawn
 * (@/agents/wireRest): none of what they give goes with the line.
 */

type Result = { content: { text: string }[]; isError?: boolean };
const call = async (nodeId: string, name: string, args: Record<string, unknown> = {}) => {
  const result = (await answer({ callId: 1, nodeId, method: "tools/call", params: { name, arguments: args } })) as Result;
  return { text: result.content[0].text, failed: result.isError === true };
};
const board = () => (nodesStore.getState().nodes[BOARD] as { payload: KanbanPayload }).payload;
const columnOf = (card: string) => board().columns.find((c) => c.cardIds.includes(card))!.title;

let scene: readonly ExcalidrawElement[] = [];

beforeEach(() => {
  mockIPC(() => undefined);
  const payload: KanbanPayload = {
    title: "Fixes",
    columns: [
      { id: "todo", title: "To do", cardIds: [] },
      { id: "doing", title: "In progress", cardIds: ["c1"] },
      { id: "done", title: "Done", cardIds: [] },
    ],
    cards: { c1: { id: "c1", title: "Groups never overlap", notes: "", priority: "none", agent: "k3" } },
  };
  nodesStore.setState({ nodes: { ...messyRecords(SUBS.filter((id) => id !== "k3"), "w1"), [BOARD]: { workspaceId: "w1", kind: "kanban", payload } } as never });
  nodesStore.getState().update("k3", { forCards: [{ board: BOARD, card: "c1" }] });
  scene = familiesSettled(messyFamily(["k3"]));
  workspacesStore.setState({ activeId: "w1" });
  canvasStore.setState({
    api: {
      getSceneElements: () => scene.filter((e) => !e.isDeleted),
      getSceneElementsIncludingDeleted: () => scene,
      updateScene: ({ elements }: { elements: readonly ExcalidrawElement[] }) => void (scene = elements),
    } as never,
  });
});

describe("a sub-agent whose link to the board is not drawn", () => {
  it("reads the board and changes it", async () => {
    expect(isHiddenWire(scene.find((e) => e.id === "w-k3-board")!)).toBe(true);
    expect((await call("k3", "linked_boards")).text).toContain("Groups never overlap");
    expect((await call("k3", "update_board_card", { card: "c1", append_notes: "Found the pins" })).failed).toBe(false);
    expect(board().cards.c1.notes).toBe("Found the pins");
  });

  it("moves its card with its report", () => {
    expect(columnOf("c1")).toBe("In progress");
    carriedCardReported("k3", "termine", "One line per agent");
    expect(columnOf("c1")).toBe("Done");
  });

  it("is told of the agents a message joined it to, and of its parent", async () => {
    const { text } = await call("k3", "linked_agents");
    for (const id of [ROOT, "k6"]) expect(text, id).toContain(id);
  });
});
