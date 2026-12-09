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
  change: {
    cardAdded: (actor: string, card: string, column: string) => `${actor} added "${card}" to ${column}`,
    cardMoved: (actor: string, card: string, column: string) => `${actor} moved "${card}" to ${column}`,
    /** A spawner handed a card's work to a sub-agent (spawn_agent's `card`): its name on the card, the card in progress. */
    cardTaken: (actor: string, card: string, agent: string, column: string) => `${actor} gave "${card}" to ${agent}: it stands in ${column}`,
    /** A sub-agent's report moved the card it carries. */
    cardReported: (actor: string, card: string, column: string) => `${actor} reported: "${card}" stands in ${column}`,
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
  /** An Undo that could not put back all of what it should: why, as a clause after "Partly undone:". */
  undo: {
    cardChanged: (card: string) => `"${card}" was changed since, so it stays as it is`,
    cardMovedSince: (card: string) => `"${card}" was moved again since, so it stays where it is`,
    cardGone: (card: string) => `"${card}" is gone`,
    columnGone: (card: string, column: string) => `column "${column}" is gone, so "${card}" stays where it is`,
    boardGone: "the board is gone",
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
    /** The user took an agent's change back (the Undo of its toast or of the panel's entry). */
    undone: (actor: string, card: string, task: string | undefined) => `The user undid ${actor}'s change to the card "${card}"${task ? ` (task "${task}")` : ""}: it is as it was before.`,
    /** The card is back, its task is not: the queue let it go while the card stood in Done (`settleQueue`). */
    undoneTaskGone: (actor: string, card: string, task: string) =>
      `The user undid ${actor}'s change to the card "${card}": it is as it was before, but its task "${task}" left the queue meanwhile (its card was in Done): put it back in the queue if the work is not over.`,
  },
});
