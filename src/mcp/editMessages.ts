import { defineMessages } from "@/i18n";

/**
 * The texts of what agents change on the user's boards and canvas through dummyPlane's tools (docs: plan "board and
 * node tools"): what the Undo toast and the panel entry say (`@/agents/agentChanges`), what each Undo answers when it
 * cannot put everything back, and the one line a mission's Manager hears when an agent changes its board
 * (`@/mission/boardEdits`). A Manager's line describes what the agent did in words, never by the name of a tool the
 * Manager lacks.
 */
export const editMessages = defineMessages({
  /** The name an agent with none goes by in a change's text. */
  someone: "An agent",
  /** Added to the answer of a tool that changed a mission's board: its Manager was told. */
  managerTold: "A mission's Manager runs this board: it was told of your change in one line, and decides what follows (it moves the card back if it disagrees).",
  /** Added to the answer of a tool that edited a card of a mission's board: its Manager was told. */
  managerToldEdit: "A mission's Manager runs this board: it was told of your edit in one line, and decides what follows (it changes the card back if it disagrees).",
  /** Added to the answer of a tool that deleted a card of a mission's board: its Manager was told. */
  managerToldDelete: "A mission's Manager runs this board: it was told of your delete in one line, and decides what follows (it puts the card back if it disagrees).",
  change: {
    cardAdded: (actor: string, card: string, column: string) => `${actor} added "${card}" to ${column}`,
    cardMoved: (actor: string, card: string, column: string) => `${actor} moved "${card}" to ${column}`,
    /** A spawner handed a card's work to a sub-agent (spawn_agent's `card`): its name on the card, the card in progress. */
    cardTaken: (actor: string, card: string, agent: string, column: string) => `${actor} gave "${card}" to ${agent}: it stands in ${column}`,
    /** A sub-agent's report moved the card it carries. */
    cardReported: (actor: string, card: string, column: string) => `${actor} reported: "${card}" stands in ${column}`,
    /** `fields`: what it changed, as `field` names them, joined. */
    cardEdited: (actor: string, card: string, fields: string) => `${actor} edited "${card}" (${fields})`,
    cardDeleted: (actor: string, card: string, board: string) => `${actor} deleted "${card}" from ${board}`,
  },
  /** A card a sub-agent carries (spawn_agent's `card`, `@/kanban/carriedCards`). */
  carry: {
    /** spawn_agent's argument. */
    arg: "Optional: a card of a board wired to you that this sub-agent works on, by its id, or by its title when only one card has it. dummyPlane wires the sub-agent to that board, puts its name on the card and moves the card to In progress; its report moves it to Done (done) or Blocked (blocked, failed) and adds its summary to the card's notes. A card another agent at work holds is refused.",
    held: (card: string, holder: string) => `The card "${card}" is held by ${holder}, who works on it: one agent per card. Read or message ${holder}, or wait for its report.`,
    yours: (card: string) => `You carry the card "${card}" yourself: open this sub-agent without card, for a part of the work; your own report moves the card.`,
    /** What spawn_agent's answer adds. */
    taken: (card: string, column: string) => `It carries the card "${card}", now in ${column} with its name on it: its report moves it to Done, or to Blocked.`,
    takenStays: (card: string, column: string) => `It carries the card "${card}", with its name on it; the card stays in ${column}: the board has no In progress column.`,
    gone: (card: string) => `The card "${card}" was gone by the time it opened: it carries none.`,
    /** What its parent's report line adds. */
    moved: (card: string, column: string) => `its card "${card}" now stands in ${column}.`,
    stays: (card: string, column: string, wanted: string) => `its card "${card}" stays in ${column}: the board has no ${wanted} column.`,
    /** What a report adds to its card's notes. */
    notes: (agent: string, status: string, summary: string) => `${agent} reported ${status}: ${summary}`,
  },
  /** What a card's field is called in a line that lists the fields an agent changed. */
  field: { title: "title", notes: "notes", priority: "priority", due: "due date", agent: "agent" },
  /** The tools' descriptions, and their arguments' (update_board_card, and what add_board_card and move_board_card gained). */
  tools: {
    updateBoardCard:
      "Change a card of a Kanban board wired to you, in place: its title, notes (replace them, or add to them with append_notes), priority, due date or agent chip. Only what you pass changes. " +
      "Any board wired to you is editable; when a mission's Manager runs the board, it is told of your edit and decides what follows. The user is told of each change once, with an Undo. " +
      "A card linked to a GitHub issue keeps its edits until the user's next Sync, which takes the issue's title again. Answers the fields changed.",
    updateCardTitle: "The card's new title.",
    updateCardNotes: "The card's new notes, replacing its notes (\"\" empties them). Not together with append_notes.",
    updateCardAppendNotes: "Text to add after the card's notes, on a new line. Not together with notes.",
    updateCardPriority: "The card's new priority.",
    updateCardDue: "The card's due date as YYYY-MM-DD; \"\" removes it.",
    updateCardAgent: "The agent chip shown on the card, a name; \"\" removes it.",
    boardCardDue: "The card's due date as YYYY-MM-DD; none by default.",
    moveBoardCardPosition: "Where in the column the card lands, counted from 1 (1 = the top); the end of the column by default, or when it is past the end.",
    deleteBoardCard: (days: number) =>
      "Delete a card of a Kanban board wired to you. The user is told once, with an Undo that puts the card back where it was. " +
      `A card linked to a GitHub issue leaves the issue as it is (never closed): the card comes back at the user's next Sync while the issue is open or was closed in the last ${days} days. ` +
      "When a mission's Manager runs the board, it is told of your delete and decides what follows. Answers what was deleted.",
    moveBoardCardBoard: "The board's id, as linked_boards gives it: only needed when several boards are wired to you and the card is on one of them.",
  },
  /** What a tool refuses, or answers beyond what it did. */
  answer: {
    nothingToChange: "Nothing to change: give at least one of title, notes, append_notes, priority, due and agent.",
    unchanged: (card: string) => `"${card}" already holds all of that: nothing was changed.`,
    notesBoth: "Give either notes (to replace the card's notes) or append_notes (to add to them), not both.",
    textArg: (name: string) => `${name} is text: give it as a string.`,
    dueBad: (due: string) => `Due date "${due}" is not a date: give it as YYYY-MM-DD (a real day), or "" to remove it.`,
    positionBad: (position: string) => `Position "${position}" is not a position: give a whole number from 1 (1 = the top of the column).`,
    cardEdited: (card: string, fields: string) => `"${card}" updated (${fields}).`,
    /** A title edit on a card linked to a GitHub issue. */
    titleSyncs: "This card is linked to a GitHub issue: its next Sync takes the issue's title again, so change the title on GitHub to keep it.",
    cardMovedAt: (card: string, column: string, position: number) => `"${card}" moved to ${column}, at position ${position}.`,
    cardDeleted: (card: string, column: string, board: string) => `"${card}" deleted from ${column} of ${board}. The user can put it back with Undo.`,
    /** A card linked to a GitHub issue: no `gh` call is made, and the user's next Sync makes the card again. */
    issueStays: (issue: string, days: number) =>
      `It is linked to GitHub issue ${issue}: the issue stays as it is, never closed, so the card comes back at the user's next Sync while the issue is open or was closed in the last ${days} days.`,
    /** An agent at work carries the card (spawn_agent's `card`): its report moves a card that is gone. */
    carried: (agent: string, card: string) => `${agent} works on "${card}" as the card it carries: its report will find no card to move.`,
  },
  /** An Undo that could not put back all of what it should: why, as a clause after "Partly undone:". */
  undo: {
    cardChanged: (card: string) => `"${card}" was changed since, so it stays as it is`,
    cardMovedSince: (card: string) => `"${card}" was moved again since, so it stays where it is`,
    cardGone: (card: string) => `"${card}" is gone`,
    /** The Undo of a delete, the column the card stood in being gone since. */
    columnGoneDeleted: (card: string, column: string) => `column "${column}" is gone, so "${card}" stays deleted`,
    columnGone: (card: string, column: string) => `column "${column}" is gone, so "${card}" stays where it is`,
    boardGone: "the board is gone",
    /** `kept`: the fields (as `field` names them) that were changed again since. */
    fieldsKept: (card: string, kept: readonly string[]) =>
      `"${card}" changed since in its ${kept.join(", ")}, which ${kept.length === 1 ? "stays as it is" : "stay as they are"}`,
  },
  /** What a mission's Manager hears. */
  manager: {
    /** Which task the card is, and what the Manager may do about it. */
    task: {
      held: (task: string, holder: string | undefined) => ` It is the card of the task "${task}"${holder ? `, which ${holder} works on` : ""}.`,
      waiting: (task: string) => ` It is the card of the task "${task}", which still waits in the queue.`,
      none: " No task of the mission handles that card.",
    },
    /** The next steps, by what the card is. Nothing was changed by dummyPlane itself. In words: a mission run the old way tells its Fleet, which lacks the Manager's tools. */
    next: {
      held: " Nothing else changed: let it go on, move the card back if you disagree, or stop its agent, finish the task or put it back in the queue.",
      waiting: " Nothing else changed: let it go on, or move the card back if you disagree.",
      waitingSettles: " Its card now stands in Done, so the queue drops that task at its next move: move the card back, or put the task back in the queue, if the work is not over.",
      none: " Nothing to decide, unless the card should be a task (add_tasks).",
    },
    cardAdded: (actor: string, card: string, column: string) => `${actor} added the card "${card}" to ${column} on your board.`,
    cardMoved: (actor: string, card: string, column: string) => `${actor} moved the card "${card}" to ${column} on your board.`,
    /** `fields`: what it changed, as `field` names them, joined. In words: the Manager lacks the tool that edits a card. */
    cardEdited: (actor: string, card: string, fields: string) => `${actor} edited the card "${card}" on your board (${fields}).`,
    cardDeleted: (actor: string, card: string) => `${actor} deleted the card "${card}" from your board.`,
    /** The next steps after a delete: the card and its snapshot are kept, and `restore_board_card` brings it back. */
    nextDeleted: {
      held: (id: string) => ` Nothing else changed: let it go on, or stop its agent, finish the task or put it back in the queue; restore_board_card "${id}" brings it back.`,
      waiting: (id: string) => ` Nothing else changed: the task stays in the queue and starts as usual, without its card; restore_board_card "${id}" brings it back.`,
      none: (id: string) => ` Nothing to decide, unless the card should come back: restore_board_card "${id}" brings it back.`,
    },
    /** The next steps after an edit (not a move): the card stays where it was. */
    nextEdited: {
      held: " Nothing else changed: let it go on, change the card back if you disagree, or stop its agent, finish the task or put it back in the queue.",
      waiting: " Nothing else changed: let it go on, or change the card back if you disagree.",
    },
    /** The user took an agent's change back (the Undo of its toast or of the panel's entry). */
    undone: (actor: string, card: string, task: string | undefined) => `The user undid ${actor}'s change to the card "${card}"${task ? ` (task "${task}")` : ""}: it is as it was before.`,
    /** The same, for an edit of which some fields were changed again since and stay as they are. */
    undonePartly: (actor: string, card: string, task: string | undefined, kept: string) =>
      `The user undid ${actor}'s change to the card "${card}"${task ? ` (task "${task}")` : ""}, but its ${kept} had been changed again since and stay${kept.includes(",") ? "" : "s"} as they are.`,
    /** The card is back, its task is not: the queue let it go while the card stood in Done (`settleQueue`). */
    undoneTaskGone: (actor: string, card: string, task: string) =>
      `The user undid ${actor}'s change to the card "${card}": it is as it was before, but its task "${task}" left the queue meanwhile (its card was in Done): put it back in the queue if the work is not over.`,
  },
});
