// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { moveCard } from "@/kanban/board";
import type { KanbanPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { KanbanNode } from "./KanbanNode";

/** The cards drawn, by title: each card draws its agent's chip once. */
const drawn = vi.hoisted(() => [] as string[]);
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("./AgentChip", async (original) => ({
  ...(await original<object>()),
  AgentChip: ({ card }: { card: { title: string } }) => {
    drawn.push(card.title);
    return null;
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const COLUMNS = ["todo", "doing", "done"];
const ids = Array.from({ length: 12 }, (_, i) => `c${i}`);
const payload = (): KanbanPayload => ({
  columns: COLUMNS.map((id, k) => ({ id, title: `Column ${k + 1}`, cardIds: ids.filter((_, i) => i % 3 === k) })),
  cards: Object.fromEntries(ids.map((id, i) => [id, { id, title: id, notes: "", priority: "none" as const, agent: i === 1 ? "Ada" : i === 4 ? "Bea" : "Someone" }])),
});
const agent = (name: string, card: string) => ({
  workspaceId: "w1",
  kind: "terminal" as const,
  payload: { title: name, name, agent: "claude" as const, cwd: "D:/p", shell: "default" as const, command: "", forCards: [{ board: "board", card }] },
});
const board = () => nodesStore.getState().nodes.board.payload as KanbanPayload;

let root: Root;
const show = async (beside?: readonly string[]) => {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<KanbanNode nodeId="board" beside={beside} />));
};

beforeEach(() => {
  mockIPC(() => undefined);
  const running = { state: "running" as const };
  terminalStatusStore.setState({ statuses: { ada: running, bea: running } as never });
  agentActivityStore.setState({ activities: { ada: { activity: "idle", since: 1 }, bea: { activity: "working", since: 1 } } });
  nodesStore.setState({ nodes: { board: { workspaceId: "w1", kind: "kanban", payload: payload() }, ada: agent("Ada", "c1"), bea: agent("Bea", "c4") } });
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it.each([
  ["on the canvas", undefined],
  ["beside a chat", ["c1"]],
])("draws only the card of the agent whose state changed, %s", async (_, beside) => {
  await show(beside);
  expect(new Set(drawn.splice(0))).toEqual(new Set(ids));
  await act(async () => agentActivityStore.setState((s) => ({ activities: { ...s.activities, ada: { activity: "waiting", since: 2 } } })));
  expect(drawn.splice(0)).toEqual(["c1"]);
});

it("draws the card that moved and its new neighbours, none of the third column's", async () => {
  await show();
  drawn.length = 0;
  await act(async () => nodesStore.getState().update("board", moveCard(board(), "c3", "doing", 1)));
  expect(drawn.splice(0)).toEqual(["c3"]);
  // Taken from the top, the next one is the first now, and its menu says so.
  await act(async () => nodesStore.getState().update("board", moveCard(board(), "c0", "doing", 1)));
  expect(drawn.splice(0).sort()).toEqual(["c0", "c6"]);
  expect([...document.querySelectorAll('[data-column-id="doing"] [data-card-id]')].map((card) => (card as HTMLElement).dataset.cardId)).toEqual(["c1", "c0", "c3", "c4", "c7", "c10"]);
});

it("marks the cards of the chat it stands beside when they change, the others left alone", async () => {
  await show(["c1"]);
  drawn.length = 0;
  // The same cards in a new array, as the pane hands them.
  await act(async () => root.render(<KanbanNode nodeId="board" beside={["c1"]} />));
  expect(drawn).toEqual([]);
  await act(async () => root.render(<KanbanNode nodeId="board" beside={["c1", "c5"]} />));
  expect(drawn).toEqual(["c5"]);
  expect(document.querySelectorAll("[data-own-card]")).toHaveLength(2);
});
