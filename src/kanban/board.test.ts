import { describe, expect, it } from "vitest";
import { readKanbanPayload } from "@/nodes/types";
import {
  addCard,
  addColumn,
  cardText,
  columnOf,
  dueOf,
  dueState,
  emptyBoard,
  moveCard,
  moveCardsTo,
  moveColumn,
  removeCard,
  removeColumn,
  renameColumn,
  restoreCard,
  restoreColumn,
  updateCard,
} from "./board";

const ids = () => {
  let n = 0;
  return () => `id${++n}`;
};

const draft = (title: string) => ({ title, notes: "", priority: "none" as const });

/** The cards no sync made, for an undo: here, those of the board when the delete was made. */
const known = (b: { cards: Record<string, unknown> }) => new Set(Object.keys(b.cards));

function board() {
  const newId = ids();
  let b = emptyBoard(["To do", "Doing", "Done"], newId);
  b = addCard(b, "id1", draft("a"), newId);
  b = addCard(b, "id1", draft("b"), newId);
  b = addCard(b, "id2", draft("c"), newId);
  return b;
}

describe("board", () => {
  it("starts with its columns and no card", () => {
    expect(emptyBoard(["A", "B"], ids())).toEqual({
      columns: [
        { id: "id1", title: "A", cardIds: [] },
        { id: "id2", title: "B", cardIds: [] },
      ],
      cards: {},
    });
  });

  it("adds, renames and removes columns with their cards", () => {
    let b = addColumn(board(), "Later", () => "x");
    expect(b.columns.map((c) => c.title)).toEqual(["To do", "Doing", "Done", "Later"]);
    b = renameColumn(b, "x", "Someday");
    expect(b.columns[3].title).toBe("Someday");
    b = removeColumn(b, "id1");
    expect(b.columns.map((c) => c.id)).toEqual(["id2", "id3", "x"]);
    expect(Object.keys(b.cards)).toEqual(["id6"]);
  });

  it("moves a column to an index among the other columns, clamped to the board", () => {
    const b = board();
    const order = (next: typeof b) => next.columns.map((c) => c.id);
    expect(order(moveColumn(b, "id1", 1))).toEqual(["id2", "id1", "id3"]);
    expect(order(moveColumn(b, "id1", 2))).toEqual(["id2", "id3", "id1"]);
    expect(order(moveColumn(b, "id3", 0))).toEqual(["id3", "id1", "id2"]);
    // Past the end is the end; below 0 is the start; the cards go with their column.
    expect(order(moveColumn(b, "id1", 99))).toEqual(["id2", "id3", "id1"]);
    expect(order(moveColumn(b, "id3", -4))).toEqual(["id3", "id1", "id2"]);
    expect(moveColumn(b, "id1", 1).columns[1].cardIds).toEqual(["id4", "id5"]);
    expect(moveColumn(b, "id1", 1).cards).toBe(b.cards);
    // An unknown column leaves the board as it is; the input is untouched.
    expect(moveColumn(b, "nope", 0)).toBe(b);
    expect(order(b)).toEqual(["id1", "id2", "id3"]);
  });

  it("moves all the cards of a column to the end of another, in their order", () => {
    const b = board();
    const moved = moveCardsTo(b, "id1", "id2");
    expect(moved.columns.map((c) => c.cardIds)).toEqual([[], ["id6", "id4", "id5"], []]);
    expect(moved.cards).toBe(b.cards);
    // Removing the emptied column then deletes no card.
    expect(Object.keys(removeColumn(moved, "id1").cards).sort()).toEqual(["id4", "id5", "id6"]);
    // An empty column moves nothing; an unknown or the same column leaves the board as it is.
    expect(moveCardsTo(b, "id3", "id1").columns.map((c) => c.cardIds)).toEqual(b.columns.map((c) => c.cardIds));
    expect(moveCardsTo(b, "id1", "id1")).toBe(b);
    expect(moveCardsTo(b, "nope", "id1")).toBe(b);
    expect(moveCardsTo(b, "id1", "nope")).toBe(b);
    expect(b.columns[0].cardIds).toEqual(["id4", "id5"]);
  });

  it("puts a deleted column back where it was, with its cards, once (the delete's undo)", () => {
    const b = board();
    const column = b.columns[0];
    const cards = { id4: b.cards.id4, id5: b.cards.id5 };
    const removed = removeColumn(b, column.id);
    const back = restoreColumn(removed, column, cards, 0, known(b));
    expect(back.columns).toEqual(b.columns);
    expect(back.cards).toEqual(b.cards);
    // A second undo, or a column already there, changes nothing.
    expect(restoreColumn(back, column, cards, 0, known(b))).toBe(back);
    // A card placed elsewhere since stays there; the index is clamped to the board.
    const elsewhere = addCard(removed, "id3", draft("again"), () => "id5");
    const kept = restoreColumn(elsewhere, column, cards, 9, known(b));
    expect(kept.columns.map((c) => c.id)).toEqual(["id2", "id3", "id1"]);
    expect(kept.columns[2].cardIds).toEqual(["id4"]);
    expect(kept.cards.id5.title).toBe("again");
  });

  it("puts a deleted card back at its place in its column, unless it is back or its column gone", () => {
    const b = board();
    const card = b.cards.id4;
    const removed = removeCard(b, "id4");
    const back = restoreCard(removed, card, "id1", 0, known(b));
    expect(back.columns[0].cardIds).toEqual(["id4", "id5"]);
    expect(back.cards.id4).toEqual(card);
    expect(restoreCard(back, card, "id1", 0, known(b))).toBe(back);
    const gone = removeColumn(removed, "id1");
    expect(restoreCard(gone, card, "id1", 0, known(b))).toBe(gone);
  });

  describe("with a card linked to an issue a sync brought back meanwhile", () => {
    const link = (repo: string) => ({ repo, number: 7, url: "https://github.com/o/r/issues/7", state: "open" as const });
    const linked = () => updateCard(board(), "id4", { notes: "mine", github: link("o/r") });
    /** A sync's card for issue #7, at the end of `columnId`. */
    const synced = (b: ReturnType<typeof board>, columnId: string) => updateCard(addCard(b, columnId, draft("Issue 7"), () => "id9"), "id9", { github: link("O/R") });

    it("puts the deleted card back in place of the sync's, not beside it: one card per issue", () => {
      const b = linked();
      const back = restoreCard(synced(removeCard(b, "id4"), "id1"), b.cards.id4, "id1", 0, known(b));
      expect(back.columns[0].cardIds).toEqual(["id4", "id5"]);
      expect(back.cards.id9).toBeUndefined();
      expect(back.cards.id4.notes).toBe("mine");
    });

    it("puts the deleted column back with it, in place of the sync's", () => {
      const b = linked();
      const column = b.columns[0];
      const back = restoreColumn(synced(removeColumn(b, column.id), "id2"), column, { id4: b.cards.id4, id5: b.cards.id5 }, 0, known(b));
      expect(back.columns.map((c) => c.cardIds)).toEqual([["id4", "id5"], ["id6"], []]);
      expect(back.cards.id9).toBeUndefined();
    });

    it("leaves a card that already shared the issue when the card was deleted: only a sync's newcomer gives way", () => {
      // Two cards of one issue from before (an older sync, a race): deleting one and taking it back keeps the other.
      const b = updateCard(linked(), "id6", { notes: "theirs", github: link("o/r") });
      const back = restoreCard(removeCard(b, "id4"), b.cards.id4, "id1", 0, known(b));
      expect(back.cards.id6.notes).toBe("theirs");
      expect(back.columns.map((c) => c.cardIds)).toEqual([["id4", "id5"], ["id6"], []]);
      const column = b.columns[1];
      const kept = restoreColumn(removeColumn(b, column.id), column, { id6: b.cards.id6 }, 1, known(b));
      expect(kept.cards.id4.notes).toBe("mine");
      expect(kept.columns.map((c) => c.cardIds)).toEqual([["id4", "id5"], ["id6"], []]);
    });
  });

  it("adds a card at the end of a column, not to an unknown one", () => {
    const b = board();
    expect(b.columns[0].cardIds).toEqual(["id4", "id5"]);
    expect(b.cards.id4).toEqual({ id: "id4", title: "a", notes: "", priority: "none" });
    expect(addCard(b, "nope", draft("z"))).toBe(b);
  });

  it("keeps a due date only when set", () => {
    const b = addCard(emptyBoard(["A"], () => "c"), "c", { ...draft("x"), due: "2026-01-02" }, () => "k");
    expect(b.cards.k.due).toBe("2026-01-02");
    expect(updateCard(b, "k", { due: undefined }).cards.k).not.toHaveProperty("due");
  });

  it("updates and removes cards", () => {
    let b = updateCard(board(), "id4", { title: "A", priority: "high" });
    expect(b.cards.id4).toMatchObject({ title: "A", priority: "high" });
    b = removeCard(b, "id4");
    expect(b.cards.id4).toBeUndefined();
    expect(b.columns[0].cardIds).toEqual(["id5"]);
  });

  it("moves a card between columns and within one", () => {
    const b = board();
    const moved = moveCard(b, "id4", "id2", 0);
    expect(moved.columns[0].cardIds).toEqual(["id5"]);
    expect(moved.columns[1].cardIds).toEqual(["id4", "id6"]);
    expect(columnOf(moved, "id4")?.id).toBe("id2");
    expect(moveCard(b, "id4", "id1").columns[0].cardIds).toEqual(["id5", "id4"]);
    expect(moveCard(b, "id5", "id1", 0).columns[0].cardIds).toEqual(["id5", "id4"]);
    expect(moveCard(b, "id4", "id3", 99).columns[2].cardIds).toEqual(["id4"]);
    expect(moveCard(b, "nope", "id2")).toBe(b);
    expect(moveCard(b, "id4", "nope")).toBe(b);
  });

  it("gives a card's text as its title then its notes", () => {
    expect(cardText({ title: " Fix login ", notes: "" })).toBe("Fix login");
    expect(cardText({ title: "Fix login", notes: "On Safari\n" })).toBe("Fix login\n\nOn Safari");
  });

  it("dates presets from today", () => {
    const now = new Date(2026, 11, 31, 15);
    expect(dueOf("today", now)).toBe("2026-12-31");
    expect(dueOf("tomorrow", now)).toBe("2027-01-01");
    expect(dueOf("nextWeek", now)).toBe("2027-01-07");
    expect(dueState("2026-12-30", now)).toBe("overdue");
    expect(dueState("2026-12-31", now)).toBe("today");
    expect(dueState("2027-01-01", now)).toBe("later");
  });
});

describe("readKanbanPayload", () => {
  it("reads nothing as an empty board", () => {
    expect(readKanbanPayload(null)).toEqual({ columns: [], cards: {} });
    expect(readKanbanPayload({ columns: "x", cards: 3 })).toEqual({ columns: [], cards: {} });
  });

  it("keeps a valid board as it is, GitHub link included", () => {
    const github = { repo: "o/r", number: 29, url: "https://github.com/o/r/issues/29", state: "open" as const };
    const b = {
      columns: [{ id: "c1", title: "To do", cardIds: ["k1"] }],
      cards: { k1: { id: "k1", title: "t", notes: "n", due: "2026-10-28", priority: "high" as const, github } },
    };
    expect(readKanbanPayload(JSON.parse(JSON.stringify(b)))).toEqual(b);
  });

  it("keeps the name an agent gave its board (open_board), and drops a blank one", () => {
    const columns = [{ id: "c1", title: "To do", cardIds: [] }];
    expect(readKanbanPayload({ title: " Issues ", columns, cards: {} })).toEqual({ title: "Issues", columns, cards: {} });
    expect(readKanbanPayload({ title: "  ", columns, cards: {} })).toEqual({ columns, cards: {} });
    expect(readKanbanPayload({ title: 7, columns, cards: {} })).toEqual({ columns, cards: {} });
  });

  it("drops what it cannot read", () => {
    expect(
      readKanbanPayload({
        columns: [
          { id: "c1", title: 4, cardIds: ["k1", "k1", "ghost", 7] },
          { id: "c1", title: "dup", cardIds: [] },
          { title: "no id" },
          { id: "c2", title: "B", cardIds: ["k1", "k2"] },
        ],
        cards: {
          k1: { title: "t", priority: "urgent", due: "tomorrow", github: { repo: "o/r", number: "1" } },
          k2: { title: "u", notes: "n", priority: "low" },
          orphan: { title: "o" },
        },
      }),
    ).toEqual({
      columns: [
        { id: "c1", title: "", cardIds: ["k1"] },
        { id: "c2", title: "B", cardIds: ["k2"] },
      ],
      cards: { k1: { id: "k1", title: "t", notes: "", priority: "none" }, k2: { id: "k2", title: "u", notes: "n", priority: "low" } },
    });
  });
});

describe("readKanbanPayload's GitHub link", () => {
  it("keeps a valid link and its project, drops a bad one", () => {
    const base = { columns: [], cards: {} };
    expect(readKanbanPayload({ ...base, github: { repo: "o/r", project: { owner: "o", number: 2 } } }).github).toEqual({
      repo: "o/r",
      project: { owner: "o", number: 2 },
    });
    expect(readKanbanPayload({ ...base, github: { repo: "o/r", project: { owner: "o", number: "2" } } }).github).toEqual({ repo: "o/r" });
    expect(readKanbanPayload({ ...base, github: { repo: "not a repo" } })).not.toHaveProperty("github");
  });

  it("reads back who holds a card and that its agent was closed, and drops what it cannot read", () => {
    const card = { id: "c1", title: "Login", notes: "", priority: "none", agent: "Robin", agentStatus: "gone", held: { by: "batman", at: 5, told: true } };
    const columns = [{ id: "doing", title: "In progress", cardIds: ["c1"] }];
    expect(readKanbanPayload({ columns, cards: { c1: card } }).cards.c1).toEqual(card);
    expect(readKanbanPayload({ columns, cards: { c1: { ...card, held: { by: "batman", at: "now" }, agentStatus: "lost" } } }).cards.c1).toEqual({ id: "c1", title: "Login", notes: "", priority: "none", agent: "Robin" });
  });
});
