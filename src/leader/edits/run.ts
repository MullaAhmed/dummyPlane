/**
 * The window's side of what a browser changes (`@/follower/editWire`): each edit is done once, in the order its page made
 * them, judged by how things stand at that moment, and its page is told once the document that holds it was. What an edit
 * does is in the files beside this one.
 */
import type { Edit, EditArgs, Edited, Point } from "@/follower/editWire";
import { PIECES_MOST } from "@/follower/editWire";
import type { Topic } from "@/follower/doc";
import { errorDetail } from "@/lib/errorToast";
import { actMessages } from "../acts/messages";
import { Refused, type Browser } from "../acts/run";
import type { Leader } from "../docs";
import { editMessages } from "./messages";

export type EditRun = Exclude<Edit, { edit: "points" }>;

/** What an edit knows of who makes it. */
export interface Editing {
  page: number;
  browser: Browser;
  /** The run of the window the page's numbers must be of. */
  run: string;
  unchanged: Leader["unchanged"];
  /** The points that went before a long drawing; null when they are not all here. */
  points: (drawing: string, pieces: number) => { points: Point[]; pressures: number[] } | null;
  /** Keeps how to take it back, for its browser alone. */
  undo: (back: () => boolean) => void;
  takeBack: (edit: string) => boolean;
  /** Says that what follows from it elsewhere failed, after it was done. */
  late: (why: string) => void;
}

/** What an edit did: the document to tell of, the elements it changed there by the page's own hand, the node it made. */
export interface Done {
  topic: Topic | null;
  named?: readonly string[];
  made?: string;
}
export type EditDone = (edit: EditRun, editing: Editing) => Done | Promise<Done>;

/** The edits of a browser remembered: one sent again is not done again. */
const KEPT = 500;
/** What a browser deleted can be taken back this many edits later. */
const UNDOS = 50;

interface Kept {
  now: Edited | null;
  page: number;
}

export interface EditsDeps {
  say: (page: number, edited: Edited) => void;
  run: EditDone;
  epoch: string;
  leader: Pick<Leader, "unchanged" | "tellNow">;
  /** Whether a browser is still on the list, with the whole app. */
  isPaired: (browserId: string) => Promise<boolean>;
  /** Changes that waited were not made, as their browser was removed: said once for a page, which is not there to hear it. */
  dropped: (browser: Browser) => void;
}

export function createEdits({ say, run, epoch, leader, isPaired, dropped }: EditsDeps) {
  const kept = new Map<string, Map<string, Kept>>();
  const undos = new Map<string, Map<string, () => boolean>>();
  /** The pieces of a page's long drawings, until the edit that names them. */
  const pieces = new Map<number, Map<string, Pick<EditArgs["points"], "points" | "pressures">[]>>();
  /** One after the other for each page: a second one may rest on the first. None while nothing is under way. */
  const turns = new Map<number, Promise<void>>();
  /** The pages whose changes were dropped, as was said. */
  const told = new Set<number>();

  const of = <T>(all: Map<string, Map<string, T>>, { id }: Browser) => all.get(id) ?? all.set(id, new Map()).get(id)!;
  const trim = <T>(map: Map<string, T>, most: number) => {
    for (const key of map.keys()) {
      if (map.size <= most) return;
      map.delete(key);
    }
  };

  async function begin(page: number, browser: Browser, id: string, edit: EditRun, one: Kept, waited: boolean) {
    const settle = (now: Edited) => {
      one.now = now;
      say(one.page, now);
    };
    const mine = pieces.get(page);
    const parts = mine?.get(id);
    mine?.delete(id);
    const editing: Editing = {
      page,
      browser,
      run: epoch,
      unchanged: leader.unchanged,
      points: (_drawing, count) => {
        if (!parts || parts.length !== count || parts.includes(undefined as never)) return null;
        return { points: parts.flatMap((part) => part.points), pressures: parts.flatMap((part) => part.pressures) };
      },
      undo: (back) => {
        const all = of(undos, browser);
        all.set(id, back);
        trim(all, UNDOS);
      },
      takeBack: (which) => {
        const all = of(undos, browser);
        // One refused for now, by a mission under way, may be asked again.
        const back = all.get(which)?.() ?? false;
        all.delete(which);
        return back;
      },
      late: (why) => say(one.page, { edited: id, run: epoch, state: "late", why }),
    };
    try {
      // It may have been removed while the one before was made.
      if (waited && !(await isPaired(browser.id))) {
        if (!told.has(page)) dropped(browser);
        told.add(page);
        throw new Refused(actMessages.removed);
      }
      const { topic, named, made } = await run(edit, editing);
      if (topic) leader.tellNow(topic, page, named);
      settle({ edited: id, run: epoch, state: "done", ...(made ? { made } : {}) });
    } catch (error) {
      if (!(error instanceof Refused)) console.warn(`${edit.edit}, made in ${browser.name}, failed`, error);
      settle({ edited: id, run: epoch, state: "refused", why: error instanceof Refused ? error.message : errorDetail(error) || editMessages.failed });
    }
  }

  return {
    heard(page: number, browser: Browser, id: string, edit: Edit): Promise<void> {
      if (edit.edit === "points") {
        const { piece, points, pressures } = edit.args;
        const mine = pieces.get(page) ?? pieces.set(page, new Map()).get(page)!;
        const parts = mine.get(id) ?? mine.set(id, []).get(id)!;
        // In their order, as they are sent; anything else makes no whole.
        if (piece === parts.length && parts.length < PIECES_MOST) parts.push({ points, pressures });
        trim(mine, 4);
        return Promise.resolve();
      }
      const all = of(kept, browser);
      const known = all.get(id);
      if (known) {
        known.page = page;
        if (known.now) say(page, known.now);
        return Promise.resolve();
      }
      const one: Kept = { now: null, page };
      all.set(id, one);
      trim(all, KEPT);
      const before = turns.get(page);
      const turn = (before ?? Promise.resolve())
        .then(() => begin(page, browser, id, edit, one, before !== undefined))
        .finally(() => {
          if (turns.get(page) === turn) turns.delete(page);
        });
      turns.set(page, turn);
      return turn;
    },
    left(page: number) {
      pieces.delete(page);
      turns.delete(page);
    },
  };
}
export type Edits = ReturnType<typeof createEdits>;
