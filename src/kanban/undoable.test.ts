// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { KanbanPayload } from "@/nodes/types";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { removeCardUndoable, removeColumnUndoable } from "./undoable";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" }, newElementWith: (e: object, patch: object) => ({ ...e, ...patch }) }));

const fresh = (): KanbanPayload => ({
  columns: [
    { id: "todo", title: "To do", cardIds: ["c1", "c2"] },
    { id: "done", title: "Done", cardIds: ["c3"] },
  ],
  cards: {
    c1: { id: "c1", title: "One", notes: "", priority: "none" },
    c2: { id: "c2", title: "Two", notes: "", priority: "none" },
    c3: { id: "c3", title: "Three", notes: "", priority: "none" },
  },
});
const boardOf = () => (nodesStore.getState().nodes.b1 as { payload: KanbanPayload }).payload;

beforeAll(async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("b1", { workspaceId: "w1", kind: "kanban", payload: fresh() });
});
beforeEach(() => void nodesStore.getState().update("b1", fresh()));

describe("removeCardUndoable", () => {
  it("deletes the card and gives what was removed, its place and a restore", () => {
    const removed = removeCardUndoable("b1", "c2")!;
    expect(removed).toMatchObject({ card: fresh().cards.c2, column: { id: "todo" }, index: 1 });
    expect(removed.before).toEqual(fresh());
    expect(boardOf().cards.c2).toBeUndefined();
    expect(boardOf().columns[0].cardIds).toEqual(["c1"]);
    expect(removed.restore()).toBe("back");
    expect(boardOf()).toEqual(fresh());
  });

  it("does nothing for a card or a board that is not there", () => {
    expect(removeCardUndoable("b1", "nope")).toBeNull();
    expect(removeCardUndoable("nope", "c1")).toBeNull();
    expect(boardOf()).toEqual(fresh());
  });

  it("says why a restore put nothing back: already back, its column gone, the board gone", () => {
    const removed = removeCardUndoable("b1", "c1")!;
    expect(removed.restore()).toBe("back");
    expect(removed.restore()).toBe("already");
    expect(boardOf().columns[0].cardIds).toEqual(["c1", "c2"]);

    const again = removeCardUndoable("b1", "c1")!;
    nodesStore.getState().update("b1", { columns: boardOf().columns.filter((c) => c.id !== "todo") });
    expect(again.restore()).toBe("no-column");
    expect(boardOf().cards.c1).toBeUndefined();
    expect(removeCardUndoable("b9", "c1")).toBeNull();
  });
});

describe("removeColumnUndoable", () => {
  it("deletes the column with its cards, and restores both at its place", () => {
    const removed = removeColumnUndoable("b1", "todo")!;
    expect(removed.column.title).toBe("To do");
    expect(Object.keys(removed.cards)).toEqual(["c1", "c2"]);
    expect(boardOf().columns.map((c) => c.id)).toEqual(["done"]);
    expect(Object.keys(boardOf().cards)).toEqual(["c3"]);
    expect(removed.restore()).toBe("back");
    expect(boardOf()).toEqual(fresh());
    expect(removed.restore()).toBe("already");
  });

  it("does nothing for a column that is not there", () => {
    expect(removeColumnUndoable("b1", "nope")).toBeNull();
    expect(boardOf()).toEqual(fresh());
  });
});

describe("a column's Undo under a mission", () => {
  const mission = (state: string) => ({ workspaceId: "w1", kind: "fleet", payload: { name: "F", mission: { board: "b1", state, members: [], tasks: [] } } }) as unknown as NodeRecord;
  const fleet = (state: string) => nodesStore.setState((s) => ({ nodes: { ...s.nodes, fleet: mission(state) } }));
  afterEach(() => nodesStore.setState((s) => ({ nodes: Object.fromEntries(Object.entries(s.nodes).filter(([id]) => id !== "fleet")) })));

  it("does not move the columns it works with, and can be asked again once it is over", () => {
    const removed = removeColumnUndoable("b1", "todo")!;
    const standing = boardOf();
    fleet("en_cours");
    expect(removed.restore()).toBe("mission");
    expect(boardOf()).toEqual(standing);
    fleet("termine");
    expect(removed.restore()).toBe("back");
    expect(boardOf()).toEqual(fresh());
  });

  it("puts back a column that is none of its own", () => {
    nodesStore.getState().update("b1", { columns: [fresh().columns[0], { id: "later", title: "Later", cardIds: [] }, fresh().columns[1]] });
    const removed = removeColumnUndoable("b1", "later")!;
    fleet("en_cours");
    expect(removed.restore()).toBe("back");
  });
});
