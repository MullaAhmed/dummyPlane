import { describe, expect, it } from "vitest";
import { addColumn, moveColumn, removeColumn, renameColumn } from "./board";
import { readKanbanPayload, type KanbanPayload } from "@/nodes/types";
import {
  blockedColumn,
  boardView,
  doneTarget,
  flagCard,
  inProgressColumn,
  setCardAgent,
  linkedTo,
  linkFleet,
  missionColumns,
  missionColumnsMoved,
  planRequest,
  startCard,
  todoColumnOf,
  withBlockedColumn,
  withInProgressColumn,
  withTaskCards,
  type RequestTexts,
} from "./missionLink";

const ids = () => {
  let n = 0;
  return () => `new${++n}`;
};

function board(): KanbanPayload {
  return {
    columns: [
      { id: "todo", title: "To do", cardIds: ["a", "b"] },
      { id: "done", title: "Done", cardIds: [] },
    ],
    cards: {
      a: { id: "a", title: "Login", notes: "OAuth\nGitHub", priority: "high", due: "2026-11-02", github: { repo: "me/app", number: 12, url: "u", state: "open" } },
      b: { id: "b", title: "Logout", notes: "", priority: "none" },
    },
  };
}

const texts: RequestTexts = {
  request: (column, count, cards) => `PLAN ${column} (${count}): ${cards}`,
  priorities: { low: "low", medium: "medium", high: "high" },
  due: (date) => `due ${date}`,
  issue: (number, repo) => `#${number} ${repo}`,
};

describe("linkFleet", () => {
  it("remembers the column and its fleet", () => {
    const linked = linkFleet(board(), "orc", "todo");
    expect(linked.orchestrator).toEqual({ nodeId: "orc", columnId: "todo" });
    expect(linkedTo(linked, "orc")).toBe(true);
    expect(linkedTo(linked, "other")).toBe(false);
  });

  it("ignores an unknown column", () => {
    const b = board();
    expect(linkFleet(b, "orc", "nope")).toBe(b);
  });

  it("survives a save, and a broken link is dropped", () => {
    const saved = JSON.parse(JSON.stringify(linkFleet(board(), "orc", "todo")));
    expect(readKanbanPayload(saved).orchestrator).toEqual({ nodeId: "orc", columnId: "todo" });
    expect(readKanbanPayload({ ...saved, orchestrator: { nodeId: 3 } }).orchestrator).toBeUndefined();
    expect(readKanbanPayload({ ...saved, orchestrator: "orc" }).orchestrator).toBeUndefined();
  });

  it("reads a card's agent chip", () => {
    const raw = JSON.parse(JSON.stringify(board()));
    raw.cards.a.agent = "Hawkgirl";
    raw.cards.b.agent = 4;
    const read = readKanbanPayload(raw);
    expect(read.cards.a.agent).toBe("Hawkgirl");
    expect(read.cards.b.agent).toBeUndefined();
  });

  it("reads a chip's alert, never without an agent", () => {
    const raw = JSON.parse(JSON.stringify(board()));
    raw.cards.a = { ...raw.cards.a, agent: "Hawkgirl", agentStatus: "blocked" };
    raw.cards.b = { ...raw.cards.b, agentStatus: "failed" };
    const read = readKanbanPayload(raw);
    expect(read.cards.a.agentStatus).toBe("blocked");
    expect(read.cards.b.agentStatus).toBeUndefined();
    raw.cards.a.agentStatus = "weird";
    expect(readKanbanPayload(raw).cards.a.agentStatus).toBeUndefined();
  });
});

describe("planRequest", () => {
  it("lists the column's cards on one line, with their details", () => {
    const text = planRequest(board(), "todo", texts)!;
    expect(text).not.toMatch(/\n/);
    expect(text).toBe("PLAN To do (2): 1) [a] Login — OAuth GitHub — high — due 2026-11-02 — #12 me/app | 2) [b] Logout");
  });

  it("cuts long notes", () => {
    const b = board();
    b.cards.b.notes = "x".repeat(1000);
    expect(planRequest(b, "todo", texts)!.length).toBeLessThan(500);
  });

  it("never cuts notes inside an emoji: the request is typed to the Fleet through Rust, which refuses half of one", () => {
    const b = board();
    // 🎉 straddles the cut at 279 units: its first half would be the last unit kept.
    b.cards.b.notes = `${"x".repeat(278)}🎉 and more`;
    expect(planRequest(b, "todo", texts)!).toContain(`[b] Logout — ${"x".repeat(278)}…`);
  });

  it("is null for an empty or unknown column", () => {
    expect(planRequest(board(), "done", texts)).toBeNull();
    expect(planRequest(board(), "nope", texts)).toBeNull();
  });
});

describe("startCard", () => {
  it("creates In progress before the done column and sets the agent chip", () => {
    const started = startCard(board(), "a", "Hawkgirl", "In progress", ids())!;
    expect(started.columnId).toBe("new1");
    expect(started.board.columns.map((c) => c.title)).toEqual(["To do", "In progress", "Done"]);
    expect(started.board.cards.a.agent).toBe("Hawkgirl");
    // The move is the caller's (GitHub follows it).
    expect(started.board.columns[0].cardIds).toContain("a");
  });

  it("reuses an existing in-progress column, whatever its case", () => {
    const b = board();
    b.columns.splice(1, 0, { id: "doing", title: "In Progress", cardIds: [] });
    expect(inProgressColumn(b)?.id).toBe("doing");
    expect(startCard(b, "a", "Hawkgirl", "In progress", ids())!.columnId).toBe("doing");
    expect(withInProgressColumn(b, "In progress").board).toBe(b);
  });

  it("is null for an unknown card", () => {
    expect(startCard(board(), "zzz", "Hawkgirl", "In progress")).toBeNull();
  });

  it("adds the column at the end of a board without columns", () => {
    const placed = withInProgressColumn({ columns: [], cards: {} }, "In progress", ids());
    expect(placed.board.columns).toEqual([{ id: "new1", title: "In progress", cardIds: [] }]);
  });
});

describe("the agent chip", () => {
  it("names the agent a sub-task went to, its alert cleared", () => {
    const flagged = flagCard(setCardAgent(board(), "a", "Hawkgirl"), "a", "failed");
    expect(flagged.cards.a).toMatchObject({ agent: "Hawkgirl", agentStatus: "failed" });
    const handed = setCardAgent(flagged, "a", "Cyborg");
    expect(handed.cards.a.agent).toBe("Cyborg");
    expect(handed.cards.a).not.toHaveProperty("agentStatus");
    expect(setCardAgent(board(), "zzz", "Cyborg").cards).toEqual(board().cards);
  });

  it("goes on alert for blocked or failed, the card staying in its column", () => {
    const started = startCard(board(), "a", "Hawkgirl", "In progress", ids())!.board;
    const blocked = flagCard(started, "a", "blocked");
    expect(blocked.cards.a.agentStatus).toBe("blocked");
    expect(blocked.columns).toBe(started.columns);
    expect(flagCard(blocked, "a", "blocked")).toBe(blocked);
    expect(flagCard(blocked, "a", "failed").cards.a.agentStatus).toBe("failed");
  });

  it("flags only a card with an agent", () => {
    const b = board();
    expect(flagCard(b, "a", "blocked")).toBe(b);
    expect(flagCard(b, "zzz", "blocked")).toBe(b);
  });

  it("is cleared when the card starts again", () => {
    const flagged = flagCard(setCardAgent(board(), "a", "Hawkgirl"), "a", "blocked");
    expect(startCard(flagged, "a", "Hawkgirl", "In progress", ids())!.board.cards.a).not.toHaveProperty("agentStatus");
  });
});

describe("doneTarget", () => {
  it("is the done column, until the card is in it", () => {
    const b = board();
    expect(doneTarget(b, "a")).toBe("done");
    b.columns[0].cardIds = ["b"];
    b.columns[1].cardIds = ["a"];
    expect(doneTarget(b, "a")).toBeNull();
    expect(doneTarget(b, "zzz")).toBeNull();
  });
});

describe("boardView", () => {
  it("gives columns and cards with their ids, the linked column marked", () => {
    const view = boardView("k1", linkFleet(board(), "orc", "todo"));
    expect(view.board).toBe("k1");
    expect(view.columns[0]).toMatchObject({ id: "todo", linked: true });
    expect(view.columns[1].linked).toBe(false);
    expect(view.columns[0].cards[0]).toEqual({
      id: "a",
      title: "Login",
      notes: "OAuth\nGitHub",
      priority: "high",
      due: "2026-11-02",
      github: { repo: "me/app", number: 12, url: "u", state: "open" },
      agent: null,
      agent_status: null,
    });
    expect(view.columns[0].cards[1].github).toBeNull();
  });
});

describe("a mission's cards on the board its Manager runs", () => {
  it("takes the column handed to the fleet as the to-do, else the first one", () => {
    expect(todoColumnOf(board(), "chef")?.id).toBe("todo");
    const handed = linkFleet(board(), "chef", "done");
    expect(todoColumnOf(handed, "chef")?.id).toBe("done");
    expect(todoColumnOf(handed, "other")?.id).toBe("todo");
    expect(todoColumnOf({ columns: [], cards: {} }, "chef")).toBeUndefined();
  });

  it("makes a card for each task without one, its brief as notes, in order, at the end of the to-do", () => {
    const tasks = [
      { title: "Login", brief: "already a card", card: "a" },
      { title: "API", brief: "Build the API\nthen test it" },
      { title: "Docs", brief: "Write the docs" },
    ];
    const { board: next, tasks: carded } = withTaskCards(board(), "todo", tasks, ids());
    expect(carded.map((t) => t.card)).toEqual(["a", "new1", "new2"]);
    expect(next.columns[0].cardIds).toEqual(["a", "b", "new1", "new2"]);
    expect(next.cards.new1).toEqual({ id: "new1", title: "API", notes: "Build the API then test it", priority: "none" });
    // Each task keeps its own fields.
    expect(carded[1]).toMatchObject({ title: "API", brief: "Build the API\nthen test it" });
  });

  it("writes the notes a task's reader gives, in place of its brief on one line", () => {
    const tasks = [
      { title: "API", brief: "Build the API\nthen test it", preset: "Frontend" },
      { title: "Docs", brief: "Write the docs" },
    ];
    const notesOf = (task: { brief: string; preset?: string }) => (task.preset ? `Preset: ${task.preset}. ${task.brief.replace(/\s+/g, " ")}` : task.brief);
    const { board: next } = withTaskCards(board(), "todo", tasks, ids(), () => false, notesOf);
    expect(next.cards.new1).toEqual({ id: "new1", title: "API", notes: "Preset: Frontend. Build the API then test it", priority: "none" });
    expect(next.cards.new2.notes).toBe("Write the docs");
    // Left out, the notes are the brief on one line, whatever the task carries.
    expect(withTaskCards(board(), "todo", tasks, ids()).board.cards.new1.notes).toBe("Build the API then test it");
  });

  it("leaves a task its card on another board of the fleet: that card follows it", () => {
    const { board: next, tasks } = withTaskCards(board(), "todo", [{ title: "Pay", brief: "b", card: "other1" }], ids(), (id) => id === "other1");
    expect(tasks[0].card).toBe("other1");
    expect(Object.keys(next.cards)).toEqual(["a", "b"]);
  });

  it("marks a task whose card it makes (cardMade), never one that names a card of the board or another board's", () => {
    const tasks: { title: string; brief: string; card?: string; cardMade?: boolean }[] = [
      { title: "Login", brief: "the user's own card", card: "a" },
      { title: "Pay", brief: "on another board", card: "other1" },
      { title: "API", brief: "Build the API" },
      { title: "Gone", brief: "its card left the board", card: "zz" },
    ];
    const { tasks: carded } = withTaskCards(board(), "todo", tasks, ids(), (id) => id === "other1");
    expect(carded.map((t) => [t.card, t.cardMade])).toEqual([["a", undefined], ["other1", undefined], ["new1", true], ["new2", true]]);
    // A task marked already stays so when its card is there.
    expect(withTaskCards(board(), "todo", [{ title: "Login", brief: "b", card: "a", cardMade: true }], ids()).tasks[0].cardMade).toBe(true);
  });

  it("makes a card again for a task whose card left the board, and nothing for an unknown column", () => {
    expect(withTaskCards(board(), "todo", [{ title: "Gone", brief: "b", card: "zz" }], ids()).tasks[0].card).toBe("new1");
    const same = board();
    expect(withTaskCards(same, "nope", [{ title: "X", brief: "b" }]).board).toBe(same);
  });

  it("puts a Blocked column before the done one, made once", () => {
    const placed = withBlockedColumn(board(), "Blocked", ids());
    expect(placed.board.columns.map((c) => c.title)).toEqual(["To do", "Blocked", "Done"]);
    expect(blockedColumn(placed.board)?.id).toBe(placed.columnId);
    expect(withBlockedColumn(placed.board, "Blocked", ids()).board).toBe(placed.board);
  });
});

describe("the columns a running mission works with", () => {
  /** A board with every column a mission finds by title, the Done one last. */
  const full = (): KanbanPayload => ({
    columns: [
      { id: "todo", title: "To do", cardIds: [] },
      { id: "doing", title: "In progress", cardIds: [] },
      { id: "blocked", title: "Blocked", cardIds: [] },
      { id: "reported", title: "Reported, not merged", cardIds: [] },
      { id: "done", title: "Done", cardIds: [] },
    ],
    cards: {},
  });

  it("finds each by its own rule", () => {
    expect(missionColumns(full(), "chef")).toEqual({ todo: "todo", inProgress: "doing", blocked: "blocked", reported: "reported", done: "done", namedDone: "done" });
    const plain = { columns: [{ id: "a", title: "Ideas", cardIds: [] }, { id: "b", title: "Later", cardIds: [] }], cards: {} };
    expect(missionColumns(plain, "chef")).toEqual({ todo: "a", inProgress: undefined, blocked: undefined, reported: undefined, done: "b", namedDone: undefined });
  });

  it("says which column a change would make it find elsewhere, and null when none", () => {
    expect(missionColumnsMoved(full(), renameColumn(full(), "reported", "Review"), "chef")).toBe("reported");
    // The Done column renamed while it is last stays the last-column Done, but a done report and the queue look for the
    // title itself (namedDoneColumn), so the rename is still a change; once another column is last, the Done one moves.
    expect(missionColumnsMoved(full(), renameColumn(full(), "done", "Shipped"), "chef")).toBe("namedDone");
    const added = addColumn(full(), "Review", () => "r");
    expect(missionColumnsMoved(added, renameColumn(added, "done", "Shipped"), "chef")).toBe("done");
    expect(missionColumnsMoved(full(), removeColumn(full(), "blocked"), "chef")).toBe("blocked");
    // Its to do is the first column: another one first changes it, the handed one is kept by its id.
    expect(missionColumnsMoved(full(), moveColumn(full(), "doing", 0), "chef")).toBe("todo");
    expect(missionColumnsMoved(linkFleet(full(), "chef", "doing"), moveColumn(linkFleet(full(), "chef", "doing"), "doing", 3), "chef")).toBeNull();
    expect(missionColumnsMoved(full(), renameColumn(full(), "todo", "Backlog"), "chef")).toBeNull();
    expect(missionColumnsMoved(full(), renameColumn(full(), "todo", "Done"), "chef")).toBe("done");
    // Others are free: a column anywhere between, a new one with a plain title.
    expect(missionColumnsMoved(full(), renameColumn(full(), "doing", "In progress "), "chef")).toBeNull();
    expect(missionColumnsMoved(full(), addColumn(full(), "Review", () => "r"), "chef")).toBeNull();
    expect(missionColumnsMoved(full(), moveColumn(addColumn(full(), "Review", () => "r"), "r", 2), "chef")).toBeNull();
  });

  it("finds the last column as the Done one when none is titled so: a move or an insert at the end changes it", () => {
    const plain = (): KanbanPayload => ({ columns: [{ id: "a", title: "Ideas", cardIds: [] }, { id: "b", title: "Later", cardIds: [] }], cards: {} });
    expect(missionColumnsMoved(plain(), addColumn(plain(), "Extra", () => "c"), "chef")).toBe("done");
    expect(missionColumnsMoved(plain(), moveColumn(plain(), "a", 5), "chef")).toBe("todo");
    expect(missionColumnsMoved(plain(), renameColumn(plain(), "a", "Done"), "chef")).toBe("done");
  });
});
