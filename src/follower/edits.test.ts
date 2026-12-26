/** This page's own changes: seen at once, gone again when the window refuses, sent again after a cut, and never made while the PC is away. */
import { afterEach, beforeEach, expect, it } from "vitest";
import type { KanbanPayload } from "@/nodes/types";
import type { NodeRecord } from "@/store/nodes";
import type { Told } from "./doc";
import type { Edited } from "./editWire";
import { boardAfter, createEditor, editNoticeStore, noticeEdit } from "./edits";
import { followerMessages } from "./messages";
import { createMirror, createMirrorStore } from "./mirror";

const board = (cards: string[], done: string[] = []): KanbanPayload =>
  ({ title: "Work", columns: [{ id: "todo", title: "To do", cardIds: cards }, { id: "done", title: "Done", cardIds: done }], cards: Object.fromEntries([...cards, ...done].map((id) => [id, { id, title: id, notes: "", priority: "none" }])) }) as KanbanPayload;
const record = (payload: KanbanPayload) => ({ b: { workspaceId: "c", kind: "kanban", payload } }) as unknown as Record<string, NodeRecord>;

let sent: { id: string; edit: string; args: object }[];
let nodes: Record<string, NodeRecord>;
let open: boolean;
let hear: { doc: ((body: unknown) => void)[]; arrive: (() => void)[]; cut: (() => void)[]; refuse: ((id: string, why: string) => void)[] };
let editor: ReturnType<typeof createEditor>;
let stop: () => void;

const say = (body: Told | Edited) => hear.doc.forEach((one) => one(body));
const now = () => (nodes.b as { payload: KanbanPayload }).payload.columns.map(({ cardIds }) => cardIds);
const move = () => editor.make("cardMove", { nodeId: "b", cardId: "x", columnId: "done", before: null });

beforeEach(() => {
  [sent, nodes, open, hear] = [[], {}, true, { doc: [], arrive: [], cut: [], refuse: [] }];
  noticeEdit(null);
  const on = <T,>(list: T[]) => (one: T) => (list.push(one), () => undefined);
  const link = {
    ask: () => open,
    edit: (id: string, edit: string, args: object) => (open ? sent.push({ id, edit, args }) > 0 : false),
    onDoc: on(hear.doc),
    onArrival: on(hear.arrive),
    onCut: on(hear.cut),
    onRefusal: on(hear.refuse),
  };
  const mirror = createMirror(link as never, { store: createMirrorStore(), setNodes: (next) => (nodes = next), setAgents: () => undefined });
  editor = createEditor(link as never, mirror);
  const ends = [mirror.start(), editor.start()];
  stop = () => ends.forEach((end) => end());
  mirror.look("p", "c");
  say({ topic: "nodes:p", epoch: "run", seq: 1, whole: record(board(["x", "y"])) });
});
afterEach(() => stop());

it("shows at once, over what others do meanwhile, and is the window's once it answers", async () => {
  const made = move();
  expect(now()).toEqual([["y"], ["x"]]);
  // Somebody else's card comes before the answer: both show.
  say({ topic: "nodes:p", epoch: "run", seq: 2, whole: record(board(["x", "y", "z"])) });
  expect(now()).toEqual([["y", "z"], ["x"]]);
  say({ topic: "nodes:p", epoch: "run", seq: 3, whole: record(board(["y", "z"], ["x"])) });
  say({ edited: sent[0].id, run: "run", state: "done" });
  expect(now()).toEqual([["y", "z"], ["x"]]);
  await expect(made).resolves.toEqual({ id: sent[0].id });
});

it("refused by the window, or by Rust, it is gone again and its why is told", async () => {
  const [first, second] = [move(), editor.make("cardGone", { nodeId: "b", cardId: "y", was: { title: "y", notes: "" } })];
  expect(now()).toEqual([[], ["x"]]);
  say({ edited: sent[0].id, run: "run", state: "refused", why: "Someone changed it" });
  expect(now()).toEqual([["x"], []]);
  expect(editNoticeStore.getState().text).toBe("Someone changed it");
  hear.refuse.forEach((one) => one(sent[1].id, "Not from here"));
  expect(now()).toEqual([["x", "y"], []]);
  await expect(Promise.all([first, second])).resolves.toEqual([null, null]);
});

it("cut before its answer, it goes again under its own id once the PC is back; none is made meanwhile", async () => {
  void move();
  open = false;
  hear.cut.forEach((one) => one());
  await expect(editor.make("cardIssue", { nodeId: "b", cardId: "y" })).resolves.toBeNull();
  expect(editNoticeStore.getState().text).toBe(followerMessages.edits.away);
  open = true;
  hear.arrive.forEach((one) => one());
  // Not before the window said which run it is.
  expect(sent).toHaveLength(1);
  say({ topic: "nodes:p", epoch: "run", seq: 1, from: 1, changes: [] } as unknown as Told);
  expect(sent.map(({ id, edit }) => [id, edit])).toEqual([[sent[0].id, "cardMove"], [sent[0].id, "cardMove"]]);
});

it("of a window that started again since, nothing is sent again, and what it has now shows", async () => {
  const made = move();
  hear.cut.forEach((one) => one());
  hear.arrive.forEach((one) => one());
  say({ topic: "nodes:p", epoch: "another", seq: 1, whole: record(board(["x", "y"])) });
  await expect(made).resolves.toBeNull();
  expect(sent).toHaveLength(1);
  expect(now()).toEqual([["x", "y"], []]);
  expect(editNoticeStore.getState().text).toBe(followerMessages.edits.restarted);
});

it("the last column a board shows is not taken for the end of it: a card keeps its place among the others", () => {
  const made = boardAfter(board(["x", "y", "z"]), { edit: "cardMove", args: { nodeId: "b", cardId: "z", columnId: "todo", before: "y" } });
  expect(made.columns[0].cardIds).toEqual(["x", "z", "y"]);
  // The one it was to stand above went meanwhile: at the end, as the window puts it.
  expect(boardAfter(board(["x", "y"]), { edit: "cardMove", args: { nodeId: "b", cardId: "x", columnId: "todo", before: "gone" } }).columns[0].cardIds).toEqual(["y", "x"]);
});
