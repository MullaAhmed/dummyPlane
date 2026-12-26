/**
 * What this browser changes on a canvas and on its boards (`./editWire`). A change shows here at once, laid over what the
 * window tells, until the window answers: then what it told holds the change, or it refused it and its own shows again. So
 * once all are answered, this page shows what the window has, whatever was refused, late or lost on the way.
 *
 * One not answered when the connection was cut goes again once it is back, under its own id, which the window makes once.
 * Nothing new is made while the PC is away.
 */
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { createStore } from "zustand";
import { addCard, addColumn, moveCard, moveColumn, removeCard, removeColumn, renameColumn, updateCard } from "@/kanban/board";
import type { KanbanPayload } from "@/nodes/types";
import type { NodeRecord } from "@/store/nodes";
import { isEdited, type Edit, type EditArgs, type EditName } from "./editWire";
import type { Link } from "./link";
import { followerMessages } from "./messages";
import type { Mirror } from "./mirror";

/** The last thing said of a change: why one was not taken, or what was deleted, with the edit an Undo takes back. `n` tells one from the next. */
export const editNoticeStore = createStore<{ text: string | null; undo: string | null; n: number }>()(() => ({ text: null, undo: null, n: 0 }));
export const noticeEdit = (text: string | null, undo: string | null = null) => editNoticeStore.setState(({ n }) => ({ text, undo, n: n + 1 }));
const tell = (why: string) => noticeEdit(why);

/** The quick note just made here, which takes the keyboard once it is drawn. */
export const newNoteStore = createStore<{ nodeId: string | null }>()(() => ({ nodeId: null }));

export interface EditDone {
  id: string;
  /** The node it made. */
  made?: string;
}

interface Pending {
  id: string;
  edit: Edit;
  /** The pieces of a long drawing, which go before it. */
  parts: readonly EditArgs["points"][];
  /** The elements as they look here meanwhile. */
  local: readonly ExcalidrawElement[];
  end: (done: EditDone | null) => void;
}

export interface MakeWith {
  parts?: readonly EditArgs["points"][];
  local?: readonly ExcalidrawElement[];
}

/** `board` after a change to it, as the window will make it; itself when the change is of no board. */
export function boardAfter(board: KanbanPayload, { edit, args }: Edit): KanbanPayload {
  switch (edit) {
    case "cardAdd":
      return board.cards[args.cardId] ? board : addCard(board, args.columnId, { title: args.words.title, notes: args.words.notes, priority: args.words.priority, ...(args.words.due ? { due: args.words.due } : {}) }, () => args.cardId);
    case "cardEdit": {
      const { due, ...rest } = args.set;
      return updateCard(board, args.cardId, { ...rest, ...("due" in args.set ? { due: due ?? undefined } : {}) });
    }
    case "cardMove": {
      const others = board.columns.find((one) => one.id === args.columnId)?.cardIds.filter((id) => id !== args.cardId) ?? [];
      const at = args.before === null ? -1 : others.indexOf(args.before);
      return moveCard(board, args.cardId, args.columnId, at < 0 ? undefined : at);
    }
    case "cardGone":
      return removeCard(board, args.cardId);
    case "columnAdd":
      return board.columns.some((one) => one.id === args.columnId) ? board : addColumn(board, args.title.trim(), () => args.columnId);
    case "columnName":
      return renameColumn(board, args.columnId, args.title.trim());
    case "columnMove": {
      const at = board.columns.filter((one) => one.id !== args.columnId).findIndex((one) => one.id === args.before);
      return moveColumn(board, args.columnId, at < 0 ? board.columns.length : at);
    }
    case "columnGone":
      return removeColumn(board, args.columnId);
    default:
      return board;
  }
}

function nodesAfter(nodes: Record<string, NodeRecord>, { edit, ...rest }: Pending): Record<string, NodeRecord> {
  void rest;
  const nodeId = "nodeId" in edit.args ? edit.args.nodeId : undefined;
  const record = nodeId === undefined ? undefined : nodes[nodeId];
  if (!record || nodeId === undefined) return nodes;
  if (record.kind === "note" && edit.edit === "noteText") return { ...nodes, [nodeId]: { ...record, payload: { ...record.payload, text: edit.args.text } } };
  if (record.kind !== "kanban") return nodes;
  const payload = boardAfter(record.payload, edit);
  return payload === record.payload ? nodes : { ...nodes, [nodeId]: { ...record, payload: { ...record.payload, ...payload } } };
}

function elementsAfter(canvasId: string, elements: readonly ExcalidrawElement[], { edit, local }: Pending): readonly ExcalidrawElement[] {
  if (edit.edit === "noteGone") return elements.filter((e) => e.id !== edit.args.nodeId);
  if (!("canvasId" in edit.args) || edit.args.canvasId !== canvasId) return elements;
  if (edit.edit === "erase") {
    const gone = new Set(edit.args.ids);
    return elements.filter((e) => !gone.has(e.id));
  }
  if (edit.edit !== "place" && edit.edit !== "draw") return elements;
  const mine = new Map(local.map((e) => [e.id, e]));
  const known = new Set(elements.map((e) => e.id));
  // A place is of what stands: one the window took away meanwhile does not come back here.
  const fresh = edit.edit === "draw" ? local.filter((e) => !known.has(e.id)) : [];
  return [...elements.map((e) => mine.get(e.id) ?? e), ...fresh];
}

export function createEditor(link: Pick<Link, "edit" | "onDoc" | "onArrival" | "onCut" | "onRefusal">, mirror: Pick<Mirror, "under" | "redraw" | "run" | "seq">) {
  let pending: Pending[] = [];
  /** The run of the window the pending ones were sent to; asked again after a cut, before they are sent again. */
  let run: string | null = null;
  let away = false;

  function settle(id: string, done: EditDone | null) {
    const one = pending.find((each) => each.id === id);
    if (!one) return;
    pending = pending.filter((each) => each !== one);
    mirror.redraw();
    one.end(done);
  }

  const send = ({ id, edit, parts }: Pending) => parts.every((part) => link.edit(id, "points", part)) && link.edit(id, edit.edit, edit.args);

  return {
    /** Makes a change: it shows at once. Answers once the window took it; null when it did not, which was told. */
    make<Name extends EditName>(edit: Name, args: EditArgs[Name], { parts = [], local = [] }: MakeWith = {}): Promise<EditDone | null> {
      const id = crypto.randomUUID();
      const one: Pending = { id, edit: { edit, args } as Edit, parts, local, end: () => undefined };
      run = mirror.run();
      if (away || !send(one)) {
        tell(followerMessages.edits.away);
        mirror.redraw();
        return Promise.resolve(null);
      }
      return new Promise((resolve) => {
        one.end = resolve;
        pending = [...pending, one];
        mirror.redraw();
      });
    },
    /** How many the window did not answer yet. */
    waiting: () => pending.length,
    start() {
      mirror.under({
        canvas: (canvasId, elements) => pending.reduce((now, one) => elementsAfter(canvasId, now, one), elements),
        nodes: (nodes) => pending.reduce(nodesAfter, nodes),
      });
      const off = [
        link.onCut(() => (away = true)),
        link.onArrival(() => {
          // With none waiting there is nothing to ask of the run first.
          if (pending.length === 0) away = false;
        }),
        link.onDoc((body) => {
          if (isEdited(body)) {
            if (body.state === "done") return settle(body.edited, { id: body.edited, ...(body.made ? { made: body.made } : {}) });
            tell(body.why);
            return body.state === "refused" ? settle(body.edited, null) : undefined;
          }
          const said = (body as { epoch?: unknown }).epoch;
          if (!away || typeof said !== "string") return;
          away = false;
          if (said === run) return void pending.forEach(send);
          // dummyPlane started again since: what became of them is on the screen.
          const lost = pending;
          pending = [];
          if (lost.length > 0) tell(followerMessages.edits.restarted);
          mirror.redraw();
          lost.forEach((one) => one.end(null));
        }),
        // Rust's own: this browser may not, or what was sent is no change.
        link.onRefusal((id, why) => {
          if (!pending.some((one) => one.id === id)) return;
          tell(why);
          settle(id, null);
        }),
      ];
      return () => {
        for (const end of off) end();
        mirror.under(null);
        for (const one of pending) one.end(null);
        pending = [];
      };
    },
  };
}
export type Editor = ReturnType<typeof createEditor>;

let mine: Editor | null = null;
/** The page's own, given by its start (`./boot`). */
export const editWith = (editor: Editor | null) => void (mine = editor);
export const makeEdit = <Name extends EditName>(edit: Name, args: EditArgs[Name], how?: MakeWith): Promise<EditDone | null> => mine?.make(edit, args, how) ?? Promise.resolve(null);
